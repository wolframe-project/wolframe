//! Tidies the source, with typstyle and its usual style.

use std::ops::Range;

use serde::Serialize;
use typstyle_core::Typstyle;

use crate::{Change, Core, Diagnostic, File, file_id, files};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Formatted {
    Change(Change),
    /// It is tidy already.
    Same,
    /// It can't be read, here.
    Error(Diagnostic),
}

impl Core {
    /// Tidies a file, or if something is selected the smallest whole piece around it. None: it
    /// isn't Typst.
    pub fn format(&self, path: &str, from: usize, to: usize) -> Option<Formatted> {
        let File::Typst(source) = self.files.get(&file_id(path).ok()?)? else { return None };
        let lines = source.lines();
        let picked = files::to_bytes(lines, from)?..files::to_bytes(lines, to)?;
        let style = Typstyle::default();
        let done = if picked.is_empty() {
            let all = 0..lines.len_bytes();
            style.format_source(source.clone()).render().map(|text| (all, text))
        } else {
            style.format_source_range(source.clone(), picked).map(|r| (r.source_range, r.content))
        };
        let Ok((range, text)) = done else {
            // the first error in what is selected, or of the file
            let (errors, _) = source.root().errors_and_warnings();
            let inside = |r: &Range<usize>| r.start < to && from < r.end;
            let all: Vec<_> =
                errors.into_iter().filter_map(|e| Some((self.utf16_range(e.span)?, e))).collect();
            let (range, e) = all.iter().find(|(r, _)| inside(r)).or(all.first())?;
            return Some(Formatted::Error(Diagnostic {
                severity: "error",
                message: e.message.to_string(),
                hints: e.hints.iter().map(|h| h.v.to_string()).collect(),
                path: Some(path.into()),
                from: range.start,
                to: range.end,
                fixes: vec![],
            }));
        };
        if source.text()[range.clone()] == text {
            return Some(Formatted::Same);
        }
        let [from, to] = [range.start, range.end].map(|at| lines.byte_to_utf16(at));
        Some(Formatted::Change(Change { path: path.into(), from: from?, to: to?, text }))
    }
}
