use crate::codec::{decode_document, encode_document, invalid_input, output_format};
use crate::core::{ModelError, ModelResult};
use crate::init::{guide_text, io_error};
use crate::presentation::{PresentationIndex, PresentationService, ProjectHost, ViewUsageStore};
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};
use std::sync::LazyLock;

pub fn serve(host: &ProjectHost, default_format: &str) -> ModelResult<()> {
    let _watch = host.watch()?;
    eprintln!(
        "Cepheus MCP server: root={} project={}",
        host.root.display(),
        host.default_project
    );
    let mut output = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        let line = line.map_err(io_error)?;
        if line.trim().is_empty() {
            continue;
        }
        let response = match serde_json::from_str(&line) {
            Ok(request) => handle_request(host, default_format, request),
            Err(_) => Some(rpc_error(Value::Null, -32700, "Parse error")),
        };
        if let Some(response) = response {
            writeln!(output, "{response}").map_err(io_error)?;
            output.flush().map_err(io_error)?;
        }
    }
    Ok(())
}

fn handle_request(host: &ProjectHost, default_format: &str, request: Value) -> Option<Value> {
    let id = &request["id"];
    let method = request["method"].as_str();
    if request["jsonrpc"] != "2.0"
        || method.is_none()
        || !(id.is_null() || id.is_number() || id.is_string())
    {
        return Some(rpc_error(Value::Null, -32600, "Invalid Request"));
    }
    let id = request.get("id")?.clone();
    let result = match method.expect("validated method") {
        "initialize" => json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {"listChanged": false}},
            "serverInfo": {"name": "cepheus", "version": env!("CARGO_PKG_VERSION")},
        }),
        "ping" => json!({}),
        "tools/list" => json!({"tools": tools(default_format)}),
        "tools/call" => return Some(handle_tool(host, default_format, id, &request["params"])),
        method => {
            return Some(rpc_error(
                id,
                -32601,
                &format!("Method not found: {method}"),
            ));
        }
    };
    Some(rpc_result(id, result))
}

fn handle_tool(host: &ProjectHost, default_format: &str, id: Value, params: &Value) -> Value {
    if !params.is_object() {
        return rpc_error(id, -32602, "Invalid argument(s): Missing params.");
    }
    let Some(name) = params["name"].as_str() else {
        return rpc_error(
            id,
            -32602,
            "Invalid argument(s): Tool call requires name and arguments.",
        );
    };
    let mut arguments = if params["arguments"].is_null() {
        serde_json::Map::new()
    } else if let Some(arguments) = params["arguments"].as_object() {
        arguments.clone()
    } else {
        return rpc_error(
            id,
            -32602,
            "Invalid argument(s): Tool call requires name and arguments.",
        );
    };
    let requested_format = arguments.remove("format").unwrap_or_default();
    let format = if requested_format.is_null() {
        default_format
    } else {
        match output_format(&requested_format) {
            Ok(format) => format,
            Err(error) => return tool_result(id, default_format, Err(error)),
        }
    };
    if let Some(text) = arguments.remove("input") {
        let Some(text) = text.as_str().filter(|_| arguments.is_empty()) else {
            return tool_result(
                id,
                format,
                Err(invalid_input(
                    "Pass either input text or structured arguments.",
                )),
            );
        };
        arguments = match decode_document(text, "<input>") {
            Ok(Value::Object(arguments)) => arguments,
            Ok(_) => {
                return tool_result(
                    id,
                    format,
                    Err(invalid_input("Tool input needs a request mapping.")),
                );
            }
            Err(error) => return tool_result(id, format, Err(error)),
        };
    }
    let project = arguments.remove("project").unwrap_or_default();
    if !(project.is_null() || project.is_string()) {
        return rpc_error(id, -32602, "Invalid argument(s): Project must be a string.");
    }
    let input = Value::Object(arguments);
    let result = match name {
        "cepheus_presentations" => PresentationIndex::default().list_with_usage(
            host,
            project.as_str(),
            &ViewUsageStore::new(),
        ),
        "cepheus_scene" => {
            let Some(path) = input["presentation"].as_str() else {
                return rpc_error(
                    id,
                    -32602,
                    "Invalid argument(s): Presentation must be a string.",
                );
            };
            PresentationService::new(host.clone()).scene(
                path,
                project.as_str(),
                input["requireFresh"] == true,
            )
        }
        "cepheus_guide" => {
            let topic = if input["topic"].is_null() {
                "presentations"
            } else if let Some(topic) = input["topic"].as_str() {
                topic
            } else {
                return rpc_error(id, -32602, "Invalid argument(s): Topic must be a string.");
            };
            guide_text(topic)
                .map(|text| json!({"topic": topic, "text": text}))
                .ok_or_else(|| ModelError::new("UNKNOWN_GUIDE", "Unknown guide topic."))
        }
        "cepheus_status" | "cepheus_describe" | "cepheus_query" | "cepheus_get"
        | "cepheus_neighbors" | "cepheus_create" | "cepheus_update" => {
            let suffix = name.strip_prefix("cepheus_").expect("matching tool name");
            host.run(&format!("model_{suffix}"), input, project.as_str())
        }
        _ => Err(ModelError::new(
            "UNKNOWN_TOOL",
            format!("Unknown tool: {name}"),
        )),
    };
    tool_result(id, format, result)
}

fn rpc_error(id: Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

fn rpc_result(id: Value, result: Value) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "result": result})
}

fn tool_result(id: Value, format: &str, result: ModelResult<Value>) -> Value {
    let encoded = result.and_then(|value| encode_document(&value, format));
    let (text, is_error) = match encoded {
        Ok(text) => (text, false),
        Err(error) => match encode_document(&error.to_json(), format) {
            Ok(text) => (text, true),
            Err(error) => return rpc_error(id, -32602, &error.message),
        },
    };
    rpc_result(
        id,
        json!({
            "content": [{"type": "text", "text": text}],
            "isError": is_error,
        }),
    )
}

fn tools(default_format: &str) -> Vec<Value> {
    let mut tools = TOOL_DEFINITIONS.clone();
    for tool in &mut tools {
        let schema = &mut tool["inputSchema"];
        let required = schema
            .as_object_mut()
            .expect("tool has an input schema")
            .remove("required");
        if let Some(required) = required {
            schema["required"] = json!([]);
            schema["anyOf"] = json!([{"required": required}, {"required": ["input"]}]);
        }
        schema["properties"]["input"] = json!({
            "type": "string",
            "description": "Complete request as CEP or JSON text, detected automatically. Use instead of the other request fields."
        });
        schema["properties"]["format"] = json!({
            "type": "string",
            "enum": ["cep", "json"],
            "default": default_format,
            "description": "Text response format; defaults to CEP."
        });
    }
    tools
}

static TOOL_DEFINITIONS: LazyLock<Vec<Value>> = LazyLock::new(|| {
    serde_json::from_str(TOOL_DEFINITION_JSON).expect("valid static MCP tool definitions")
});

const TOOL_DEFINITION_JSON: &str = r##"
[
  {
    "name": "cepheus_create",
    "description": "Create one object in an existing category. A category cannot be invented; fields already observed on that category keep their value type, while new fields may be added. The declaration is appended to a discovered .cep source and a new revision is published.",
    "annotations": {
      "readOnlyHint": false,
      "destructiveHint": true,
      "idempotentHint": false,
      "openWorldHint": false
    },
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "type": {
          "type": "string",
          "description": "Existing object category, for example 人物."
        },
        "id": {
          "type": "string"
        },
        "set": {
          "type": "object",
          "description": "Initial properties. New fields are allowed; existing field types are enforced."
        },
        "source": {
          "type": "string",
          "description": "Optional discovered .cep source. Defaults to the file declaring most records of this category."
        },
        "preview": {
          "type": "boolean"
        },
        "atRevision": {
          "type": "integer",
          "minimum": 1
        }
      },
      "required": [
        "type",
        "id"
      ]
    }
  },
  {
    "name": "cepheus_update",
    "description": "Set/add or unset properties on one source definition, validate, and write its .cep file. Use preview to inspect the target and obtain expectedSourceHash before writing. References, conflicts and concurrent source edits are checked.",
    "annotations": {
      "readOnlyHint": false,
      "destructiveHint": true,
      "idempotentHint": false,
      "openWorldHint": false
    },
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "target": {
          "oneOf": [
            {
              "type": "string"
            },
            {
              "type": "object"
            }
          ]
        },
        "set": {
          "type": "object"
        },
        "unset": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "source": {
          "type": "string"
        },
        "declarationLine": {
          "type": "integer",
          "minimum": 1
        },
        "expectedSourceHash": {
          "type": "string"
        },
        "preview": {
          "type": "boolean"
        },
        "atRevision": {
          "type": "integer",
          "minimum": 1
        }
      },
      "required": [
        "target"
      ]
    }
  },
  {
    "name": "cepheus_status",
    "description": "Check compilation status, revision, counts, and diagnostics for a Cepheus project.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 200
        },
        "diagnosticCursor": {
          "type": "string"
        }
      }
    }
  },
  {
    "name": "cepheus_describe",
    "description": "List categories, observed properties, or field coverage statistics. Schema reports presence/coverage, numeric mean/median/range and typical values for planning views.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "section": {
          "type": "string",
          "enum": [
            "types",
            "properties",
            "schema"
          ]
        },
        "from": {
          "type": "string",
          "enum": [
            "objects",
            "relations",
            "groups"
          ]
        },
        "type": {
          "type": "string"
        },
        "where": {
          "type": "object"
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 200
        },
        "cursor": {
          "type": "string"
        },
        "atRevision": {
          "type": "integer",
          "minimum": 1
        },
        "requireFresh": {
          "type": "boolean",
          "description": "Reject a stale published model."
        }
      }
    }
  },
  {
    "name": "cepheus_query",
    "description": "Query Cepheus objects, directed relations, or groups with NoSQL-style filters. Results are bound to a model revision.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "query": {
          "type": "object"
        },
        "sources": {
          "type": "boolean"
        },
        "limit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 200
        },
        "cursor": {
          "type": "string"
        },
        "atRevision": {
          "type": "integer",
          "minimum": 1
        },
        "requireFresh": {
          "type": "boolean",
          "description": "Reject a stale published model."
        }
      },
      "required": [
        "query"
      ]
    }
  },
  {
    "name": "cepheus_get",
    "description": "Read specific objects or directed relations by target ID/source.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "targets": {
          "type": "array",
          "items": {
            "type": "object"
          }
        },
        "select": {
          "type": "array"
        },
        "sources": {
          "type": "boolean"
        },
        "atRevision": {
          "type": "integer",
          "minimum": 1
        },
        "requireFresh": {
          "type": "boolean",
          "description": "Reject a stale published model."
        }
      },
      "required": [
        "targets"
      ]
    }
  },
  {
    "name": "cepheus_neighbors",
    "description": "Explore directed relations and group memberships up to three hops. Groups are not expanded into pairwise edges.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "ids": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "direction": {
          "type": "string",
          "enum": [
            "in",
            "out",
            "both"
          ]
        },
        "includeGroups": {
          "type": "boolean"
        },
        "depth": {
          "type": "integer",
          "minimum": 1,
          "maximum": 3
        },
        "nodeLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 200
        },
        "edgeLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 500
        },
        "edgeWhere": {
          "type": "object"
        },
        "groupWhere": {
          "type": "object"
        },
        "groupLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 50
        },
        "membershipLimit": {
          "type": "integer",
          "minimum": 1,
          "maximum": 500
        },
        "atRevision": {
          "type": "integer",
          "minimum": 1
        },
        "requireFresh": {
          "type": "boolean",
          "description": "Reject a stale published model."
        }
      },
      "required": [
        "ids"
      ]
    }
  },
  {
    "name": "cepheus_presentations",
    "description": "List existing .cepv ViewModels in the project (with path, title, target view, purpose, audience, valid flag, and visitCount sorted by most frequently viewed). Call this before proposing or creating a ViewModel so you know what already exists.",
    "annotations": {
      "readOnlyHint": true,
      "destructiveHint": false,
      "idempotentHint": true,
      "openWorldHint": false
    },
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        }
      }
    }
  },
  {
    "name": "cepheus_scene",
    "description": "Evaluate a compact .cepv ViewModel (also supports JSON or advanced HTML) using one runtime model revision. Query and bind data without writing UI code.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "project": {
          "type": "string",
          "description": "Optional project path below the authorized root. Defaults to the server project."
        },
        "presentation": {
          "type": "string",
          "description": ".cepv ViewModel path (also accepts JSON or advanced HTML) relative to the selected project."
        },
        "requireFresh": {
          "type": "boolean",
          "description": "Reject a stale published model."
        }
      },
      "required": [
        "presentation"
      ]
    }
  },
  {
    "name": "cepheus_guide",
    "description": "Read Cepheus context: minimal model syntax, runtime queries, compact communication through a ViewModel, or reusable views. Read presentations before choosing a presentation and writing its ViewModel.",
    "inputSchema": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "topic": {
          "type": "string",
          "enum": [
            "model",
            "queries",
            "presentations",
            "views",
            "diagrams"
          ]
        }
      }
    }
  }
]
"##;
