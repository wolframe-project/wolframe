//! What would solve a problem: small changes, worked out from Typst's message and the text around
//! it. Offered only where it is clear what was meant, and never done without being asked.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use serde::Serialize;
use typst::World;
use typst::diag::SourceDiagnostic;
use typst::foundations::Value;
use typst::syntax::ast;
use typst::syntax::{FileId, LinkedNode, Source, SyntaxKind, VirtualRoot, is_valid_label_literal_id};

use crate::names::{relative, walk};
use crate::{Change, Core, path_of};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fix {
    /// What it does; code is between ` and `.
    pub label: String,
    /// All in the file of the problem.
    pub changes: Vec<Change>,
}

/// A `Fix` in bytes.
type Draft = (String, Vec<(Range<usize>, String)>);

/// Works out the fixes of one compile.
pub(crate) struct Fixer<'a> {
    core: &'a Core,
    /// Where labels and keys of sources are defined. Only looked for once it is needed.
    labels: Option<Vec<String>>,
    /// Which files a file reads, like the above.
    reads: Option<HashMap<FileId, Vec<FileId>>>,
}

impl<'a> Fixer<'a> {
    pub fn new(core: &'a Core) -> Self {
        Self { core, labels: None, reads: None }
    }

    pub fn fixes(&mut self, d: &SourceDiagnostic) -> Vec<Fix> {
        self.find(d).unwrap_or_default()
    }

    fn find(&mut self, d: &SourceDiagnostic) -> Option<Vec<Fix>> {
        let id = d.span.id().filter(|id| *id.root() == VirtualRoot::Project)?;
        let source = self.core.source(id).ok()?;
        let range = self.core.range_of(d.span)?;
        let drafts = self.drafts(d, &source, range)?;
        let fix = |(label, edits): Draft| {
            let changes = edits.into_iter().map(|(r, text)| self.core.change((id, r, text)));
            Some(Fix { label, changes: changes.collect::<Option<_>>()? })
        };
        drafts.into_iter().map(fix).collect()
    }

    fn drafts(&mut self, d: &SourceDiagnostic, source: &Source, at: Range<usize>) -> Option<Vec<Draft>> {
        let message = d.message.as_str();
        let hinted = |text: &str| d.hints.iter().any(|h| h.v.contains(text));
        let text = source.text();
        let root = LinkedNode::new(source.root());
        let node = cover(root.clone(), &at);
        let here = &text[at.clone()];

        if let Some(name) = message.strip_prefix("unknown variable: ") {
            return Some(self.unknown(source, &node, name, hinted("in the standard library")));
        }
        if message == "unknown symbol modifier" {
            // `arrow.rihgt`: what `arrow` can be followed by
            let whole = node.parent()?.get().full_text();
            let mut parts = whole.rsplit_once('.')?.0.split('.').peekable();
            let scope = match parts.next_if_eq(&"sym") {
                Some(_) => self.core.library.global.scope().get("sym")?.read().scope()?,
                None => self.core.library.math.scope(),
            };
            let Value::Symbol(symbol) = scope.get(parts.next()?)?.read() else { return None };
            let symbol = parts.try_fold(symbol.clone(), |s, part| s.modified((), part).ok())?;
            return Some(vec![write(at, nearest(here, symbol.modifiers())?)]);
        }
        if message.contains(" does not contain ") || message == "unresolved import" {
            let known = self.known(source, at.end);
            return Some(vec![write(at, nearest(here, known.iter().map(String::as_str))?)]);
        }
        if message.starts_with("unexpected argument: ") {
            let name = node.cast::<ast::Named>()?.name();
            let pos = source.lines().byte_to_utf16(at.start)?;
            let params = self.core.signature(&path_of(source.id()), pos)?.doc.params?;
            let named = params.iter().filter(|p| p.named).map(|p| p.name.as_str());
            let near = nearest(name.as_str(), named)?.to_string();
            return Some(vec![write(at.start..at.start + name.as_str().len(), &near)]);
        }
        if message.starts_with("expected ") && message.contains("length") && message.contains(", found ") {
            let number = match node.kind() {
                SyntaxKind::Unary => node.children().last()?.kind(),
                kind => kind,
            };
            let plain = here.chars().all(|c| matches!(c, '0'..='9' | '.' | '-' | '+'));
            let dot = if here.ends_with('.') { "0" } else { "" };
            return (plain && matches!(number, SyntaxKind::Int | SyntaxKind::Float))
                .then(|| vec![write(at, &format!("{here}{dot}pt"))]);
        }
        if message == "invalid number suffix: `px`" {
            return Some(vec![write(at, &format!("{}pt", here.strip_suffix("px")?))]);
        }
        if message.ends_with(" is not valid in code") {
            return Some(vec![match here {
                "&&" => word(text, at, "and"),
                "||" => word(text, at, "or"),
                "~=" => write(at, "!="),
                "!" => {
                    let space = if text[at.end..].starts_with(' ') { "" } else { " " };
                    ("Write `not`".into(), vec![(at, format!("not{space}"))])
                }
                "#" if hinted("try removing the `#`") => ("Remove the `#`".into(), vec![(at, String::new())]),
                "#" => hash(text, at.end)?,
                _ => return None,
            }]);
        }
        if message == "expected expression" && text[..at.start].ends_with('#') {
            return Some(vec![hash(text, at.start)?]);
        }
        if matches!(message, "expected argument list" | "expected semicolon or line break") {
            let rest = &text[at.start..];
            let spaces = rest.len() - rest.trim_start_matches(' ').len();
            let name = text[..at.start].trim_end_matches(|c: char| c.is_alphanumeric() || c == '-' || c == '_');
            let defined = name.ends_with("let ") && name.len() < at.start;
            let list = hinted("there may not be any spaces before the argument list") || defined;
            return (list && spaces > 0 && rest[spaces..].starts_with('('))
                .then(|| vec![("Remove the space".into(), vec![(at.start..at.start + spaces, String::new())])]);
        }
        if message.starts_with("no text within ") {
            return Some(vec![doubled(&node)?]);
        }
        if message == "unclosed delimiter" && matches!(here, "*" | "_" | "$") {
            return Some(vec![write(at, &format!("\\{here}"))]);
        }
        if message == "unexpected closing bracket" && here == "]" {
            return Some(vec![write(at, "\\]")]);
        }
        if message.starts_with("label ") && message.ends_with(" does not exist in the document") {
            return self.label(source, &node, message);
        }
        if message.starts_with("file not found ") {
            return self.file(source, &node);
        }
        if let Some(family) = message.strip_prefix("unknown font family: ") {
            let mut found = None;
            walk(&node, &mut |n| {
                if n.cast::<ast::Str>().is_some_and(|s| s.get().to_lowercase() == family) {
                    found.get_or_insert(n.range());
                }
            });
            let families = self.core.book.families().map(|(name, _)| name);
            return Some(vec![write(found?, &format!("\"{}\"", nearest(family, families)?))]);
        }
        None
    }

    /// The names that mean something at a place.
    fn known(&self, source: &Source, at: usize) -> Vec<String> {
        let core = self.core;
        typst_ide::autocomplete(core, core.doc.as_ref(), source, at, true)
            .map(|(_, list)| list)
            .unwrap_or_default()
            .into_iter()
            .filter(|c| {
                use typst_ide::CompletionKind::*;
                matches!(c.kind, Func | Type | Constant | Symbol(_))
            })
            .map(|c| c.label.into())
            .collect()
    }

    fn unknown(&mut self, source: &Source, node: &LinkedNode, name: &str, global: bool) -> Vec<Draft> {
        let at = node.range();
        let known = self.known(source, at.end);
        let mut out = vec![];
        let near = nearest(name, known.iter().map(String::as_str)).map(|near| write(at.clone(), near));

        if node.kind() == SyntaxKind::MathIdent {
            let parent = node.parent_kind();
            let called = parent == Some(SyntaxKind::MathCall);
            if matches!(name, "none" | "auto" | "true" | "false") {
                return if called { out } else { vec![write(at, &format!("#{name}"))] };
            }
            if global {
                if !called {
                    out.push(write(at.clone(), &format!("#{name}")));
                }
                out.push(write(at, &format!("std.{name}")));
                return out;
            }
            out.extend(self.imports(source, name, at.start));
            // (three letters are close to too many things)
            let short = name.chars().count() < 4;
            let (first, last) = if short { (None, near) } else { (near, None) };
            out.extend(first);
            if parent != Some(SyntaxKind::MathFieldAccess) {
                let spaced = name.chars().map(String::from).collect::<Vec<_>>().join(" ");
                // `x_kin` is `x_(k i n)`
                let alone = matches!(parent, Some(SyntaxKind::Math | SyntaxKind::MathCall))
                    || parent == Some(SyntaxKind::MathAttach) && node.index() == 0;
                let letters = if alone { spaced } else { format!("({spaced})") };
                out.push((format!("Write `\"{name}\"`, as text"), vec![(at.clone(), format!("\"{name}\""))]));
                out.push((format!("Write `{letters}`, as letters"), vec![(at, letters)]));
            }
            out.extend(last);
            return out;
        }

        out.extend(self.imports(source, name, at.start));
        out.extend(near);
        let is = |part: &str| known.iter().any(|k| k == part) || !part.is_empty() && part.chars().all(|c| c.is_ascii_digit());
        if name.contains('-') && name.split('-').all(is) {
            let minus = name.replace('-', " - ");
            // `#a-b` in the text ends at the first space
            let mut top = node.clone();
            while let Some(up) = top.parent().filter(|p| {
                top.index() == 0 && matches!(p.kind(), SyntaxKind::FieldAccess | SyntaxKind::FuncCall)
            }) {
                top = up.clone();
            }
            let embedded = matches!(top.parent_kind(), Some(SyntaxKind::Markup | SyntaxKind::Math | SyntaxKind::MathAttach | SyntaxKind::MathFrac));
            if !embedded {
                out.push(write(at, &minus));
            } else if top.range() == at {
                out.push(write(at, &format!("({minus})")));
            }
        }
        out
    }

    /// Another file defines it.
    fn imports(&mut self, source: &Source, name: &str, before: usize) -> Vec<Draft> {
        if name.starts_with('_') {
            return vec![];
        }
        let core = self.core;
        let from: Vec<_> = core
            .sources()
            .into_values()
            .filter(|s| s.id() != source.id() && defines(s, name))
            .map(|s| s.id())
            .collect();
        let mut out = vec![];
        for file in from.into_iter().filter(|f| !self.reaches(*f, source.id())).take(3).collect::<Vec<_>>() {
            let own = path_of(source.id());
            let path = relative(own.rfind('/').map_or("", |i| &own[..i]), &path_of(file));
            out.push((format!("Import from {path}"), vec![import(core, source, file, &path, name, before)]));
        }
        out
    }

    /// Importing `to` from it would be a circle.
    fn reaches(&mut self, from: FileId, to: FileId) -> bool {
        let core = self.core;
        let reads = self.reads.get_or_insert_with(|| {
            let of = |s: Source| {
                let mut all = vec![];
                walk(&LinkedNode::new(s.root()), &mut |n| {
                    let path = match n.kind() {
                        SyntaxKind::ModuleImport => n.cast::<ast::ModuleImport>().map(|i| i.source()),
                        SyntaxKind::ModuleInclude => n.cast::<ast::ModuleInclude>().map(|i| i.source()),
                        _ => None,
                    };
                    if let Some(ast::Expr::Str(path)) = path {
                        all.extend(core.near(s.id(), &path.get()));
                    }
                });
                (s.id(), all)
            };
            core.sources().into_values().map(of).collect()
        });
        let (mut seen, mut next) = (HashSet::new(), vec![from]);
        while let Some(id) = next.pop() {
            if id == to {
                return true;
            }
            if seen.insert(id) {
                next.extend(reads.get(&id).into_iter().flatten());
            }
        }
        false
    }

    fn label(&mut self, source: &Source, node: &LinkedNode, message: &str) -> Option<Vec<Draft>> {
        let name = message.split_once('`')?.1.rsplit_once('`')?.0;
        let name = name.strip_prefix('<')?.strip_suffix('>')?;
        let core = self.core;
        let labels = self.labels.get_or_insert_with(|| {
            let all = core.labels(&core.sources());
            all.iter().filter(|l| l.2).map(|l| core.slice(l.0, &l.1).to_string()).collect()
        });
        let near = nearest(name, labels.iter().map(String::as_str))?;
        let mut found = None;
        walk(node, &mut |n| {
            let own = match n.kind() {
                SyntaxKind::RefMarker => n.offset() + 1..n.range().end,
                SyntaxKind::Label | SyntaxKind::Str => n.offset() + 1..n.range().end - 1,
                _ => return,
            };
            if source.text().get(own.clone()) == Some(name) {
                found.get_or_insert((own, n.kind()));
            }
        });
        let (at, kind) = found?;
        let literal = is_valid_label_literal_id(near) && !(kind == SyntaxKind::RefMarker && near.ends_with(['.', ':']));
        let shown = match kind {
            SyntaxKind::RefMarker => format!("@{near}"),
            SyntaxKind::Label => format!("<{near}>"),
            _ => format!("\"{near}\""),
        };
        (literal || kind == SyntaxKind::Str).then(|| vec![(format!("Write `{shown}`"), vec![(at, near.into())])])
    }

    fn file(&self, source: &Source, node: &LinkedNode) -> Option<Vec<Draft>> {
        let written = node.cast::<ast::Str>()?.get();
        let wanted = path_of(self.core.near(source.id(), &written)?);
        let own = path_of(source.id());
        let name = |p: &str| p.rsplit('/').next().unwrap_or_default().to_string();
        let ending = |p: &str| name(p).rsplit_once('.').map(|(_, e)| e.to_lowercase());
        let score = |p: &str| {
            let of = |a: &str, b: &str| {
                let d = distance(a, b);
                (d <= limit(a)).then_some(d)
            };
            of(&name(&wanted), &name(p)).or_else(|| of(&wanted, p))
        };
        let mut all: Vec<_> = self
            .core
            .files
            .keys()
            .filter(|id| *id.root() == VirtualRoot::Project)
            .map(|id| path_of(*id))
            .filter(|p| *p != own && ending(p) == ending(&wanted))
            .filter_map(|p| Some((score(&p)?, p)))
            .collect();
        all.sort();
        let best = all.first()?.0;
        let shown = |p: &str| {
            let path = if written.starts_with('/') { p.into() } else { relative(own.rfind('/').map_or("", |i| &own[..i]), p) };
            write(node.range(), &format!("\"{path}\""))
        };
        Some(all.iter().filter(|(s, _)| *s == best).take(3).map(|(_, p)| shown(p)).collect())
    }
}

fn write(at: Range<usize>, text: &str) -> Draft {
    (format!("Write `{text}`"), vec![(at, text.into())])
}

/// A word instead of a sign, with spaces around it.
fn word(text: &str, at: Range<usize>, word: &str) -> Draft {
    let before = if text[..at.start].ends_with(char::is_whitespace) { "" } else { " " };
    let after = if text[at.end..].starts_with(char::is_whitespace) { "" } else { " " };
    (format!("Write `{word}`"), vec![(at, format!("{before}{word}{after}"))])
}

/// A `#` that ends before `end` and isn't code: a heading as in Markdown, or just the sign.
fn hash(text: &str, end: usize) -> Option<Draft> {
    let line = text[..end].rfind('\n').map_or(0, |i| i + 1);
    let start = line + text[line..].len() - text[line..].trim_start_matches([' ', '\t']).len();
    let title = text[start..].trim_start_matches('#');
    let level = text[start..].len() - title.len();
    let heading = start < end && start + level >= end && title.starts_with(' ');
    if heading && !title.lines().next().unwrap_or_default().trim().is_empty() {
        let mark = "=".repeat(level);
        return Some((format!("Write `{mark}`, a heading"), vec![(start..start + level, mark)]));
    }
    Some(write(end.checked_sub(1)?..end, "\\#"))
}

/// `**bold**`: both ends become one sign.
fn doubled(node: &LinkedNode) -> Option<Draft> {
    let sign = match node.get().full_text().as_str() {
        "**" => "*",
        "__" => "_",
        _ => return None,
    };
    let siblings: Vec<_> = node.parent()?.children().collect();
    let parts = siblings.split(|n| n.kind() == SyntaxKind::Parbreak);
    let part = parts.into_iter().find(|p| p.iter().any(|n| n.offset() == node.offset()))?;
    let same: Vec<_> = part.iter().filter(|n| n.kind() == node.kind() && n.get().len() == 2).collect();
    let i = same.iter().position(|n| n.offset() == node.offset())?;
    let pair = same.get(i / 2 * 2..i / 2 * 2 + 2)?;
    let (from, to) = (pair[0].offset(), pair[1].offset());
    let edits = [from, to].map(|at| (at..at + 1, String::new())).to_vec();
    (to > from + 2).then(|| (format!("Write `{sign}…{sign}`"), edits))
}

/// `import "lib.typ": name`, added to an import that is there or as a new line.
fn import(core: &Core, source: &Source, file: FileId, path: &str, name: &str, before: usize) -> (Range<usize>, String) {
    let root = LinkedNode::new(source.root());
    let text = source.text();
    let mut below = None;
    for n in root.children().filter(|n| n.kind() == SyntaxKind::ModuleImport && n.range().end <= before) {
        let Some(import) = n.cast::<ast::ModuleImport>() else { continue };
        let same = matches!(import.source(), ast::Expr::Str(s) if core.near(source.id(), &s.get()) == Some(file));
        let items = n.children().find(|c| c.kind() == SyntaxKind::ImportItems);
        let last = items.and_then(|i| {
            i.children().filter(|c| !c.kind().is_trivia() && c.kind() != SyntaxKind::Comma).last()
        });
        if let Some(last) = last.filter(|_| same) {
            let end = last.range().end;
            return (end..end, format!(", {name}"));
        }
        let end = n.range().end;
        let rest = text[end..].split('\n').next().unwrap_or_default();
        if end + rest.len() < before && matches!(rest.trim(), "" | ";") {
            below = Some(end + rest.trim_end().len());
        }
    }
    let line = format!("#import \"{path}\": {name}");
    match below {
        Some(at) => (at..at, format!("\n{line}")),
        None => (0..0, format!("{line}\n")),
    }
}

/// Another file can import it.
fn defines(source: &Source, name: &str) -> bool {
    let lets = source.root().children().filter_map(|n| n.cast::<ast::LetBinding>());
    lets.flat_map(|l| l.kind().bindings()).any(|b| b.as_str() == name)
}

/// The smallest node around a range.
fn cover<'a>(node: LinkedNode<'a>, range: &Range<usize>) -> LinkedNode<'a> {
    let around = |c: &LinkedNode| c.range().start <= range.start && range.end <= c.range().end && !c.range().is_empty();
    match node.children().find(around) {
        Some(child) => cover(child, range),
        None => node,
    }
}

/// So many letters may be wrong.
fn limit(name: &str) -> usize {
    match name.chars().count() {
        0..=2 => 0,
        3..=4 => 1,
        5..=8 => 2,
        _ => 3,
    }
}

/// The one that is meant, if that is likely.
fn nearest<'a>(name: &str, all: impl Iterator<Item = &'a str>) -> Option<&'a str> {
    let lower = name.to_lowercase();
    let limit = limit(name);
    let long = lower.chars().count();
    all.filter(|k| *k != name && k.chars().count().abs_diff(long) <= limit)
        .map(|k| (distance(&lower, &k.to_lowercase()), k.chars().next() != name.chars().next(), k))
        .filter(|(d, ..)| *d <= limit)
        .min()
        .map(|(.., k)| k)
}

/// Letters to add, remove, replace or swap.
fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<_>, Vec<_>) = (a.chars().collect(), b.chars().collect());
    let mut rows = vec![(0..=b.len()).collect::<Vec<_>>()];
    for i in 1..=a.len() {
        let mut row = vec![i];
        for j in 1..=b.len() {
            let mut d = (rows[i - 1][j] + 1).min(row[j - 1] + 1).min(rows[i - 1][j - 1] + usize::from(a[i - 1] != b[j - 1]));
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                d = d.min(rows[i - 2][j - 2] + 1);
            }
            row.push(d);
        }
        rows.push(row);
    }
    rows[a.len()][b.len()]
}
