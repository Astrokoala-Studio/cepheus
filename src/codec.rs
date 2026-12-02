use crate::core::{ModelError, ModelResult, parse_source, valid_identifier};
use serde_json::{Map, Value};

pub fn decode_document(source: &str, path: &str) -> ModelResult<Value> {
    decode_document_with_json_error(source, path, |error| invalid_input(error.to_string()))
}

pub(crate) fn decode_document_with_json_error(
    source: &str,
    path: &str,
    on_json_error: impl FnOnce(serde_json::Error) -> ModelError,
) -> ModelResult<Value> {
    if source.len() > 1024 * 1024 {
        return Err(ModelError::new("INPUT_TOO_LARGE", "Input exceeds 1 MiB."));
    }
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err(invalid_input("Input is empty."));
    }
    let wrapped;
    let source = if trimmed.starts_with(['{', '[', '"'])
        || matches!(trimmed, "true" | "false" | "null")
        || starts_with_number(trimmed)
    {
        match serde_json::from_str(trimmed) {
            Ok(value) => return Ok(value),
            Err(_) if trimmed.starts_with('[') => {
                wrapped = format!("Value Payload\n  value: {trimmed}");
                &wrapped
            }
            Err(error) => return Err(on_json_error(error)),
        }
    } else {
        let normalized = source.replace("\r\n", "\n").replace('\r', "\n");
        let mut meaningful = normalized
            .lines()
            .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'));
        let header = meaningful
            .next()
            .ok_or_else(|| invalid_input("Input has no values."))?;
        let words: Vec<_> = header.split_whitespace().collect();
        if words.len() == 2 && words.iter().all(|word| valid_identifier(word)) {
            source
        } else {
            let unit = std::iter::once(header)
                .chain(meaningful)
                .map(|line| &line[..line.len() - line.trim_start_matches([' ', '\t']).len()])
                .find(|unit| !unit.is_empty())
                .unwrap_or("  ");
            wrapped = format!(
                "Request Payload\n{}",
                normalized
                    .lines()
                    .map(|line| format!("{unit}{line}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            );
            &wrapped
        }
    };
    let parsed = parse_source(path, source, "", 64, false)?;
    let [declaration] = parsed.declarations.as_slice() else {
        return Err(invalid_input("A request needs one CEP document."));
    };
    if declaration["kind"] != "object" {
        return Err(invalid_input("A request needs one CEP document."));
    }
    let props = declaration["props"]
        .as_object()
        .ok_or_else(|| invalid_input("Missing CEP properties."))?;
    let mut result: Map<String, Value> = props
        .iter()
        .map(|(key, value)| (key.clone(), plain_cep_value(value)))
        .collect();
    match declaration["type"].as_str() {
        Some("Value") => return Ok(result.remove("value").unwrap_or(Value::Null)),
        Some("Create") => {
            result.insert("type".into(), declaration["id"].clone());
        }
        Some("Update") => {
            if result
                .insert("target".into(), declaration["id"].clone())
                .is_some()
            {
                return Err(invalid_input("An Update header already supplies target."));
            }
        }
        _ => {}
    }
    if result.contains_key("target") || declaration["type"] == "Create" {
        if let Some(map) = props
            .get("set")
            .and_then(|set| set.get("$map"))
            .and_then(Value::as_object)
        {
            result.insert("set".into(), Value::Object(map.clone()));
        }
    }
    Ok(Value::Object(result))
}

pub fn invalid_input(message: impl Into<String>) -> ModelError {
    ModelError::new("INVALID_INPUT", message)
}

pub fn plain_cep_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let map = if map.len() == 1 {
                map.get("$map").and_then(Value::as_object).unwrap_or(map)
            } else {
                map
            };
            Value::Object(
                map.iter()
                    .map(|(key, value)| (key.clone(), plain_cep_value(value)))
                    .collect(),
            )
        }
        Value::Array(values) => Value::Array(values.iter().map(plain_cep_value).collect()),
        value => value.clone(),
    }
}

pub fn output_format(value: &Value) -> ModelResult<&str> {
    match value {
        Value::Null => Ok("cep"),
        Value::String(format) if matches!(format.as_str(), "cep" | "json") => Ok(format),
        _ => Err(ModelError::new(
            "INVALID_FORMAT",
            "Output format must be cep or json.",
        )),
    }
}

pub fn encode_document(value: &Value, format: &str) -> ModelResult<String> {
    match format {
        "json" => Ok(serde_json::to_string_pretty(value).expect("JSON value is serializable")),
        "cep" => {
            let mut wrapper;
            let (header, fields) = if let Some(map) = value.as_object() {
                ("Result Response\n", map)
            } else {
                wrapper = Map::new();
                wrapper.insert("value".into(), value.clone());
                ("Value Response\n", &wrapper)
            };
            Ok(format!(
                "{header}{}",
                encode_cep_fields(fields, "  ", 1, 64, false)?
            ))
        }
        _ => Err(ModelError::new(
            "INVALID_FORMAT",
            "Output format must be cep or json.",
        )),
    }
}

pub fn encode_cep_fields(
    fields: &Map<String, Value>,
    unit: &str,
    level: usize,
    max_depth: usize,
    model_values: bool,
) -> ModelResult<String> {
    let mut encoder = Encoder {
        text: String::new(),
        unit,
        max_depth,
        model_values,
    };
    for (key, value) in fields {
        encoder.field(key, value, level)?;
    }
    Ok(encoder.text)
}

fn starts_with_number(s: &str) -> bool {
    s.strip_prefix('-')
        .unwrap_or(s)
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_digit)
}

fn scalar(value: &Value, force_map: bool) -> ModelResult<Option<String>> {
    const MAX_SAFE: u64 = 9_007_199_254_740_991;
    Ok(match value {
        Value::Null | Value::Bool(_) => Some(value.to_string()),
        Value::Number(number) => {
            if number.as_i64().is_some_and(|n| n.unsigned_abs() > MAX_SAFE)
                || number.as_u64().is_some_and(|n| n > MAX_SAFE)
            {
                return Err(ModelError::new(
                    "INVALID_VALUE",
                    "Number outside supported CEP range.",
                ));
            }
            Some(number.to_string())
        }
        Value::String(text) => {
            let quote = text.is_empty()
                || text.trim() != text
                || text.chars().any(|ch| ch < ' ')
                || text.contains([',', '[', ']', '"'])
                || matches!(text.as_str(), "true" | "false" | "null" | "|")
                || text.starts_with(['"', '@', '[', '{', '#'])
                || starts_with_number(text);
            Some(if quote {
                value.to_string()
            } else {
                text.clone()
            })
        }
        Value::Object(map) if map.is_empty() => Some("{}".into()),
        Value::Object(map) if !force_map && map.len() == 1 => map
            .get("$ref")
            .and_then(Value::as_str)
            .filter(|reference| valid_identifier(reference))
            .map(|reference| format!("@{reference}")),
        Value::Array(list) if list.is_empty() => Some("[]".into()),
        _ => None,
    })
}

struct Encoder<'a> {
    text: String,
    unit: &'a str,
    max_depth: usize,
    model_values: bool,
}

impl Encoder<'_> {
    fn field(&mut self, key: &str, value: &Value, level: usize) -> ModelResult<()> {
        if key.is_empty() {
            return Err(ModelError::new(
                "INVALID_VALUE",
                "CEP mapping keys must be nonempty text.",
            ));
        }
        let key = if valid_identifier(key) {
            key.to_string()
        } else {
            Value::String(key.into()).to_string()
        };
        self.write(value, &format!("{key}:"), level)
    }

    fn write(&mut self, mut value: &Value, prefix: &str, depth: usize) -> ModelResult<()> {
        if depth > self.max_depth {
            return Err(ModelError::new(
                "INVALID_VALUE",
                format!("Value nesting exceeds {}.", self.max_depth),
            ));
        }
        self.text.push_str(&self.unit.repeat(depth));
        self.text.push_str(prefix);
        if let Some(string) = value.as_str() {
            if let Some(body) = string.strip_suffix('\n') {
                if !body.ends_with('\n')
                    && !body.contains('\r')
                    && body
                        .split('\n')
                        .all(|line| line.is_empty() || !line.trim().is_empty())
                {
                    self.text.push_str(" |\n");
                    for line in body.split('\n') {
                        self.text.push_str(&self.unit.repeat(depth + 1));
                        self.text.push_str(line);
                        self.text.push('\n');
                    }
                    return Ok(());
                }
            }
        }
        let force_map = self.model_values
            && value
                .as_object()
                .is_some_and(|map| map.len() == 1 && map.get("$map").is_some_and(Value::is_object));
        if force_map {
            value = &value["$map"];
        }
        let mut atom = scalar(value, force_map)?;
        if atom.is_none() {
            if let Some(list) = value.as_array() {
                let atoms: Vec<_> = list
                    .iter()
                    .map(|entry| scalar(entry, false))
                    .collect::<ModelResult<_>>()?;
                if let Some(atoms) = atoms.into_iter().collect::<Option<Vec<_>>>() {
                    let atoms = atoms.join(", ");
                    if atoms.encode_utf16().count() < 160 {
                        atom = Some(format!("[{atoms}]"));
                    }
                }
            }
        }
        if let Some(atom) = atom {
            self.text.push(' ');
            self.text.push_str(&atom);
            self.text.push('\n');
            return Ok(());
        }
        self.text.push('\n');
        match value {
            Value::Object(map) => {
                for (key, value) in map {
                    self.field(key, value, depth + 1)?;
                }
            }
            Value::Array(list) => {
                for value in list {
                    self.write(value, "-", depth + 1)?;
                }
            }
            _ => return Err(ModelError::new("INVALID_VALUE", "Unsupported CEP value.")),
        }
        Ok(())
    }
}
