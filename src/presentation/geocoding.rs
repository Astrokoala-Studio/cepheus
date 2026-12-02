use super::sha;
use chrono::{SecondsFormat, Utc};
use reqwest::blocking::Client;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use std::{env, fs, thread};
use url::Url;

const RESPONSE_LIMIT: u64 = 256 * 1024;
const MEMORY_LIMIT: usize = 128;
const DEFAULT_ENDPOINT: &str = "https://photon.komoot.io/api/";

pub struct PlaceGeocoder {
    endpoint: String,
    cache_directory: PathBuf,
    minimum_interval: Duration,
    timeout: Duration,
    enabled: bool,
    memory: Mutex<VecDeque<(String, Value)>>,
    provider_gate: Mutex<()>,
}

impl Default for PlaceGeocoder {
    fn default() -> Self {
        let endpoint = env::var("CEPHEUS_GEOCODER_URL").unwrap_or_else(|_| DEFAULT_ENDPOINT.into());
        let enabled = endpoint != "off";
        let cache_directory = env::var_os("CEPHEUS_GEOCODER_CACHE")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                let base = env::var_os("LOCALAPPDATA")
                    .or_else(|| env::var_os("XDG_CACHE_HOME"))
                    .map(PathBuf::from)
                    .unwrap_or_else(|| {
                        env::var_os("HOME")
                            .map(PathBuf::from)
                            .unwrap_or_else(env::temp_dir)
                            .join(".cache")
                    });
                base.join("Cepheus").join("geocoding")
            });
        Self::new(
            endpoint,
            cache_directory,
            Duration::from_secs(1),
            Duration::from_secs(15),
            enabled,
        )
    }
}

impl PlaceGeocoder {
    pub fn new(
        endpoint: String,
        cache_directory: PathBuf,
        minimum_interval: Duration,
        timeout: Duration,
        enabled: bool,
    ) -> Self {
        Self {
            endpoint,
            cache_directory,
            minimum_interval,
            timeout,
            enabled,
            memory: Mutex::default(),
            provider_gate: Mutex::default(),
        }
    }

    pub fn cached(&self, name: &str, region: &str, country: Option<&str>) -> Option<Value> {
        if !self.enabled {
            return Some(json!({"status": "disabled"}));
        }
        let country = country.map(str::to_uppercase);
        self.read(&self.key(name.trim(), region.trim(), country.as_deref()))
    }

    pub fn search(&self, name: &str, region: &str, country: Option<&str>) -> Value {
        if !self.enabled {
            return json!({"status": "disabled"});
        }
        let name = name.trim();
        let region = region.trim();
        let country = country.map(str::to_uppercase);
        let country = country.as_deref();
        if name.is_empty()
            || name.encode_utf16().count() > 160
            || region.encode_utf16().count() > 160
            || country.is_some_and(|country| !valid_country(country))
        {
            return json!({"status": "not_found"});
        }
        let key = self.key(name, region, country);
        if let Some(saved) = self.read(&key) {
            return saved;
        }
        let _guard = self
            .provider_gate
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(saved) = self.read(&key) {
            return saved;
        }
        self.lookup(&key, name, region, country)
            .unwrap_or_else(|_| {
                let result = json!({"status": "unavailable", "query": name});
                self.save(&key, &result);
                result
            })
    }

    fn key(&self, name: &str, region: &str, country: Option<&str>) -> String {
        sha(json!([2, self.endpoint, name, region, country]).to_string())
    }

    fn read(&self, key: &str) -> Option<Value> {
        let memory = self
            .memory
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some((_, entry)) = memory.iter().find(|(saved, _)| saved == key) {
            if let Some(result) = cached_result(entry) {
                return Some(result);
            }
        }
        drop(memory);
        let file = fs::File::open(self.cache_directory.join(format!("{key}.json"))).ok()?;
        let entry: Value = serde_json::from_reader(file.take(RESPONSE_LIMIT)).ok()?;
        cached_result(&entry)
    }

    fn lookup(
        &self,
        key: &str,
        name: &str,
        region: &str,
        country: Option<&str>,
    ) -> io::Result<Value> {
        fs::create_dir_all(&self.cache_directory)?;
        let provider = sha(&self.endpoint);
        let _lock = lock_provider(
            &self.cache_directory.join(format!("{provider}.lock")),
            self.timeout,
        )?;
        if let Some(saved) = self.read(key) {
            return Ok(saved);
        }

        let stamp = self.cache_directory.join(format!("{provider}.last"));
        let now = timestamp();
        let previous = fs::read_to_string(&stamp)
            .ok()
            .and_then(|value| value.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let elapsed = Duration::from_millis(now.saturating_sub(previous));
        thread::sleep(self.minimum_interval.saturating_sub(elapsed));
        fs::write(&stamp, timestamp().to_string())?;
        let query = if region.is_empty() {
            name.to_string()
        } else {
            format!("{name} {region}")
        };
        let result = self
            .request(name, &query, country)
            .unwrap_or_else(|_| json!({"status": "unavailable", "query": name}));
        let _ = fs::write(stamp, timestamp().to_string());
        self.save(key, &result);
        Ok(result)
    }

    fn request(&self, name: &str, query: &str, country: Option<&str>) -> io::Result<Value> {
        let mut url = Url::parse(&self.endpoint).map_err(io::Error::other)?;
        let mut client = Client::builder()
            .connect_timeout(self.timeout)
            .timeout(self.timeout)
            .redirect(reqwest::redirect::Policy::none());
        if matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")) {
            client = client.no_proxy();
        }
        let mut params: Vec<_> = url
            .query_pairs()
            .into_owned()
            .filter(|(key, _)| {
                !matches!(key.as_str(), "q" | "limit")
                    && !(key == "countrycode" && country.is_some())
            })
            .collect();
        params.push(("q".into(), query.into()));
        params.push(("limit".into(), "5".into()));
        if let Some(country) = country {
            params.push(("countrycode".into(), country.into()));
        }
        url.query_pairs_mut().clear().extend_pairs(params);
        let response = client
            .build()
            .map_err(io::Error::other)?
            .get(url)
            .header(
                "User-Agent",
                concat!(
                    "Cepheus/",
                    env!("CARGO_PKG_VERSION"),
                    " (on-demand place info)"
                ),
            )
            .header("Accept", "application/json")
            .send()
            .map_err(io::Error::other)?;
        if response.status() != reqwest::StatusCode::OK {
            return Err(io::Error::other("Geocoder unavailable"));
        }
        let mut bytes = Vec::new();
        response.take(RESPONSE_LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > RESPONSE_LIMIT {
            return Err(io::Error::other("Geocoder response too large"));
        }
        let parsed: Value = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        let features = parsed["features"]
            .as_array()
            .ok_or_else(|| io::Error::other("Invalid geocoder response"))?;
        Ok(lookup_result(features, name, query, country))
    }

    fn save(&self, key: &str, result: &Value) {
        let ttl = match result["status"].as_str() {
            Some("matched" | "ambiguous") => 30 * 24 * 60 * 60 * 1000,
            Some("not_found") => 24 * 60 * 60 * 1000,
            _ => 60 * 1000,
        };
        let entry = json!({"expires": timestamp() + ttl, "result": result});
        let mut memory = self
            .memory
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        memory.retain(|(old, _)| old != key);
        memory.push_back((key.into(), entry.clone()));
        if memory.len() > MEMORY_LIMIT {
            memory.pop_front();
        }
        drop(memory);
        let _ = (|| -> io::Result<()> {
            let mut file = tempfile::NamedTempFile::new_in(&self.cache_directory)?;
            serde_json::to_writer(&mut file, &entry)?;
            file.flush()?;
            file.persist(self.cache_directory.join(format!("{key}.json")))?;
            Ok(())
        })();
    }
}

fn lock_provider(path: &Path, timeout: Duration) -> io::Result<fs::File> {
    let lock = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(path)?;
    let start = Instant::now();
    loop {
        match lock.try_lock() {
            Ok(()) => return Ok(lock),
            Err(fs::TryLockError::WouldBlock) if start.elapsed() < timeout => {
                thread::sleep(Duration::from_millis(20));
            }
            Err(error) => return Err(error.into()),
        }
    }
}

fn timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn cached_result(entry: &Value) -> Option<Value> {
    let valid = entry["expires"].as_u64()? > timestamp() && entry["result"].is_object();
    valid.then(|| entry["result"].clone())
}

pub fn valid_country(country: &str) -> bool {
    country.len() == 2 && country.bytes().all(|byte| byte.is_ascii_alphabetic())
}

pub fn valid_coordinates(latitude: &Value, longitude: &Value) -> bool {
    latitude.as_f64().is_some_and(|n| n.abs() <= 85.05112878)
        && longitude.as_f64().is_some_and(|n| n.abs() <= 180.0)
}

fn lookup_result(features: &[Value], name: &str, query: &str, country: Option<&str>) -> Value {
    let mut candidates: Vec<Value> = Vec::new();
    for feature in features.iter().take(10) {
        let props = &feature["properties"];
        let geometry = &feature["geometry"];
        let Some(point) = geometry["coordinates"]
            .as_array()
            .filter(|point| point.len() >= 2)
        else {
            continue;
        };
        if geometry["type"] != "Point"
            || !valid_coordinates(&point[1], &point[0])
            || !matches!(
                props["type"].as_str(),
                Some("city" | "county" | "district" | "locality" | "state" | "country")
            )
            || country.is_some_and(|code| {
                !props["countrycode"]
                    .as_str()
                    .is_some_and(|value| value.eq_ignore_ascii_case(code))
            })
        {
            continue;
        }
        let Some(label) = props["name"]
            .as_str()
            .filter(|label| !label.is_empty() && label.encode_utf16().count() <= 240)
        else {
            continue;
        };
        let source_type = match props["osm_type"].as_str() {
            Some("N") => "node",
            Some("W") => "way",
            Some("R") => "relation",
            _ => continue,
        };
        let Some(source_id) = props["osm_id"].as_u64().filter(|id| *id > 0) else {
            continue;
        };
        let mut parts = vec![label];
        for key in ["city", "county", "state", "country"] {
            if let Some(part) = props[key]
                .as_str()
                .filter(|part| !part.is_empty() && !parts.contains(part))
            {
                parts.push(part);
            }
        }
        let description = parts.join(" · ");
        let latitude = point[1].as_f64().expect("checked latitude");
        let longitude = point[0].as_f64().expect("checked longitude");
        let extent = &props["extent"];
        let bounds = extent
            .as_array()
            .filter(|extent| extent.len() == 4 && extent.iter().all(Value::is_number));
        if candidates.iter().any(|candidate| {
            let other_lat = candidate["latitude"].as_f64().expect("candidate latitude");
            let other_lon = candidate["longitude"]
                .as_f64()
                .expect("candidate longitude");
            candidate["name"] == label
                && candidate["description"] == description
                && (((other_lat - latitude).abs() < 0.02 && (other_lon - longitude).abs() < 0.02)
                    || bounds_contain(candidate["bounds"].as_array(), latitude, longitude)
                    || bounds_contain(bounds, other_lat, other_lon))
        }) {
            continue;
        }
        let mut item = json!({
            "name": label,
            "description": description,
            "latitude": point[1],
            "longitude": point[0],
            "source": format!("https://www.openstreetmap.org/{source_type}/{source_id}"),
        });
        if bounds.is_some() {
            item["bounds"] = extent.clone();
        }
        candidates.push(item);
    }
    let normalized_name = normalize_name(name);
    let mut exact = candidates.iter().filter(|candidate| {
        normalize_name(candidate["name"].as_str().unwrap_or_default()) == normalized_name
    });
    let first = exact.next();
    let matched = first.filter(|_| exact.next().is_none());
    let status = if matched.is_some() {
        "matched"
    } else if candidates.is_empty() {
        "not_found"
    } else {
        "ambiguous"
    };
    let mut result = json!({
        "status": status,
        "query": query,
        "provider": "Photon / OpenStreetMap",
        "attribution": "© OpenStreetMap contributors",
        "attributionUrl": "https://www.openstreetmap.org/copyright",
        "fetchedAt": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
        "candidates": candidates.iter().take(3).collect::<Vec<_>>(),
    });
    if let Some(matched) = matched {
        result["match"] = matched.clone();
    }
    result
}

fn normalize_name(value: &str) -> String {
    let mut normalized: String = value
        .to_lowercase()
        .chars()
        .filter(|ch| !ch.is_whitespace() && *ch != '·')
        .collect();
    if normalized.ends_with(['市', '县', '区', '镇', '乡', '郡']) {
        normalized.pop();
    }
    normalized
}

fn bounds_contain(extent: Option<&Vec<Value>>, latitude: f64, longitude: f64) -> bool {
    let Some([west, north, east, south]) = extent.map(Vec::as_slice) else {
        return false;
    };
    let to_number = |value: &Value| value.as_f64().expect("checked bounds");
    longitude >= to_number(west)
        && longitude <= to_number(east)
        && latitude >= to_number(south)
        && latitude <= to_number(north)
}
