use super::document::PresentationIndex;
use super::*;
use base64::{
    Engine,
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
};
use percent_encoding::percent_decode_str;
use std::{
    collections::HashMap,
    env, fs,
    io::Read,
    net::TcpListener,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

pub struct PresentationServer {
    server: Server,
    app: Arc<Application>,
    url: String,
    shutdown: ServerShutdown,
    _watch: WatchLease,
}

#[derive(Clone, Default)]
pub struct ServerShutdown(Arc<AtomicBool>);

impl ServerShutdown {
    pub fn close(&self) {
        self.0.store(true, Ordering::Release);
    }

    fn closed(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

struct Application {
    host: ProjectHost,
    presentation: Option<String>,
    scenes: PresentationService,
    presentations: PresentationIndex,
    info_cards: InfoCardService,
}

impl PresentationServer {
    pub fn bind(
        host: ProjectHost,
        address: &str,
        port: u16,
        presentation: Option<String>,
    ) -> ModelResult<Self> {
        if let Some(path) = &presentation {
            PresentationDocument::load(&host.project_directory(None)?, path)?;
        }
        let listener = TcpListener::bind((address, port))
            .map_err(|failure| error("SERVER_ERROR", failure.to_string()))?;
        let port = listener
            .local_addr()
            .map_err(|failure| error("SERVER_ERROR", failure.to_string()))?
            .port();
        let server = Server::from_listener(listener, None)
            .map_err(|failure| error("SERVER_ERROR", failure.to_string()))?;
        let watch = host.watch()?;
        let authority = if address.contains(':') {
            format!("[{address}]")
        } else {
            address.to_owned()
        };
        let app = Arc::new(Application {
            info_cards: InfoCardService::new(host.clone()),
            scenes: PresentationService::new(host.clone()),
            host,
            presentation,
            presentations: PresentationIndex::default(),
        });
        Ok(Self {
            server,
            app,
            url: format!("http://{authority}:{port}/"),
            shutdown: ServerShutdown::default(),
            _watch: watch,
        })
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    pub fn shutdown_handle(&self) -> ServerShutdown {
        self.shutdown.clone()
    }

    pub fn serve(self) -> ModelResult<()> {
        let server = Arc::new(self.server);
        // Bound the number of simultaneous requests, including external lookups.
        let workers = (0..8)
            .map(|_| {
                let server = Arc::clone(&server);
                let app = Arc::clone(&self.app);
                let shutdown = self.shutdown.clone();
                std::thread::spawn(move || {
                    while !shutdown.closed() {
                        let mut request = match server.recv_timeout(Duration::from_millis(100)) {
                            Ok(Some(request)) => request,
                            Ok(None) => continue,
                            Err(_) => break,
                        };
                        let response = app
                            .handle(&mut request)
                            .unwrap_or_else(|failure| model_failure(&failure));
                        let _ = request.respond(response);
                    }
                })
            })
            .collect::<Vec<_>>();
        for worker in workers {
            worker
                .join()
                .map_err(|_| error("SERVER_ERROR", "An HTTP worker stopped."))?;
        }
        Ok(())
    }
}

type HttpResponse = tiny_http::ResponseBox;

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid response header")
}

fn response(status: u16, value: Value) -> HttpResponse {
    Response::from_data(serde_json::to_vec(&value).expect("JSON response"))
        .with_status_code(StatusCode(status))
        .with_header(header("Content-Type", "application/json; charset=utf-8"))
        .with_header(header("Cache-Control", "no-store"))
        .boxed()
}

fn success(mut data: Value) -> HttpResponse {
    data["ok"] = json!(true);
    response(200, data)
}

fn rejected(status: u16, message: &str) -> HttpResponse {
    response(status, json!({"ok":false,"error":message}))
}

fn model_failure(failure: &ModelError) -> HttpResponse {
    let status = match failure.code.as_str() {
        "ASSET_NOT_FOUND" | "PROJECT_NOT_FOUND" | "RECORD_NOT_FOUND" => 404,
        "PRESENTATION_CHANGED" | "SOURCE_CHANGED" | "REVISION_CHANGED" => 409,
        "SERVER_ERROR" => 500,
        _ => 400,
    };
    response(status, json!({"ok":false,"error":failure.to_json()}))
}

fn read_json(source: &str) -> ModelResult<Value> {
    serde_json::from_str(source).map_err(|_| error("INVALID_JSON", "Invalid JSON or URL encoding."))
}

fn decode(component: &str) -> ModelResult<String> {
    let bytes = component.as_bytes();
    for (index, byte) in bytes.iter().enumerate() {
        if *byte == b'%'
            && !bytes
                .get(index + 1..index + 3)
                .is_some_and(|pair| pair.iter().all(u8::is_ascii_hexdigit))
        {
            return Err(error("INVALID_JSON", "Invalid JSON or URL encoding."));
        }
    }
    percent_decode_str(component)
        .decode_utf8()
        .map(|text| text.into_owned())
        .map_err(|_| error("INVALID_JSON", "Invalid JSON or URL encoding."))
}

fn parameters(query: &str) -> ModelResult<HashMap<String, String>> {
    let mut result = HashMap::new();
    for pair in query.split('&').filter(|pair| !pair.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        result.insert(
            decode(&key.replace('+', " "))?,
            decode(&value.replace('+', " "))?,
        );
    }
    Ok(result)
}

fn read_body(request: &mut Request) -> ModelResult<Option<String>> {
    let mut bytes = Vec::new();
    request
        .as_reader()
        .take(65_537)
        .read_to_end(&mut bytes)
        .map_err(|_| error("INVALID_JSON", "Invalid JSON or URL encoding."))?;
    if bytes.len() > 65_536 {
        return Ok(None);
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|_| error("INVALID_JSON", "Invalid JSON or URL encoding."))
}

impl Application {
    fn handle(&self, request: &mut Request) -> ModelResult<HttpResponse> {
        let path = request
            .url()
            .split_once('?')
            .map_or(request.url(), |(path, _)| path)
            .to_owned();
        if path.starts_with("/api/") {
            return self.api(request, &path);
        }
        if !matches!(request.method(), Method::Get | Method::Head) {
            return Ok(rejected(405, "Use GET."));
        }
        let head = request.method() == &Method::Head;
        if path == "/" {
            if let Some(presentation) = &self.presentation {
                return Ok(Response::from_data(Vec::new())
                    .with_status_code(StatusCode(302))
                    .with_header(header(
                        "Location",
                        &presentation_url(&self.host.default_project, presentation),
                    ))
                    .boxed());
            }
        }
        if let Some(path) = path.strip_prefix("/p/") {
            let (encoded, relative) = path
                .split_once('/')
                .ok_or_else(|| error("ASSET_SCOPE", "Missing project asset path."))?;
            let project = URL_SAFE_NO_PAD
                .decode(encoded)
                .or_else(|_| URL_SAFE.decode(encoded))
                .ok()
                .and_then(|bytes| String::from_utf8(bytes).ok())
                .ok_or_else(|| error("INVALID_JSON", "Invalid JSON or URL encoding."))?;
            let relative = relative
                .split('/')
                .map(decode)
                .collect::<ModelResult<Vec<_>>>()?
                .join("/");
            let file = project_file(&self.host.project_directory(Some(&project))?, &relative)?;
            let file = file.to_string_lossy();
            let extension = extension(&file);
            if ![
                "html", "js", "css", "json", "cepv", "svg", "png", "jpg", "jpeg", "webp", "gif",
                "woff2", "mp4", "webm", "mp3",
            ]
            .contains(&extension.as_str())
            {
                return Err(error(
                    "ASSET_SCOPE",
                    "This file type is not a presentation asset.",
                ));
            }
            let opened = fs::File::open(file.as_ref())
                .map_err(|_| error("ASSET_NOT_FOUND", "Project asset does not exist."))?;
            return Ok(asset(Response::from_file(opened), &file));
        }
        let relative = if path == "/" {
            "browser.html"
        } else {
            path.strip_prefix("/cepheus/")
                .unwrap_or_else(|| path.strip_prefix('/').unwrap_or(&path))
        };
        let relative = decode(relative)?;
        let configured = env::var_os("CEPHEUS_WEB_DIR").or_else(|| env::var_os("CEPHES_WEB_DIR"));
        if let Some(configured) = configured {
            let opened = project_file(Path::new(&configured), &relative)
                .ok()
                .and_then(|file| fs::File::open(file).ok());
            return Ok(opened.map_or_else(
                || rejected(404, "Not found."),
                |file| asset(Response::from_file(file), &relative),
            ));
        }
        match crate::assets::get(&format!("web/{relative}")) {
            Some(bytes) => Ok(asset(
                Response::from_data(if head { &[][..] } else { bytes }),
                &relative,
            )),
            None => Ok(rejected(404, "Not found.")),
        }
    }

    fn api(&self, request: &mut Request, path: &str) -> ModelResult<HttpResponse> {
        let write = matches!(path, "/api/layout" | "/api/update" | "/api/create");
        let post = write || path == "/api/query";
        if request.method() != if post { &Method::Post } else { &Method::Get } {
            return Ok(rejected(405, if post { "Use POST." } else { "Use GET." }));
        }
        let query = parameters(request.url().split_once('?').map_or("", |(_, query)| query))?;
        let param = |key: &str| query.get(key).map(String::as_str);
        let project = param("project");
        if write {
            return self.write(request, path, project);
        }
        let data = match path {
            "/api/health" => json!({"service":"cepheus","version":env!("CARGO_PKG_VERSION")}),
            "/api/status" => {
                json!({"project":self.host.project_name(project)?,"status":self.host.status(project)?})
            }
            "/api/browser" => json!({"result":super::browser::read(&self.host,&query)?}),
            "/api/schema" => {
                let mut body = json!({"section":param("section").unwrap_or("schema"),"from":"objects","limit":200});
                if let Some(type_name) = param("type") {
                    body["type"] = json!(type_name);
                }
                json!({"project":self.host.project_name(project)?,"result":self.host.run("model_describe",body,project)?})
            }
            "/api/graph" => self.graph(project)?,
            "/api/presentations" => self.presentations.list(&self.host, project)?,
            "/api/scene" => {
                let path = param("presentation")
                    .ok_or_else(|| error("INVALID_PRESENTATION", "Missing presentation path."))?;
                json!({"scene":self.scenes.scene(path,project,param("requireFresh") == Some("true"))?})
            }
            "/api/info" | "/api/location" => {
                let id =
                    param("id").ok_or_else(|| error("INVALID_QUERY", "Missing reference ID."))?;
                let scene = if path == "/api/info" {
                    self.info_cards.scene(id, project, param("locale"))?
                } else {
                    self.info_cards
                        .location_scene(id, project, param("locale"))?
                };
                json!({"scene":scene})
            }
            "/api/query" => {
                let Some(source) = read_body(request)? else {
                    return Ok(rejected(413, "Query body exceeds 64 KiB."));
                };
                let body = read_json(&source)?;
                let map = body
                    .as_object()
                    .ok_or_else(|| error("INVALID_QUERY", "Expected a JSON object."))?;
                let result = if body["query"].is_object() {
                    if map
                        .keys()
                        .any(|key| !["query", "limit", "cursor", "sources"].contains(&key.as_str()))
                    {
                        return Err(error(
                            "INVALID_QUERY",
                            "A paged query request accepts query, limit, cursor and sources.",
                        ));
                    }
                    self.host.run("model_query", body, project)?
                } else {
                    self.host.query(body, project, 200)?
                };
                json!({"result":result})
            }
            _ => return Ok(rejected(404, "Unknown API route.")),
        };
        Ok(success(data))
    }

    fn write(
        &self,
        request: &mut Request,
        path: &str,
        project: Option<&str>,
    ) -> ModelResult<HttpResponse> {
        let operation = path.trim_start_matches("/api/");
        let get_header = |name: &'static str| {
            request
                .headers()
                .iter()
                .find(|header| header.field.equiv(name))
                .map(|header| header.value.as_str())
        };
        let origin = get_header("origin");
        let authority = get_header("host").unwrap_or_default();
        if get_header("sec-fetch-site") == Some("cross-site")
            || origin.is_some_and(|origin| origin != format!("http://{authority}"))
        {
            return Ok(response(
                403,
                json!({"ok":false,"error":{"code":format!("{}_ORIGIN",operation.to_uppercase()),
                "message":"Save changes from this presentation server."}}),
            ));
        }
        let mime = get_header("content-type")
            .unwrap_or_default()
            .split(';')
            .next()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let layout = operation == "layout";
        if mime != "application/json"
            && (layout || !["text/plain", "text/cep"].contains(&mime.as_str()))
        {
            return Ok(rejected(415, "Use application/json."));
        }
        let Some(source) = read_body(request)? else {
            return Ok(rejected(413, "Save request exceeds 64 KiB."));
        };
        let mut body = if layout {
            read_json(&source)?
        } else {
            crate::codec::decode_document(&source, "")?
        };
        let map = body.as_object_mut().ok_or_else(|| {
            error(
                &format!("INVALID_{}", operation.to_uppercase()),
                if layout {
                    "Expected a layout object."
                } else {
                    "Expected a change object."
                },
            )
        })?;
        if !layout
            && map
                .shift_remove("project")
                .is_some_and(|value| value != project.unwrap_or(&self.host.default_project))
        {
            return Err(error(
                "PROJECT_SCOPE",
                "Change project must match the selected project.",
            ));
        }
        let result = if layout {
            save_presentation_layout(&self.host.project_directory(project)?, &body)?
        } else {
            self.host
                .run(&format!("model_{operation}"), body, project)?
        };
        Ok(success(json!({"result":result})))
    }

    fn graph(&self, project: Option<&str>) -> ModelResult<Value> {
        let name = self.host.project_name(project)?;
        self.host.with_runtime(project, |runtime| {
            runtime.run("model_status",json!({}))?;
            let records = |from: &str, select: [&str;2]| crate::core::ModelQuery::new(&runtime.store).run("model_query",json!({"query":{"from":from,"select":select},"limit":200}));
            let objects = records("objects",["$id","$type"])?;
            let relations = records("relations",["$source","$target"])?;
            let groups = records("groups",["$id","$members"])?;
            let mut result = pick(&objects,&["session","revision","stale"]);
            merge(&mut result,json!({
                "project":name,"projectPath":project.unwrap_or(&self.host.default_project),
                "truncated":([&objects,&relations,&groups].iter().any(|result| result["truncated"] == true)),
                "nodes":values(&objects["rows"]).iter().map(|row|json!({"id":row[0],"type":row[1]})).collect::<Vec<_>>(),
                "edges":values(&relations["rows"]).iter().map(|row|json!({"source":row[0],"target":row[1]})).collect::<Vec<_>>(),
                "groups":values(&groups["rows"]).iter().map(|row|json!({"id":row[0],"members":row[1]})).collect::<Vec<_>>(),
            }));
            Ok(result)
        })
    }
}

fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}

fn asset(data: Response<impl Read + Send + 'static>, path: &str) -> HttpResponse {
    let mime = match extension(path).as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "txt" | "cepv" => "text/plain; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "woff2" => "font/woff2",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    };
    data.with_header(header("Content-Type", mime))
        .with_header(header("X-Content-Type-Options", "nosniff"))
        .with_header(header("Cache-Control", "no-cache"))
        .boxed()
}
