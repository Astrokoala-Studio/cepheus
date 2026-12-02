use super::*;
use regex::bytes::{Regex, RegexBuilder};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
    sync::Arc,
};

pub(super) type Rules = Vec<Arc<Rule>>;
pub(super) struct Ignore<'a> {
    root: &'a Path,
    bytes: usize,
    count: usize,
}
pub(super) fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .map(|p| p.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

impl<'a> Ignore<'a> {
    pub fn new(root: &'a Path) -> Self {
        Self {
            root,
            bytes: 0,
            count: 0,
        }
    }
    pub fn load(&mut self, dir: &Path, mut inherited: Rules) -> ModelResult<Rules> {
        let path = dir.join(".cepignore");
        let problem = |code, message| {
            ModelError::with_details(code, message, json!({"path":relative(self.root,&path)}))
        };
        let before = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(inherited),
            Err(_) => return Err(problem("IGNORE_READ_FAILED", "Cannot read .cepignore.")),
        };
        if !before.is_file() {
            return Err(problem(
                "IGNORE_READ_FAILED",
                ".cepignore must be a regular file.",
            ));
        }
        self.bytes += before.len() as usize;
        if before.len() > 65536 || self.bytes > 1024 * 1024 {
            return Err(ModelError::new(
                "IGNORE_BUDGET_EXCEEDED",
                ".cepignore sources exceed their size budget.",
            ));
        }
        let read_error = |_: io::Error| problem("IGNORE_READ_FAILED", "Cannot read .cepignore.");
        let mut data = Vec::new();
        File::open(&path)
            .map_err(read_error)?
            .take(65537)
            .read_to_end(&mut data)
            .map_err(read_error)?;
        let after = fs::symlink_metadata(&path).map_err(read_error)?;
        if data.len() > 65536
            || before.len() != after.len()
            || before.modified().ok() != after.modified().ok()
            || !after.is_file()
        {
            return Err(problem(
                "IGNORE_READ_FAILED",
                ".cepignore changed while reading.",
            ));
        }
        let source = std::str::from_utf8(&data)
            .map_err(|_| problem("IGNORE_ENCODING", ".cepignore must be UTF-8."))?;
        let base = relative(self.root, dir);
        for line in source.trim_start_matches('\u{feff}').split(['\n', '\r']) {
            if let Some(rule) = Rule::parse(&base, line.as_bytes()) {
                self.count += 1;
                if self.count > 10000 {
                    return Err(ModelError::new(
                        "IGNORE_BUDGET_EXCEEDED",
                        "Too many .cepignore patterns.",
                    ));
                }
                inherited.push(Arc::new(rule));
            }
        }
        Ok(inherited)
    }
    pub fn excludes(&self, path: &Path, rules: &Rules, directory: bool) -> bool {
        if directory
            && path.file_name().is_some_and(|name| {
                [".git", ".dart_tool", "node_modules", "target"]
                    .iter()
                    .any(|skip| name == *skip)
            })
        {
            return true;
        }
        let path = relative(self.root, path);
        rules
            .iter()
            .rev()
            .find(|rule| rule.matches(&path, directory))
            .is_some_and(|rule| !rule.negated)
    }
}
pub(super) struct Rule {
    base: String,
    negated: bool,
    directory_only: bool,
    anchored: bool,
    tokens: Vec<Token>,
}
enum Token {
    All,
    Directories,
    Star,
    One,
    Class(Option<Regex>),
    Literal(u8),
}

impl Rule {
    fn parse(base: &str, mut line: &[u8]) -> Option<Self> {
        while line.last() == Some(&b' ') {
            let escapes = line[..line.len() - 1]
                .iter()
                .rev()
                .take_while(|&&v| v == b'\\')
                .count();
            if escapes % 2 == 1 {
                break;
            }
            line = &line[..line.len() - 1];
        }
        if line.is_empty() || line[0] == b'#' {
            return None;
        }
        let negated = line[0] == b'!';
        if negated {
            line = &line[1..];
        }
        let mut anchored = line.first() == Some(&b'/');
        if anchored {
            line = &line[1..];
        }
        let directory_only = line.last() == Some(&b'/');
        if directory_only {
            line = &line[..line.len() - 1];
        }
        if line.is_empty() {
            return None;
        }
        anchored |= line.contains(&b'/');
        let mut tokens = Vec::new();
        let mut i = 0;
        while i < line.len() {
            let token = match line[i] {
                b'\\' => {
                    i += 1;
                    Token::Literal(*line.get(i)?)
                }
                b'*' => {
                    let start = i;
                    while line.get(i + 1) == Some(&b'*') {
                        i += 1;
                    }
                    if i > start
                        && (start == 0 || line[start - 1] == b'/')
                        && (i + 1 == line.len() || line[i + 1] == b'/')
                    {
                        if i + 1 == line.len() {
                            Token::All
                        } else {
                            i += 1;
                            Token::Directories
                        }
                    } else {
                        Token::Star
                    }
                }
                b'?' => Token::One,
                b'[' => {
                    let (class, end) = character_class(line, i)?;
                    i = end;
                    Token::Class(class)
                }
                byte => Token::Literal(byte),
            };
            tokens.push(token);
            i += 1;
        }
        Some(Self {
            base: base.into(),
            negated,
            directory_only,
            anchored,
            tokens,
        })
    }
    fn matches(&self, mut path: &str, directory: bool) -> bool {
        if self.directory_only && !directory {
            return false;
        }
        if !self.base.is_empty() {
            let Some(relative) = path
                .strip_prefix(&self.base)
                .and_then(|path| path.strip_prefix('/'))
            else {
                return false;
            };
            path = relative;
        }
        if !self.anchored {
            path = path.rsplit('/').next().unwrap();
        }
        let bytes = path.as_bytes();
        let n = bytes.len();
        let mut slashes = vec![n; n + 1];
        for i in (0..n).rev() {
            slashes[i] = if bytes[i] == b'/' { i } else { slashes[i + 1] };
        }
        let mut next = vec![false; n + 1];
        next[n] = true;
        let mut current = next.clone();
        for token in self.tokens.iter().rev() {
            for i in (0..=n).rev() {
                let present = i < n;
                let normal = present && bytes[i] != b'/';
                current[i] = match token {
                    Token::All => true,
                    Token::Directories => next[i] || slashes[i] < n && current[slashes[i] + 1],
                    Token::Star => next[i] || normal && current[i + 1],
                    Token::One => normal && next[i + 1],
                    Token::Class(pattern) => {
                        normal
                            && pattern
                                .as_ref()
                                .is_some_and(|pattern| pattern.is_match(&bytes[i..i + 1]))
                            && next[i + 1]
                    }
                    Token::Literal(byte) => present && bytes[i] == *byte && next[i + 1],
                };
            }
            std::mem::swap(&mut next, &mut current);
        }
        next[0]
    }
}
fn character_class(line: &[u8], start: usize) -> Option<(Option<Regex>, usize)> {
    let mut i = start + 1;
    let mut body = String::from("^[");
    if line.get(i).is_some_and(|b| *b == b'!' || *b == b'^') {
        body.push('^');
        i += 1;
    }
    if line.get(i) == Some(&b']') {
        body.push_str(r"\]");
        i += 1;
    }
    while let Some(&byte) = line.get(i) {
        match byte {
            b']' => {
                body.push_str("]$");
                let pattern = RegexBuilder::new(&body).unicode(false).build().ok();
                return Some((pattern, i));
            }
            b'[' if line.get(i + 1) == Some(&b':') => {
                if let Some(offset) = line[i + 2..].windows(2).position(|pair| pair == b":]") {
                    let end = i + 2 + offset;
                    let class = match &line[i + 2..end] {
                        b"alnum" => "A-Za-z0-9",
                        b"alpha" => "A-Za-z",
                        b"blank" => r" \t",
                        b"cntrl" => r"\x00-\x1f\x7f",
                        b"digit" => "0-9",
                        b"graph" => r"\x21-\x7e",
                        b"lower" => "a-z",
                        b"print" => r"\x20-\x7e",
                        b"punct" => r"\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e",
                        b"space" => r" \t\r\n\x0b\x0c",
                        b"upper" => "A-Z",
                        b"xdigit" => "0-9A-Fa-f",
                        _ => return None,
                    };
                    body.push_str(class);
                    i = end + 1;
                } else {
                    body.push_str(r"\[");
                }
            }
            b'\\' => {
                i += 1;
                body.push_str(&format!(r"\x{:02X}", line.get(i)?));
            }
            b'-' => body.push('-'),
            _ => body.push_str(&format!(r"\x{byte:02X}")),
        }
        i += 1;
    }
    None
}
