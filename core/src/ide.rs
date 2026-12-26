//! Help while writing: completion, hover, definitions, highlighting, jumps to and from the pages.

use serde::Serialize;
use typst::World;
use typst::WorldExt;
use typst::introspection::PagedPosition;
use typst::layout::{Abs, Point};
use typst::syntax::ast::{self, AstNode};
use typst::syntax::{FileId, LinkedNode, Side, Source, SyntaxKind, SyntaxMode, highlight};
use typst_ide::{CompletionKind, Definition, Tooltip};

use crate::docs::{self, Doc, Param, closure_in, comment_above, params_in, split_types};
use crate::{Core, file_id, files, path_of};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Completion {
    pub kind: &'static str,
    pub label: String,
    /// What is inserted, with `${…}` for the places to fill in; None = the label.
    pub apply: Option<String>,
    pub detail: Option<String>,
    /// What it replaces, if that isn't the word at the cursor.
    pub over: Option<(usize, usize)>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hover {
    pub code: bool,
    pub text: String,
    /// What is documented; `text` is then the value of a variable, or empty.
    pub doc: Option<Doc>,
}

/// The call around the cursor.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Signature {
    pub doc: Doc,
    /// The parameter the cursor is in.
    pub active: Option<usize>,
    /// Where what is called starts.
    pub from: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HeadingAt {
    pub path: String,
    pub pos: usize,
    pub level: usize,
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
        if let Some(found) = complete_docs(&source, cursor) {
            return found;
        }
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
                over: None,
            })
            .collect();
        Some((source.lines().byte_to_utf16(from)?, list))
    }

    pub fn hover(&self, path: &str, pos: usize) -> Option<Hover> {
        let (source, cursor) = self.at(path, pos)?;
        let tip = || typst_ide::tooltip(self, self.doc.as_ref(), &source, cursor, Side::After);
        if let Some(doc) = self.hover_doc(&source, cursor) {
            // a variable: also what is in it
            let value = match (&doc.at, &doc.params) {
                (Some(_), None) => tip(),
                _ => None,
            };
            let text = match value {
                Some(Tooltip::Code(t)) => t.into(),
                _ => String::new(),
            };
            return Some(Hover { code: true, text, doc: Some(doc) });
        }
        let tip = tip()?;
        Some(match tip {
            Tooltip::Text(t) => Hover { code: false, text: t.into(), doc: None },
            Tooltip::Code(t) => Hover { code: true, text: t.into(), doc: None },
        })
    }

    fn hover_doc(&self, source: &Source, cursor: usize) -> Option<Doc> {
        let root = LinkedNode::new(source.root());
        let leaf = root.leaf_at(cursor, Side::After)?;
        if !matches!(leaf.kind(), SyntaxKind::Ident | SyntaxKind::MathIdent) {
            return None;
        }
        let parent = leaf.parent()?;
        // the name of an argument: only what is said about that one
        if parent.kind() == SyntaxKind::Named && leaf.index() == 0 {
            let args = parent.parent().filter(|a| {
                matches!(a.kind(), SyntaxKind::Args | SyntaxKind::MathArgs)
            })?;
            let doc = self.doc_of(&self.known(&callee(args)?)?)?;
            let name = leaf.leaf_text();
            let p = doc.params?.into_iter().find(|p| p.name == *name)?;
            return Some(Doc {
                name: name.to_string(),
                returns: p.types.clone(),
                docs: p.docs.clone(),
                ..Default::default()
            })
            .filter(|d| !d.docs.is_empty() || !d.returns.is_empty());
        }
        let field = matches!(parent.kind(), SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess);
        let node = if field && leaf.index() > 0 { parent } else { &leaf };
        let doc = self.doc_of(&self.known(node)?)?;
        // a plain variable without a comment: its value says more
        (doc.params.is_some() || !doc.docs.is_empty()).then_some(doc)
    }

    /// The call the cursor is in, for the hints while typing.
    pub fn signature(&self, path: &str, pos: usize) -> Option<Signature> {
        let (source, cursor) = self.at(path, pos)?;
        let root = LinkedNode::new(source.root());
        let mut node = root.leaf_at(cursor, Side::Before)?;
        // behind an open parenthesis the space no longer belongs to the call
        if node.kind() == SyntaxKind::Space {
            node = node.prev_leaf()?;
        }
        let args = loop {
            let inside = node.offset() < cursor
                && (cursor < node.range().end || !closed(&node));
            match node.kind() {
                SyntaxKind::Args | SyntaxKind::MathArgs if inside && in_parens(&node, cursor) => {
                    break node;
                }
                // prose, or a function's own code: the call around it is far away
                SyntaxKind::ContentBlock | SyntaxKind::CodeBlock | SyntaxKind::Equation
                    if inside =>
                {
                    return None;
                }
                SyntaxKind::LineComment | SyntaxKind::BlockComment | SyntaxKind::Raw => {
                    return None;
                }
                _ => {}
            }
            node = node.parent()?.clone();
        };
        let callee = callee(&args)?;
        let doc = self.doc_of(&self.known(&callee)?)?;
        let params = doc.params.as_ref()?;
        let active = active(&args, cursor, params);
        Some(Signature { active, from: source.lines().byte_to_utf16(callee.offset())?, doc })
    }

    /// What is written at a place: "markup", "math" or "code"; "other" is a comment, raw text or a
    /// string.
    pub fn mode(&self, path: &str, pos: usize) -> &'static str {
        let Some((source, cursor)) = self.at(path, pos) else { return "other" };
        let root = LinkedNode::new(source.root());
        let Some(leaf) = root.leaf_at(cursor, Side::Before) else { return "markup" };
        let ends = cursor >= leaf.range().end;
        match leaf.kind() {
            SyntaxKind::LineComment | SyntaxKind::BlockComment => return "other",
            SyntaxKind::Str if !ends => return "other",
            _ => {}
        }
        // what a `let`, `set` or `show` still waits for
        let mut before = Some(leaf.clone());
        while let Some(n) = before.take_if(|n| {
            matches!(n.kind(), SyntaxKind::Space | SyntaxKind::Parbreak) || n.is_empty()
        }) {
            before = n.prev_leaf();
        }
        let waits = before.is_some_and(|n| {
            matches!(
                (n.kind(), n.parent_kind()),
                (SyntaxKind::Eq, Some(SyntaxKind::LetBinding))
                    | (SyntaxKind::Colon, Some(SyntaxKind::ShowRule))
                    | (SyntaxKind::Set | SyntaxKind::Show, _)
            ) && source.text().get(n.range().end..cursor).is_some_and(|t| !t.contains('\n'))
        });
        if waits {
            return "code";
        }
        // `#name` is over where its text ends, a statement only with its line
        if ends && leaf.mode_after() == Some(SyntaxMode::Code) {
            let mut node = leaf.clone();
            while let Some(p) = node.parent().filter(|p| p.range().end == cursor) {
                if matches!(p.kind(), SyntaxKind::Markup | SyntaxKind::Math) {
                    break;
                }
                node = p.clone();
            }
            let statement = matches!(
                node.kind(),
                SyntaxKind::LetBinding
                    | SyntaxKind::SetRule
                    | SyntaxKind::ShowRule
                    | SyntaxKind::ModuleImport
                    | SyntaxKind::ModuleInclude
                    | SyntaxKind::Hash
            );
            if !statement && node.get().errors_and_warnings().0.is_empty() {
                match node.parent_kind() {
                    Some(SyntaxKind::Markup) => return "markup",
                    Some(SyntaxKind::Math) => return "math",
                    _ => {}
                }
            }
        }
        match leaf.mode_after() {
            Some(SyntaxMode::Markup) => "markup",
            Some(SyntaxMode::Math) => "math",
            Some(SyntaxMode::Code) => "code",
            None => "other",
        }
    }

    /// The headings of all files, by file and place.
    pub fn outline(&self) -> Vec<HeadingAt> {
        fn walk(node: &LinkedNode, found: &mut Vec<(usize, usize, String)>) {
            if let Some(h) = node.cast::<ast::Heading>() {
                let text = docs::plain(h.body().to_untyped());
                found.push((node.offset(), h.depth().get(), text));
            }
            node.children().for_each(|c| walk(&c, found));
        }
        let mut files: Vec<_> = self.files.keys().map(|id| (path_of(*id), *id)).collect();
        files.retain(|(path, _)| path.ends_with(".typ"));
        files.sort_by(|a, b| a.0.cmp(&b.0));
        let mut out = vec![];
        for (path, id) in files {
            let Ok(source) = typst::World::source(self, id) else { continue };
            let mut found = vec![];
            walk(&LinkedNode::new(source.root()), &mut found);
            out.extend(found.into_iter().filter(|h| !h.2.is_empty()).filter_map(
                |(at, level, text)| {
                    let pos = source.lines().byte_to_utf16(at)?;
                    Some(HeadingAt { path: path.clone(), pos, level, text })
                },
            ));
        }
        out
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
        let root = LinkedNode::new(source.root());
        walk(&root, from, to, &mut out);
        colour_docs(&source, &root, from, to, &mut out);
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

/// What is called with these arguments.
fn callee<'a>(args: &LinkedNode<'a>) -> Option<LinkedNode<'a>> {
    let call = args.parent()?;
    let span = match call.get().cast::<ast::Expr>()? {
        ast::Expr::FuncCall(c) => c.callee().span(),
        ast::Expr::MathCall(c) => c.callee().span(),
        ast::Expr::SetRule(s) => s.target().span(),
        _ => return None,
    };
    call.find(span)
}

fn closed(node: &LinkedNode) -> bool {
    let end = match node.kind() {
        SyntaxKind::Args | SyntaxKind::MathArgs => {
            return node.children().any(|c| c.kind() == SyntaxKind::RightParen);
        }
        SyntaxKind::ContentBlock => SyntaxKind::RightBracket,
        SyntaxKind::CodeBlock => SyntaxKind::RightBrace,
        SyntaxKind::Equation => SyntaxKind::Dollar,
        _ => return true,
    };
    node.children().next_back().is_some_and(|c| c.kind() == end)
}

/// Not in a `[…]` behind the parentheses.
fn in_parens(args: &LinkedNode, cursor: usize) -> bool {
    let of = |kind| args.children().find(|c| c.kind() == kind).map(|c| c.offset());
    let open = of(SyntaxKind::LeftParen).or_else(|| {
        // not closed yet: the parenthesis is an error then
        args.children().next().filter(|c| c.leaf_text() == "(").map(|c| c.offset())
    });
    open.is_some_and(|at| cursor > at)
        && of(SyntaxKind::RightParen).is_none_or(|at| cursor <= at)
}

fn active(args: &LinkedNode, cursor: usize, params: &[Param]) -> Option<usize> {
    let mut before = 0; // arguments without a name
    let mut here: Option<LinkedNode> = None;
    for c in args.children() {
        if c.offset() >= cursor {
            break;
        }
        match c.kind() {
            SyntaxKind::Comma => {
                if here.take().is_some_and(|n| n.kind() != SyntaxKind::Named) {
                    before += 1;
                }
            }
            SyntaxKind::LeftParen | SyntaxKind::Space | SyntaxKind::Colon => {}
            SyntaxKind::LineComment | SyntaxKind::BlockComment | SyntaxKind::Error => {}
            _ => here = Some(c),
        }
    }
    if let Some(named) = here.filter(|n| n.kind() == SyntaxKind::Named) {
        let name = named.children().next()?.leaf_text().to_string();
        return params.iter().position(|p| p.name == name);
    }
    let by_place: Vec<_> = (0..params.len()).filter(|i| !params[*i].named).collect();
    let many = by_place.iter().position(|i| params[*i].variadic);
    match many {
        Some(m) if before >= m => Some(by_place[m]),
        _ => by_place.get(before).copied(),
    }
}

// ---- `///` ----

fn is_doc(node: &LinkedNode) -> bool {
    node.kind() == SyntaxKind::LineComment && node.leaf_text().starts_with("///")
}

const TYPES: [&str; 32] = [
    "none", "auto", "any", "content", "str", "int", "float", "bool", "length", "ratio", "relative",
    "fraction", "angle", "color", "gradient", "tiling", "stroke", "alignment", "direction", "array",
    "dictionary", "function", "arguments", "datetime", "duration", "label", "selector", "bytes",
    "regex", "symbol", "type", "version",
];

/// None: the cursor isn't in a documentation comment.
#[allow(clippy::type_complexity)]
fn complete_docs(source: &Source, cursor: usize) -> Option<Option<(usize, Vec<Completion>)>> {
    let root = LinkedNode::new(source.root());
    let leaf = root.leaf_at(cursor, Side::Before).filter(is_doc)?;
    let text = leaf.leaf_text().get(3..)?;
    let before = source.text().get(leaf.offset() + 3..cursor)?;
    let utf16 = |byte| source.lines().byte_to_utf16(byte);
    let is_word = |c: char| c.is_alphanumeric() || "-_".contains(c);
    let word = before.len() - before.trim_end_matches(is_word).len();
    let start = &before[..before.len() - word];
    let one = |kind, label: &str, detail: &str| Completion {
        kind,
        label: label.into(),
        apply: None,
        detail: Some(detail.into()).filter(|d: &String| !d.is_empty()),
        over: None,
    };
    let list: Vec<Completion> = if start.rsplit_once("->").is_some_and(|(_, t)| {
        t.trim().is_empty() || (t.trim_end().ends_with('|') && !split_types(&format!("->{}", t.trim_end().trim_end_matches('|'))).1.is_empty())
    }) {
        TYPES.iter().map(|t| one("type", t, "type")).collect()
    } else if start.ends_with('@') {
        let all = docs::lets(source).into_iter();
        all.map(|(name, _)| {
            let f = !docs::params_of(source, &name).is_empty();
            one(if f { "func" } else { "constant" }, &name, "")
        })
        .collect()
    } else if let Some((_, name)) = start.strip_suffix('.').and_then(|s| s.rsplit_once('@')) {
        let all = docs::params_of(source, name).into_iter();
        all.filter(|p| !p.name.is_empty()).map(|p| one("param", &p.name, "")).collect()
    } else if text.trim().is_empty() {
        return Some(skeleton(source, &leaf).and_then(|c| Some((utf16(cursor)?, vec![c]))));
    } else {
        vec![]
    };
    Some(utf16(cursor - word).filter(|_| !list.is_empty()).map(|from| (from, list)))
}

/// "Document this function", for a `///` right above one that has no other comment.
fn skeleton(source: &Source, comment: &LinkedNode) -> Option<Completion> {
    let mut next = comment.next_sibling_with_trivia()?;
    while matches!(next.kind(), SyntaxKind::Hash | SyntaxKind::Space) {
        next = next.next_sibling_with_trivia()?;
    }
    if next.kind() != SyntaxKind::LetBinding || comment_above(&next)?.contains('\n') {
        return None;
    }
    let closure = closure_in(&next)?;
    let list = closure.children().find(|c| c.kind() == SyntaxKind::Params)?;
    let params = params_in(&closure);
    let text = source.text();
    let commented = list
        .children()
        .any(|c| matches!(c.kind(), SyntaxKind::LineComment | SyntaxKind::BlockComment));
    let line = text[..comment.offset()].rfind('\n').map_or(0, |i| i + 1);
    let indent = &text[line..comment.offset()];
    let field = "${}";
    let returns = format!("/// {field}\n{indent}/// -> ${{content}}");
    let count = params.len();
    let (end, apply) = if commented || params.is_empty() {
        (comment.range().end, returns)
    } else {
        let mut out = returns;
        out.push_str(&plain_snippet(&text[comment.range().end..list.offset()]));
        out.push('(');
        for (node, p) in &params {
            let guess = match p.default.as_deref() {
                Some(d) if d.starts_with('"') => "str",
                Some("true" | "false") => "bool",
                Some("none") => "none",
                Some("auto") => "auto",
                Some(d) if d.parse::<i64>().is_ok() => "int",
                Some(d) if d.parse::<f64>().is_ok() => "float",
                Some(d) if d.starts_with('(') => "array",
                _ if p.variadic => "arguments",
                _ => "any",
            };
            let own = plain_snippet(node.full_text().as_str());
            out.push_str(&format!(
                "\n{indent}  /// {field}\n{indent}  /// -> ${{{guess}}}\n{indent}  {own},"
            ));
        }
        out.push_str(&format!("\n{indent})"));
        (list.range().end, out)
    };
    let from = source.lines().byte_to_utf16(comment.offset())?;
    Some(Completion {
        kind: "docs",
        label: "Document this function".into(),
        apply: Some(apply),
        detail: Some(match count {
            0 => "no parameters".into(),
            1 => "1 parameter".into(),
            n => format!("{n} parameters"),
        }),
        over: Some((from, source.lines().byte_to_utf16(end)?)),
    })
}
/// CodeMirror takes `${` and `#{` for places to fill in.
fn plain_snippet(text: &str) -> String {
    text.replace("${", "$\\{").replace("#{", "#\\{")
}

/// Colours inside the comments: types, references, and the code of examples.
fn colour_docs(
    source: &Source,
    root: &LinkedNode,
    from: usize,
    to: usize,
    out: &mut Vec<(usize, usize, &'static str)>,
) {
    fn find<'a>(node: &LinkedNode<'a>, from: usize, to: usize, all: &mut Vec<LinkedNode<'a>>) {
        if node.range().end <= from || node.offset() >= to {
            return;
        }
        if is_doc(node) {
            all.push(node.clone());
        }
        node.children().for_each(|c| find(&c, from, to, all));
    }
    let mut all = vec![];
    find(root, from, to, &mut all);
    let Some(first) = all.first() else { return };
    // an example may have begun above
    let mut above = vec![];
    let mut at = first.prev_sibling_with_trivia();
    while let Some(n) = at.filter(|n| is_doc(n) || n.kind() == SyntaxKind::Space) {
        at = n.prev_sibling_with_trivia();
        above.extend(Some(n).filter(is_doc));
    }
    let mut fence: Option<bool> = None; // Some(true): code, else markup
    let mut last_end = None;
    for n in above.iter().rev().chain(&all) {
        let gap = last_end.map_or("", |e: usize| &source.text()[e..n.offset()]);
        if gap.matches('\n').count() > 1 || !gap.trim().is_empty() {
            fence = None;
        }
        last_end = Some(n.range().end);
        let line = &n.leaf_text()[3..];
        let start = n.offset() + 3;
        if let Some(lang) = line.trim_start().strip_prefix("```") {
            fence = if fence.is_some() { None } else { Some(matches!(lang.trim(), "examplec" | "typc")) };
            continue;
        }
        if n.range().end <= from {
            continue;
        }
        if let Some(code) = fence {
            let body = line.trim_start().trim_start_matches(">>>").trim_start_matches("<<<");
            let start = start + line.len() - body.len();
            let tree = if code { typst::syntax::parse_code(body) } else { typst::syntax::parse(body) };
            leaves(&LinkedNode::new(&tree), start, out);
            continue;
        }
        let (kept, types) = split_types(line);
        let words = if types.is_empty() { line } else { &line[..kept.len()] };
        if !types.is_empty() {
            let at = line.rfind("->").unwrap_or(0) + 2;
            let mut pos = at;
            for part in line[at..].split('|') {
                let name = part.trim();
                let a = start + pos + part.len() - part.trim_start().len();
                out.push((a, a + name.len(), "typ-key"));
                pos += part.len() + 1;
            }
        }
        for (i, _) in words.match_indices('@') {
            if words[..i].chars().next_back().is_some_and(char::is_alphanumeric) {
                continue;
            }
            let name = |c: char| c.is_alphanumeric() || "-_.:".contains(c);
            let len = words[i + 1..].find(|c| !name(c)).unwrap_or(words.len() - i - 1);
            let len = words[i + 1..i + 1 + len].trim_end_matches(['.', ':']).len();
            if len > 0 {
                out.push((start + i, start + i + 1 + len, "typ-ref"));
            }
        }
    }
}
fn leaves(node: &LinkedNode, start: usize, out: &mut Vec<(usize, usize, &'static str)>) {
    if let Some(tag) = highlight(node) {
        out.push((start + node.offset(), start + node.range().end, tag.css_class()));
    }
    node.children().for_each(|c| leaves(&c, start, out));
}
