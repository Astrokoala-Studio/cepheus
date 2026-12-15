use crate::codec::{decode_document_with_json_error, encode_document, invalid_input};
use crate::core::{ModelError, ModelResult};
use crate::init::{
    absolute_path, export_skill, guide_text, io_error, run_init, run_upgrade, skill_conflict,
};
use crate::mcp_server;
use crate::presentation::{
    PresentationIndex, PresentationServer, PresentationService, ProjectHost, ViewUsageStore,
};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;

const USAGE: &str = r#"Cepheus — a programming language for knowledge

Usage: cepheus COMMAND [OPTIONS]
  init            Create knowledge directory and portable project skill
  upgrade         Update the complete project skill; preserve facts and ViewModels
  status          Compilation status and diagnostics
  validate        Check model, optionally --viewmodel FILE
  query           --query CEP|JSON|@FILE [--limit N] [--cursor TOKEN]
  get             --targets CEP|JSON|@FILE [--sources]
  update          --input CEP|JSON|@FILE [--dry-run] (write one definition)
  create          --input CEP|JSON|@FILE [--source FILE] [--dry-run] (add one object)
  describe        [--section types|properties|schema] [--type TYPE]
  neighbors       --ids ID1,ID2 [--depth 1..3]
  call            --method model_METHOD --input CEP|JSON|@FILE (full model API)
  presentations   List discovered .cepv ViewModels (sorted by visit count)
  scene           --viewmodel FILE (evaluate queries and presentation bindings)
  serve           [--viewmodel FILE] [--port 8787] [--address 127.0.0.1]
  mcp             Serve MCP on stdio; stdout contains protocol messages only
  guide           [--topic model|queries|presentations|views|diagrams]
  skill           --output DIR [--force] (export a portable skill directory)

Common: --root DIR (default cwd), --project PATH (default root itself)
Output defaults to CEP. Use --format json or --json (compact JSON).
Query/get/describe: --sources, --require-fresh, --at-revision N as applicable.
Use call for all model API parameters, including pagination and graph filters.
--viewmodel FILE accepts .cepv or JSON. --presentation also accepts advanced HTML.
Input format is detected automatically; @- reads stdin. Exit: 0 success, 1 model/IO error, 64 usage.
"#;

type Flags = HashMap<String, String>;
type CliResult<T> = Result<T, CliError>;

enum CliError {
    Usage(String),
    InvalidDocument(ModelError),
    Model(ModelError),
}

impl From<ModelError> for CliError {
    fn from(error: ModelError) -> Self {
        Self::Model(error)
    }
}

impl From<io::Error> for CliError {
    fn from(error: io::Error) -> Self {
        Self::Model(io_error(error))
    }
}

pub fn run(args: &[String]) -> u8 {
    let mut format = "cep";
    match run_cli(args, &mut format) {
        Ok(exit_code) => exit_code,
        Err(CliError::Usage(message)) => {
            eprintln!("{message}");
            64
        }
        Err(CliError::InvalidDocument(error)) => {
            print_error(error, format);
            64
        }
        Err(CliError::Model(error)) => {
            print_error(error, format);
            1
        }
    }
}

fn print_error(error: ModelError, format: &str) {
    let error = error.to_json();
    let encoded = encode_document(&error, format).unwrap_or_else(|_| error.to_string());
    eprintln!("{encoded}");
}

fn usage(message: impl Into<String>) -> CliError {
    CliError::Usage(message.into())
}

const BOOLEAN_FLAGS: &[&str] = &["json", "sources", "require-fresh", "force", "dry-run"];
const COMMON_FLAGS: &[&str] = &["root", "project", "json", "format"];

fn allowed_flags(command: &str) -> Option<&'static [&'static str]> {
    Some(match command {
        "init" => &["force"],
        "upgrade" | "mcp" | "presentations" => &[],
        "status" => &["limit", "cursor"],
        "validate" => &["presentation", "viewmodel"],
        "query" => &[
            "query",
            "limit",
            "cursor",
            "sources",
            "require-fresh",
            "at-revision",
        ],
        "get" => &[
            "targets",
            "select",
            "sources",
            "require-fresh",
            "at-revision",
        ],
        "describe" => &[
            "section",
            "type",
            "from",
            "where",
            "limit",
            "cursor",
            "require-fresh",
            "at-revision",
        ],
        "neighbors" => &["ids", "depth", "direction", "require-fresh", "at-revision"],
        "call" => &["method", "input"],
        "update" => &["input", "dry-run"],
        "create" => &["input", "source", "dry-run"],
        "scene" => &["presentation", "viewmodel", "require-fresh"],
        "serve" => &["port", "address", "presentation", "viewmodel"],
        "guide" => &["topic"],
        "skill" => &["output", "force"],
        _ => return None,
    })
}

fn parse_flags(args: &[String]) -> CliResult<Flags> {
    let mut args = args.iter().peekable();
    let mut flags = Flags::new();
    while let Some(arg) = args.next() {
        let option = arg
            .strip_prefix("--")
            .ok_or_else(|| usage(format!("Unexpected argument: {arg}")))?;
        let (key, explicit) = match option.split_once('=') {
            Some((key, value)) => (key, Some(value)),
            None => (option, None),
        };
        if flags.contains_key(key) {
            return Err(usage(format!("Repeated option: --{key}")));
        }
        let boolean = BOOLEAN_FLAGS.contains(&key);
        let value = if let Some(explicit) = explicit {
            explicit
        } else if boolean {
            "true"
        } else if args.peek().is_some_and(|value| !value.starts_with("--")) {
            args.next().expect("peeked flag value").as_str()
        } else {
            return Err(usage(format!("Missing value for --{key}.")));
        };
        if boolean && !matches!(value, "true" | "false") {
            return Err(usage(format!("--{key} must be true or false.")));
        }
        flags.insert(key.to_string(), value.to_string());
    }
    Ok(flags)
}

fn flag<'a>(flags: &'a Flags, key: &str) -> Option<&'a str> {
    flags.get(key).map(String::as_str)
}

fn required_flag<'a>(flags: &'a Flags, key: &str) -> CliResult<&'a str> {
    flag(flags, key)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| usage(format!("Missing --{key}.")))
}

fn integer_flag(flags: &Flags, key: &str, fallback: u64, min: u64, max: u64) -> CliResult<u64> {
    let parsed = match flag(flags, key) {
        Some(value) => value.trim().parse().ok(),
        None => Some(fallback),
    };
    parsed
        .filter(|value| (min..=max).contains(value))
        .ok_or_else(|| usage(format!("--{key} must be {min}..{max}.")))
}

fn read_document(raw: &str) -> CliResult<Value> {
    let text;
    let (source, path) = if let Some(path) = raw.strip_prefix('@') {
        const READ_LIMIT: u64 = 1024 * 1024 + 1;
        let mut bytes = Vec::new();
        if path == "-" {
            io::stdin()
                .lock()
                .take(READ_LIMIT)
                .read_to_end(&mut bytes)?;
        } else {
            File::open(path)?.take(READ_LIMIT).read_to_end(&mut bytes)?;
        }
        if bytes.len() as u64 == READ_LIMIT {
            return Err(ModelError::new("INPUT_TOO_LARGE", "Input exceeds 1 MiB.").into());
        }
        text = String::from_utf8(bytes)
            .map_err(|error| CliError::InvalidDocument(invalid_input(error.to_string())))?;
        (text.as_str(), path)
    } else {
        (raw, "<input>")
    };
    let mut json_error = false;
    decode_document_with_json_error(source, path, |error| {
        json_error = true;
        invalid_input(error.to_string())
    })
    .map_err(|error| {
        if json_error {
            CliError::InvalidDocument(error)
        } else {
            error.into()
        }
    })
}

fn request_mapping(value: Value) -> CliResult<Map<String, Value>> {
    match value {
        Value::Object(map) => Ok(map),
        _ => Err(usage("Expected a request mapping.")),
    }
}

fn print(value: Value, format: &str, compact: bool) -> CliResult<()> {
    let encoded = if compact {
        value.to_string()
    } else {
        encode_document(&value, format)?
    };
    writeln!(io::stdout().lock(), "{encoded}")?;
    Ok(())
}

fn run_cli(args: &[String], format: &mut &'static str) -> CliResult<u8> {
    let command = args.first().map(String::as_str).unwrap_or("help");
    match command {
        "help" | "--help" => {
            write!(io::stdout().lock(), "{USAGE}")?;
            return Ok(0);
        }
        "version" | "--version" => {
            writeln!(io::stdout().lock(), "cepheus {}", env!("CARGO_PKG_VERSION"))?;
            return Ok(0);
        }
        _ => {}
    }
    let mut flags = parse_flags(&args[1..])?;
    let allowed =
        allowed_flags(command).ok_or_else(|| usage(format!("Unknown command: {command}")))?;
    for key in flags.keys() {
        if !COMMON_FLAGS.contains(&key.as_str()) && !allowed.contains(&key.as_str()) {
            return Err(usage(format!("Unknown option for {command}: --{key}")));
        }
    }
    let compact = flag(&flags, "json") == Some("true");
    let requested_format = flag(&flags, "format").unwrap_or("cep");
    if !matches!(requested_format, "json" | "cep") {
        return Err(usage("--format must be cep or json."));
    }
    if compact && flag(&flags, "format") == Some("cep") {
        return Err(usage("Choose --json or --format cep."));
    }
    *format = if compact || requested_format == "json" {
        "json"
    } else {
        "cep"
    };
    if let Some(viewmodel) = flags.remove("viewmodel") {
        if flags.insert("presentation".into(), viewmodel).is_some() {
            return Err(usage("Choose --viewmodel or --presentation."));
        }
    }

    if command == "guide" {
        let topic = flag(&flags, "topic").unwrap_or("presentations");
        let text = guide_text(topic).ok_or_else(|| {
            ModelError::new(
                "UNKNOWN_GUIDE",
                "Guide topic must be model, queries, presentations, views or diagrams.",
            )
        })?;
        print(json!({"topic": topic, "text": text}), format, compact)?;
        return Ok(0);
    }
    if command == "skill" {
        let path = absolute_path(Path::new(required_flag(&flags, "output")?))?;
        if flag(&flags, "force") != Some("true") {
            if let Some(conflict) = skill_conflict(&path)? {
                return Err(usage(format!(
                    "Skill file already exists: {}. Use --force to replace it.",
                    conflict.display()
                )));
            }
        }
        print(
            json!({"ok": true, "path": path, "files": export_skill(&path)?}),
            format,
            compact,
        )?;
        return Ok(0);
    }

    let root = Path::new(flag(&flags, "root").unwrap_or("."));
    let project = flag(&flags, "project");
    if matches!(command, "init" | "upgrade") {
        let result = if command == "init" {
            run_init(root, project, flag(&flags, "force") == Some("true"))?
        } else {
            run_upgrade(root, project)?
        };
        print(result, format, compact)?;
        return Ok(0);
    }
    if !root.is_dir() {
        return Err(usage(format!("Root does not exist: {}", root.display())));
    }
    let host = ProjectHost::new(absolute_path(root)?, project.map(str::to_string));
    let mut common = Map::new();
    insert_bool(&mut common, &flags, "require-fresh", "requireFresh");
    insert_bool(&mut common, &flags, "sources", "sources");
    if flags.contains_key("at-revision") {
        common.insert(
            "atRevision".into(),
            json!(integer_flag(
                &flags,
                "at-revision",
                1,
                1,
                9_007_199_254_740_991
            )?),
        );
    }
    let api = |method: &str, input: Map<String, Value>| -> ModelResult<Value> {
        host.run(method, Value::Object(input), project)
    };
    let mut exit_code = 0;
    let output = match command {
        "status" => {
            common.insert(
                "limit".into(),
                json!(integer_flag(&flags, "limit", 50, 1, 200)?),
            );
            insert_flag(&mut common, &flags, "cursor", "diagnosticCursor");
            let status = api("model_status", common)?;
            if status["indexState"] != "ready" {
                exit_code = 1;
            }
            status
        }
        "validate" => {
            let status = host.status(project)?;
            if status["indexState"] != "ready" {
                exit_code = 1;
                json!({"ok": false, "status": status})
            } else {
                let mut output = json!({"ok": true, "status": status});
                if let Some(path) = flag(&flags, "presentation") {
                    let scene =
                        PresentationService::new(host.clone()).scene(path, project, true)?;
                    output["presentation"] = scene["presentation"].clone();
                }
                output
            }
        }
        "query" => {
            let query = request_mapping(read_document(required_flag(&flags, "query")?)?)?;
            common.insert("query".into(), Value::Object(query));
            common.insert(
                "limit".into(),
                json!(integer_flag(&flags, "limit", 200, 1, 200)?),
            );
            insert_flag(&mut common, &flags, "cursor", "cursor");
            api("model_query", common)?
        }
        "get" => {
            common.insert(
                "targets".into(),
                read_document(required_flag(&flags, "targets")?)?,
            );
            if let Some(select) = flag(&flags, "select") {
                common.insert("select".into(), read_document(select)?);
            }
            api("model_get", common)?
        }
        "describe" => {
            common.insert(
                "section".into(),
                json!(flag(&flags, "section").unwrap_or("types")),
            );
            common.insert(
                "from".into(),
                json!(flag(&flags, "from").unwrap_or("objects")),
            );
            insert_flag(&mut common, &flags, "type", "type");
            if let Some(filter) = flag(&flags, "where") {
                common.insert(
                    "where".into(),
                    Value::Object(request_mapping(read_document(filter)?)?),
                );
            }
            common.insert(
                "limit".into(),
                json!(integer_flag(&flags, "limit", 200, 1, 200)?),
            );
            insert_flag(&mut common, &flags, "cursor", "cursor");
            api("model_describe", common)?
        }
        "neighbors" => {
            let ids: Vec<_> = required_flag(&flags, "ids")?
                .split(',')
                .map(str::trim)
                .collect();
            common.insert("ids".into(), json!(ids));
            common.insert(
                "depth".into(),
                json!(integer_flag(&flags, "depth", 1, 1, 3)?),
            );
            common.insert(
                "direction".into(),
                json!(flag(&flags, "direction").unwrap_or("both")),
            );
            api("model_neighbors", common)?
        }
        "call" => {
            let method = required_flag(&flags, "method")?;
            let input = request_mapping(read_document(required_flag(&flags, "input")?)?)?;
            api(method, input)?
        }
        "update" | "create" => {
            let mut input = request_mapping(read_document(required_flag(&flags, "input")?)?)?;
            if command == "create" {
                insert_flag(&mut input, &flags, "source", "source");
            }
            insert_bool(&mut input, &flags, "dry-run", "preview");
            api(
                if command == "create" {
                    "model_create"
                } else {
                    "model_update"
                },
                input,
            )?
        }
        "presentations" => PresentationIndex::default().list_with_usage(
            &host,
            project,
            &ViewUsageStore::new(),
        )?,
        "scene" => PresentationService::new(host.clone()).scene(
            required_flag(&flags, "presentation")?,
            project,
            flag(&flags, "require-fresh") == Some("true"),
        )?,
        "serve" => {
            let port = integer_flag(&flags, "port", 8787, 0, u16::MAX.into())? as u16;
            let address = flag(&flags, "address").unwrap_or("127.0.0.1");
            let presentation = flags.get("presentation").cloned();
            let server = PresentationServer::bind(host, address, port, presentation)?;
            let url = server.url();
            let entry = server.presentation_url().unwrap_or_else(|| url.to_owned());
            let home = match project.filter(|p| !p.is_empty() && *p != ".") {
                Some(p) => format!("{url}?p={p}"),
                None => url.to_owned(),
            };
            {
                let mut stdout = io::stdout().lock();
                writeln!(stdout, "Cepheus presentation server listening on {entry}")?;
                writeln!(stdout, "Project home: {home}")?;
                stdout.flush()?;
            }
            server.serve()?;
            return Ok(0);
        }
        "mcp" => {
            mcp_server::serve(&host, format)?;
            return Ok(0);
        }
        _ => unreachable!("handled or rejected command"),
    };
    print(output, format, compact)?;
    Ok(exit_code)
}

fn insert_flag(input: &mut Map<String, Value>, flags: &Flags, option: &str, key: &str) {
    if let Some(value) = flag(flags, option) {
        input.insert(key.to_string(), json!(value));
    }
}

fn insert_bool(input: &mut Map<String, Value>, flags: &Flags, option: &str, key: &str) {
    if let Some(value) = flag(flags, option) {
        input.insert(key.to_string(), json!(value == "true"));
    }
}
