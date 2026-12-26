//! Names in the whole document: every place that means the same thing, and calling it something
//! else. Worked out from the text alone, scope by scope, as Typst's evaluation does it: it has to
//! be right also where nothing ran, as it changes what people wrote.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use serde::Serialize;
use typst::World;
use typst::foundations::Value;
use typst::syntax::ast;
use typst::syntax::{FileId, LinkedNode, Source, SyntaxKind, VirtualRoot, is_ident, is_valid_label_literal_id};
use typst_ide::{analyze_expr, analyze_import};

use crate::ide::Target;
use crate::{Core, File, file_id, files, path_of};

/// Something that can be renamed.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Named {
    pub name: String,
    /// "label" (also the key of a source) or "name".
    pub kind: &'static str,
    pub places: Vec<Target>,
    /// So often a parameter with this name is given to a function that can't be known from the text.
    pub loose: usize,
}

/// The text between two places becomes another one.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    pub path: String,
    pub from: usize,
    pub to: usize,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Renamed {
    Changes(Vec<Change>),
    /// The name means something else already, in this file.
    Taken(String),
    /// It can't be a name.
    Invalid,
    /// It is called in a formula, where names have only letters and digits.
    Formula,
}

/// Where something is defined.
type Def = (FileId, usize);
type Edit = (FileId, Range<usize>, String);

#[derive(Debug, Clone)]
struct Bound {
    def: Def,
    /// It is this file, imported.
    module: Option<FileId>,
    /// It is this function: the place of its closure.
    func: Option<Def>,
}
type Scope = HashMap<String, Bound>;

#[derive(Debug, Clone, PartialEq)]
enum Role {
    Plain,
    Math,
    /// Called in a formula.
    MathCall,
    /// `(name, …) = value`: if the value is a dictionary, a key as well.
    Key(Taken),
}
/// What a pattern takes apart: the expression at this place, or with `each` what is in it.
#[derive(Debug, Clone, PartialEq)]
struct Taken {
    at: Range<usize>,
    each: bool,
}
#[derive(Debug, Clone)]
struct Use {
    id: FileId,
    range: Range<usize>,
    def: Option<Def>,
    role: Role,
}

struct Names<'a> {
    core: &'a Core,
    sources: BTreeMap<String, Source>,
    uses: Vec<Use>,
    /// None while the file is being read: it imports itself.
    exports: HashMap<FileId, Option<Scope>>,
    /// The named parameters of a closure.
    params: HashMap<Def, HashMap<String, Def>>,
    /// Defined by Typst or a package.
    foreign: HashSet<Def>,
    /// The names of parameters in calls of functions that can't be known from the text.
    loose: Vec<String>,
    /// What `import …: *` brings from outside, by the text of its source.
    stars: HashMap<String, Vec<String>>,
}

impl<'a> Names<'a> {
    fn new(core: &'a Core, sources: BTreeMap<String, Source>, stars: HashMap<String, Vec<String>>) -> Self {
        let mut n = Self {
            core,
            sources,
            uses: vec![],
            exports: HashMap::new(),
            params: HashMap::new(),
            foreign: HashSet::new(),
            loose: vec![],
            stars,
        };
        let ids: Vec<_> = n.sources.values().map(|s| s.id()).collect();
        ids.into_iter().for_each(|id| n.read(id));
        n.uses.sort_by_cached_key(|u| (path_of(u.id), u.range.start));
        n
    }

    fn read(&mut self, id: FileId) {
        if self.exports.contains_key(&id) {
            return;
        }
        let Some(source) = self.sources.get(&path_of(id)).cloned() else { return };
        self.exports.insert(id, None);
        let mut scopes = vec![Scope::new()];
        self.visit(id, &LinkedNode::new(source.root()), &mut scopes);
        self.exports.insert(id, scopes.pop());
    }

    fn add(&mut self, id: FileId, node: &LinkedNode, def: Option<Def>, role: Role) {
        self.uses.push(Use { id, range: node.range(), def, role });
    }

    fn define(&mut self, id: FileId, node: &LinkedNode, scopes: &mut [Scope], like: Option<Bound>, role: Role) -> Def {
        let def = (id, node.offset());
        let name = node.get().leaf_text().to_string();
        if !name.is_empty() {
            self.add(id, node, Some(def), role);
            let (module, func) = like.map_or((None, None), |b| (b.module, b.func));
            scopes.last_mut().unwrap().insert(name, Bound { def, module, func });
        }
        def
    }

    /// The names a pattern binds; `value` is what it takes apart.
    fn pattern(&mut self, id: FileId, node: &LinkedNode, scopes: &mut [Scope], like: Option<Bound>, value: Option<Taken>) {
        match node.kind() {
            SyntaxKind::Ident => {
                self.define(id, node, scopes, like, Role::Plain);
            }
            SyntaxKind::Destructuring => {
                for c in node.children() {
                    match (c.kind(), &value) {
                        (SyntaxKind::Ident, Some(v)) => {
                            self.define(id, &c, scopes, None, Role::Key(v.clone()));
                        }
                        (SyntaxKind::Named, _) => {
                            // `(key: name)`
                            if let Some(p) = c.children().rev().find(|c| !c.kind().is_trivia()) {
                                self.pattern(id, &p, scopes, None, None);
                            }
                        }
                        _ => self.pattern(id, &c, scopes, None, None),
                    }
                }
            }
            SyntaxKind::Parenthesized => {
                node.children().for_each(|c| self.pattern(id, &c, scopes, None, value.clone()));
            }
            SyntaxKind::Spread => {
                node.children().for_each(|c| self.pattern(id, &c, scopes, None, None));
            }
            _ => {}
        }
    }

    /// What an expression stands for, if that can be read from the text.
    fn bound(&self, node: &LinkedNode, scopes: &[Scope]) -> Option<Bound> {
        match node.kind() {
            SyntaxKind::Ident | SyntaxKind::MathIdent => {
                let name = node.get().leaf_text();
                scopes.iter().rev().find_map(|s| s.get(name.as_str())).cloned()
            }
            SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess => {
                let (target, field) = access(node)?;
                let module = self.bound(&target, scopes)?.module?;
                self.export(module, field.get().leaf_text())
            }
            SyntaxKind::Parenthesized => {
                node.children().find_map(|c| self.bound(&c, scopes))
            }
            _ => None,
        }
    }
    fn export(&self, module: FileId, name: &str) -> Option<Bound> {
        self.exports.get(&module)?.as_ref()?.get(name).cloned()
    }

    /// The function an expression is, or calls when it is called: `note`, `note.with(…)`, `x => x`.
    fn func(&self, id: FileId, node: &LinkedNode, scopes: &[Scope]) -> Option<Def> {
        match node.kind() {
            SyntaxKind::Closure => Some((id, node.offset())),
            SyntaxKind::FuncCall => self.with(id, &node.children().next()?, scopes),
            SyntaxKind::Parenthesized => node.children().find_map(|c| self.func(id, &c, scopes)),
            _ => self.bound(node, scopes)?.func,
        }
    }
    /// The function in `note.with`.
    fn with(&self, id: FileId, callee: &LinkedNode, scopes: &[Scope]) -> Option<Def> {
        let (target, field) = access(callee)?;
        (field.get().leaf_text() == "with").then(|| self.func(id, &target, scopes))?
    }

    /// A function of this document, but which one can't be read from the text.
    fn unknown(&self, callee: &LinkedNode, scopes: &[Scope]) -> bool {
        match callee.kind() {
            // (one that isn't bound is Typst's)
            SyntaxKind::Ident | SyntaxKind::MathIdent => {
                self.bound(callee, scopes).is_some_and(|b| !self.foreign.contains(&b.def))
            }
            SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess => {
                access(callee).is_some_and(|(target, _)| self.unknown(&target, scopes))
            }
            _ => true,
        }
    }

    fn visit_all(&mut self, id: FileId, node: &LinkedNode, scopes: &mut Vec<Scope>) {
        node.children().for_each(|c| self.visit(id, &c, scopes));
    }

    fn visit(&mut self, id: FileId, node: &LinkedNode, scopes: &mut Vec<Scope>) {
        match node.kind() {
            SyntaxKind::Ident => {
                let def = self.bound(node, scopes).map(|b| b.def);
                self.add(id, node, def, Role::Plain);
            }
            SyntaxKind::MathIdent => {
                let def = self.bound(node, scopes).map(|b| b.def);
                // (`#my-lib.note(x)` would take its arguments as code)
                let called = matches!(node.parent_kind(), Some(SyntaxKind::MathCall | SyntaxKind::MathFieldAccess));
                self.add(id, node, def, if called { Role::MathCall } else { Role::Math });
            }
            SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess => {
                let Some((target, field)) = access(node) else { return self.visit_all(id, node, scopes) };
                self.visit(id, &target, scopes);
                if self.bound(&target, scopes).is_some_and(|b| b.module.is_some()) {
                    let def = self.bound(node, scopes).map(|b| b.def);
                    let role = if field.kind() == SyntaxKind::MathIdent { Role::MathCall } else { Role::Plain };
                    self.add(id, &field, def, role);
                }
            }
            SyntaxKind::CodeBlock | SyntaxKind::ContentBlock => {
                scopes.push(Scope::new());
                self.visit_all(id, node, scopes);
                scopes.pop();
            }
            SyntaxKind::LetBinding => self.binding(id, node, scopes),
            SyntaxKind::Closure => self.closure(id, node, scopes),
            SyntaxKind::ForLoop => {
                let parts: Vec<_> = node.children().filter(|c| !c.kind().is_trivia()).collect();
                let at = parts.iter().position(|c| c.kind() == SyntaxKind::In).unwrap_or(0);
                let (head, tail) = parts.split_at(at);
                let tail = tail.get(1..).unwrap_or_default();
                if let Some(iterable) = tail.first() {
                    self.visit(id, iterable, scopes);
                }
                scopes.push(Scope::new());
                let value = tail.first().map(|v| Taken { at: v.range(), each: true });
                head.iter().for_each(|c| self.pattern(id, c, scopes, None, value.clone()));
                tail.iter().skip(1).for_each(|c| self.visit(id, c, scopes));
                scopes.pop();
            }
            SyntaxKind::FuncCall | SyntaxKind::MathCall => {
                let mut parts = node.children();
                let Some(callee) = parts.next() else { return };
                self.visit(id, &callee, scopes);
                let func =
                    self.with(id, &callee, scopes).or_else(|| self.bound(&callee, scopes)?.func);
                let params = func.and_then(|f| self.params.get(&f)).cloned();
                let unknown = params.is_none() && self.unknown(&callee, scopes);
                for args in parts {
                    for arg in args.children() {
                        // (what is spread may hold parameters of any function)
                        if arg.kind() == SyntaxKind::Spread {
                            walk(&arg, &mut |n| self.loose.extend(
                                Some(n).filter(|n| n.parent_kind() == Some(SyntaxKind::Dict))
                                    .and_then(name_of_arg).map(|n| n.get().leaf_text().to_string())
                            ));
                        } else if unknown {
                            self.loose.extend(name_of_arg(&arg).map(|n| n.get().leaf_text().to_string()));
                        }
                        if let Some(name) = name_of_arg(&arg)
                            && let Some(def) = params.as_ref().and_then(|p| p.get(name.get().leaf_text().as_str()))
                        {
                            self.add(id, &name, Some(*def), Role::Plain);
                        }
                        self.visit(id, &arg, scopes);
                    }
                }
            }
            // `key: value`: the key isn't a name (parameters see above)
            SyntaxKind::Named => {
                let value = node.children().skip_while(|c| c.kind() != SyntaxKind::Colon).skip(1);
                value.for_each(|c| self.visit(id, &c, scopes));
            }
            SyntaxKind::ModuleImport => self.import(id, node, scopes),
            // `(a, b) = value`
            SyntaxKind::DestructAssignment => {
                let parts: Vec<_> = node.children().filter(|c| !c.kind().is_trivia()).collect();
                let value = parts.last().map(|v| Taken { at: v.range(), each: false });
                for part in &parts {
                    if part.kind() != SyntaxKind::Destructuring {
                        self.visit(id, part, scopes);
                        continue;
                    }
                    for c in part.children() {
                        match (&value, c.kind()) {
                            (Some(v), SyntaxKind::Ident) => {
                                let def = self.bound(&c, scopes).map(|b| b.def);
                                self.add(id, &c, def, Role::Key(v.clone()));
                            }
                            _ => self.visit(id, &c, scopes),
                        }
                    }
                }
            }
            _ => self.visit_all(id, node, scopes),
        }
    }

    fn binding(&mut self, id: FileId, node: &LinkedNode, scopes: &mut Vec<Scope>) {
        let parts: Vec<_> = node.children().filter(|c| !c.kind().is_trivia()).collect();
        let Some(first) = parts.iter().find(|c| c.kind() != SyntaxKind::Let) else { return };
        if first.kind() == SyntaxKind::Closure {
            // `let f(x) = …`: it knows itself, but only afterwards does the rest know it
            self.closure(id, first, scopes);
            if let Some(name) = first.children().next().filter(|c| c.kind() == SyntaxKind::Ident) {
                let def = (id, name.offset());
                let bound = Bound { def, module: None, func: Some((id, first.offset())) };
                scopes.last_mut().unwrap().insert(name.get().leaf_text().to_string(), bound);
            }
            return;
        }
        let value = parts.iter().skip_while(|c| c.kind() != SyntaxKind::Eq).nth(1);
        let mut like = None;
        if let Some(value) = value {
            self.visit(id, value, scopes);
            let module = self.bound(value, scopes).and_then(|b| b.module);
            let func = self.func(id, value, scopes);
            like = Some(Bound { def: (id, 0), module, func });
        }
        self.pattern(id, first, scopes, like, value.map(|v| Taken { at: v.range(), each: false }));
    }

    fn closure(&mut self, id: FileId, node: &LinkedNode, scopes: &mut Vec<Scope>) {
        let me = (id, node.offset());
        let parts: Vec<_> = node.children().filter(|c| !c.kind().is_trivia()).collect();
        let params = parts.iter().find(|c| c.kind() == SyntaxKind::Params);
        // defaults don't see the parameters
        for p in params.iter().flat_map(|p| p.children()).filter(|p| p.kind() == SyntaxKind::Named) {
            self.visit(id, &p, scopes);
        }
        scopes.push(Scope::new());
        if let Some(name) = parts.first().filter(|c| c.kind() == SyntaxKind::Ident) {
            let like = Bound { def: me, module: None, func: Some(me) };
            self.define(id, name, scopes, Some(like), Role::Plain);
        }
        // `data.map(((a, b)) => …)` takes apart what is in `data`
        let call = node.parent().and_then(|args| args.parent()).filter(|c| c.kind() == SyntaxKind::FuncCall);
        let data = call.and_then(|c| access(&c.children().next()?)).map(|(data, _)| Taken { at: data.range(), each: true });
        let mut named = HashMap::new();
        for p in params.iter().flat_map(|p| p.children()) {
            if let Some(name) = name_of_arg(&p) {
                let def = self.define(id, &name, scopes, None, Role::Plain);
                named.insert(name.get().leaf_text().to_string(), def);
            } else {
                self.pattern(id, &p, scopes, None, data.clone());
            }
        }
        self.params.insert(me, named);
        if let Some(body) = parts.last().filter(|b| b.kind() != SyntaxKind::Params) {
            self.visit(id, body, scopes);
        }
        scopes.pop();
    }

    fn import(&mut self, id: FileId, node: &LinkedNode, scopes: &mut Vec<Scope>) {
        let Some(import) = node.cast::<ast::ModuleImport>() else { return };
        let Some(source) = node.children().find(|c| c.is::<ast::Expr>()) else { return };
        self.visit(id, &source, scopes);
        let module = match source.cast::<ast::Str>() {
            Some(s) => self.core.near(id, &s.get()).filter(|f| self.sources.contains_key(&path_of(*f))),
            None => self.bound(&source, scopes).and_then(|b| b.module),
        };
        if let Some(m) = module {
            self.read(m);
        }
        let like = |def| Bound { def, module, func: None };
        let children: Vec<_> = node.children().collect();
        if let Some(at) = children.iter().position(|c| c.kind() == SyntaxKind::As)
            && let Some(name) = children[at..].iter().find(|c| c.kind() == SyntaxKind::Ident)
        {
            self.define(id, name, scopes, Some(like((id, 0))), Role::Plain);
        }
        match import.imports() {
            None if import.new_name().is_none() => {
                // called as the file is: nothing in the text to rename
                if let (Ok(name), true) = (import.bare_name(), source.is::<ast::Str>()) {
                    let def = (id, source.offset());
                    self.foreign.insert(def);
                    scopes.last_mut().unwrap().insert(name.to_string(), like(def));
                }
            }
            None => {}
            Some(ast::Imports::Wildcard) => {
                if let Some(m) = module {
                    let all = self.exports.get(&m).cloned().flatten().unwrap_or_default();
                    scopes.last_mut().unwrap().extend(all);
                    return;
                }
                let key = source.get().full_text().to_string();
                if !self.stars.contains_key(&key) {
                    let value = analyze_import(self.core, &source);
                    let names = value.as_ref().and_then(Value::scope).map_or(vec![], |s| {
                        s.iter().map(|(name, _)| name.to_string()).collect()
                    });
                    self.stars.insert(key.clone(), names);
                }
                let def = (id, source.offset());
                self.foreign.insert(def);
                let all = self.stars[&key].iter().map(|n| (n.clone(), like(def)));
                scopes.last_mut().unwrap().extend(all);
            }
            Some(ast::Imports::Items(_)) => {
                let items = children.iter().find(|c| c.kind() == SyntaxKind::ImportItems);
                for item in items.iter().flat_map(|i| i.children()) {
                    self.item(id, &item, module, scopes);
                }
            }
        }
    }

    /// `a`, `a.b` or `a as b` in an import.
    fn item(&mut self, id: FileId, item: &LinkedNode, module: Option<FileId>, scopes: &mut [Scope]) {
        let (path, alias) = match item.kind() {
            SyntaxKind::ImportItemPath => (item.clone(), None),
            SyntaxKind::RenamedImportItem => {
                let Some(path) = item.children().find(|c| c.kind() == SyntaxKind::ImportItemPath) else { return };
                (path, item.children().rev().find(|c| c.kind() == SyntaxKind::Ident))
            }
            _ => return,
        };
        let idents: Vec<_> = path.children().filter(|c| c.kind() == SyntaxKind::Ident).collect();
        let Some(last) = idents.last() else { return };
        let (mut from, mut found) = (module, None);
        for ident in &idents {
            found = from.and_then(|m| self.export(m, ident.get().leaf_text()));
            from = found.as_ref().and_then(|b| b.module);
            if let Some(b) = &found {
                self.add(id, ident, Some(b.def), Role::Plain);
            }
        }
        if let Some(alias) = alias {
            self.define(id, &alias, scopes, found, Role::Plain);
            return;
        }
        let bound = found.unwrap_or_else(|| {
            let def = (id, last.offset());
            self.foreign.insert(def);
            Bound { def, module: None, func: None }
        });
        scopes.last_mut().unwrap().insert(last.get().leaf_text().to_string(), bound);
    }

    fn text(&self, u: &Use) -> &str {
        &self.sources[&path_of(u.id)].text()[u.range.clone()]
    }

    /// Which uses mean the same, whatever that is called.
    fn shape(&self) -> Vec<(FileId, usize)> {
        let mut seen: HashMap<Option<Def>, usize> = HashMap::from([(None, 0)]);
        self.uses
            .iter()
            .map(|u| {
                let next = seen.len();
                (u.id, *seen.entry(u.def).or_insert(next))
            })
            .collect()
    }
}

/// The two sides of the last dot.
fn access<'a>(node: &LinkedNode<'a>) -> Option<(LinkedNode<'a>, LinkedNode<'a>)> {
    if !matches!(node.kind(), SyntaxKind::FieldAccess | SyntaxKind::MathFieldAccess) {
        return None;
    }
    let field = node.children().rev().find(|c| matches!(c.kind(), SyntaxKind::Ident | SyntaxKind::MathIdent))?;
    let target = node.children().next()?;
    (target.offset() < field.offset()).then_some((target, field))
}
fn name_of_arg<'a>(node: &LinkedNode<'a>) -> Option<LinkedNode<'a>> {
    (node.kind() == SyntaxKind::Named).then(|| node.children().next())?.filter(|c| c.kind() == SyntaxKind::Ident)
}
pub(crate) fn walk(node: &LinkedNode, f: &mut impl FnMut(&LinkedNode)) {
    f(node);
    node.children().for_each(|c| walk(&c, f));
}

/// The keys in a `.bib` file, and where it refers to them itself.
fn bib_keys(text: &str) -> Vec<(Range<usize>, bool)> {
    let b = text.as_bytes();
    let space = |mut i: usize| {
        while b.get(i).is_some_and(u8::is_ascii_whitespace) {
            i += 1;
        }
        i
    };
    let word = |mut i: usize| {
        while b.get(i).is_some_and(|c| c.is_ascii_alphanumeric()) {
            i += 1;
        }
        i
    };
    let (mut out, mut i) = (vec![], 0);
    while let Some(at) = text[i..].find('@') {
        let name = i + at + 1..word(i + at + 1);
        let open = space(name.end);
        i = open;
        if !matches!(b.get(open), Some(b'{' | b'(')) {
            continue;
        }
        let kind = text[name].to_ascii_lowercase();
        let from = space(open + 1);
        let end = text[from..].find([',', '}', '\n']).map_or(b.len(), |n| from + n);
        let to = from + text[from..end].trim_end().len();
        if !matches!(kind.as_str(), "comment" | "string" | "preamble") && from < to {
            out.push((from..to, true));
        }
        // to the end of the entry
        let mut depth = 1;
        i = open + 1;
        while i < b.len() && depth > 0 {
            match b[i] {
                b'\\' => i += 1,
                b'{' => depth += 1,
                b'}' => depth -= 1,
                b')' if b[open] == b'(' && depth == 1 => depth = 0,
                c if depth == 1 && c.is_ascii_alphabetic() && !b[i - 1].is_ascii_alphanumeric() => {
                    let end = word(i);
                    let eq = space(end);
                    let from = space(eq + 1);
                    if ["crossref", "xref"].contains(&text[i..end].to_ascii_lowercase().as_str())
                        && b.get(eq) == Some(&b'=')
                        && matches!(b.get(from), Some(b'{' | b'"'))
                        && let Some(n) = text[from + 1..].find(['}', '"'])
                    {
                        out.push((from + 1..from + 1 + n, false));
                    }
                    i = end;
                    continue;
                }
                _ => {}
            }
            i += 1;
        }
        i = i.min(b.len());
        while !text.is_char_boundary(i) {
            i += 1;
        }
    }
    out
}
/// The keys at the start of a line in a Hayagriva file.
fn yaml_keys(text: &str) -> Vec<(Range<usize>, bool)> {
    let mut at = 0;
    let mut out = vec![];
    for line in text.split_inclusive('\n') {
        if let Some(n) = line.find(':')
            && !line.starts_with([' ', '\t', '#', '-', '"', '\''])
        {
            out.push((at..at + n, true));
        }
        at += line.len();
    }
    out
}

impl Core {
    /// The document's Typst files, by path.
    pub(crate) fn sources(&self) -> BTreeMap<String, Source> {
        let of = |(id, file): (&FileId, &File)| match file {
            File::Typst(s) => Some((path_of(*id), s.clone())),
            _ => None,
        };
        self.files.iter().filter_map(of).collect()
    }

    /// The document's file that `path` means in `id`, whether it is there or not.
    pub(crate) fn near(&self, id: FileId, path: &str) -> Option<FileId> {
        if path.is_empty() || path.starts_with('@') || *id.root() != VirtualRoot::Project {
            return None;
        }
        let base = path_of(id);
        file_id(&join(&base[..base.rfind('/')?], path)?).ok()
    }

    /// Labels, references and keys of sources: where, and whether it is defined there.
    pub(crate) fn labels(&self, sources: &BTreeMap<String, Source>) -> Vec<(FileId, Range<usize>, bool)> {
        let mut out = vec![];
        let mut yaml = HashSet::new();
        for source in sources.values() {
            walk(&LinkedNode::new(source.root()), &mut |n| {
                let (r, id) = (n.range(), source.id());
                match n.kind() {
                    SyntaxKind::Label => {
                        // as an argument it only refers to one
                        let refers = matches!(n.parent_kind(), Some(SyntaxKind::Args | SyntaxKind::Named | SyntaxKind::Array));
                        out.push((id, r.start + 1..r.end - 1, !refers));
                    }
                    SyntaxKind::RefMarker => out.push((id, r.start + 1..r.end, false)),
                    SyntaxKind::Str => {
                        let call = || {
                            let mut up = n.parent()?.clone();
                            while up.kind() != SyntaxKind::FuncCall {
                                up = up.parent()?.clone();
                            }
                            Some(up.children().next()?.get().full_text())
                        };
                        let Some(s) = n.cast::<ast::Str>() else { return };
                        match call().as_deref() {
                            Some("label") if s.get().len() == r.len() - 2 => {
                                out.push((id, r.start + 1..r.end - 1, false));
                            }
                            Some("bibliography") => yaml.extend(self.near(id, &s.get())),
                            _ => {}
                        }
                    }
                    _ => {}
                }
            });
        }
        for (id, file) in &self.files {
            let File::Text(lines) = file else { continue };
            let keys = match id.vpath().extension() {
                Some("bib") => bib_keys(lines.text()),
                Some("yml" | "yaml") if yaml.contains(id) => yaml_keys(lines.text()),
                _ => continue,
            };
            out.extend(keys.into_iter().map(|(r, def)| (*id, r, def)));
        }
        out.sort_by_cached_key(|l| (path_of(l.0), l.1.start));
        out
    }
    pub(crate) fn slice(&self, id: FileId, r: &Range<usize>) -> &str {
        self.files.get(&id).and_then(File::text).and_then(|t| t.get(r.clone())).unwrap_or_default()
    }

    /// The label at a place, with all places it is at.
    fn label_at(&self, id: FileId, at: usize) -> Option<(String, Vec<(FileId, Range<usize>)>)> {
        let all = self.labels(&self.sources());
        let here = all.iter().find(|l| l.0 == id && l.1.start <= at + 1 && at <= l.1.end)?;
        let name = self.slice(id, &here.1).to_string();
        let same: Vec<_> = all.iter().filter(|l| self.slice(l.0, &l.1) == name).collect();
        same.iter().any(|l| l.2).then(|| (name, same.iter().map(|l| (l.0, l.1.clone())).collect()))
    }

    fn target_in(&self, id: FileId, range: Range<usize>) -> Option<Target> {
        let lines = self.files.get(&id)?.lines()?;
        let (from, to) = (lines.byte_to_utf16(range.start)?, lines.byte_to_utf16(range.end)?);
        Some(Target { path: path_of(id), from, to })
    }
    pub(crate) fn change(&self, (id, range, text): Edit) -> Option<Change> {
        let Target { path, from, to } = self.target_in(id, range)?;
        Some(Change { path, from, to, text })
    }
    fn place(&self, path: &str, pos: usize) -> Option<(FileId, usize)> {
        let id = file_id(path).ok()?;
        Some((id, files::to_bytes(self.files.get(&id)?.lines()?, pos)?))
    }

    /// What is named at a place, and everywhere it is.
    pub fn named(&self, path: &str, pos: usize) -> Option<Named> {
        let (id, at) = self.place(path, pos)?;
        let targets = |all: Vec<(FileId, Range<usize>)>| {
            all.into_iter().filter_map(|(id, r)| self.target_in(id, r)).collect()
        };
        if let Some((name, all)) = self.label_at(id, at) {
            return Some(Named { name, kind: "label", places: targets(all), loose: 0 });
        }
        let names = Names::new(self, self.sources(), HashMap::new());
        let (def, uses) = names.at(id, at)?;
        let name = names.text(uses.first()?).to_string();
        let mut places: Vec<_> = uses.iter().map(|u| (u.id, u.range.clone())).collect();
        places.extend(names.in_docs(def, &name));
        let parameter = names.params.values().any(|p| p.get(&name) == Some(&def));
        let loose = names.loose.iter().filter(|n| parameter && **n == name).count();
        Some(Named { name, kind: "name", places: targets(places), loose })
    }

    /// Calls what is at a place `new` instead, wherever it is used.
    pub fn rename(&self, path: &str, pos: usize, new: &str) -> Option<Renamed> {
        let (id, at) = self.place(path, pos)?;
        let changes = |edits: Vec<Edit>| {
            Renamed::Changes(edits.into_iter().filter_map(|e| self.change(e)).collect())
        };
        if let Some((name, all)) = self.label_at(id, at) {
            if new == name {
                return Some(Renamed::Changes(vec![]));
            }
            if !is_valid_label_literal_id(new) || new.ends_with(['.', ':']) {
                return Some(Renamed::Invalid);
            }
            let mut taken = self.labels(&self.sources());
            taken.retain(|l| self.slice(l.0, &l.1) == new);
            if let Some((id, ..)) = taken.iter().find(|l| l.2).or(taken.first()).cloned() {
                return Some(Renamed::Taken(path_of(id)));
            }
            return Some(changes(all.into_iter().map(|(id, r)| (id, r, new.into())).collect()));
        }

        let before = Names::new(self, self.sources(), HashMap::new());
        let (def, uses) = before.at(id, at)?;
        let name = before.text(uses.first()?).to_string();
        if new == name {
            return Some(Renamed::Changes(vec![]));
        }
        let code = typst::syntax::parse_code(new);
        if !is_ident(new) || code.children().next().is_none_or(|c| c.kind() != SyntaxKind::Ident) {
            return Some(Renamed::Invalid);
        }
        let plain = new.chars().count() > 1 && !new.contains(['-', '_']);
        let mut edits: Vec<Edit> = vec![];
        for u in &uses {
            let text = match &u.role {
                Role::MathCall if !plain => return Some(Renamed::Formula),
                Role::Math if !plain => {
                    let after = before.sources[&path_of(u.id)].text()[u.range.end..].chars().next();
                    let end = after.is_some_and(|c| c.is_alphanumeric() || "_-.([;".contains(c));
                    format!("#{new}{}", if end { ";" } else { "" })
                }
                Role::Key(value) if self.is_dict(u.id, value) => format!("{name}: {new}"),
                _ => new.into(),
            };
            edits.push((u.id, u.range.clone(), text));
        }

        // read again with the new name: everything must still mean what it did
        let mut sources = before.sources.clone();
        for (id, range, text) in edits.iter().rev() {
            if let Some(s) = sources.get_mut(&path_of(*id)) {
                s.edit(range.clone(), text);
            }
        }
        let after = Names::new(self, sources, before.stars.clone());
        let (a, b) = (before.shape(), after.shape());
        if a != b {
            let clash = |u: &&Use| before.text(u) == new && u.def.is_some();
            let near = a.iter().zip(&b).position(|(a, b)| a != b).and_then(|i| before.uses.get(i));
            let found = near.filter(clash).or_else(|| before.uses.iter().find(clash));
            return Some(Renamed::Taken(path_of(found.map_or(id, |u| u.id))));
        }
        let docs = before.in_docs(def, &name);
        edits.extend(docs.into_iter().map(|(id, r)| (id, r, new.into())));
        Some(changes(edits))
    }

    /// Whether that is a dictionary: known only by running it.
    fn is_dict(&self, id: FileId, Taken { at, each }: &Taken) -> bool {
        let Ok(source) = self.source(id) else { return false };
        let root = LinkedNode::new(source.root());
        let mut node = root.leaf_at(at.start, typst::syntax::Side::After);
        while let Some(n) = node {
            if n.range() == *at {
                let written = if *each {
                    n.kind() == SyntaxKind::Array && n.children().any(|c| c.kind() == SyntaxKind::Dict)
                } else {
                    n.kind() == SyntaxKind::Dict
                };
                let dict = |v: &Value| matches!(v, Value::Dict(_));
                return written
                    || analyze_expr(self, &n).iter().any(|(v, _)| match v {
                        Value::Array(a) if *each => a.iter().any(dict),
                        v => !each && dict(v),
                    });
            }
            node = n.parent().cloned();
        }
        false
    }

    /// What has to change in the text when files move: `(from, to)`, "/a.typ" to "/b/a.typ".
    /// Asked before they do; the places are those of the text now, the paths too.
    pub fn moved(&self, moves: &[(String, String)]) -> Vec<Change> {
        let to: HashMap<&str, &str> = moves.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let now = |path: &str| to.get(path).map_or(path, |p| *p).to_string();
        let mut out = vec![];
        for (path, source) in self.sources() {
            let dir = |p: &str| p[..p.rfind('/').unwrap_or(0)].to_string();
            let new_dir = dir(&now(&path));
            walk(&LinkedNode::new(source.root()), &mut |n| {
                let Some(s) = n.cast::<ast::Str>() else { return };
                let text = s.get();
                let Some(id) = self.near(source.id(), &text) else { return };
                if !self.files.contains_key(&id) || in_raw(n) {
                    return;
                }
                let old = path_of(id);
                // "intro" may be a key; with an ending it is a path, also for a function of one's own
                if id.vpath().extension().is_none() && !reads(n) {
                    return;
                }
                let target = now(&old);
                // the same words may still lead there
                if join(&new_dir, &text).is_some_and(|p| p == target) {
                    return;
                }
                let new = if text.starts_with('/') { target.clone() } else { relative(&new_dir, &target) };
                let quoted = format!("\"{}\"", new.replace('\\', "\\\\").replace('"', "\\\""));
                // `#import "lib.typ"` is called `lib` in the text
                let import = n.parent().and_then(|p| p.cast::<ast::ModuleImport>());
                let called = import.filter(|i| i.imports().is_none() && i.new_name().is_none());
                let name = called.and_then(|i| i.bare_name().ok()).filter(|_| stem(&old) != stem(&target));
                let named = name.map_or(String::new(), |n| format!(" as {n}"));
                out.extend(self.change((source.id(), n.range(), quoted + &named)));
            });
        }
        // a package says where it starts
        if let Ok(id) = file_id("/typst.toml")
            && let Some(File::Text(lines)) = self.files.get(&id)
        {
            for (range, new) in self.in_manifest(lines.text(), &to) {
                out.extend(self.change((id, range, format!("\"{new}\""))));
            }
        }
        out
    }

    /// The paths in a `typst.toml` that change. The template's `entrypoint` is seen from its folder.
    fn in_manifest(&self, text: &str, to: &HashMap<&str, &str>) -> Vec<(Range<usize>, String)> {
        // every string, with its section and key
        let (mut all, mut section, mut key, mut at) = (vec![], "", "", 0);
        for line in text.split_inclusive('\n') {
            if line.trim_start().starts_with('[') && !line.contains('"') && !line.contains('=') {
                section = line.trim();
            } else if let Some((k, _)) = line.split_once('=') {
                key = k.trim();
            }
            let mut quotes = line.match_indices('"').map(|(i, _)| i);
            while let (Some(a), Some(b)) = (quotes.next(), quotes.next()) {
                all.push((section, key, at + a..at + b + 1, &line[a + 1..b]));
            }
            at += line.len();
        }
        let path = |s: &str| format!("/{}", s.trim_start_matches("./").trim_matches('/'));
        let template = |k: &str| all.iter().find(|s| s.0 == "[template]" && s.1 == k);
        let old = template("path").map(|s| path(s.3)).unwrap_or_default();
        // the folder has another name if its first file is in one now
        let start = template("entrypoint").map(|s| format!("{old}{}", path(s.3)));
        let moved = start.as_deref().and_then(|s| to.get(s)).copied();
        let rest = template("entrypoint").map(|s| path(s.3)).unwrap_or_default();
        let folder = moved.and_then(|m| m.strip_suffix(rest.as_str())).unwrap_or(&old).to_string();
        all.iter()
            .filter_map(|(section, key, range, value)| {
                let new = match (*section, *key) {
                    ("[template]", "path") => (folder != old).then(|| folder.clone())?,
                    ("[template]", "entrypoint") => moved?.strip_prefix(folder.as_str())?.to_string(),
                    _ => to.get(path(value).as_str())?.to_string(),
                };
                let new = new.trim_start_matches('/').to_string();
                (new != *value).then(|| (range.clone(), new))
            })
            .collect()
    }
}

/// "lib" of "/a/lib.typ".
fn stem(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').map_or(name, |(s, _)| s)
}
/// Given to a function that reads a file.
fn reads(n: &LinkedNode) -> bool {
    const ALL: &[&str] =
        &["image", "read", "csv", "json", "toml", "yaml", "xml", "cbor", "bibliography", "plugin", "path"];
    let call = n.parent().and_then(|p| p.parent()).filter(|c| c.kind() == SyntaxKind::FuncCall);
    call.and_then(|c| c.children().next()).is_some_and(|c| ALL.contains(&c.get().leaf_text().as_str()))
}
fn in_raw(n: &LinkedNode) -> bool {
    let call = n.parent().and_then(|p| p.parent()).filter(|c| c.kind() == SyntaxKind::FuncCall);
    call.and_then(|c| c.children().next()).is_some_and(|c| matches!(c.get().leaf_text().as_str(), "raw" | "text" | "link"))
}

impl Names<'_> {
    /// What can be renamed at a place, and its uses.
    fn at(&self, id: FileId, at: usize) -> Option<(Def, Vec<Use>)> {
        let here = |u: &&Use| u.id == id && u.range.start <= at && at <= u.range.end;
        let def = self.uses.iter().filter(here).find_map(|u| u.def)?;
        if self.foreign.contains(&def) {
            return None;
        }
        let uses: Vec<_> = self.uses.iter().filter(|u| u.def == Some(def)).cloned().collect();
        uses.iter().any(|u| (u.id, u.range.start) == def).then_some((def, uses))
    }

    /// `@note` in the documentation of the file that defines it.
    fn in_docs(&self, def: Def, name: &str) -> Vec<(FileId, Range<usize>)> {
        let ours = self.export(def.0, name).is_some_and(|b| b.def == def);
        let mut out = vec![];
        let Some(source) = self.sources.get(&path_of(def.0)).filter(|_| ours) else { return out };
        let mark = format!("@{name}");
        walk(&LinkedNode::new(source.root()), &mut |n| {
            if n.kind() != SyntaxKind::LineComment || !n.get().leaf_text().starts_with("///") {
                return;
            }
            let text = n.get().leaf_text();
            for (i, _) in text.match_indices(&mark) {
                let rest = &text[i + mark.len()..];
                if !rest.starts_with(|c: char| c.is_alphanumeric() || c == '-' || c == '_') {
                    let from = n.offset() + i + 1;
                    out.push((def.0, from..from + name.len()));
                }
            }
        });
        out
    }
}

/// `path` seen from the folder `dir` ("" is the top); None if it leaves the document.
fn join(dir: &str, path: &str) -> Option<String> {
    let mut parts: Vec<&str> = if path.starts_with('/') { vec![] } else { dir.split('/').filter(|p| !p.is_empty()).collect() };
    for p in path.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(p),
        }
    }
    Some(format!("/{}", parts.join("/")))
}
pub(crate) fn relative(dir: &str, path: &str) -> String {
    let split = |s: &str| s.split('/').filter(|p| !p.is_empty()).map(String::from).collect::<Vec<_>>();
    let (from, to) = (split(dir), split(path));
    let same = from.iter().zip(&to[..to.len() - 1]).take_while(|(a, b)| a == b).count();
    let mut out = vec!["..".to_string(); from.len() - same];
    out.extend_from_slice(&to[same..]);
    out.join("/")
}
