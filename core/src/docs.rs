//! Documentation of functions, parameters and variables: Typst's own, and `///` comments as the
//! package tidy reads them. Both are written in Typst, and go out as a small tree (`Block`): the
//! browser must never get HTML from here.

use serde::Serialize;
use typst::World;
use typst::ecow::EcoString;
use typst::foundations::{CastInfo, Func, ParamInfo, Repr, Scope, Value};
use typst::syntax::ast::{self, AstNode};
use typst::syntax::{LinkedNode, Source, Span, SyntaxKind, SyntaxNode};
use typst_ide::{NamedItem, analyze_expr, named_items};

use crate::{Core, Target, files, path_of};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Block {
    Text { inline: Vec<Inline> },
    Heading { inline: Vec<Inline> },
    /// `level`: inside how many others.
    Item { inline: Vec<Inline>, #[serde(skip_serializing_if = "is_zero")] level: usize },
    Code { text: String },
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Inline {
    Text { text: String },
    Code { text: String },
    Strong { inline: Vec<Inline> },
    Emph { inline: Vec<Inline> },
    /// `url` for the web, `at` for a place in a file.
    Link { inline: Vec<Inline>, url: Option<String>, at: Option<Target> },
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Param {
    /// Empty for a pattern.
    pub name: String,
    pub types: Vec<String>,
    pub default: Option<String>,
    pub required: bool,
    pub named: bool,
    /// Takes any number of them.
    pub variadic: bool,
    pub docs: Vec<Block>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Doc {
    pub name: String,
    /// None: it isn't a function.
    pub params: Option<Vec<Param>>,
    pub returns: Vec<String>,
    pub docs: Vec<Block>,
    /// In Typst's documentation.
    pub url: Option<String>,
    /// Where it is defined.
    pub at: Option<Target>,
}

/// What a name stands for.
pub(crate) enum Known {
    Native(Func),
    /// Something in this `let`.
    Let(Span),
}

impl Core {
    /// What the expression is, without compiling if that can be avoided.
    pub(crate) fn known(&self, node: &LinkedNode) -> Option<Known> {
        let of = |v: &Value, span: Span| match v {
            Value::Func(f) if f.docs().is_some() => Some(Known::Native(f.clone())),
            Value::Func(f) if !f.span().is_detached() => Some(Known::Let(f.span())),
            Value::Type(t) => t.constructor().ok().map(Known::Native),
            _ if !span.is_detached() => Some(Known::Let(span)),
            _ => None,
        };
        let math = matches!(
            node.kind(),
            SyntaxKind::MathIdent | SyntaxKind::MathFieldAccess
        );
        // a name of this file or an imported one
        if let Some(name) = name_of(node) {
            let found = named_items(self, node.clone(), |item: NamedItem| {
                (*item_name(&item) == name).then(|| match item {
                    NamedItem::Import(_, span, Some(v)) => of(v, span),
                    NamedItem::Fn(id) | NamedItem::Var(id) => Some(Known::Let(id.span())),
                    _ => None,
                })
            });
            if let Some(found) = found {
                // `#let mine = table.with(…)`: only running it says what that is
                if let Some(Known::Let(span)) = &found
                    && self.let_at(*span).is_some_and(|(s, r)| !documented(&s, r))
                    && let Some((v @ Value::Func(_), _)) = analyze_expr(self, node).first()
                {
                    return of(v, Span::detached()).or(found);
                }
                return found;
            }
            return of(self.global(math).get(&name)?.read(), Span::detached());
        }
        if let Some(value) = self.library_path(node, math) {
            return of(&value, Span::detached());
        }
        let value = self.module_path(node);
        if let Some((v, span)) = value {
            return of(&v, span);
        }
        of(&analyze_expr(self, node).first()?.0, Span::detached())
    }

    fn global(&self, math: bool) -> &Scope {
        let library = self.library();
        if math { library.math.scope() } else { library.global.scope() }
    }

    /// `table.cell`, `calc.abs`: only if the first part isn't something of the document.
    fn library_path(&self, node: &LinkedNode, math: bool) -> Option<Value> {
        let path = path_in(node)?;
        let first = path.first()?;
        let own = named_items(self, node.clone(), |i: NamedItem| (*item_name(&i) == *first).then_some(()));
        if own.is_some() {
            return None;
        }
        let mut value = self.global(math).get(first)?.read();
        for part in &path[1..] {
            value = scope_of(value)?.get(part)?.read();
        }
        Some(value.clone())
    }

    /// `lib.note` after `#import "lib.typ"`.
    fn module_path(&self, node: &LinkedNode) -> Option<(Value, Span)> {
        let path = path_in(node)?;
        let first = path.first()?;
        named_items(self, node.clone(), |i: NamedItem| {
            if *item_name(&i) != *first {
                return None;
            }
            let module = match i {
                NamedItem::Module(_, _, Some(m)) => Value::Module(m.clone()),
                NamedItem::Import(_, _, Some(v)) => v.clone(),
                _ => return Some(None),
            };
            let mut at = (module, Span::detached());
            for part in &path[1..] {
                let Some(b) = scope_of(&at.0).and_then(|s| s.get(part)) else { return Some(None) };
                at = (b.read().clone(), b.span());
            }
            Some(Some(at))
        })?
    }

    /// The `let` around a place, as its file and the byte its node starts at.
    fn let_at(&self, span: Span) -> Option<(Source, usize)> {
        let source = self.source(span.id()?).ok()?;
        let root = LinkedNode::new(source.root());
        let mut node = root.find(span)?;
        while node.kind() != SyntaxKind::LetBinding {
            node = node.parent()?.clone();
        }
        let at = node.offset();
        Some((source.clone(), at))
    }

    pub(crate) fn doc_of(&self, known: &Known) -> Option<Doc> {
        match known {
            Known::Native(f) => Some(self.native(f)),
            Known::Let(span) => {
                let (source, at) = self.let_at(*span)?;
                let root = LinkedNode::new(source.root());
                let binding = let_from(&root, at)?;
                // a parameter, or something inside of the function
                let named = binding.cast::<ast::LetBinding>()?.kind().bindings();
                let name = named.first()?;
                let on = |s: Span| s == *span || binding.find(s).is_some_and(|n| n.find(*span).is_some());
                let own = named.iter().any(|n| on(n.span()))
                    || closure_in(&binding).is_some_and(|c| {
                        c.span() == *span || c.children().any(|n| n.span() == *span)
                    });
                own.then(|| self.written(&source, &binding, name.as_str()))
            }
        }
    }

    /// From the comments above a `let`.
    fn written(&self, source: &Source, binding: &LinkedNode, name: &str) -> Doc {
        let refs = |target: &str| {
            let at = definition_in(source, target)?;
            Some((None, Some(self.target(source, at)?)))
        };
        let (text, returns) = split_types(&comment_above(binding).unwrap_or_default());
        let (text, mut old) = old_params(&text);
        let params = closure_in(binding).map(|c| {
            params_in(&c)
                .into_iter()
                .map(|(node, mut p)| {
                    let above = comment_above(&node).unwrap_or_default();
                    let (mut text, mut types) = split_types(&above);
                    if text.is_empty()
                        && types.is_empty()
                        && let Some(i) = old.iter().position(|o| o.0 == p.name)
                    {
                        (_, types, text) = old.swap_remove(i);
                    }
                    p.types = types;
                    p.docs = blocks(&text, &refs);
                    p
                })
                .collect()
        });
        let ident = binding
            .cast::<ast::LetBinding>()
            .and_then(|l| l.kind().bindings().first().map(|i| i.span()))
            .and_then(|s| binding.find(s));
        Doc {
            name: name.into(),
            params,
            returns,
            docs: blocks(&text, &refs),
            url: None,
            at: ident.and_then(|n| self.target(source, n.range())),
        }
    }

    fn target(&self, source: &Source, range: std::ops::Range<usize>) -> Option<Target> {
        let r = files::to_utf16(source.text(), range)?;
        Some(Target { path: path_of(source.id()), from: r.start, to: r.end })
    }

    fn native(&self, f: &Func) -> Doc {
        let refs = |t: &str| self.reference(t).map(|url| (Some(url), None));
        let params = f
            .params()
            .map(|p| Param {
                name: p.name().unwrap_or_default().into(),
                types: match &p {
                    ParamInfo::Native(n) => types_of(&n.input),
                    _ => vec![],
                },
                default: p.default().map(|v| v.repr().into()),
                required: p.required(),
                named: p.named() && !p.positional(),
                variadic: p.variadic(),
                docs: match &p {
                    ParamInfo::Native(n) => blocks(first_part(n.docs), &refs),
                    _ => vec![],
                },
            })
            .collect();
        Doc {
            name: f.name().unwrap_or_default().into(),
            params: Some(params),
            returns: f.returns().map(types_of).unwrap_or_default(),
            docs: blocks(f.docs().unwrap_or_default(), &refs),
            url: self.path_of_func(f).and_then(|p| self.reference(&p)),
            at: None,
        }
    }

    /// How a function of the library is written: "table.cell".
    fn path_of_func(&self, f: &Func) -> Option<String> {
        let is = |v: &Value| matches!(v, Value::Func(g) if g == f);
        for (math, prefix) in [(false, ""), (true, "math.")] {
            let scope = self.global(math);
            if let Some((name, _)) = scope.iter().find(|(_, b)| is(b.read())) {
                return Some(format!("{prefix}{name}"));
            }
            for (name, b) in scope.iter() {
                if let Value::Type(t) = b.read()
                    && t.constructor().is_ok_and(|c| c == *f)
                {
                    return Some(format!("{prefix}{name}"));
                }
                let inner = scope_of(b.read()).and_then(|s| s.iter().find(|(_, b)| is(b.read())));
                if let Some((inner, _)) = inner {
                    return Some(format!("{prefix}{name}.{inner}"));
                }
            }
        }
        None
    }

    /// The page for "table.cell", "heading.body" or "reference:styling:show-rules".
    fn reference(&self, target: &str) -> Option<String> {
        const DOCS: &str = "https://typst.app/docs/";
        if let Some(rest) = target.strip_prefix("reference:") {
            let mut parts = rest.split(':');
            let page = parts.next()?;
            let hash = parts.next().map(|h| format!("#{h}")).unwrap_or_default();
            return Some(format!("{DOCS}reference/{page}/{hash}"));
        }
        let mut path: Vec<&str> = target.split('.').collect();
        let math = path[0] == "math" && path.len() > 1;
        if math {
            path.remove(0);
        }
        let b = self.global(math).get(path[0]).or_else(|| self.global(true).get(path[0]))?;
        let category = b.category()?.name();
        let (page, first) = match (category, math_group(path[0])) {
            ("math", Some(group)) => (group, Some(path[0])),
            _ => (path[0], None),
        };
        let hash = match (first, path.get(1)) {
            (Some(f), _) => format!("#functions-{f}"),
            (None, Some(inner)) => {
                let what = match scope_of(b.read()).is_some_and(|s| s.get(inner).is_some()) {
                    true if matches!(b.read(), Value::Module(_)) => "functions",
                    true => "definitions",
                    false => "parameters",
                };
                format!("#{what}-{inner}")
            }
            _ => String::new(),
        };
        Some(format!("{DOCS}reference/{category}/{page}/{hash}"))
    }
}

/// Functions for formulas that share a page.
fn math_group(name: &str) -> Option<&'static str> {
    Some(match name {
        "attach" | "scripts" | "limits" => "attach",
        "lr" | "mid" | "abs" | "norm" | "floor" | "ceil" | "round" => "lr",
        "root" | "sqrt" => "roots",
        "display" | "inline" | "script" | "sscript" => "sizes",
        "upright" | "italic" | "bold" => "styles",
        "serif" | "sans" | "frak" | "mono" | "bb" | "cal" | "scr" => "variants",
        "underline" | "overline" | "underbrace" | "overbrace" | "underbracket" | "overbracket"
        | "underparen" | "overparen" | "undershell" | "overshell" => "underover",
        _ => return None,
    })
}

fn scope_of(v: &Value) -> Option<&Scope> {
    match v {
        Value::Module(m) => Some(m.scope()),
        Value::Type(t) => Some(t.scope()),
        Value::Func(f) => f.scope(),
        _ => None,
    }
}

fn types_of(info: &CastInfo) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    info.walk(|i| {
        let name = match i {
            CastInfo::Any => "any".into(),
            CastInfo::Value(v, _) => v.repr().to_string(),
            CastInfo::Type(t) => t.short_name().into(),
            CastInfo::Union(_) => return,
        };
        if !out.contains(&name) {
            out.push(name);
        }
    });
    out
}

fn item_name<'a>(item: &NamedItem<'a>) -> &'a EcoString {
    match item {
        NamedItem::Var(id) | NamedItem::Fn(id) => id.get(),
        NamedItem::Module(name, ..) | NamedItem::Import(name, ..) => name,
    }
}

fn name_of(node: &LinkedNode) -> Option<EcoString> {
    let own = node.cast::<ast::Ident>().map(|i| i.get().clone());
    own.or_else(|| node.cast::<ast::MathIdent>().map(|i| i.get().clone()))
}

/// The parts of `a.b.c`.
fn path_in(node: &LinkedNode) -> Option<Vec<EcoString>> {
    if let Some(name) = name_of(node) {
        return Some(vec![name]);
    }
    if !matches!(node.kind(), SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess) {
        return None;
    }
    let mut parts = node.children().filter(|n| n.kind() != SyntaxKind::Dot);
    let mut path = path_in(&parts.next()?)?;
    path.push(parts.next_back()?.leaf_text().clone());
    Some(path)
}

fn let_from<'a>(node: &LinkedNode<'a>, at: usize) -> Option<LinkedNode<'a>> {
    if node.kind() == SyntaxKind::LetBinding && node.offset() == at {
        return Some(node.clone());
    }
    let child = node.children().find(|c| c.range().contains(&at))?;
    let_from(&child, at)
}

/// `#let f(x) = …` and `#let f = x => …`.
pub(crate) fn closure_in<'a>(binding: &LinkedNode<'a>) -> Option<LinkedNode<'a>> {
    binding.children().find(|c| c.kind() == SyntaxKind::Closure)
}

/// Its parameters as they are written.
pub(crate) fn params_in<'a>(closure: &LinkedNode<'a>) -> Vec<(LinkedNode<'a>, Param)> {
    let Some(params) = closure.children().find(|c| c.kind() == SyntaxKind::Params) else {
        return vec![];
    };
    params
        .children()
        .filter_map(|node| {
            let p = match node.get().cast::<ast::Param>()? {
                ast::Param::Pos(pattern) => Param {
                    name: match pattern {
                        ast::Pattern::Normal(ast::Expr::Ident(i)) => i.as_str().into(),
                        _ => String::new(),
                    },
                    required: true,
                    ..Default::default()
                },
                ast::Param::Named(n) => Param {
                    name: n.name().as_str().into(),
                    default: Some(n.expr().to_untyped().full_text().into()),
                    named: true,
                    ..Default::default()
                },
                ast::Param::Spread(s) => Param {
                    name: s.sink_ident().map(|i| i.as_str().into()).unwrap_or_default(),
                    variadic: true,
                    ..Default::default()
                },
            };
            Some((node, p))
        })
        .collect()
}

fn documented(source: &Source, at: usize) -> bool {
    let root = LinkedNode::new(source.root());
    let_from(&root, at).is_some_and(|b| closure_in(&b).is_some() || comment_above(&b).is_some())
}

/// The lines of the comment right above, without their slashes: `///`, else `//`.
pub(crate) fn comment_above(node: &LinkedNode) -> Option<String> {
    let mut lines = vec![];
    let mut at = node.prev_sibling_with_trivia();
    while let Some(n) = at {
        match n.kind() {
            // (at the end of a line it is about that line)
            SyntaxKind::LineComment
                if n.prev_sibling_with_trivia().is_none_or(|p| {
                    p.kind() == SyntaxKind::Parbreak || p.leaf_text().contains('\n')
                }) =>
            {
                lines.push(n.leaf_text().clone())
            }
            SyntaxKind::Hash => {}
            SyntaxKind::Space if n.leaf_text().matches('\n').count() < 2 => {}
            _ => break,
        }
        at = n.prev_sibling_with_trivia();
    }
    let doc = lines.iter().any(|l| l.starts_with("///"))
        // (above a variable it is more often about the code)
        || node.kind() == SyntaxKind::LetBinding && closure_in(node).is_none();
    let out: Vec<_> = lines
        .iter()
        .rev()
        .filter_map(|l| l.strip_prefix(if doc { "///" } else { "//" }))
        .map(|l| l.strip_prefix(' ').unwrap_or(l))
        .collect();
    (!out.is_empty()).then(|| out.join("\n"))
}

/// `-> int | float` at the end, as tidy takes it: the last arrow, if only types follow.
pub(crate) fn split_types(text: &str) -> (String, Vec<String>) {
    let is = |t: &str| {
        !t.is_empty() && t.chars().all(|c| c.is_alphanumeric() || "-_.\"".contains(c))
    };
    if let Some((before, after)) = text.rsplit_once("->") {
        let types: Vec<_> = after.split('|').map(|t| t.trim().to_string()).collect();
        if types.iter().all(|t| is(t)) {
            return (before.trim_end().into(), types);
        }
    }
    (text.trim_end().into(), vec![])
}

type Old = (String, Vec<String>, String);
/// `- x (int, float): …`, tidy's way before 0.4.
fn old_params(text: &str) -> (String, Vec<Old>) {
    let head = |line: &str| -> Option<Old> {
        let (name, rest) = line.strip_prefix("- ")?.split_once(" (")?;
        let (types, rest) = rest.split_once("):")?;
        let ok = name.trim_start_matches("..").chars().all(|c| c.is_alphanumeric() || "-_".contains(c));
        let types = types.split(',').map(|t| t.trim().to_string()).collect();
        ok.then(|| (name.trim_start_matches("..").into(), types, rest.trim().into()))
    };
    let (mut kept, mut old): (Vec<&str>, Vec<Old>) = (vec![], vec![]);
    for line in text.lines() {
        if let Some(p) = head(line) {
            old.push(p);
        } else if let Some(last) = old.last_mut().filter(|_| line.starts_with(' ')) {
            last.2.push('\n');
            last.2.push_str(line.trim());
        } else {
            kept.push(line);
        }
    }
    (kept.join("\n").trim_end().into(), old)
}

/// Where a file defines `name` or the parameter `name.param`.
fn definition_in(source: &Source, target: &str) -> Option<std::ops::Range<usize>> {
    let (name, param) = target.split_once('.').map_or((target, None), |(n, p)| (n, Some(p)));
    let (_, binding) = lets(source).into_iter().find(|(n, _)| n == name)?;
    let root = LinkedNode::new(source.root());
    let binding = let_from(&root, binding)?;
    match param {
        Some(p) => {
            let all = params_in(&closure_in(&binding)?);
            all.into_iter().find(|(_, q)| q.name == p).map(|(n, _)| n.range())
        }
        None => {
            let l = binding.cast::<ast::LetBinding>()?;
            Some(binding.find(l.kind().bindings().first()?.span())?.range())
        }
    }
}

/// The names a file defines at its top, and where their `let` starts.
pub(crate) fn lets(source: &Source) -> Vec<(String, usize)> {
    LinkedNode::new(source.root())
        .children()
        .filter_map(|n| {
            let l = n.cast::<ast::LetBinding>()?;
            Some((l.kind().bindings().first()?.as_str().into(), n.offset()))
        })
        .collect()
}

/// The parameters of a function in this file.
pub(crate) fn params_of(source: &Source, name: &str) -> Vec<Param> {
    let Some((_, at)) = lets(source).into_iter().find(|(n, _)| n == name) else { return vec![] };
    let root = LinkedNode::new(source.root());
    let closure = let_from(&root, at).and_then(|b| closure_in(&b));
    closure.map(|c| params_in(&c).into_iter().map(|(_, p)| p).collect()).unwrap_or_default()
}

/// Up to the first example or heading.
fn first_part(docs: &str) -> &str {
    let end = ["\n\n", "\n```", "\n= "].iter().filter_map(|s| docs.find(s)).min();
    &docs[..end.unwrap_or(docs.len())]
}

type Link = (Option<String>, Option<Target>);

pub(crate) fn blocks(text: &str, refs: &dyn Fn(&str) -> Option<Link>) -> Vec<Block> {
    let mut out = vec![];
    let mut line: Vec<Inline> = vec![];
    fn end(line: &mut Vec<Inline>, out: &mut Vec<Block>) {
        trim(line);
        if !line.is_empty() {
            out.push(Block::Text { inline: std::mem::take(line) });
        }
    }
    let root = typst::syntax::parse(text);
    let nodes: Vec<_> = root.children().collect();
    let mut i = 0;
    while let Some(node) = nodes.get(i) {
        i += 1;
        match node.kind() {
            SyntaxKind::Parbreak => end(&mut line, &mut out),
            SyntaxKind::Heading => {
                end(&mut line, &mut out);
                out.push(Block::Heading { inline: body_of(node, refs) });
            }
            SyntaxKind::ListItem | SyntaxKind::EnumItem | SyntaxKind::TermItem => {
                end(&mut line, &mut out);
                item(node, refs, 0, &mut out);
            }
            SyntaxKind::Raw if node.cast::<ast::Raw>().is_some_and(|r| r.block()) => {
                end(&mut line, &mut out);
                out.push(Block::Code { text: code(node) });
            }
            // `<label>` after a heading
            SyntaxKind::Label => {}
            _ => inline(node, refs, &mut line),
        }
    }
    end(&mut line, &mut out);
    out
}

/// An example as it is to be read: hidden lines (`>>>`) left out.
fn code(node: &SyntaxNode) -> String {
    let Some(raw) = node.cast::<ast::Raw>() else { return String::new() };
    raw.lines()
        .map(|l| l.get().to_string())
        .filter(|l| !l.trim_start().starts_with(">>>"))
        .map(|l| match l.trim_start().strip_prefix("<<<") {
            Some(shown) => shown.strip_prefix(' ').unwrap_or(shown).into(),
            None => l,
        })
        .collect::<Vec<String>>()
        .join("\n")
}

/// A point of a list, and those inside of it.
fn item(node: &SyntaxNode, refs: &dyn Fn(&str) -> Option<Link>, level: usize, out: &mut Vec<Block>) {
    let inner = |k| matches!(k, SyntaxKind::ListItem | SyntaxKind::EnumItem | SyntaxKind::TermItem);
    let mut line = vec![];
    let mut below = vec![];
    for c in node.children() {
        match c.kind() {
            SyntaxKind::Markup => c.children().for_each(|c| match c.kind() {
                k if inner(k) => below.push(c),
                _ => inline(c, refs, &mut line),
            }),
            SyntaxKind::ListMarker | SyntaxKind::EnumMarker | SyntaxKind::TermMarker => {}
            _ => inline(c, refs, &mut line),
        }
    }
    trim(&mut line);
    out.push(Block::Item { inline: line, level });
    below.into_iter().for_each(|c| item(c, refs, level + 1, out));
}

fn body_of(node: &SyntaxNode, refs: &dyn Fn(&str) -> Option<Link>) -> Vec<Inline> {
    let mut out = vec![];
    for c in node.children() {
        match c.kind() {
            SyntaxKind::Markup => c.children().for_each(|c| inline(c, refs, &mut out)),
            SyntaxKind::HeadingMarker | SyntaxKind::ListMarker | SyntaxKind::EnumMarker => {}
            SyntaxKind::TermMarker | SyntaxKind::Star | SyntaxKind::Underscore => {}
            _ => inline(c, refs, &mut out),
        }
    }
    trim(&mut out);
    out
}

fn push(out: &mut Vec<Inline>, s: &str) {
    match out.last_mut() {
        Some(Inline::Text { text }) => text.push_str(s),
        _ => out.push(Inline::Text { text: s.into() }),
    }
}
pub(crate) fn trim(line: &mut Vec<Inline>) {
    if let Some(Inline::Text { text }) = line.first_mut() {
        *text = text.trim_start().into();
    }
    if let Some(Inline::Text { text }) = line.last_mut() {
        *text = text.trim_end().into();
    }
    line.retain(|i| !matches!(i, Inline::Text { text } if text.is_empty()));
}

fn inline(node: &SyntaxNode, refs: &dyn Fn(&str) -> Option<Link>, out: &mut Vec<Inline>) {
    match node.kind() {
        SyntaxKind::Space | SyntaxKind::Parbreak | SyntaxKind::Linebreak => push(out, " "),
        SyntaxKind::Label => {}
        SyntaxKind::Strong => out.push(Inline::Strong { inline: body_of(node, refs) }),
        SyntaxKind::Emph => out.push(Inline::Emph { inline: body_of(node, refs) }),
        SyntaxKind::Raw => {
            let text = code(node);
            // Typst's own say in braces which mode it is
            let bare = [('{', '}'), ('[', ']')]
                .iter()
                .find_map(|(a, b)| text.strip_prefix(*a)?.strip_suffix(*b));
            let text = bare.filter(|t| !t.is_empty()).unwrap_or(&text).into();
            out.push(Inline::Code { text });
        }
        SyntaxKind::Escape => push(out, node.leaf_text().trim_start_matches('\\')),
        SyntaxKind::Shorthand => {
            let c = node.cast::<ast::Shorthand>().map(|s| s.get().to_string());
            push(out, &c.unwrap_or_default());
        }
        SyntaxKind::Link => {
            let url = node.leaf_text().to_string();
            out.push(link(vec![Inline::Text { text: url.clone() }], (Some(url), None)));
        }
        SyntaxKind::Ref => {
            let Some(r) = node.cast::<ast::Ref>() else { return };
            let content = node.children().find(|c| c.kind() == SyntaxKind::ContentBlock);
            let text = match content {
                Some(c) => content_of(c, refs),
                None => vec![Inline::Code { text: r.target().into() }],
            };
            match refs(r.target()) {
                Some(to) => out.push(link(text, to)),
                None => out.extend(text),
            }
        }
        // `#link("…")[…]` keeps its address, any other call only its content
        SyntaxKind::FuncCall => {
            let Some(args) = node.children().find(|c| c.kind() == SyntaxKind::Args) else { return };
            let content = args.children().rfind(|c| c.kind() == SyntaxKind::ContentBlock);
            let url = args.children().find_map(|c| c.cast::<ast::Str>()).map(|s| s.get().to_string());
            let callee = node.children().next().map(|c| c.full_text()).unwrap_or_default();
            match content {
                Some(c) if callee == "link" && url.is_some() => {
                    out.push(link(content_of(c, refs), (url, None)))
                }
                Some(c) => out.extend(content_of(c, refs)),
                None => out.push(Inline::Code { text: format!("#{}", node.full_text()) }),
            }
        }
        SyntaxKind::Hash => {}
        _ => push(out, &node.full_text()),
    }
}

/// Only addresses that are safe to click on.
fn link(inline: Vec<Inline>, (url, at): Link) -> Inline {
    let web = |u: &String| u.starts_with("https://") || u.starts_with("http://");
    Inline::Link { inline, url: url.filter(web), at }
}

fn content_of(block: &SyntaxNode, refs: &dyn Fn(&str) -> Option<Link>) -> Vec<Inline> {
    let mut out = vec![];
    for c in block.children().filter(|c| c.kind() == SyntaxKind::Markup) {
        c.children().for_each(|c| inline(c, refs, &mut out));
    }
    out
}

/// A heading as it reads, without its markup.
pub(crate) fn plain(node: &SyntaxNode) -> String {
    fn text(all: &[Inline], out: &mut String) {
        for i in all {
            match i {
                Inline::Text { text } | Inline::Code { text } => out.push_str(text),
                Inline::Strong { inline } | Inline::Emph { inline } => text_of(inline, out),
                Inline::Link { inline, .. } => text_of(inline, out),
            }
        }
    }
    fn text_of(all: &[Inline], out: &mut String) {
        text(all, out)
    }
    let mut line = vec![];
    node.children().for_each(|c| inline(c, &|_| None, &mut line));
    let mut out = String::new();
    text(&line, &mut out);
    out.trim().into()
}
