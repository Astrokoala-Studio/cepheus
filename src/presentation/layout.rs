use super::view_model::{compile, presentation_layout};
use super::*;
use crate::core::parse_source;
use serde_json::Map;
use std::{fs, io::Write, path::Path};

pub fn save_presentation_layout(project: &Path, input: &Value) -> ModelResult<Value> {
    let invalid = |message| error("INVALID_LAYOUT", message);
    let io_failure = |failure: std::io::Error| {
        let mut result = error("LAYOUT_IO", "Cannot save the layout.");
        result.details = json!({"message":failure.to_string()});
        result
    };
    if input.as_object().is_none_or(|map| {
        map.keys().any(|key| {
            !["presentation", "expectedRevision", "positions", "clear"].contains(&key.as_str())
        })
    }) {
        return Err(invalid("Unknown layout update field."));
    }
    let path = input["presentation"]
        .as_str()
        .filter(|path| path.ends_with(".cepv"))
        .ok_or_else(|| invalid("Saving layout requires a .cepv ViewModel."))?;
    let revision = input["expectedRevision"]
        .as_str()
        .filter(|value| {
            value.len() == 64
                && value
                    .bytes()
                    .all(|ch| ch.is_ascii_digit() || (b'a'..=b'f').contains(&ch))
        })
        .ok_or_else(|| invalid("Saving layout requires the current presentation revision."))?;
    if input.get("clear").is_some_and(|value| !value.is_boolean()) {
        return Err(invalid("clear must be boolean."));
    }
    let clear = input["clear"] == true;
    let patch = input["positions"].as_object();
    if clear && !input["positions"].is_null()
        || !clear && patch.is_none_or(|map| map.is_empty() || map.len() > 200)
    {
        return Err(invalid(
            "Provide positions to update (null resets a node), or clear: true.",
        ));
    }
    if let Some(patch) = patch {
        let points: Map<_, _> = patch
            .iter()
            .filter(|(_, value)| !value.is_null())
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        presentation_layout(&json!({"positions":points}))?;
        if patch
            .keys()
            .any(|key| key.is_empty() || key.encode_utf16().count() > 256)
        {
            return Err(invalid("Invalid node ID."));
        }
    }
    let root = fs::canonicalize(project).map_err(io_failure)?;
    let lock_path = root.join(".cepheus-update.lock");
    if fs::symlink_metadata(&lock_path).is_ok_and(|meta| !meta.is_file()) {
        return Err(invalid("Update lock must be a regular project file."));
    }
    let _lock = crate::core::write_lock(&root).map_err(|mut failure| {
        failure.code = "LAYOUT_IO".into();
        failure
    })?;
    let document = PresentationDocument::load(&root, path)?;
    if document.revision != revision {
        return Err(error(
            "PRESENTATION_CHANGED",
            "The ViewModel changed. Review the refreshed layout and try again.",
        ));
    }
    let view = &document.spec["views"][0];
    if !matches!(
        view["module"].as_str(),
        Some("builtin:flow" | "builtin:diagram" | "builtin:relation-map")
    ) {
        return Err(invalid("This presentation has no editable node layout."));
    }
    let mut positions = if clear {
        Map::new()
    } else {
        view["options"]["layout"]["positions"]
            .as_object()
            .cloned()
            .unwrap_or_default()
    };
    if let Some(patch) = patch {
        for (key, value) in patch {
            if value.is_null() {
                positions.shift_remove(key);
            } else {
                positions.insert(key.clone(), value.clone());
            }
        }
    }
    let layout = presentation_layout(&json!({"positions":positions}))?;
    let file = project_file(&root, path)?;
    let original_bytes = bounded_read(&file, 1024 * 1024).map_err(io_failure)?;
    if sha(&original_bytes) != revision {
        return Err(error(
            "PRESENTATION_CHANGED",
            "The ViewModel changed before saving.",
        ));
    }
    let original = std::str::from_utf8(&original_bytes)
        .map_err(|_| invalid("ViewModel source must be UTF-8."))?;
    let parsed = parse_source(path, original, revision, 32, true)?;
    let declaration = parsed
        .declarations
        .iter()
        .find(|value| value["type"] == "ViewModel" && value["kind"] == "object")
        .ok_or_else(|| invalid("A .cepv file needs a ViewModel declaration."))?;
    let unit = parsed.unit.as_deref().unwrap_or("  ");
    let newline = if original.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut replacement = if positions.is_empty() {
        String::new()
    } else {
        let fields = Map::from_iter([("layout".to_owned(), layout.clone())]);
        crate::codec::encode_cep_fields(&fields, unit, 1, 32, false)?.replace('\n', newline)
    };
    let range = &declaration["editRanges"]["layout"];
    let offsets = original
        .char_indices()
        .map(|(byte, ch)| (byte, ch.len_utf16()))
        .chain(std::iter::once((original.len(), 0)))
        .scan(0, |utf16, (byte, length)| {
            let pair = (*utf16, byte);
            *utf16 += length;
            Some(pair)
        });
    let next = if let (Some(start), Some(end)) = (range["start"].as_u64(), range["end"].as_u64()) {
        let expected_start = start as usize;
        let expected_end = end as usize;
        let mut offsets = offsets
            .skip_while(|(utf16, _)| *utf16 < expected_start)
            .take_while(|(utf16, _)| *utf16 <= expected_end);
        let (_, start) = offsets
            .next()
            .filter(|(utf16, _)| *utf16 == expected_start)
            .ok_or_else(|| invalid("Invalid layout source range."))?;
        let mut comments_at = Vec::new();
        let mut end = start;
        for (utf16, byte) in offsets {
            if utf16 == expected_end {
                end = byte;
                break;
            }
            if parsed.comment_offsets.contains(&utf16) {
                comments_at.push(byte);
            }
        }
        if end == start && expected_end != expected_start {
            return Err(invalid("Invalid layout source range."));
        }
        let tail = original
            .get(end..)
            .ok_or_else(|| invalid("Invalid layout source range."))?;
        let after_line = if tail.starts_with("\r\n") {
            end + 2
        } else if tail.starts_with('\n') {
            end + 1
        } else {
            end
        };
        if after_line == end && replacement.ends_with(newline) {
            replacement.truncate(replacement.len() - newline.len());
        }
        let mut comments = String::new();
        for offset in comments_at {
            let Some(comment) = original.get(offset..) else {
                continue;
            };
            comments.push_str(unit);
            if let Some(line_end) = comment.find('\n') {
                comments.push_str(comment[..=line_end].trim_start());
            } else {
                comments.push_str(comment.trim_start());
                comments.push_str(newline);
            }
        }
        let mut next = original.to_owned();
        if !original.is_char_boundary(start) {
            return Err(invalid("Invalid layout source range."));
        }
        next.replace_range(start..after_line, &format!("{comments}{replacement}"));
        next
    } else if !positions.is_empty() {
        let first_line = declaration["origin"]["line"].as_u64().unwrap_or(1) as usize;
        let subsequent = parsed
            .declarations
            .iter()
            .filter_map(|value| value["origin"]["line"].as_u64())
            .map(|line| line as usize)
            .filter(|line| *line > first_line)
            .min();
        if let Some(line) = subsequent {
            let offset = original
                .match_indices('\n')
                .nth(line.saturating_sub(2))
                .map_or(original.len(), |(at, _)| at + 1);
            format!(
                "{}{replacement}{}",
                &original[..offset],
                &original[offset..]
            )
        } else {
            let separator = if original.ends_with('\n') {
                ""
            } else {
                newline
            };
            format!("{original}{separator}{replacement}")
        }
    } else {
        original.to_owned()
    };
    if next.len() > 1024 * 1024 {
        return Err(invalid(
            "Saving layout would exceed the 1 MiB ViewModel limit.",
        ));
    }
    let next_revision = sha(&next);
    let mut after = compile(path, &next, &next_revision)?.spec;
    let mut before = compile(path, original, revision)?.spec;
    after.as_object_mut().unwrap().shift_remove("layout");
    before.as_object_mut().unwrap().shift_remove("layout");
    if crate::core::canonical(&after) != crate::core::canonical(&before) {
        return Err(invalid("Layout edit changed ViewModel bindings."));
    }
    let changed = next != original;
    if changed {
        let parent = file
            .parent()
            .ok_or_else(|| invalid("Missing ViewModel parent directory."))?;
        let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(io_failure)?;
        staged
            .as_file()
            .set_permissions(fs::metadata(&file).map_err(io_failure)?.permissions())
            .map_err(io_failure)?;
        staged.write_all(next.as_bytes()).map_err(io_failure)?;
        staged.as_file().sync_all().map_err(io_failure)?;
        let current = project_file(&root, path)?;
        if current != file
            || sha(bounded_read(&current, 1024 * 1024).map_err(io_failure)?) != revision
        {
            return Err(error(
                "PRESENTATION_CHANGED",
                "The ViewModel changed before replacement.",
            ));
        }
        staged
            .persist(file)
            .map_err(|failure| io_failure(failure.error))?;
    }
    Ok(json!({"layout":layout,"revision":next_revision,"changed":changed}))
}
