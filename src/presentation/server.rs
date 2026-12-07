use super::document::PresentationIndex;
use super::*;
use base64::{
    Engine,
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
};
use http_body_util::{BodyExt, Full, combinators::UnsyncBoxBody};
use hyper::{
    Method, Request, Response,
    body::{Body, Bytes, Frame, Incoming, SizeHint},
    header::{HeaderMap, HeaderValue},
    http::request::Parts,
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::{TokioIo, TokioTimer};
use percent_encoding::percent_decode_str;
use std::{
    collections::HashMap,
    convert::Infallible,
    env, fs, io,
    net::{IpAddr, TcpListener, UdpSocket},
    path::Path,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, ReadBuf},
    sync::{Semaphore, mpsc, oneshot, watch},
    task::JoinSet,
};

type LanCommand = (bool, oneshot::Sender<ModelResult<Value>>);

struct LanController {
    enabled: AtomicBool,
    port: u16,
    local_address: String,
    commands: mpsc::UnboundedSender<LanCommand>,
}

impl LanController {
    fn status(&self) -> Value {
        lan_status(
            self.enabled.load(Ordering::Relaxed),
            &self.local_address,
            self.port,
        )
    }

    fn set_enabled(&self, enable: bool) -> ModelResult<Value> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.commands
            .send((enable, reply_tx))
            .map_err(|_| error("SERVER_ERROR", "LAN controller is unavailable."))?;
        reply_rx
            .blocking_recv()
            .map_err(|_| error("SERVER_ERROR", "LAN switch did not complete."))?
    }
}

fn is_loopback_address(address: &str) -> bool {
    let trimmed = address.trim().trim_matches(|c| c == '[' || c == ']');
    trimmed.eq_ignore_ascii_case("localhost")
        || trimmed
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

fn detect_lan_ip() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket
        .connect("192.0.2.1:80")
        .or_else(|_| socket.connect("8.8.8.8:80"))
        .ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => Some(ip.to_string()),
        _ => None,
    }
}

fn lan_status(enabled: bool, local_address: &str, port: u16) -> Value {
    let local_authority = if local_address.contains(':') {
        format!("[{local_address}]")
    } else {
        local_address.to_owned()
    };
    let lan_url = if enabled {
        detect_lan_ip().map(|ip| format!("http://{ip}:{port}/"))
    } else {
        None
    };
    json!({
        "enabled": enabled,
        "port": port,
        "localUrl": format!("http://{local_authority}:{port}/"),
        "lanUrl": lan_url,
    })
}

pub struct PresentationServer {
    listener: TcpListener,
    app: Arc<Application>,
    url: String,
    port: u16,
    local_address: String,
    lan_rx: mpsc::UnboundedReceiver<LanCommand>,
    shutdown: ServerShutdown,
    _watch: WatchLease,
}

#[derive(Clone)]
pub struct ServerShutdown(watch::Sender<bool>);

impl ServerShutdown {
    pub fn close(&self) {
        self.0.send_replace(true);
    }
}

struct Application {
    host: ProjectHost,
    presentation: Option<String>,
    scenes: PresentationService,
    presentations: PresentationIndex,
    info_cards: InfoCardService,
    usage: ViewUsageStore,
    lan: LanController,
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
        listener.set_nonblocking(true).map_err(server_io)?;
        let watch = host.watch()?;
        let authority = if address.contains(':') {
            format!("[{address}]")
        } else {
            address.to_owned()
        };
        let initial_lan = !is_loopback_address(address);
        let local_address = if initial_lan {
            "127.0.0.1".to_owned()
        } else {
            address.to_owned()
        };
        let (lan_tx, lan_rx) = mpsc::unbounded_channel();
        let app = Arc::new(Application {
            info_cards: InfoCardService::new(host.clone()),
            scenes: PresentationService::new(host.clone()),
            host,
            presentation,
            presentations: PresentationIndex::default(),
            usage: ViewUsageStore::new(),
            lan: LanController {
                enabled: AtomicBool::new(initial_lan),
                port,
                local_address: local_address.clone(),
                commands: lan_tx,
            },
        });
        Ok(Self {
            listener,
            app,
            url: format!("http://{authority}:{port}/"),
            port,
            local_address,
            lan_rx,
            shutdown: ServerShutdown(watch::channel(false).0),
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
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .map_err(server_io)?;
        runtime.block_on(async {
            let mut listener = Some(tokio::net::TcpListener::from_std(self.listener).map_err(server_io)?);
            let mut lan_rx = self.lan_rx;
            let mut shutdown = self.shutdown.0.subscribe();
            let workers = Arc::new(Semaphore::new(8));
            let mut connections = JoinSet::new();
            while !*shutdown.borrow() {
                tokio::select! {
                    biased;
                    _ = shutdown.changed() => break,
                    Some((enable, reply)) = lan_rx.recv() => {
                        let current = self.app.lan.enabled.load(Ordering::Relaxed);
                        let outcome = if enable == current {
                            Ok(lan_status(current, &self.local_address, self.port))
                        } else {
                            let target = if enable { "0.0.0.0" } else { self.local_address.as_str() };
                            let previous = if current { "0.0.0.0" } else { self.local_address.as_str() };
                            drop(listener.take());
                            match bind_tokio_listener(target, self.port) {
                                Ok(next) => {
                                    listener = Some(next);
                                    self.app.lan.enabled.store(enable, Ordering::Relaxed);
                                    Ok(lan_status(enable, &self.local_address, self.port))
                                }
                                Err(failure) => {
                                    if let Ok(restored) = bind_tokio_listener(previous, self.port) {
                                        listener = Some(restored);
                                    }
                                    Err(failure)
                                }
                            }
                        };
                        let _ = reply.send(outcome);
                    },
                    Some(_) = connections.join_next(), if !connections.is_empty() => {},
                    accepted = async {
                        listener.as_ref().expect("active listener").accept().await
                    }, if listener.is_some() && connections.len() < 128 => {
                        let (socket,_) = accepted.map_err(server_io)?;
                        let application = Arc::clone(&self.app);
                        let workers = Arc::clone(&workers);
                        connections.spawn(async move {
                            let service = service_fn(move |request| {
                                dispatch(Arc::clone(&application), Arc::clone(&workers), request)
                            });
                            let _ = http1::Builder::new()
                                .timer(TokioTimer::new())
                                .header_read_timeout(Duration::from_secs(15))
                                .serve_connection(TokioIo::new(socket),service).await;
                        });
                    },
                }
            }
            connections.shutdown().await;
            Ok(())
        })
    }
}

fn server_io(failure: io::Error) -> ModelError {
    error("SERVER_ERROR", failure.to_string())
}

fn bind_tokio_listener(address: &str, port: u16) -> ModelResult<tokio::net::TcpListener> {
    let listener = TcpListener::bind((address, port)).map_err(server_io)?;
    listener.set_nonblocking(true).map_err(server_io)?;
    tokio::net::TcpListener::from_std(listener).map_err(server_io)
}

type ResponseBody = UnsyncBoxBody<Bytes, io::Error>;
type HttpResponse = Response<ResponseBody>;

fn full(content: impl Into<Bytes>) -> ResponseBody {
    Full::new(content.into())
        .map_err(|never| match never {})
        .boxed_unsync()
}

fn response(status: u16, value: Value) -> HttpResponse {
    Response::builder()
        .status(status)
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Cache-Control", "no-store")
        .body(full(serde_json::to_vec(&value).expect("JSON response")))
        .expect("valid JSON response")
}

async fn dispatch(
    app: Arc<Application>,
    workers: Arc<Semaphore>,
    request: Request<Incoming>,
) -> Result<HttpResponse, Infallible> {
    let (parts, body) = request.into_parts();
    let path = parts.uri.path();
    let method = parts.method.clone();
    let runtime_shell =
        matches!(path, "/present.html" | "/cepheus/present.html") || path.ends_with("/cepv");
    let mut result = if method == Method::POST
        && matches!(
            path,
            "/api/query" | "/api/layout" | "/api/update" | "/api/create" | "/api/visit" | "/api/lan"
        ) {
        match write_rejection(path, &parts.headers) {
            Some(rejection) => close(rejection),
            None => {
                let saving = path != "/api/query";
                match tokio::time::timeout(Duration::from_secs(15), read_body(body)).await {
                    Ok(Ok(Some(source))) => dispatch_work(app, workers, parts, source).await,
                    Ok(Ok(None)) => close(rejected(
                        413,
                        if saving {
                            "Save request exceeds 64 KiB."
                        } else {
                            "Query body exceeds 64 KiB."
                        },
                    )),
                    Ok(Err(failure)) => close(model_failure(&failure)),
                    Err(_) => close(rejected(408, "Request body timed out.")),
                }
            }
        }
    } else {
        let has_body = !body.is_end_stream();
        let result = dispatch_work(app, workers, parts, String::new()).await;
        if has_body { close(result) } else { result }
    };
    let headers = result.headers_mut();
    headers.insert(
        "X-Content-Type-Options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        "X-XSS-Protection",
        HeaderValue::from_static("1; mode=block"),
    );
    if !runtime_shell || !result.status().is_success() {
        result
            .headers_mut()
            .insert("X-Frame-Options", HeaderValue::from_static("SAMEORIGIN"));
    }
    Ok(result)
}

fn close(mut response: HttpResponse) -> HttpResponse {
    response
        .headers_mut()
        .insert("Connection", HeaderValue::from_static("close"));
    response
}

async fn dispatch_work(
    app: Arc<Application>,
    workers: Arc<Semaphore>,
    request: Parts,
    body: String,
) -> HttpResponse {
    let permit = workers
        .acquire_owned()
        .await
        .expect("open request semaphore");
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        app.handle(&request, &body)
            .unwrap_or_else(|failure| model_failure(&failure))
    })
    .await
    .unwrap_or_else(|_| model_failure(&error("SERVER_ERROR", "Request failed.")))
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

async fn read_body(mut body: Incoming) -> ModelResult<Option<String>> {
    const MAX_BYTES: usize = 65_536;
    let invalid = || error("INVALID_JSON", "Invalid JSON or URL encoding.");
    if body.size_hint().lower() > MAX_BYTES as u64 {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|_| invalid())?;
        if let Ok(data) = frame.into_data() {
            if data.len() > MAX_BYTES - bytes.len() {
                return Ok(None);
            }
            bytes.extend_from_slice(&data);
        }
    }
    String::from_utf8(bytes).map(Some).map_err(|_| invalid())
}

fn write_rejection(path: &str, headers: &HeaderMap) -> Option<HttpResponse> {
    if path == "/api/query" {
        return None;
    }
    let operation = path.trim_start_matches("/api/");
    let get_header = |name| headers.get(name).and_then(|header| header.to_str().ok());
    let origin = get_header("origin");
    let authority = get_header("host").unwrap_or_default();
    if headers
        .get_all("sec-fetch-site")
        .iter()
        .any(|value| value == "cross-site")
        || headers.get_all("origin").iter().count() != usize::from(origin.is_some())
        || origin.is_some_and(|origin| origin != format!("http://{authority}"))
    {
        return Some(response(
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
    if mime != "application/json"
        && (matches!(operation, "layout" | "visit" | "lan")
            || !["text/plain", "text/cep"].contains(&mime.as_str()))
    {
        return Some(rejected(415, "Use application/json."));
    }
    None
}

impl Application {
    fn handle(&self, request: &Parts, body: &str) -> ModelResult<HttpResponse> {
        let path = request.uri.path();
        if path.starts_with("/api/") {
            return self.api(request, body, path);
        }
        if !matches!(request.method, Method::GET | Method::HEAD) {
            return Ok(rejected(405, "Use GET."));
        }
        let head = request.method == Method::HEAD;
        if path == "/" {
            if let Some(presentation) = &self.presentation {
                return Ok(Response::builder()
                    .status(302)
                    .header(
                        "Location",
                        presentation_url(&self.host.default_project, presentation),
                    )
                    .body(full(Bytes::new()))
                    .expect("valid redirect"));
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
            if extension == "html"
                && request
                    .headers
                    .get("sec-fetch-dest")
                    .and_then(|value| value.to_str().ok())
                    != Some("iframe")
            {
                if let Ok(bytes) = bounded_read(Path::new(file.as_ref()), 4 * 1024 * 1024) {
                    if let Ok(text) = String::from_utf8(bytes) {
                        let injected = inject_nav_script(text);
                        let length = injected.len() as u64;
                        return Ok(asset(
                            if head {
                                full(Bytes::new())
                            } else {
                                full(Bytes::from(injected))
                            },
                            length,
                            &file,
                        ));
                    }
                }
            }
            let opened = fs::File::open(file.as_ref())
                .map_err(|_| error("ASSET_NOT_FOUND", "Project asset does not exist."))?;
            return file_response(opened, &file, head);
        }
        let relative = if path == "/" || path == "/views" {
            "browser.html"
        } else if path == "/graph" {
            "graph.html"
        } else if path.len() > "/cepv".len() && path.ends_with("/cepv") {
            "present.html"
        } else {
            path.strip_prefix("/cepheus/")
                .unwrap_or_else(|| path.strip_prefix('/').unwrap_or(path))
        };
        let relative = decode(relative)?;
        let configured = env::var_os("CEPHEUS_WEB_DIR").or_else(|| env::var_os("CEPHES_WEB_DIR"));
        if let Some(configured) = configured {
            let opened = project_file(Path::new(&configured), &relative)
                .ok()
                .and_then(|file| fs::File::open(file).ok());
            return match opened {
                Some(file) => file_response(file, &relative, head),
                None => Ok(rejected(404, "Not found.")),
            };
        }
        match crate::assets::get(&format!("web/{relative}")) {
            Some(bytes) => Ok(asset(
                if head {
                    full(Bytes::new())
                } else {
                    full(Bytes::from_static(bytes))
                },
                bytes.len() as u64,
                &relative,
            )),
            None => Ok(rejected(404, "Not found.")),
        }
    }

    fn api(&self, request: &Parts, body: &str, path: &str) -> ModelResult<HttpResponse> {
        if path == "/api/lan" {
            return match request.method {
                Method::GET => Ok(success(self.lan.status())),
                Method::POST => {
                    let payload = read_json(body)?;
                    let enabled = payload["enabled"]
                        .as_bool()
                        .ok_or_else(|| error("INVALID_LAN", "Expected boolean field 'enabled'."))?;
                    Ok(success(self.lan.set_enabled(enabled)?))
                }
                _ => Ok(rejected(405, "Use GET or POST.")),
            };
        }
        let write = matches!(path, "/api/layout" | "/api/update" | "/api/create" | "/api/visit");
        let post = write || path == "/api/query";
        if request.method != if post { Method::POST } else { Method::GET } {
            return Ok(rejected(405, if post { "Use POST." } else { "Use GET." }));
        }
        let query = parameters(request.uri.query().unwrap_or_default())?;
        let param = |key: &str| query.get(key).map(String::as_str);
        let project = param("project").or_else(|| param("p"));
        if path == "/api/visit" {
            let payload = read_json(body)?;
            let raw_view = payload["view"]
                .as_str()
                .ok_or_else(|| error("INVALID_VIEW", "Expected string field 'view'."))?;
            let view = self.presentations.resolve_cepv(&self.host, project, raw_view)?;
            let project_dir = self.host.project_directory(project)?;
            project_file(&project_dir, &view)?;
            let usage = self.usage.record_visit(&project_dir, &view)?;
            return Ok(success(json!({
                "view": view,
                "visitCount": usage.count,
                "lastVisited": usage.last_visited,
            })));
        }
        if write {
            return self.write(body, path, project);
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
            "/api/presentations" => {
                self.presentations
                    .list_with_usage(&self.host, project, &self.usage)?
            }
            "/api/scene" => {
                let raw = param("presentation")
                    .ok_or_else(|| error("INVALID_PRESENTATION", "Missing presentation path."))?;
                let path = self.presentations.resolve_cepv(&self.host, project, raw)?;
                json!({"scene":self.scenes.scene(&path,project,param("requireFresh") == Some("true"))?})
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
                let body = read_json(body)?;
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

    fn write(&self, source: &str, path: &str, project: Option<&str>) -> ModelResult<HttpResponse> {
        let operation = path.trim_start_matches("/api/");
        let layout = operation == "layout";
        let mut body = if layout {
            read_json(source)?
        } else {
            crate::codec::decode_document(source, "")?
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

fn inject_nav_script(html: String) -> String {
    const TAG: &str = r#"<script type="module" src="/cepheus/nav.js"></script>"#;
    if html.contains("/cepheus/nav.js")
        || (html.len() < 512 && html.contains("location.replace("))
    {
        return html;
    }
    let lower = html.to_ascii_lowercase();
    if let Some(index) = lower.rfind("</body>").or_else(|| lower.rfind("</html>")) {
        let mut out = String::with_capacity(html.len() + TAG.len() + 1);
        out.push_str(&html[..index]);
        out.push_str(TAG);
        out.push('\n');
        out.push_str(&html[index..]);
        return out;
    }
    format!("{html}\n{TAG}\n")
}

fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}

fn asset(data: ResponseBody, length: u64, path: &str) -> HttpResponse {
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
    Response::builder()
        .header("Content-Type", mime)
        .header("Content-Length", length)
        .header("Cache-Control", "no-cache")
        .body(data)
        .expect("valid asset response")
}

fn file_response(file: fs::File, path: &str, head: bool) -> ModelResult<HttpResponse> {
    let length = file.metadata().map_err(server_io)?.len();
    let body = if head {
        full(Bytes::new())
    } else {
        FileBody {
            file: tokio::fs::File::from_std(file),
            remaining: length,
        }
        .boxed_unsync()
    };
    Ok(asset(body, length, path))
}

struct FileBody {
    file: tokio::fs::File,
    remaining: u64,
}

impl Body for FileBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        if self.remaining == 0 {
            return Poll::Ready(None);
        }
        let mut bytes = [0; 16_384];
        let count = self.remaining.min(bytes.len() as u64) as usize;
        let mut buffer = ReadBuf::new(&mut bytes[..count]);
        match Pin::new(&mut self.file).poll_read(cx, &mut buffer) {
            Poll::Pending => Poll::Pending,
            Poll::Ready(Err(failure)) => Poll::Ready(Some(Err(failure))),
            Poll::Ready(Ok(())) if buffer.filled().is_empty() => {
                Poll::Ready(Some(Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "Asset changed during transmission.",
                ))))
            }
            Poll::Ready(Ok(())) => {
                self.remaining -= buffer.filled().len() as u64;
                Poll::Ready(Some(Ok(Frame::data(Bytes::copy_from_slice(
                    buffer.filled(),
                )))))
            }
        }
    }

    fn is_end_stream(&self) -> bool {
        self.remaining == 0
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.remaining)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    fn exchange(address: &str, request: &[u8]) -> String {
        let mut socket = TcpStream::connect(address).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        socket.write_all(request).unwrap();
        let mut response = String::new();
        socket.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn rejected_chunked_requests_close_cleanly() {
        let root = tempfile::tempdir().unwrap();
        let host = ProjectHost::new(root.path(), None);
        let server = PresentationServer::bind(host.clone(), "127.0.0.1", 0, None).unwrap();
        let address = server
            .url()
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_owned();
        let shutdown = server.shutdown_handle();
        let thread = std::thread::spawn(move || server.serve());
        let cross_site = format!(
            "POST /api/layout HTTP/1.1\r\nHost: {address}\r\nOrigin: https://other.example\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{{}}\r\n0\r\n\r\n"
        );
        let denied = exchange(&address, cross_site.as_bytes());
        assert!(denied.starts_with("HTTP/1.1 403"), "{denied}");
        assert_eq!(denied.matches("HTTP/1.1").count(), 1, "{denied}");
        assert!(
            denied.to_lowercase().contains("connection: close\r\n"),
            "{denied}"
        );

        let mut oversized = format!("POST /api/query HTTP/1.1\r\nHost: {address}\r\nTransfer-Encoding: chunked\r\n\r\n10001\r\n").into_bytes();
        oversized.extend(std::iter::repeat_n(b'x', 65_537));
        oversized.extend_from_slice(b"\r\n0\r\n\r\n");
        let denied = exchange(&address, &oversized);
        assert!(denied.starts_with("HTTP/1.1 413"), "{denied}");
        assert_eq!(denied.matches("HTTP/1.1").count(), 1, "{denied}");

        let valid =
            format!("GET /api/health HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
        assert!(exchange(&address, valid.as_bytes()).starts_with("HTTP/1.1 200"));
        let query = r#"{"from":"objects"}"#;
        let post_and_get = format!(
            "POST /api/query HTTP/1.1\r\nHost: {address}\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{query}\r\n0\r\n\r\n{valid}",
            query.len()
        );
        let combined = exchange(&address, post_and_get.as_bytes());
        assert_eq!(combined.matches("HTTP/1.1 200").count(), 2, "{combined}");
        shutdown.close();
        thread.join().unwrap().unwrap();
        assert_eq!(
            host.with_runtime(None, |runtime| Ok(runtime.watch_status()))
                .unwrap()["enabled"],
            false
        );
    }

    #[test]
    fn visits_sort_presentations_and_lan_toggles_cleanly() {
        let root = tempfile::tempdir().unwrap();
        let state = tempfile::tempdir().unwrap();
        fs::write(
            root.path().join("alpha.cepv"),
            "ViewModel Alpha\n  presentation: flow\n  nodes:\n    type: Step\n",
        )
        .unwrap();
        fs::write(
            root.path().join("zeta.cepv"),
            "ViewModel Zeta\n  presentation: table\n  rows:\n    type: Step\n",
        )
        .unwrap();
        fs::write(
            root.path().join("custom.html"),
            "<!doctype html><html><body><h1>Custom</h1></body></html>",
        )
        .unwrap();

        let host = ProjectHost::new(root.path(), None);
        let mut server = PresentationServer::bind(host, "127.0.0.1", 0, None).unwrap();
        // Use an isolated state file for this test.
        let usage_file = state.path().join("view-usage.json");
        let app = Arc::get_mut(&mut server.app).expect("unique app before serve");
        app.usage = ViewUsageStore::with_path(usage_file);

        let address = server
            .url()
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_owned();
        let shutdown = server.shutdown_handle();
        let thread = std::thread::spawn(move || server.serve());

        // Visit zeta.cepv twice so it sorts ahead of alpha.cepv.
        for _ in 0..2 {
            let body = r#"{"view":"zeta.cepv"}"#;
            let req = format!(
                "POST /api/visit HTTP/1.1\r\nHost: {address}\r\nOrigin: http://{address}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let res = exchange(&address, req.as_bytes());
            assert!(res.starts_with("HTTP/1.1 200"), "{res}");
        }

        let list_req = format!(
            "GET /api/presentations HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
        );
        let list_res = exchange(&address, list_req.as_bytes());
        assert!(list_res.starts_with("HTTP/1.1 200"), "{list_res}");
        let json_body = list_res.split("\r\n\r\n").nth(1).unwrap();
        let parsed: Value = serde_json::from_str(json_body).unwrap();
        let items = parsed["presentations"].as_array().unwrap();
        assert_eq!(items[0]["path"], "zeta.cepv");
        assert_eq!(items[0]["visitCount"], 2);
        assert_eq!(items[1]["path"], "alpha.cepv");
        assert_eq!(items[1]["visitCount"], 0);

        // Check custom HTML injection under /p/.
        let encoded = URL_SAFE_NO_PAD.encode(".");
        let html_req = format!(
            "GET /p/{encoded}/custom.html HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
        );
        let html_res = exchange(&address, html_req.as_bytes());
        assert!(html_res.starts_with("HTTP/1.1 200"), "{html_res}");
        assert!(
            html_res.contains(r#"<script type="module" src="/cepheus/nav.js"></script>"#),
            "{html_res}"
        );

        // Check LAN status and toggle on -> off.
        let lan_get = format!(
            "GET /api/lan HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
        );
        let lan_res = exchange(&address, lan_get.as_bytes());
        let lan_json: Value = serde_json::from_str(lan_res.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        assert_eq!(lan_json["enabled"], false);

        for target in [true, false] {
            let body = format!(r#"{{"enabled":{target}}}"#);
            let req = format!(
                "POST /api/lan HTTP/1.1\r\nHost: {address}\r\nOrigin: http://{address}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let res = exchange(&address, req.as_bytes());
            assert!(res.starts_with("HTTP/1.1 200"), "{res}");
            let parsed: Value = serde_json::from_str(res.split("\r\n\r\n").nth(1).unwrap()).unwrap();
            assert_eq!(parsed["enabled"], target);
        }

        // Verify clean routes: /views, /graph, and Chinese /<name>/cepv
        fs::create_dir_all(root.path().join("sub")).unwrap();
        fs::write(
            root.path().join("sub").join("测试测试.cepv"),
            "ViewModel 测试测试\n  presentation: flow\n  nodes:\n    type: Step\n",
        )
        .unwrap();
        let views_req = format!("GET /views HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
        let views_res = exchange(&address, views_req.as_bytes());
        assert!(views_res.starts_with("HTTP/1.1 200"), "{views_res}");
        assert!(views_res.contains("model-browser"), "{views_res}");

        let graph_req = format!("GET /graph HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
        let graph_res = exchange(&address, graph_req.as_bytes());
        assert!(graph_res.starts_with("HTTP/1.1 200"), "{graph_res}");
        assert!(graph_res.contains("graph.js"), "{graph_res}");

        let encoded_cn = "%E6%B5%8B%E8%AF%95%E6%B5%8B%E8%AF%95";
        let cepv_req = format!(
            "GET /{encoded_cn}/cepv HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n"
        );
        let cepv_res = exchange(&address, cepv_req.as_bytes());
        assert!(cepv_res.starts_with("HTTP/1.1 200"), "{cepv_res}");
        assert!(cepv_res.contains("present.js"), "{cepv_res}");

        // Visit via short Chinese stem resolves to sub/测试测试.cepv
        let visit_cn_body = r#"{"view":"测试测试"}"#;
        let visit_cn_req = format!(
            "POST /api/visit HTTP/1.1\r\nHost: {address}\r\nOrigin: http://{address}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{visit_cn_body}",
            visit_cn_body.len()
        );
        let visit_cn_res = exchange(&address, visit_cn_req.as_bytes());
        assert!(visit_cn_res.starts_with("HTTP/1.1 200"), "{visit_cn_res}");
        let visit_cn_json: Value =
            serde_json::from_str(visit_cn_res.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        assert_eq!(visit_cn_json["view"], "sub/测试测试.cepv");
        assert_eq!(visit_cn_json["visitCount"], 1);

        // Verify /api/presentations returns raw UTF-8 clean URL "/测试测试/cepv"
        let list_res2 = exchange(&address, list_req.as_bytes());
        let parsed2: Value =
            serde_json::from_str(list_res2.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        let cn_entry = parsed2["presentations"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["path"] == "sub/测试测试.cepv")
            .expect("cn entry");
        assert_eq!(cn_entry["url"], "/测试测试/cepv");

        shutdown.close();
        thread.join().unwrap().unwrap();
    }

    #[test]
    fn inject_nav_script_skips_redirects_and_duplicates() {
        let redirect = r#"<!doctype html><html><script type="module">location.replace(viewModelUrl("flow.cepv"));</script></html>"#;
        assert_eq!(inject_nav_script(redirect.into()), redirect);

        let page = "<!doctype html><html><body><p>Hello</p></body></html>";
        let once = inject_nav_script(page.into());
        assert!(once.contains("/cepheus/nav.js"));
        assert_eq!(inject_nav_script(once.clone()), once);
    }
}
