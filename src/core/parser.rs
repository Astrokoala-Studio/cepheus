use super::*;
use regex::Regex;
use serde_json::Map;
use std::{collections::HashSet, sync::LazyLock};

#[derive(Clone, Copy)]
struct Line<'a> {
    raw: &'a str,
    original: &'a str,
    number: usize,
    offset: usize,
    base: usize,
}

impl<'a> Line<'a> {
    fn slice(self, start: usize, end: usize) -> Self {
        let advance = len16(&self.raw[..start]);
        Self {
            raw: &self.raw[start..end],
            offset: self.offset + advance,
            base: self.base + advance,
            ..self
        }
    }
    fn prefix(self) -> &'a str {
        &self.raw[..self.raw.len() - self.raw.trim_start_matches([' ', '\t']).len()]
    }
    fn text(self) -> &'a str {
        &self.raw[self.prefix().len()..]
    }
    fn ignored(self) -> bool {
        self.text().trim().is_empty() || self.text().starts_with('#')
    }
    fn end(self) -> usize {
        self.offset + len16(self.raw)
    }
}

pub struct ParsedSource {
    pub declarations: Vec<Value>,
    pub unit: Option<String>,
    pub comment_offsets: HashSet<usize>,
}

pub fn parse_source(
    path: &str,
    source: &str,
    hash: &str,
    max_depth: usize,
    capture_edits: bool,
) -> ModelResult<ParsedSource> {
    let mut offset = 0;
    let source = source.strip_prefix('\u{feff}').map_or(source, |stripped| {
        offset = 1;
        stripped
    });
    let lines = source
        .split('\n')
        .enumerate()
        .map(|(i, part)| {
            let raw = part.strip_suffix('\r').unwrap_or(part);
            let line = Line {
                raw,
                original: raw,
                number: i + 1,
                offset,
                base: 0,
            };
            offset += len16(part) + 1;
            line
        })
        .collect();
    Parser {
        path,
        hash,
        max_depth,
        capture_edits,
        comments: HashSet::new(),
        lines,
        index: 0,
        value_end: 0,
        unit: None,
        ordinal: 0,
    }
    .parse()
}

struct Parser<'a> {
    path: &'a str,
    hash: &'a str,
    max_depth: usize,
    capture_edits: bool,
    comments: HashSet<usize>,
    lines: Vec<Line<'a>>,
    index: usize,
    value_end: usize,
    unit: Option<&'static str>,
    ordinal: usize,
}

impl<'a> Parser<'a> {
    fn span(&self, line: Line<'a>) -> Value {
        let leading = if line.raw.trim().is_empty() {
            0
        } else {
            line.prefix().len()
        };
        let start = line.base + leading;
        let excerpt_start = start.saturating_sub(80);
        let original: Vec<_> = line.original.encode_utf16().collect();
        let excerpt_end = (excerpt_start + 240).min(original.len());
        json!({"path":self.path,"sourceHash":self.hash,"line":line.number,"column":start+1,
            "utf16Offset":line.offset+leading,"endLine":line.number,
            "endColumn":line.base+len16(line.raw)+1,"endUtf16Offset":line.end(),
            "context":{"text":String::from_utf16_lossy(&original[excerpt_start..excerpt_end]),"startColumn":excerpt_start+1,
                "truncated":excerpt_start>0||excerpt_end<original.len()}})
    }

    fn fail(&self, message: impl Into<String>, line: Line<'a>, code: &str) -> ModelError {
        let message = message.into();
        let (expected, hint) = if message.contains("ASCII colon") {
            (
                Some("属性: 值".to_owned()),
                "Use an ASCII colon (:) between the property name and value.",
            )
        } else if message.contains("indent") || message.contains("spaces") {
            (
                Some(match self.unit {
                    Some("\t") => "One tab per level".to_owned(),
                    unit => format!("{} spaces per level", unit.unwrap_or("  ").len()),
                }),
                "Use one consistent indentation unit throughout this file; align siblings.",
            )
        } else if message.contains("identifier") || message.contains("property name") {
            (
                Some(
                    "A Unicode identifier; property names may also be JSON-quoted strings"
                        .to_owned(),
                ),
                "Quote property names containing punctuation. Object IDs and categories must be identifiers.",
            )
        } else if message.contains("list") || message.contains("List") {
            (
                Some("[value, value] or indented - value entries".to_owned()),
                "Check brackets, quotes and commas; inline lists cannot have empty items.",
            )
        } else if message.contains("string") || message.contains("numeric") {
            (
                Some(
                    "A valid value, JSON-quoted string, or | followed by indented text".to_owned(),
                ),
                "Use double quotes and escape embedded quotes; quote numeric-looking text.",
            )
        } else if message.contains("category") {
            (
                Some("人物 刘备".to_owned()),
                "Start a declaration with a category and an object ID separated by whitespace.",
            )
        } else if message.contains("Duplicate") {
            (
                None,
                "Keep one occurrence in this declaration; combine the intended content explicitly.",
            )
        } else {
            (
                None,
                "Check this source range against the Cepheus syntax; fix and query again.",
            )
        };
        let mut details = json!({"source":self.span(line),"hint":hint});
        if let Some(expected) = expected {
            details["expected"] = json!(expected);
        }
        ModelError::with_details(code, message, details)
    }

    fn syntax(&self, message: impl Into<String>, line: Line<'a>) -> ModelError {
        self.fail(message, line, "E_SYNTAX")
    }

    fn peek(&mut self) -> Option<Line<'a>> {
        while let Some(&line) = self.lines.get(self.index) {
            if !line.ignored() {
                return Some(line);
            }
            if self.capture_edits && line.text().starts_with('#') {
                self.comments.insert(line.offset);
            }
            self.index += 1;
        }
        None
    }

    fn depth(&mut self, line: Line<'a>) -> ModelResult<usize> {
        let prefix = line.prefix();
        if prefix.is_empty() {
            return Ok(0);
        }
        let range = line.slice(0, prefix.len());
        if prefix.contains(' ') && prefix.contains('\t') {
            return Err(self.syntax("Do not mix tabs and spaces in indentation.", range));
        }
        if self.unit.is_none() {
            self.unit = match prefix.as_bytes()[0] {
                b'\t' => Some("\t"),
                _ if prefix.len() == 2 => Some("  "),
                _ if prefix.len() == 4 => Some("    "),
                _ => None,
            };
        }
        if let Some(unit) = self.unit.filter(|unit| {
            prefix.len().is_multiple_of(unit.len()) && prefix.as_bytes()[0] == unit.as_bytes()[0]
        }) {
            Ok(prefix.len() / unit.len())
        } else {
            Err(self.syntax("Use consistent tabs, two spaces, or four spaces.", range))
        }
    }

    fn identifier(&self, name: &str, line: Line<'a>) -> ModelResult<String> {
        let name = nfc(name);
        if !valid_identifier(&name) {
            return Err(self.syntax("Invalid identifier.", line));
        }
        Ok(name)
    }

    fn record(
        &mut self,
        kind: &str,
        id: &str,
        ty: &str,
        line: Line<'a>,
        target: Option<&str>,
    ) -> Value {
        let key = target.map_or_else(|| entity_key(id), |target| edge_key(id, target));
        let mut value = json!({"key":key,"kind":kind,"id":id,"type":ty,"props":{},"origins":{},"referenceOrigins":{},
            "origin":self.span(line),"ordinal":self.ordinal});
        self.ordinal += 1;
        if let Some(target) = target {
            value["source"] = json!(id);
            value["target"] = json!(target);
            value["referenceOrigins"][target] = json!([self.span(line)]);
        }
        if self.capture_edits {
            value["editRanges"] = json!({});
        }
        value
    }

    fn parse(mut self) -> ModelResult<ParsedSource> {
        let mut declarations = Vec::new();
        while let Some(line) = self.peek() {
            if self.depth(line)? != 0 {
                return Err(self.syntax("Expected a top-level declaration.", line));
            }
            let parts: Vec<_> = line.text().split_whitespace().collect();
            if parts.len() != 2 {
                return Err(self.syntax("Expected category and object ID.", line));
            }
            let ty = self.identifier(parts[0], line.slice(0, parts[0].len()))?;
            let id_at = line.raw[parts[0].len()..].find(parts[1]).unwrap() + parts[0].len();
            let id = self.identifier(parts[1], line.slice(id_at, line.raw.len()))?;
            let kind = if ty == "关系" { "group" } else { "object" };
            let owner = declarations.len();
            declarations.push(self.record(kind, &id, &ty, line, None));
            self.index += 1;
            let mut relations = false;
            while let Some(child) = self.peek() {
                let depth = self.depth(child)?;
                if depth == 0 {
                    break;
                }
                if depth != 1 {
                    return Err(self.syntax("Unexpected indentation.", child));
                }
                if child.text().trim() == "关系" && kind == "object" {
                    if relations {
                        return Err(self.syntax("Duplicate relationship block.", child));
                    }
                    relations = true;
                    self.index += 1;
                    let mut targets = HashSet::new();
                    while let Some(target_line) = self.peek() {
                        let depth = self.depth(target_line)?;
                        if depth < 2 {
                            break;
                        }
                        if depth != 2 || !target_line.text().starts_with('@') {
                            return Err(self.syntax("Expected @target.", target_line));
                        }
                        let target =
                            self.identifier(target_line.text()[1..].trim(), target_line)?;
                        if !targets.insert(target.clone()) {
                            return Err(self.fail(
                                "Duplicate relationship target.",
                                target_line,
                                "E_DUPLICATE_TARGET",
                            ));
                        }
                        let mut edge = self.record("edge", &id, "", target_line, Some(&target));
                        self.index += 1;
                        while let Some(prop) = self.peek() {
                            let depth = self.depth(prop)?;
                            if depth < 3 {
                                break;
                            }
                            if depth != 3 {
                                return Err(self.syntax(
                                    "Unexpected relationship property indentation.",
                                    prop,
                                ));
                            }
                            self.property(&mut edge, 3, prop)?;
                        }
                        declarations.push(edge);
                    }
                    if targets.is_empty() {
                        return Err(self.syntax("A relationship block needs a target.", child));
                    }
                } else if kind == "group" && child.text().starts_with('[') {
                    let at = child.slice(child.prefix().len(), child.raw.trim_end().len());
                    let item = &mut declarations[owner];
                    let value = self.inline(at.raw, at, 0, &mut item["referenceOrigins"])?;
                    self.put(item, "成员", value, child, child.end())?;
                    self.index += 1;
                } else {
                    self.property(&mut declarations[owner], 1, child)?;
                }
            }
        }
        Ok(ParsedSource {
            declarations,
            unit: self.unit.map(str::to_owned),
            comment_offsets: self.comments,
        })
    }

    fn put(
        &self,
        item: &mut Value,
        key: &str,
        value: Value,
        line: Line<'a>,
        end: usize,
    ) -> ModelResult<()> {
        if item["props"].get(key).is_some() {
            return Err(self.fail(
                format!("Duplicate property: {key}"),
                line,
                "E_DUPLICATE_PROPERTY",
            ));
        }
        item["props"][key] = value;
        item["origins"][key] = self.span(line);
        if self.capture_edits {
            item["editRanges"][key] = json!({"start":line.offset,"end":end});
        }
        Ok(())
    }

    fn pair(&self, line: Line<'a>) -> ModelResult<(String, &'a str)> {
        let mut quote = false;
        let mut escape = false;
        let split = line
            .text()
            .char_indices()
            .find_map(|(i, c)| {
                if escape {
                    escape = false;
                    return None;
                }
                match c {
                    '\\' if quote => escape = true,
                    '"' => quote = !quote,
                    ':' if !quote => return Some(i),
                    _ => {}
                }
                None
            })
            .filter(|i| *i > 0)
            .ok_or_else(|| self.syntax("Expected property: value (ASCII colon).", line))?;
        let raw = line.text()[..split].trim();
        let prefix = line.prefix().len();
        let key = if raw.starts_with('"') {
            nfc(&serde_json::from_str::<String>(raw).map_err(|_| {
                self.syntax(
                    "Invalid quoted property name.",
                    line.slice(prefix, prefix + split),
                )
            })?)
        } else {
            self.identifier(raw, line.slice(prefix, prefix + raw.len()))?
        };
        if key.is_empty() {
            return Err(self.syntax("Empty property name.", line));
        }
        Ok((key, line.text()[split + 1..].trim()))
    }

    fn property(&mut self, item: &mut Value, level: usize, line: Line<'a>) -> ModelResult<()> {
        let (key, raw) = self.pair(line)?;
        self.index += 1;
        let value = self.value_after(raw, level, line, &mut item["referenceOrigins"])?;
        self.put(item, &key, value, line, self.value_end)
    }

    fn value_after(
        &mut self,
        raw: &'a str,
        level: usize,
        line: Line<'a>,
        refs: &mut Value,
    ) -> ModelResult<Value> {
        if level > self.max_depth {
            return Err(self.syntax(format!("Value nesting exceeds {}.", self.max_depth), line));
        }
        self.value_end = line.end();
        if raw == "|" {
            let mut buffer = Vec::new();
            let indent = self.unit.unwrap_or("  ").repeat(level + 1);
            while let Some(next) = self.lines.get(self.index) {
                if next.raw.trim().is_empty() {
                    buffer.push("");
                } else if let Some(content) = next.raw.strip_prefix(&indent) {
                    buffer.push(content);
                    self.value_end = next.end();
                } else {
                    break;
                }
                self.index += 1;
            }
            while buffer.last() == Some(&"") {
                buffer.pop();
            }
            return Ok(json!(format!("{}\n", buffer.join("\n"))));
        }
        if !raw.is_empty() {
            let start = line.raw.rfind(raw).unwrap();
            return self.inline(raw, line.slice(start, start + raw.len()), 0, refs);
        }
        let first = self
            .peek()
            .ok_or_else(|| self.syntax("Expected an indented value.", line))?;
        if self.depth(first)? != level + 1 {
            return Err(self.syntax("Expected an indented value.", line));
        }
        let list = first.text() == "-" || first.text().starts_with("- ");
        let mut values = Vec::new();
        let mut map = Map::new();
        while let Some(next) = self.peek() {
            let depth = self.depth(next)?;
            if depth <= level {
                break;
            }
            self.index += 1;
            if list {
                if depth != level + 1 || !(next.text() == "-" || next.text().starts_with("- ")) {
                    return Err(self.syntax("Expected list item.", next));
                }
                values.push(self.value_after(next.text()[1..].trim(), level + 1, next, refs)?);
            } else {
                if depth != level + 1 {
                    return Err(self.syntax("Unexpected mapping indentation.", next));
                }
                let (key, raw) = self.pair(next)?;
                if map.contains_key(&key) {
                    return Err(self.fail("Duplicate mapping key.", next, "E_DUPLICATE_PROPERTY"));
                }
                map.insert(key, self.value_after(raw, level + 1, next, refs)?);
            }
        }
        Ok(if list {
            json!(values)
        } else {
            json!({"$map":map})
        })
    }

    fn inline(
        &self,
        raw: &str,
        line: Line<'a>,
        depth: usize,
        refs: &mut Value,
    ) -> ModelResult<Value> {
        if depth > self.max_depth {
            return Err(self.syntax(format!("Value nesting exceeds {}.", self.max_depth), line));
        }
        if raw.starts_with('"') {
            return serde_json::from_str::<String>(raw)
                .map(Value::String)
                .map_err(|_| self.syntax("Invalid quoted string.", line));
        }
        if let Some(raw) = raw.strip_prefix('@') {
            let id = self.identifier(raw, line)?;
            let spans = refs
                .as_object_mut()
                .unwrap()
                .entry(id.clone())
                .or_insert_with(|| json!([]));
            spans.as_array_mut().unwrap().push(self.span(line));
            return Ok(json!({"$ref":id}));
        }
        if raw == "{}" {
            return Ok(json!({"$map":{}}));
        }
        if let Some(body) = raw.strip_prefix('[') {
            let body = body
                .strip_suffix(']')
                .ok_or_else(|| self.syntax("Unclosed list.", line))?;
            if body.trim().is_empty() {
                return Ok(json!([]));
            }
            let mut pieces = Vec::new();
            let mut quote = false;
            let mut escape = false;
            let mut nested = 0;
            let mut start = 0;
            for (i, c) in body.char_indices() {
                if escape {
                    escape = false;
                    continue;
                }
                match c {
                    '\\' if quote => escape = true,
                    '"' => quote = !quote,
                    '[' if !quote => nested += 1,
                    ']' if !quote => nested -= 1,
                    ',' if !quote && nested == 0 => {
                        pieces.push((start, i));
                        start = i + 1;
                    }
                    _ => {}
                }
            }
            pieces.push((start, body.len()));
            if quote || nested != 0 || pieces.iter().any(|&(a, b)| body[a..b].trim().is_empty()) {
                return Err(self.syntax("Invalid list.", line));
            }
            let values = pieces
                .into_iter()
                .map(|(a, b)| {
                    let piece = &body[a..b];
                    let trimmed = piece.trim();
                    let start = 1 + a + piece.len() - piece.trim_start().len();
                    self.inline(
                        trimmed,
                        line.slice(start, start + trimmed.len()),
                        depth + 1,
                        refs,
                    )
                })
                .collect::<ModelResult<Vec<_>>>()?;
            return Ok(json!(values));
        }
        match raw {
            "true" => return Ok(json!(true)),
            "false" => return Ok(json!(false)),
            "null" => return Ok(Value::Null),
            "" => return Err(self.syntax("Empty value.", line)),
            _ => {}
        }
        if raw
            .strip_prefix('-')
            .unwrap_or(raw)
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_digit)
        {
            static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
                Regex::new(r"^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$").unwrap()
            });
            if !NUMBER.is_match(raw) {
                return Err(self.syntax("Quote non-numeric text beginning with a number.", line));
            }
            let error = || self.syntax("Number outside supported range.", line);
            if !raw.contains(['.', 'e', 'E']) {
                let n = raw.parse::<i64>().map_err(|_| error())?;
                if n.unsigned_abs() > 9007199254740991 {
                    return Err(error());
                }
                return Ok(json!(n));
            }
            let n = raw.parse::<f64>().map_err(|_| error())?;
            return serde_json::Number::from_f64(n)
                .map(Value::Number)
                .ok_or_else(error);
        }
        Ok(json!(raw))
    }
}
