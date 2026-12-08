use super::*;
use regex::Regex;
use serde_json::Map;
use std::{collections::BTreeSet, sync::LazyLock};

const TEXT_FIELDS: &[&str] = &[
    "statusField",
    "progressField",
    "orderField",
    "labelField",
    "summaryField",
    "dueField",
    "linkField",
    "assigneeField",
    "priorityField",
    "tagField",
    "rowField",
    "groupField",
];

fn valid_card_columns(value: &Value) -> bool {
    value.as_str() == Some("auto")
        || value.as_u64().is_some_and(|count| (1..=6).contains(&count))
}

fn failure(path: &str, field: &str, message: impl Into<String>) -> ModelError {
    let mut failure = error("INVALID_PRESENTATION", message);
    failure.details = json!({"field":field,"option":format!("kanban.{field}")});
    if !path.is_empty() {
        failure.details["path"] = json!(path);
    }
    failure
}

fn text(value: &Value) -> bool {
    value.as_str().is_some_and(|value| !value.trim().is_empty())
}
fn column_id(value: &Value) -> bool {
    text(value)
        && value.as_str().is_some_and(|id| {
            id.encode_utf16().count() <= 64 && !id.chars().any(|ch| ch.is_ascii_control())
        })
}

pub(super) fn validate(options: &Value, path: &str) -> ModelResult<()> {
    let invalid = |field: &str, message: String| failure(path, field, message);
    for &field in TEXT_FIELDS.iter().chain(&[
        "title",
        "caption",
        "columnLabelField",
        "columnOrderField",
        "columnLimitField",
        "columnColorField",
        "columnSummaryField",
        "searchPlaceholder",
        "purpose",
        "unassignedRowLabel",
    ]) {
        if !options[field].is_null() && !text(&options[field]) {
            return Err(invalid(field, format!("{field} must be nonempty text.")));
        }
    }
    for field in [
        "compact",
        "showTitle",
        "showHeader",
        "showStats",
        "showFilters",
        "collapsible",
        "showUnmapped",
        "inferColumns",
        "reverse",
        "showProgress",
    ] {
        if !options[field].is_null() && !options[field].is_boolean() {
            return Err(invalid(field, format!("{field} must be a boolean.")));
        }
    }
    let sort = &options["sort"];
    if !sort.is_null()
        && sort
            .as_str()
            .is_none_or(|sort| !["order", "due", "progress", "label"].contains(&sort))
    {
        return Err(invalid(
            "sort",
            "sort must be order, due, progress or label.".into(),
        ));
    }
    let board_mode = &options["boardMode"];
    if !board_mode.is_null()
        && board_mode
            .as_str()
            .is_none_or(|mode| !["columns", "swimlanes", "owners"].contains(&mode))
    {
        return Err(invalid(
            "boardMode",
            "boardMode must be columns, swimlanes or owners.".into(),
        ));
    }
    if !options["cardColumns"].is_null() && !valid_card_columns(&options["cardColumns"]) {
        return Err(invalid(
            "cardColumns",
            "cardColumns must be \"auto\" or an integer from 1 to 6.".into(),
        ));
    }
    for field in ["defaultColumn", "unmappedColumn"] {
        if !options[field].is_null() && !column_id(&options[field]) {
            return Err(invalid(field, format!("{field} must name one column.")));
        }
    }
    if !options["progressMax"].is_null()
        && options["progressMax"]
            .as_f64()
            .is_none_or(|n| n <= 0.0 || n > 1_000_000_000.0)
    {
        return Err(invalid(
            "progressMax",
            "progressMax must be a positive number.".into(),
        ));
    }
    let nonempty = |value: &Value| value.as_str().is_some_and(|text| !text.is_empty());
    for field in ["itemAliases", "statusAliases"] {
        let value = &options[field];
        if !value.is_null()
            && value
                .as_array()
                .is_none_or(|list| list.is_empty() || list.len() > 4 || !list.iter().all(nonempty))
        {
            return Err(invalid(
                field,
                format!("{field} must list one to four dataset aliases."),
            ));
        }
    }
    for (field, limit) in [("detailFields", 32), ("badgeFields", 8)] {
        let value = &options[field];
        if value.is_null() {
            continue;
        }
        let list = value
            .as_array()
            .filter(|list| list.len() <= limit)
            .ok_or_else(|| {
                invalid(
                    field,
                    format!("{field} must be a list of at most {limit} fields."),
                )
            })?;
        for entry in list {
            if let Some(entry) = entry.as_object() {
                if entry
                    .keys()
                    .any(|key| !["field", "label"].contains(&key.as_str()))
                    || !entry.get("field").is_some_and(nonempty)
                    || entry
                        .get("label")
                        .filter(|value| !value.is_null())
                        .is_some_and(|value| !nonempty(value))
                {
                    return Err(invalid(
                        field,
                        format!("{field} entries accept only a field name and an optional label."),
                    ));
                }
            } else if !nonempty(entry) {
                return Err(invalid(
                    field,
                    format!("{field} entries must be field names or mappings."),
                ));
            }
        }
    }
    if !options["columns"].is_null() {
        let columns = options["columns"].as_object().ok_or_else(|| {
            invalid(
                "columns",
                "columns must map column IDs to labels or definitions.".into(),
            )
        })?;
        if columns.len() > 32 {
            return Err(invalid(
                "columns",
                "A kanban has at most 32 columns.".into(),
            ));
        }
        let mut defaults = 0;
        for (id, definition) in columns {
            if !column_id(&json!(id)) {
                return Err(invalid(
                    "columns",
                    "Column IDs must be nonempty text of at most 64 characters.".into(),
                ));
            }
            if definition.is_string() {
                if !text(definition) {
                    return Err(invalid(
                        "columns",
                        "Column labels must be nonempty text.".into(),
                    ));
                }
                continue;
            }
            let field = format!("columns.{id}");
            let Some(entries) = definition.as_object() else {
                return Err(invalid(
                    "columns",
                    format!("Column {id} must be a label or a definition mapping."),
                ));
            };
            for (key, value) in entries {
                if ![
                    "label",
                    "values",
                    "when",
                    "wipLimit",
                    "color",
                    "order",
                    "default",
                    "description",
                    "cardColumns",
                ]
                .contains(&key.as_str())
                {
                    return Err(invalid(&field, format!("Unknown column option: {key}")));
                }
                if value.is_null() {
                    continue;
                }
                let message = match key.as_str() {
                    "label" if !text(value) => "label must be nonempty text.",
                    "values"
                        if value.is_object()
                            || value.as_array().is_some_and(|list| {
                                list.len() > 32
                                    || list
                                        .iter()
                                        .any(|value| value.is_array() || value.is_object())
                            }) =>
                    {
                        "values must be up to 32 scalar values."
                    }
                    "when" => {
                        let Some(expression) =
                            value.as_str().filter(|value| !value.trim().is_empty())
                        else {
                            return Err(invalid(
                                &field,
                                format!("Column {id} when must be a nonempty expression."),
                            ));
                        };
                        expression_fields(expression, path)?;
                        continue;
                    }
                    "wipLimit"
                        if value
                            .as_u64()
                            .is_none_or(|limit| !(1..=1000).contains(&limit)) =>
                    {
                        "wipLimit must be an integer from 1 to 1000."
                    }
                    "color"
                        if value
                            .as_str()
                            .and_then(|color| color.strip_prefix('#'))
                            .is_none_or(|color| {
                                !(3..=8).contains(&color.len())
                                    || !color.bytes().all(|byte| byte.is_ascii_hexdigit())
                            }) =>
                    {
                        "color must be a hex color such as #2f7d63."
                    }
                    "order" if value.as_f64().is_none_or(|order| order.abs() > 1_000_000.0) => {
                        "order must be a finite number."
                    }
                    "default" if !value.is_boolean() => "default must be a boolean.",
                    "description" if !value.is_string() => "description must be text.",
                    "cardColumns" if !valid_card_columns(value) => {
                        "cardColumns must be \"auto\" or an integer from 1 to 6."
                    }
                    _ => continue,
                };
                return Err(invalid(&field, format!("Column {id} {message}")));
            }
            if definition["default"] == true {
                defaults += 1;
            }
        }
        if defaults > 1 {
            return Err(invalid(
                "columns",
                "Only one column can be the default.".into(),
            ));
        }
    }
    if !options["rows"].is_null() {
        let rows = options["rows"].as_object().ok_or_else(|| {
            invalid(
                "rows",
                "rows must map swimlane IDs to labels or definitions.".into(),
            )
        })?;
        if rows.len() > 32 {
            return Err(invalid(
                "rows",
                "A kanban has at most 32 swimlanes.".into(),
            ));
        }
        for (id, definition) in rows {
            if !column_id(&json!(id)) {
                return Err(invalid(
                    "rows",
                    "Swimlane IDs must be nonempty text of at most 64 characters.".into(),
                ));
            }
            if definition.is_string() {
                if !text(definition) {
                    return Err(invalid(
                        "rows",
                        "Swimlane labels must be nonempty text.".into(),
                    ));
                }
                continue;
            }
            let field = format!("rows.{id}");
            let Some(entries) = definition.as_object() else {
                return Err(invalid(
                    "rows",
                    format!("Swimlane {id} must be a label or a definition mapping."),
                ));
            };
            for (key, value) in entries {
                if ![
                    "label",
                    "values",
                    "color",
                    "order",
                    "collapsed",
                    "description",
                ]
                .contains(&key.as_str())
                {
                    return Err(invalid(&field, format!("Unknown swimlane option: {key}")));
                }
                if value.is_null() {
                    continue;
                }
                let message = match key.as_str() {
                    "label" if !text(value) => "label must be nonempty text.",
                    "values"
                        if value.is_object()
                            || value.as_array().is_some_and(|list| {
                                list.len() > 32
                                    || list
                                        .iter()
                                        .any(|value| value.is_array() || value.is_object())
                            }) =>
                    {
                        "values must be up to 32 scalar values."
                    }
                    "color"
                        if value
                            .as_str()
                            .and_then(|color| color.strip_prefix('#'))
                            .is_none_or(|color| {
                                !(3..=8).contains(&color.len())
                                    || !color.bytes().all(|byte| byte.is_ascii_hexdigit())
                            }) =>
                    {
                        "color must be a hex color such as #2f7d63."
                    }
                    "order" if value.as_f64().is_none_or(|order| order.abs() > 1_000_000.0) => {
                        "order must be a finite number."
                    }
                    "collapsed" if !value.is_boolean() => "collapsed must be a boolean.",
                    "description" if !value.is_string() => "description must be text.",
                    _ => continue,
                };
                return Err(invalid(&field, format!("Swimlane {id} {message}")));
            }
        }
    }
    if !options["statusMap"].is_null() {
        let status_map = options["statusMap"]
            .as_object()
            .filter(|map| map.len() <= 64)
            .ok_or_else(|| {
                invalid(
                    "statusMap",
                    "statusMap must map at most 64 status values to columns.".into(),
                )
            })?;
        for (key, value) in status_map {
            if key.is_empty() {
                return Err(invalid(
                    "statusMap",
                    "statusMap keys must be nonempty text.".into(),
                ));
            }
            if !column_id(value) {
                return Err(invalid(
                    "statusMap",
                    "statusMap values must name columns.".into(),
                ));
            }
        }
    }
    Ok(())
}

fn aliases<'a>(value: &'a Value, default: &'a str) -> Vec<&'a str> {
    value
        .as_array()
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_else(|| vec![default])
}

pub(super) fn check_scene(
    options: &Value,
    datasets: &Map<String, Value>,
    observed: impl Fn(&Value) -> Option<BTreeSet<String>>,
    path: &str,
) -> ModelResult<()> {
    let invalid = |field: &str, message: String| failure(path, field, message);
    let mut item_fields = BTreeSet::new();
    for alias in aliases(&options["itemAliases"], "items") {
        let dataset = datasets.get(alias).ok_or_else(|| {
            invalid(
                "itemAliases",
                format!("No dataset is bound to item alias: {alias}"),
            )
        })?;
        if let Some(fields) = observed(dataset) {
            item_fields.extend(fields);
        }
    }
    let mut known = BTreeSet::new();
    for alias in aliases(&options["statusAliases"], "statuses") {
        if let Some(dataset) = datasets.get(alias) {
            if let Some(index) = values(&dataset["columns"])
                .iter()
                .position(|column| column["meta"] == "id")
            {
                known.extend(
                    values(&dataset["rows"])
                        .iter()
                        .filter_map(|row| row.get(index)?.as_str())
                        .filter(|id| !id.is_empty()),
                );
            }
        } else if !options["statusAliases"].is_null() {
            return Err(invalid(
                "statusAliases",
                format!("No dataset is bound to status alias: {alias}"),
            ));
        }
    }
    if known.len() > 32 {
        return Err(invalid(
            "statusAliases",
            "A kanban has at most 32 columns; narrow the statuses query.".into(),
        ));
    }
    let mut defaults = Vec::new();
    let mut fields = BTreeSet::new();
    for (id, value) in options["columns"].as_object().into_iter().flatten() {
        known.insert(id);
        if value["default"] == true {
            defaults.push(id);
        }
        if let Some(when) = value["when"].as_str() {
            fields.extend(expression_fields(when, path)?);
        }
    }
    if known.len() > 32 {
        return Err(invalid(
            "columns",
            "A kanban has at most 32 columns; narrow the statuses query.".into(),
        ));
    }
    let mapped = options["statusMap"]
        .as_object()
        .into_iter()
        .flat_map(|map| map.values())
        .filter_map(Value::as_str)
        .collect::<BTreeSet<_>>();
    if !known.is_empty() {
        if let Some(target) = mapped.difference(&known).next() {
            return Err(invalid(
                "statusMap",
                format!("statusMap names an undeclared column: {target}"),
            ));
        }
    }
    known.extend(mapped);
    for field in ["defaultColumn", "unmappedColumn"] {
        if let Some(target) = options[field]
            .as_str()
            .filter(|target| !known.contains(target))
        {
            return Err(invalid(
                field,
                format!("{field} names an undeclared column: {target}"),
            ));
        }
    }
    if let (Some(configured), Some(flagged)) = (options["defaultColumn"].as_str(), defaults.first())
    {
        if configured != flagged.as_str() {
            return Err(invalid(
                "defaultColumn",
                "defaultColumn conflicts with the column marked default.".into(),
            ));
        }
    }
    if !item_fields.is_empty() {
        fields.extend(
            TEXT_FIELDS
                .iter()
                .filter_map(|field| options[*field].as_str())
                .map(str::to_owned),
        );
        for key in ["detailFields", "badgeFields"] {
            fields.extend(
                values(&options[key])
                    .iter()
                    .filter_map(|field| field.as_str().or_else(|| field["field"].as_str()))
                    .map(str::to_owned),
            );
        }
        if let Some(field) = fields
            .iter()
            .find(|field| !field.starts_with('$') && !item_fields.contains(*field))
        {
            return Err(invalid(
                "statusField",
                format!(
                    "Kanban field is not a property of the selected records: {field}{}",
                    suggestion(field, &item_fields)
                ),
            ));
        }
    }
    Ok(())
}

pub(super) fn suggestion(field: &str, names: &BTreeSet<String>) -> String {
    let distance = |name: &str| {
        let mut previous: Vec<_> = (0..=name.chars().count()).collect();
        for (i, a) in field.chars().enumerate() {
            let mut current = vec![i + 1];
            for (j, b) in name.chars().enumerate() {
                current.push(
                    (current[j] + 1)
                        .min(previous[j + 1] + 1)
                        .min(previous[j] + usize::from(a != b)),
                );
            }
            previous = current;
        }
        *previous.last().unwrap()
    };
    names
        .iter()
        .map(|name| (distance(name), name))
        .filter(|(distance, _)| *distance < 3)
        .min()
        .map_or_else(String::new, |(_, name)| format!(". Did you mean {name}?"))
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Number,
    String,
    Word,
    Symbol,
    Eof,
}

struct Token<'a> {
    kind: Kind,
    text: &'a str,
    offset: usize,
    field: Option<String>,
}

struct Expression<'a> {
    source: &'a str,
    path: &'a str,
    tokens: Vec<Token<'a>>,
    position: usize,
    fields: BTreeSet<String>,
}

fn expression_fields(source: &str, path: &str) -> ModelResult<BTreeSet<String>> {
    let mut parser = Expression {
        source,
        path,
        tokens: Vec::new(),
        position: 0,
        fields: BTreeSet::new(),
    };
    if source.trim().is_empty() {
        return Err(parser.failure("Status expressions cannot be empty.", 0));
    }
    if source.encode_utf16().count() > 512 {
        return Err(parser.failure("Status expressions are limited to 512 characters.", 0));
    }
    parser.tokenize()?;
    parser.binary(0, 0)?;
    if parser.peek().kind != Kind::Eof {
        return Err(parser.at(format!("Unexpected token: {}", parser.peek().text)));
    }
    Ok(parser.fields)
}

impl<'a> Expression<'a> {
    fn failure(&self, message: impl Into<String>, offset: usize) -> ModelError {
        let mut failure = error("INVALID_PRESENTATION", message);
        failure.details = json!({"offset":self.source[..offset].encode_utf16().count()});
        if !self.path.is_empty() {
            failure.details["path"] = json!(self.path);
        }
        failure
    }
    fn at(&self, message: impl Into<String>) -> ModelError {
        self.failure(message, self.peek().offset)
    }
    fn peek(&self) -> &Token<'a> {
        &self.tokens[self.position]
    }
    fn take(&mut self, text: &str) -> bool {
        if self.peek().text != text {
            return false;
        }
        self.position += 1;
        true
    }
    fn require(&mut self, text: &str, message: impl Into<String>) -> ModelResult<()> {
        if self.take(text) {
            Ok(())
        } else {
            Err(self.at(message))
        }
    }
    fn tokenize(&mut self) -> ModelResult<()> {
        static NUMBER: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?").unwrap());
        let source = self.source;
        let mut at = 0;
        while at < source.len() {
            let tail = &source[at..];
            let ch = tail.chars().next().unwrap();
            if matches!(ch, ' ' | '\t' | '\r' | '\n') {
                at += ch.len_utf8();
                continue;
            }
            let start = at;
            let mut field = None;
            let kind = if ch.is_ascii_digit() {
                at += NUMBER.find(tail).unwrap().end();
                if source[start..at]
                    .parse::<f64>()
                    .ok()
                    .is_none_or(|value| !value.is_finite())
                {
                    return Err(self.failure("Invalid number.", start));
                }
                Kind::Number
            } else if ch == '\'' || ch == '"' {
                at += 1;
                let mut decoded = Vec::new();
                loop {
                    let current = source[at..]
                        .chars()
                        .next()
                        .ok_or_else(|| self.failure("Unclosed status string.", start))?;
                    let current_at = at;
                    at += current.len_utf8();
                    if current == ch {
                        break;
                    }
                    if matches!(current, '\r' | '\n') {
                        return Err(self.failure("Status strings cannot span lines.", current_at));
                    }
                    let mut next = current;
                    if current == '\\' {
                        let escape = source[at..]
                            .chars()
                            .next()
                            .ok_or_else(|| self.failure("Unfinished string escape.", at))?;
                        at += escape.len_utf8();
                        match escape {
                            'n' => next = '\n',
                            'r' => next = '\r',
                            't' => next = '\t',
                            'u' => {
                                let slice = source.get(at..at + 4).ok_or_else(|| {
                                    self.failure("Unfinished Unicode escape.", at - 1)
                                })?;
                                let unit = u16::from_str_radix(slice, 16)
                                    .map_err(|_| self.failure("Invalid Unicode escape.", at - 1))?;
                                decoded.push(unit);
                                at += 4;
                                continue;
                            }
                            _ => next = escape,
                        }
                    }
                    decoded.extend(next.encode_utf16(&mut [0; 2]).iter().copied());
                }
                field = Some(String::from_utf16_lossy(&decoded));
                Kind::String
            } else if ch.is_ascii_alphabetic() || !ch.is_ascii() || matches!(ch, '_' | '$') {
                at += tail
                    .chars()
                    .take_while(|ch| {
                        ch.is_ascii_alphanumeric()
                            || !ch.is_ascii()
                            || matches!(ch, '_' | '$' | '-')
                    })
                    .map(char::len_utf8)
                    .sum::<usize>();
                Kind::Word
            } else if ["&&", "||", "==", "!=", ">=", "<="]
                .iter()
                .any(|op| tail.starts_with(op))
            {
                at += 2;
                Kind::Symbol
            } else if "!><+-*/%()[],".contains(ch) {
                at += 1;
                Kind::Symbol
            } else {
                return Err(
                    self.failure(format!("Invalid character in status expression: {ch}"), at)
                );
            };
            self.tokens.push(Token {
                kind,
                text: &source[start..at],
                offset: start,
                field,
            });
            if self.tokens.len() >= 256 {
                return Err(self.failure("Status expressions are limited to 256 tokens.", at));
            }
        }
        self.tokens.push(Token {
            kind: Kind::Eof,
            text: "",
            offset: at,
            field: None,
        });
        Ok(())
    }

    fn binary(&mut self, level: usize, depth: usize) -> ModelResult<()> {
        const LEVELS: &[&[&str]] = &[
            &["||", "or"],
            &["&&", "and"],
            &[],
            &["in", "==", "!=", ">", "<", ">=", "<="],
            &["+", "-"],
            &["*", "/", "%"],
        ];
        if level == LEVELS.len() {
            while ["!", "-", "+"].contains(&self.peek().text) {
                self.position += 1;
            }
            return self.primary(depth);
        }
        if level == 2 {
            while self.take("not") {}
        }
        self.binary(level + 1, depth)?;
        loop {
            if level == 3
                && self.peek().text == "not"
                && self
                    .tokens
                    .get(self.position + 1)
                    .is_some_and(|token| token.text == "in")
            {
                self.position += 2;
            } else if LEVELS[level].contains(&self.peek().text) {
                self.position += 1;
            } else {
                break;
            }
            self.binary(level + 1, depth)?;
            if level == 3 {
                break;
            }
        }
        Ok(())
    }

    fn primary(&mut self, depth: usize) -> ModelResult<()> {
        if depth >= 32 {
            return Err(self.at("Status expression nesting is too deep."));
        }
        match self.peek().kind {
            Kind::Eof => return Err(self.at("Expected a value.")),
            Kind::Number | Kind::String => {
                self.position += 1;
                return Ok(());
            }
            _ => {}
        }
        if self.take("(") {
            self.binary(0, depth + 1)?;
            return self.require(")", "Expected a closing parenthesis.");
        }
        if self.take("[") {
            if self.take("]") {
                return Ok(());
            }
            loop {
                self.binary(0, depth + 1)?;
                if !self.take(",") || self.peek().text == "]" {
                    break;
                }
            }
            return self.require("]", "Expected a closing list bracket.");
        }
        let token = self.peek();
        let name = token.text;
        let offset = token.offset;
        if token.kind != Kind::Word {
            return Err(self.at(format!("Unexpected token: {name}")));
        }
        self.position += 1;
        if ["true", "false", "null", "undefined"].contains(&name) {
            return Ok(());
        }
        if ["and", "or", "not", "in"].contains(&name) {
            return Err(self.failure(format!("Unexpected keyword: {name}"), offset));
        }
        if !self.take("(") {
            self.fields.insert(name.to_owned());
            return Ok(());
        }
        match name {
            "field" => {
                let field = self
                    .peek()
                    .field
                    .as_deref()
                    .filter(|value| !value.is_empty())
                    .ok_or_else(|| self.at("field() needs one quoted field name."))?;
                self.fields
                    .insert(field.split('.').next().unwrap().to_owned());
                self.position += 1;
            }
            "empty" | "missing" | "length" | "contains" | "startsWith" | "endsWith" => {
                let arity = if ["contains", "startsWith", "endsWith"].contains(&name) {
                    2
                } else {
                    1
                };
                self.binary(0, depth + 1)?;
                for _ in 1..arity {
                    self.require(",", format!("{name}() needs {arity} arguments."))?;
                    self.binary(0, depth + 1)?;
                }
                if self.peek().text == "," {
                    return Err(self.at(format!("{name}() needs {arity} arguments.")));
                }
            }
            _ => return Err(self.failure(format!("Unknown status function: {name}"), offset)),
        }
        self.require(")", "Expected a closing parenthesis.")
    }
}
