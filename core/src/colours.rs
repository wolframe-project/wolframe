//! The colours that are written in the code: calls with plain values, and Typst's own names.

use std::collections::HashSet;

use comemo::Track;
use serde::Serialize;
use typst::World;
use typst::engine::Sink;
use typst::foundations::{Context, Scope, Value};
use typst::introspection::EmptyIntrospector;
use typst::routines::SpanMode;
use typst::syntax::ast::{self, AstNode};
use typst::syntax::{LinkedNode, Span, SyntaxKind, SyntaxMode};
use typst::visualize::Color;
use typst_ide::analyze_import;

use crate::names::walk;
use crate::{Core, File, file_id, files};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Colour {
    pub from: usize,
    pub to: usize,
    /// "#rrggbb", or with transparency "#rrggbbaa".
    pub hex: String,
}

const CALLS: [&str; 5] = ["rgb", "luma", "oklab", "oklch", "cmyk"];

impl Core {
    /// The colours between two positions.
    pub fn colours(&self, path: &str, from: usize, to: usize) -> Vec<Colour> {
        let file = file_id(path).ok().and_then(|id| self.files.get(&id));
        let Some(File::Typst(source)) = file else { return vec![] };
        let lines = source.lines();
        let end = lines.len_utf16();
        let [from, to] = [from, to].map(|at| files::to_bytes(lines, at.min(end)));
        let (Some(from), Some(to)) = (from, to) else { return vec![] };
        let root = LinkedNode::new(source.root());
        let mut found = vec![];
        self.find_colours(&root, from, to, &mut found);
        if found.is_empty() {
            return vec![];
        }
        let own = self.bound_in(&root);
        let place = |at| lines.byte_to_utf16(at);
        let all = found.into_iter().filter(|(_, name, _)| !own.contains(name));
        all.filter_map(|(r, _, c)| {
            Some(Colour { from: place(r.start)?, to: place(r.end)?, hex: c.to_hex().into() })
        })
        .collect()
    }

    /// The names of colours that mean Typst's in this file.
    pub fn colour_names(&self, path: &str) -> Vec<String> {
        let file = file_id(path).ok().and_then(|id| self.files.get(&id));
        let Some(File::Typst(source)) = file else { return vec![] };
        let own = self.bound_in(&LinkedNode::new(source.root()));
        let all = self.library.global.scope().iter();
        let colours = all.filter(|(_, b)| matches!(b.read(), Value::Color(_)));
        colours.map(|(name, _)| name.to_string()).filter(|name| !own.contains(name)).collect()
    }

    fn find_colours(
        &self,
        node: &LinkedNode,
        from: usize,
        to: usize,
        out: &mut Vec<(std::ops::Range<usize>, String, Color)>,
    ) {
        let range = node.range();
        if range.end < from || to < range.start {
            return;
        }
        if node.kind() == SyntaxKind::FuncCall
            && let Some((name, colour)) = self.call(node)
        {
            return out.push((range, name, colour));
        }
        if node.kind() == SyntaxKind::Ident && is_value(node) {
            let name = node.get().leaf_text();
            if let Some(Value::Color(c)) = self.library.global.scope().get(name).map(|b| b.read()) {
                out.push((range, name.to_string(), c.clone()));
            }
        }
        node.children().for_each(|c| self.find_colours(&c, from, to, out));
    }

    /// `rgb("#1e6fd9")`: the name that is called, and its colour. Only plain values are worked out,
    /// never code of the document.
    fn call(&self, node: &LinkedNode) -> Option<(String, Color)> {
        let callee = node.children().next()?;
        let text = callee.get().full_text();
        let name = match text.strip_prefix("color.") {
            Some("rgb" | "luma" | "oklab" | "oklch" | "cmyk" | "linear-rgb" | "hsl" | "hsv") => "color",
            None if CALLS.contains(&text.as_str()) => &text,
            _ => return None,
        };
        let plain = |n: &LinkedNode| match n.kind() {
            SyntaxKind::Str | SyntaxKind::Int | SyntaxKind::Float | SyntaxKind::Numeric => true,
            SyntaxKind::Unary => n.children().all(|c| c.children().next().is_none() && c.kind() != SyntaxKind::Ident),
            SyntaxKind::Comma | SyntaxKind::LeftParen | SyntaxKind::RightParen => true,
            kind => kind.is_trivia(),
        };
        let args = node.children().find(|c| c.kind() == SyntaxKind::Args)?;
        if !args.children().all(|c| plain(&c)) || node.get().diagnosis().errors {
            return None;
        }
        let value = (self.library.routines.eval_string)(
            (self as &dyn World).track(),
            &self.library,
            Sink::new().track_mut(),
            EmptyIntrospector.track(),
            Context::none().track(),
            &node.get().full_text(),
            SpanMode::Uniform(Span::detached()),
            SyntaxMode::Code,
            Scope::new(),
        );
        match value {
            Ok(Value::Color(c)) => Some((name.to_string(), c)),
            _ => None,
        }
    }

    /// The names this file gives a meaning, anywhere in it.
    pub(crate) fn bound_in(&self, root: &LinkedNode) -> HashSet<String> {
        let mut out = HashSet::new();
        walk(root, &mut |n| match n.kind() {
            SyntaxKind::LetBinding => {
                let names = n.cast::<ast::LetBinding>().map(|l| l.kind().bindings());
                out.extend(names.into_iter().flatten().map(|b| b.to_string()));
            }
            SyntaxKind::ForLoop => {
                let names = n.cast::<ast::ForLoop>().map(|l| l.pattern().bindings());
                out.extend(names.into_iter().flatten().map(|b| b.to_string()));
            }
            SyntaxKind::Params => {
                for p in n.cast::<ast::Params>().into_iter().flat_map(|p| p.children()) {
                    match p {
                        ast::Param::Pos(p) => out.extend(p.bindings().iter().map(|b| b.to_string())),
                        ast::Param::Named(p) => _ = out.insert(p.name().to_string()),
                        ast::Param::Spread(p) => out.extend(p.sink_ident().map(|b| b.to_string())),
                    }
                }
            }
            SyntaxKind::Closure => {
                // `red => …`
                let first = n.children().next().filter(|c| c.kind() == SyntaxKind::Ident);
                out.extend(first.map(|c| c.get().leaf_text().to_string()));
            }
            SyntaxKind::ModuleImport => {
                let Some(import) = n.cast::<ast::ModuleImport>() else { return };
                match import.imports() {
                    Some(ast::Imports::Items(items)) => {
                        out.extend(items.iter().map(|i| i.bound_name().to_string()));
                    }
                    Some(ast::Imports::Wildcard) => {
                        let value = n.find(import.source().span()).and_then(|s| analyze_import(self, &s));
                        let scope = value.as_ref().and_then(Value::scope);
                        out.extend(scope.into_iter().flat_map(|s| s.iter()).map(|(name, _)| name.to_string()));
                    }
                    None => out.extend(import.bare_name().ok().map(String::from)),
                }
                out.extend(import.new_name().map(|name| name.to_string()));
            }
            _ => {}
        });
        out
    }
}

/// It isn't only the name of a field or an argument.
fn is_value(node: &LinkedNode) -> bool {
    match node.parent_kind() {
        Some(SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess) => node.index() == 0,
        Some(SyntaxKind::Named) => node.index() > 0,
        Some(SyntaxKind::ImportItemPath | SyntaxKind::RenamedImportItem | SyntaxKind::ImportItems) => false,
        _ => true,
    }
}
