use cepheus::codec::{decode_document, encode_document};
use cepheus::init::{run_init, run_upgrade, skill_assets};
use cepheus::presentation::{
    InfoCardService, PlaceGeocoder, PresentationIndex, PresentationService, ProjectHost,
};
use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::thread;
use std::time::Duration;
use tiny_http::{Response, Server};

#[test]
fn cep_and_json_wire_roundtrips_typed_values() {
    for value in [
        json!(null),
        json!("42"),
        json!({"$map": {"x": 1}, "rows": [["a,b", "a[b]", "a\"b"], [{"$ref": "曹操"}, {}, []]]}),
        json!({"literal": "@曹操", "block": "First\n# content\n", "spaces": "a\n  \nb\n", "trailing": "a\n\n"}),
    ] {
        for format in ["cep", "json"] {
            let source = encode_document(&value, format).unwrap();
            assert_eq!(decode_document(&source, "<test>").unwrap(), value);
        }
    }
    let request = decode_document(
        "Update 曹操\n  set:\n    阵营: @魏\n    literal:\n      \"$ref\": not a reference\n",
        "<test>",
    )
    .unwrap();
    assert_eq!(request["target"], "曹操");
    assert_eq!(request["set"]["阵营"], json!({"$ref": "魏"}));
    assert_eq!(
        request["set"]["literal"],
        json!({"$map": {"$ref": "not a reference"}})
    );
    assert_eq!(
        decode_document("from: objects\nwhere:\n\t名称: 曹操", "<test>").unwrap(),
        json!({"from": "objects", "where": {"名称": "曹操"}})
    );
    assert_eq!(
        decode_document("{invalid JSON", "<test>").unwrap_err().code,
        "INVALID_INPUT"
    );
}

#[test]
fn portable_skill_migrates_and_upgrades_independently_of_facts() {
    let root = tempfile::tempdir().unwrap();
    let project = root.path().join("demo");
    let created = run_init(root.path(), Some("demo"), false).unwrap();
    assert_eq!(
        created["created"].as_array().unwrap().len(),
        skill_assets().count() + 2
    );
    let old = project.join("agents/skills/cepheus");
    let skill = project.join(".agents/skills/cepheus");
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    fs::rename(&skill, &old).unwrap();
    fs::write(old.join("SKILL.md"), "Old").unwrap();
    let facts = project.join("cepheus/示例.cep");
    fs::write(&facts, "Thing Custom\n").unwrap();

    let initialized = run_init(&project, None, false).unwrap();
    assert_eq!(initialized["created"], json!([]));
    assert_eq!(fs::read_to_string(skill.join("SKILL.md")).unwrap(), "Old");
    assert!(!project.join("agents").exists());
    assert_eq!(run_upgrade(&project, None).unwrap()["state"], "updated");
    for (file, contents) in skill_assets() {
        assert_eq!(fs::read(skill.join(file)).unwrap(), contents);
    }
    assert_eq!(run_upgrade(&project, None).unwrap()["state"], "unchanged");
    assert_eq!(fs::read_to_string(&facts).unwrap(), "Thing Custom\n");
}

#[test]
fn installed_view_templates_render_the_sample_without_adding_project_facts() {
    let root = tempfile::tempdir().unwrap();
    run_init(root.path(), None, false).unwrap();
    let project = ProjectHost::new(root.path(), None);
    assert_eq!(project.status(None).unwrap()["recordCount"], 2);
    let index = PresentationIndex::default();
    assert_eq!(index.list(&project, None).unwrap()["count"], 0);

    let pack = root.path().join(".agents/skills/cepheus/templates/views");
    let host = ProjectHost::new(pack, None);
    let templates = index.list(&host, None).unwrap();
    assert_eq!(templates["count"], 11);
    let service = PresentationService::new(host);
    for (name, preset, dataset, field, value) in [
        ("swimlanes", "flow", "nodes", "owner", "Product"),
        ("handoffs", "graph", "nodes", "owner", "Product"),
        ("dependencies", "graph", "nodes", "stage", "Verified"),
        ("matrix", "graph", "nodes", "title", "Release brief"),
        ("schedule", "gantt", "items", "ends", "2027-02-02"),
        ("board", "kanban", "items", "stage", "Verified"),
        ("agenda", "timeline", "items", "starts", "2027-02-02"),
        ("dossier", "card", "records", "owner", "Product"),
        ("composition", "infographic", "items", "stage", "Verified"),
        ("atlas", "star-map", "nodes", "owner", "Product"),
    ] {
        let scene = service.scene(&format!("{name}.cepv"), None, true).unwrap();
        assert_eq!(
            scene["views"][0]["moduleUrl"],
            format!("/cepheus/views/{preset}.js")
        );
        let data = &scene["datasets"][dataset];
        let rows = data["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 5, "{name}");
        let column = data["columns"]
            .as_array()
            .unwrap()
            .iter()
            .position(|spec| spec["property"] == json!([field]))
            .unwrap_or_else(|| panic!("{name} must select {field}"));
        assert_eq!(rows[0][column], value, "{name}");
    }
    let diagram = service.scene("architecture.cepv", None, true).unwrap();
    assert_eq!(
        diagram["views"][0]["moduleUrl"],
        "/cepheus/views/diagram.js"
    );
    assert_eq!(diagram["datasets"]["nodes"]["rows"].as_array().unwrap().len(), 6);
    assert_eq!(diagram["datasets"]["groups"]["rows"].as_array().unwrap().len(), 2);
    assert_eq!(diagram["datasets"]["edges"]["rows"].as_array().unwrap().len(), 6);
}

#[test]
fn mcp_stdio_keeps_protocol_and_errors_in_the_requested_format() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join("facts.cep"), "Person Ada\n  name: Ada\n").unwrap();
    let mut process = Command::new(env!("CARGO_BIN_EXE_cepheus"))
        .args(["mcp", "--root"])
        .arg(root.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    {
        let mut stdin = process.stdin.take().unwrap();
        writeln!(stdin, "{{invalid").unwrap();
        for message in [
            json!({"jsonrpc": "2.0", "id": 1, "method": "initialize"}),
            json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
            json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                "name": "cepheus_query", "arguments": {"input": "query:\n  from: objects\n  select: [$id]"}
            }}),
            json!({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {
                "name": "cepheus_query", "arguments": {"input": "{invalid", "format": "json"}
            }}),
        ] {
            writeln!(stdin, "{message}").unwrap();
        }
    }
    let output = process.wait_with_output().unwrap();
    assert!(output.status.success());
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("Cepheus MCP server")
    );
    let messages: Vec<Value> = BufReader::new(output.stdout.as_slice())
        .lines()
        .map(|line| serde_json::from_str(&line.unwrap()).unwrap())
        .collect();
    assert_eq!(messages.len(), 5);
    assert_eq!(messages[0]["error"]["code"], -32700);
    assert_eq!(messages[1]["result"]["protocolVersion"], "2024-11-05");
    let tools = messages[2]["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 10);
    assert!(tools.iter().any(|tool| tool["name"] == "cepheus_presentations"));
    assert!(
        tools
            .iter()
            .all(|tool| tool["inputSchema"]["properties"]["format"]["default"] == "cep")
    );
    let text = |index: usize| {
        messages[index]["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
    };
    assert_eq!(
        decode_document(text(3), "<test>").unwrap()["rows"],
        json!([["Ada"]])
    );
    assert_eq!(
        serde_json::from_str::<Value>(text(4)).unwrap()["code"],
        "INVALID_INPUT"
    );
    assert_eq!(messages[4]["result"]["isError"], true);
}

#[test]
fn info_card_resolves_positions_without_publishing_them_as_facts() {
    let root = tempfile::tempdir().unwrap();
    fs::write(
        root.path().join("facts.cep"),
        "Place River\n  label: 江陵\nPlace Fixed\n  label: Point\n  lat: 0\n  lon: 0\n",
    )
    .unwrap();
    fs::write(
        root.path().join("cards.cepv"),
        "InfoCard Place\n  label: label\n  map:\n    latitude: lat\n    longitude: lon\n    country: CN\n",
    )
    .unwrap();
    let server = Server::http("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}/api/", server.server_addr());
    let provider = thread::spawn(move || {
        let request = server
            .recv_timeout(Duration::from_secs(4))
            .unwrap()
            .expect("provider request");
        let request_url = url::Url::parse(&format!("http://localhost{}", request.url())).unwrap();
        let params: std::collections::HashMap<_, _> = request_url.query_pairs().collect();
        assert_eq!(params["q"], "江陵");
        assert_eq!(params["limit"], "5");
        assert_eq!(params["countrycode"], "CN");
        request.respond(Response::from_string(json!({"features": [{
            "properties": {"name": "江陵县", "type": "city", "countrycode": "CN", "osm_type": "R", "osm_id": 42},
            "geometry": {"type": "Point", "coordinates": [112.2, 30.1]}
        }]}).to_string())).unwrap();
    });
    let cache = root.path().join("cache");
    let geocoder = || {
        PlaceGeocoder::new(
            endpoint.clone(),
            cache.clone(),
            Duration::ZERO,
            Duration::from_secs(4),
            true,
        )
    };
    let host = ProjectHost::new(root.path(), None);
    let before = host.status(None).unwrap();
    let cards = InfoCardService::with_geocoder(host.clone(), geocoder());
    assert_eq!(
        cards.location_scene("Fixed", None, None).unwrap()["info"]["location"]["status"],
        "model"
    );
    assert_eq!(
        cards.scene("River", None, None).unwrap()["info"]["location"]["status"],
        "pending"
    );
    let resolved = cards.location_scene("River", None, Some("zh")).unwrap();
    provider.join().unwrap();
    assert_eq!(resolved["info"]["location"]["status"], "matched");
    assert_eq!(resolved["datasets"]["location"]["derived"], true);
    assert_eq!(resolved["datasets"]["location"]["rows"][0][1], 30.1);
    assert!(
        resolved["datasets"]["records"]["rows"][0]
            .as_array()
            .unwrap()
            .contains(&json!({"$missing": true}))
    );
    assert_eq!(host.status(None).unwrap()["revision"], before["revision"]);
    let cached = InfoCardService::with_geocoder(host, geocoder())
        .scene("River", None, None)
        .unwrap();
    assert_eq!(cached["info"]["location"]["status"], "matched");
}

