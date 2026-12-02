use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

/// Exercise the same newline-delimited stdio transport as a real MCP client.
pub struct Mcp {
    process: Child,
    input: Option<ChildStdin>,
    output: BufReader<ChildStdout>,
    sequence: u64,
}

impl Mcp {
    pub fn start(root: &Path) -> Self {
        let mut process = Command::new(env!("CARGO_BIN_EXE_cepheus"))
            .args(["mcp", "--root"])
            .arg(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = process.stdin.take();
        let output = BufReader::new(process.stdout.take().unwrap());
        let mut client = Self {
            process,
            input,
            output,
            sequence: 0,
        };
        assert_eq!(
            client.call("initialize", json!({}))["serverInfo"]["version"],
            env!("CARGO_PKG_VERSION")
        );
        client
    }

    pub fn call(&mut self, method: &str, params: Value) -> Value {
        self.sequence += 1;
        let message = json!({"jsonrpc":"2.0","id":self.sequence,"method":method,"params":params});
        writeln!(self.input.as_mut().unwrap(), "{message}").unwrap();
        let mut line = String::new();
        assert!(
            self.output.read_line(&mut line).unwrap() > 0,
            "MCP closed stdout during {method}"
        );
        let response: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(response["id"], self.sequence);
        assert!(response["error"].is_null(), "{response}");
        response["result"].clone()
    }

    pub fn tool(&mut self, name: &str, mut args: Value) -> Value {
        args["format"] = json!("json");
        let result = self.call("tools/call", json!({"name":name,"arguments":args}));
        assert_eq!(result["isError"], false, "{name}: {result}");
        serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        self.input.take();
        if std::thread::panicking() {
            let _ = self.process.kill();
            let _ = self.process.wait();
        } else {
            assert!(self.process.wait().unwrap().success());
        }
    }
}
