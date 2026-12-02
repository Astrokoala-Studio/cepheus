use super::*;
use std::{
    fs, thread,
    time::{Duration, Instant},
};

#[test]
fn failed_overlay_retains_publication_then_revalidates_dependents() {
    let root = tempfile::tempdir().unwrap();
    let mut runtime = ModelRuntime::new(root.path());
    fs::write(
        root.path().join("one.cep"),
        "Thing Alpha\n  peer: @Beta\nThing Beta\n",
    )
    .unwrap();
    let before = runtime.refresh();
    assert_eq!(before["recordCount"], 2);
    assert_eq!(before["revision"], 1);
    fs::write(root.path().join("one.cep"), "Thing Alpha\n  peer: @Beta\n").unwrap();
    let stale = runtime.refresh();
    assert_eq!(stale["stale"], true);
    assert_eq!(stale["diagnostics"][0]["code"], "E_UNRESOLVED_REF");
    assert_eq!(stale["revision"], 1);
    assert_eq!(runtime.store.record("entity:Beta").unwrap()["id"], "Beta");
    let fresh = runtime.run(
        "model_get",
        json!({"targets":[{"id":"Alpha"}],"requireFresh":true}),
    );
    assert_eq!(fresh.unwrap_err().code, "MODEL_NOT_CURRENT");
    fs::write(root.path().join("two.cep"), "Thing Beta\n  score: 1\n").unwrap();
    let after = runtime.refresh();
    assert_eq!(after["revision"], 2);
    assert_eq!(after["stats"]["parsedFiles"], 1);
    assert_eq!(after["stale"], false);
}

#[test]
fn unicode_query_sorted_pages_and_schema() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join("facts.cep"),"Thing Café\n  score: 2\n  tags: [one, two]\nThing Zed\n  score: 3\n  tags: []\nThing NoScore\n  tags: [one, one]\n").unwrap();
    let mut runtime = ModelRuntime::new(root.path());
    let result = runtime
        .run(
            "model_get",
            json!({"targets":[{"id":"Cafe\u{301}"}],"select":["$id","score"]}),
        )
        .unwrap();
    assert_eq!(result["items"][0]["values"], json!(["Café", 2]));
    let q = json!({"from":"objects","select":["$id","score"],"sort":{"score":1}});
    let first = runtime
        .run("model_query", json!({"query":q,"limit":1}))
        .unwrap();
    assert_eq!(first["rows"], json!([["Café", 2]]));
    let second = runtime
        .run(
            "model_query",
            json!({"query":q,"limit":2,"cursor":first["nextCursor"]}),
        )
        .unwrap();
    assert_eq!(
        second["rows"],
        json!([["Zed",3],["NoScore",{"$missing":true}]])
    );
    let result = runtime
        .run("model_describe", json!({"section":"schema","type":"Thing"}))
        .unwrap();
    assert_eq!(result["totalRecords"], 3);
    assert_eq!(result["items"][0]["numeric"]["mean"], 2.5);
    assert_eq!(result["items"][1]["typicalValues"]["values"][0]["count"], 2);
}

#[test]
fn changes_keep_bom_crlf_and_utf16_ranges_and_create_uses_schema() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("facts.cep");
    let original = "\u{feff}Thing Alpha\r\n  name: \"📚\"\r\n  details:\r\n    # preserve this\r\n    score: 1\r\nThing Beta\r\n";
    fs::write(&source, original).unwrap();
    let mut runtime = ModelRuntime::new(root.path());
    let request = json!({"target":"Alpha","set":{"details":{"$map":{"score":2}},"name":"更新"},"preview":true});
    let preview = runtime.run("model_update", request.clone()).unwrap();
    assert_eq!(fs::read_to_string(&source).unwrap(), original);
    let mut commit = request;
    commit["preview"] = json!(false);
    commit["expectedSourceHash"] = preview["sourceHash"].clone();
    assert_eq!(
        runtime.run("model_update", commit).unwrap()["sourceHash"],
        preview["nextSourceHash"]
    );
    let after = fs::read_to_string(&source).unwrap();
    assert!(after.starts_with('\u{feff}'));
    assert!(after.contains("# preserve this\r\n"));
    assert!(!after.replace("\r\n", "").contains('\n'));
    let rejected = runtime
        .run(
            "model_create",
            json!({"type":"Thing","id":"Gamma","set":{"name":7}}),
        )
        .unwrap_err();
    assert_eq!(rejected.code, "FIELD_TYPE_MISMATCH");
    let created = runtime
        .run(
            "model_create",
            json!({"type":"Thing","id":"Gamma","set":{"name":"γ"}}),
        )
        .unwrap();
    assert!(
        fs::read_to_string(&source)
            .unwrap()
            .contains("Thing Gamma\r\n")
    );
    assert_eq!(created["stale"], false);
}

#[test]
fn ignore_policies_apply_to_model_and_other_source_discovery() {
    let root = tempfile::tempdir().unwrap();
    for path in ["cepheus/sub", "cepheus/ignored", "cepheus/target"] {
        fs::create_dir_all(root.path().join(path)).unwrap();
    }
    fs::write(
        root.path().join(".cepignore"),
        "ignored/\n**/private?.cep\n*.cepv\n!cepheus/sub/active.cepv\n",
    )
    .unwrap();
    for path in [
        "outside.cep",
        "cepheus/ignored/bad.cep",
        "cepheus/sub/privatea.cep",
        "cepheus/target/fake.cep",
        "cepheus/sub/active.cep",
        "cepheus/sub/active.cepv",
        "cepheus/sub/inactive.cepv",
    ] {
        fs::write(root.path().join(path), "Thing A").unwrap();
    }
    assert_eq!(
        discover_files(root.path(), ".cep").unwrap(),
        vec![root.path().join("cepheus/sub/active.cep")]
    );
    assert_eq!(
        discover_files(root.path(), "cepv").unwrap(),
        vec![root.path().join("cepheus/sub/active.cepv")]
    );
}

#[test]
fn native_watches_debounce_and_skip_ignored_sources() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join(".cepignore"), "*.draft.cep\n").unwrap();
    let mut runtime = ModelRuntime::new(root.path());
    runtime.start_watching().unwrap();
    assert_eq!(runtime.watch_status()["directories"], 1);
    let count = runtime.watch_status()["backgroundRefreshes"].clone();
    fs::write(root.path().join("bad.draft.cep"), "invalid draft text here").unwrap();
    for _ in 0..12 {
        thread::sleep(Duration::from_millis(20));
        runtime.poll_watcher();
    }
    assert_eq!(runtime.watch_status()["backgroundRefreshes"], count);
    for counter in 0..5 {
        fs::write(
            root.path().join("facts.cep"),
            format!("Thing Alpha\n  value: {counter}\n"),
        )
        .unwrap();
    }
    let deadline = Instant::now() + Duration::from_secs(3);
    while runtime.store.record("entity:Alpha").is_none() && Instant::now() < deadline {
        runtime.poll_watcher();
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(
        runtime.store.record("entity:Alpha").unwrap()["props"]["value"],
        4
    );
    assert_eq!(runtime.watch_status()["lastTrigger"], "fileEvent");
    assert_eq!(runtime.store.revision, 2);
}

#[test]
fn bounded_discovery_includes_uppercase_extensions_and_reports_partial_results() {
    let root = tempfile::tempdir().unwrap();
    fs::write(root.path().join("Alpha.CEPV"), "").unwrap();
    fs::write(root.path().join("Beta.cepv"), "").unwrap();
    fs::write(root.path().join("Ignored.CEPV"), "").unwrap();
    fs::write(root.path().join(".cepignore"), "/Ignored.CEPV").unwrap();
    assert_eq!(
        discover_files(root.path(), "cepv").unwrap(),
        vec![root.path().join("Beta.cepv")]
    );
    let (files, partial) =
        discover_bounded(root.path(), ".cepv", true, 2, Duration::from_secs(3)).unwrap();
    assert_eq!(
        files,
        vec![
            root.path().join("Alpha.CEPV"),
            root.path().join("Beta.cepv")
        ]
    );
    assert!(!partial);
    let (files, partial) =
        discover_bounded(root.path(), ".cepv", true, 1, Duration::from_secs(3)).unwrap();
    assert_eq!(files.len(), 1);
    assert!(partial);
}

#[cfg(unix)]
#[test]
fn watching_accepts_native_events_from_a_canonicalized_root_alias() {
    let temp = tempfile::tempdir().unwrap();
    let physical = temp.path().join("physical");
    let alias = temp.path().join("alias");
    fs::create_dir(&physical).unwrap();
    std::os::unix::fs::symlink(&physical, &alias).unwrap();
    let mut runtime = ModelRuntime::new(&alias);
    runtime.start_watching().unwrap();
    fs::write(physical.join("facts.cep"), "Thing Alpha\n").unwrap();
    let deadline = Instant::now() + Duration::from_secs(3);
    while runtime.store.record("entity:Alpha").is_none() && Instant::now() < deadline {
        runtime.poll_watcher();
        thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(runtime.watch_status()["lastTrigger"], "fileEvent");
    assert_eq!(runtime.store.record("entity:Alpha").unwrap()["id"], "Alpha");
}
