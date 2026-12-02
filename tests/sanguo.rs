//! The full novel exercises multiline parsing, Unicode identity, query size limits,
//! pagination and reference integrity against the checked-in source manifest.
mod support;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;
use support::Mcp;

fn pages(client: &mut Mcp, query: Value) -> Vec<Value> {
    let mut rows = Vec::new();
    let mut args = json!({"query":query,"limit":200,"requireFresh":true});
    let mut seen = BTreeSet::new();
    loop {
        let result = client.tool("cepheus_query", args.clone());
        rows.extend(result["rows"].as_array().unwrap().iter().cloned());
        let Some(cursor) = result["nextCursor"].as_str() else {
            break;
        };
        assert!(seen.insert(cursor.to_string()), "repeated cursor");
        args["cursor"] = json!(cursor);
    }
    rows
}

fn references(column: &Value) -> Vec<&str> {
    match column {
        Value::Array(items) => items.iter().flat_map(references).collect(),
        v => v["$ref"].as_str().into_iter().collect(),
    }
}

#[test]
fn complete_novel_over_stdio() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("examples/三国演义");
    let read =
        |file| -> Value { serde_json::from_slice(&fs::read(root.join(file)).unwrap()).unwrap() };
    let manifest = read("source-manifest.json");
    let coverage = read("coverage.json");
    let mut client = Mcp::start(&root);
    let status = client.tool("cepheus_status", json!({}));
    assert_eq!(status["indexState"], "ready", "{}", status["diagnostics"]);
    assert_eq!(status["diagnosticCount"], 0);

    let mut chapters = BTreeMap::new();
    let mut character_count = 0;
    for row in pages(
        &mut client,
        json!({"from":"objects","type":"回目","select":["$id","序号","名称","正文"]}),
    ) {
        let number = row[1].as_u64().unwrap() as usize;
        let id = format!("回目{number:03}");
        assert_eq!(row[0], id);
        let source = &manifest["chapters"][number - 1];
        assert_eq!(row[2], source["title"]);
        let body = row[3].as_str().unwrap().strip_suffix('\n').unwrap();
        assert_eq!(
            format!("{:x}", Sha256::digest(body.as_bytes())),
            source["sha256"]
        );
        character_count += body.chars().count();
        assert!(chapters.insert(id, body.to_string()).is_none());
    }
    assert_eq!(chapters.len(), 120);
    assert_eq!(character_count as u64, manifest["totalCharacters"]);
    assert!(chapters["回目001"].contains("话说天下大势"));
    assert!(chapters["回目120"].contains("后人凭吊空牢骚"));

    let mut types = BTreeMap::new();
    let mut counts = BTreeMap::new();
    for from in ["objects", "groups"] {
        let select = if from == "groups" {
            json!(["$id"])
        } else {
            json!(["$id", "$type"])
        };
        for row in pages(&mut client, json!({"from":from,"select":select})) {
            let id = row[0].as_str().unwrap().to_string();
            let ty = if from == "groups" {
                "关系"
            } else {
                row[1].as_str().unwrap()
            }
            .to_string();
            *counts.entry(ty.clone()).or_insert(0) += 1;
            assert!(types.insert(id, ty).is_none());
        }
    }
    assert_eq!(json!(counts), coverage["entityCounts"]);
    assert_eq!(types["许昌"], "地点");
    assert_eq!(types["许昌_会稽"], "人物");
    assert!(types.contains_key("马忠_吴") && types.contains_key("马忠_蜀"));
    for absent in ["马忠", "马云禄", "孙尚香", "童渊", "诸葛果", "曹冲"] {
        assert!(!types.contains_key(absent));
    }

    let mut enriched = 0;
    let mut indexed = 0;
    let people = pages(
        &mut client,
        json!({"from":"objects","type":"人物","select":["简介","全文姓名命中回目","索引匹配称呼"]}),
    );
    for row in people {
        if row[0].is_string() {
            enriched += 1;
        }
        let mentions = references(&row[1]);
        if !mentions.is_empty() {
            indexed += 1;
            let names = row[2].as_array().unwrap();
            for id in mentions {
                assert!(
                    names
                        .iter()
                        .any(|name| chapters[id].contains(name.as_str().unwrap()))
                );
            }
        }
    }
    assert_eq!(coverage["indexedPeople"], indexed);
    assert_eq!(coverage["enrichedPeople"], enriched);
    let mut narrative = BTreeSet::new();
    for ty in ["战役", "事件"] {
        for row in pages(
            &mut client,
            json!({"from":"objects","type":ty,"select":["回目","起因","经过","结果","影响","参与人物","参与阵营","地点"]}),
        ) {
            let refs = references(&row[0]);
            assert!(!refs.is_empty());
            narrative.extend(refs.into_iter().map(str::to_string));
            for i in 1..=4 {
                assert!(!row[i].as_str().unwrap().is_empty());
            }
            for (i, expected) in [(5, "人物"), (6, "阵营"), (7, "地点")] {
                for id in references(&row[i]) {
                    assert_eq!(types[id], expected);
                }
            }
        }
    }
    assert_eq!(narrative.len(), 120);
    let edges = client.tool(
        "cepheus_query",
        json!({"query":{"from":"relations","aggregate":{"op":"count"}}}),
    );
    assert_eq!(edges["count"], coverage["directedRelations"]);
    let targets = pages(
        &mut client,
        json!({"from":"relations","where":{"$source":"赤壁之战","语义类型":{"$contains":"参与人物"}},"select":["$target"]}),
    );
    assert!(targets.contains(&json!(["周瑜"])));
    let original = client.tool(
        "cepheus_get",
        json!({"targets":[{"id":"回目049"}],"select":["正文"],"requireFresh":true}),
    );
    assert_eq!(
        original["items"][0]["values"][0],
        chapters["回目049"].clone() + "\n"
    );
}
