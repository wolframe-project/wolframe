//! Help while writing: completion, hover, definitions, highlighting, jumps to and from the pages.

use serde::Serialize;
use typst::World;
use typst::WorldExt;
use typst::introspection::PagedPosition;
use typst::layout::{Abs, Point};
use typst::syntax::{FileId, LinkedNode, Side, Source, highlight};
use typst_ide::{CompletionKind, Definition, Tooltip};

use crate::{Core, file_id, files, path_of};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Completion {
    pub kind: &'static str,
    pub label: String,
    /// What is inserted, with `${…}` for the places to fill in; None = the label.
    pub apply: Option<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hover {
    pub code: bool,
    pub text: String,
}

/// A range in a file.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Target {
    pub path: String,
    pub from: usize,
    pub to: usize,
}

/// A stretch of text and the kind of thing it is (Typst's CSS class, "typ-heading").
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Highlight {
    pub from: usize,
    pub to: usize,
    pub class: &'static str,
}

/// On a page (from 0), in pt from its top left.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Place {
    pub page: usize,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Jump {
    File { path: String, pos: usize },
    Url(String),
    Place(Place),
}

impl From<PagedPosition> for Place {
    fn from(p: PagedPosition) -> Self {
        Place { page: p.page.get() - 1, x: p.point.x.to_pt(), y: p.point.y.to_pt() }
    }
}

impl Core {
    fn at(&self, path: &str, pos: usize) -> Option<(Source, usize)> {
        let source = self.source(file_id(path).ok()?).ok()?;
        let byte = files::to_bytes(source.lines(), pos)?;
        Some((source, byte))
    }

    /// The completions, and the position the text they replace starts at.
    pub fn complete(
        &self,
        path: &str,
        pos: usize,
        explicit: bool,
    ) -> Option<(usize, Vec<Completion>)> {
        let (source, cursor) = self.at(path, pos)?;
        let (from, list) =
            typst_ide::autocomplete(self, self.doc.as_ref(), &source, cursor, explicit)?;
        let list = list
            .into_iter()
            .map(|c| Completion {
                kind: match c.kind {
                    CompletionKind::Syntax => "syntax",
                    CompletionKind::Func => "func",
                    CompletionKind::Type => "type",
                    CompletionKind::Param => "param",
                    CompletionKind::Constant => "constant",
                    CompletionKind::Path => "path",
                    CompletionKind::Package => "package",
                    CompletionKind::Label => "label",
                    CompletionKind::Font => "font",
                    CompletionKind::Symbol(_) => "symbol",
                },
                label: c.label.into(),
                apply: c.apply.map(Into::into),
                detail: c.detail.map(Into::into),
            })
            .collect();
        Some((source.lines().byte_to_utf16(from)?, list))
    }

    pub fn hover(&self, path: &str, pos: usize) -> Option<Hover> {
        let (source, cursor) = self.at(path, pos)?;
        let tip = typst_ide::tooltip(self, self.doc.as_ref(), &source, cursor, Side::After)?;
        Some(match tip {
            Tooltip::Text(t) => Hover { code: false, text: t.into() },
            Tooltip::Code(t) => Hover { code: true, text: t.into() },
        })
    }

    /// None also for what Typst itself defines.
    pub fn definition(&self, path: &str, pos: usize) -> Option<Target> {
        let (source, cursor) = self.at(path, pos)?;
        match typst_ide::definition(self, self.doc.as_ref(), &source, cursor, Side::After)? {
            Definition::Span(span) => {
                let range = self.range(span)?;
                let file = self.source(span.id()?).ok()?;
                let range = files::to_utf16(file.text(), range)?;
                Some(Target { path: path_of(file.id()), from: range.start, to: range.end })
            }
            Definition::File(id) => Some(Target { path: path_of(id), from: 0, to: 0 }),
            Definition::Std(_) => None,
        }
    }

    pub fn highlight(&self, path: &str, from: usize, to: usize) -> Vec<Highlight> {
        fn walk(node: &LinkedNode, from: usize, to: usize, out: &mut Vec<(usize, usize, &'static str)>) {
            let range = node.range();
            if range.end <= from || range.start >= to {
                return;
            }
            if let Some(tag) = highlight(node) {
                out.push((range.start, range.end, tag.css_class()));
            }
            for child in node.children() {
                walk(&child, from, to, out);
            }
        }
        let Some((source, from)) = self.at(path, from) else { return vec![] };
        let lines = source.lines();
        let to = files::to_bytes(lines, to).unwrap_or(lines.len_bytes());
        let mut out = vec![];
        walk(&LinkedNode::new(source.root()), from, to, &mut out);
        out.into_iter()
            .filter_map(|(a, b, class)| {
                Some(Highlight { from: lines.byte_to_utf16(a)?, to: lines.byte_to_utf16(b)?, class })
            })
            .collect()
    }

    /// Where a click on a page leads: into the text, along a link, or to another place.
    pub fn jump_from_click(&self, page: usize, x: f64, y: f64) -> Option<Jump> {
        let position = PagedPosition {
            page: (page + 1).try_into().ok()?,
            point: Point::new(Abs::pt(x), Abs::pt(y)),
        };
        Some(match typst_ide::jump_from_click(self, self.doc.as_ref()?, &position)? {
            typst_ide::Jump::File(id, byte) => {
                Jump::File { path: path_of(id), pos: self.pos(id, byte)? }
            }
            typst_ide::Jump::Url(url) => Jump::Url(url.as_str().into()),
            typst_ide::Jump::Position(p) => Jump::Place(p.into()),
        })
    }

    fn pos(&self, id: FileId, byte: usize) -> Option<usize> {
        self.source(id).ok()?.lines().byte_to_utf16(byte)
    }

    /// Where the text at the cursor is on the pages.
    pub fn jump_from_cursor(&self, path: &str, pos: usize) -> Vec<Place> {
        let (Some((source, cursor)), Some(doc)) = (self.at(path, pos), &self.doc) else {
            return vec![];
        };
        typst_ide::jump_from_cursor(doc, &source, cursor).into_iter().map(Into::into).collect()
    }
}
