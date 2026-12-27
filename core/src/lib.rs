//! Typst for the Wolframe editor: files in, pages, diagnostics and editor help out.
//!
//! `Core` is plain Rust (tested natively); `wasm.rs` hands it to JavaScript. Paths are absolute
//! within the document ("/ch1.typ"), positions are UTF-16 offsets as in CodeMirror and Yjs.

mod colours;
mod docs;
mod files;
mod fixes;
mod ide;
mod names;
mod packages;
mod prose;
mod slides;
mod spell;
mod table;
mod tidy;
#[cfg(target_arch = "wasm32")]
mod wasm;
mod world;

use std::collections::{BTreeSet, HashMap};
use std::ops::Range;

use serde::Serialize;
use typst::diag::{Severity, SourceDiagnostic};
use typst::foundations::Bytes;
use typst::syntax::{DiagSpan, FileId, RootedPath, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World, WorldExt};
use typst_layout::PagedDocument;

use files::File;
pub use colours::Colour;
pub use docs::{Block, Doc, Inline, Param};
pub use fixes::Fix;
pub use ide::{
    Completion, Highlight, Hover, Jump, Place, Signature, Target,
};
pub use prose::{HeadingAt, Outline};
pub use slides::{Slide, Slides, Step};
pub use names::{Change, Named, Renamed};
use packages::Packages;
pub use packages::Fetch;
pub use table::{Cell, Column, Edited, Looked, No, Table, TableOp, copied_cells};
pub use tidy::Formatted;

/// See `set_cache_age`.
const CACHE_AGE: usize = 2;
/// Compiles in a row without any change to the pages that count as one for the cache.
const QUIET: usize = 20;
/// Fixes are worked out for so many problems, the first ones.
const FIXED: usize = 50;

pub struct Core {
    library: LazyHash<Library>,
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
    files: HashMap<FileId, File>,
    main: FileId,
    packages: Packages,
    /// See `Compiled::packages`.
    used: BTreeSet<String>,
    /// The last one that compiled: an error in the text leaves it in place.
    doc: Option<PagedDocument>,
    /// Its pages.
    pages: Vec<PageInfo>,
    /// Milliseconds since 1970, and the minutes local time is ahead of UTC.
    now: Option<(i64, i32)>,
    cache_age: usize,
    /// Compiles since a page last changed.
    quiet: usize,
    speller: spell::Speller,
    known: std::sync::Mutex<table::Known>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PageInfo {
    /// Changes when the page looks different: only then is it worth drawing again.
    pub hash: String,
    /// In pt.
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Diagnostic {
    pub severity: &'static str,
    pub message: String,
    pub hints: Vec<String>,
    /// "/ch1.typ", or "@preview/name:1.0.0/lib.typ" inside a package.
    pub path: Option<String>,
    pub from: usize,
    pub to: usize,
    /// What would solve it: one of them.
    pub fixes: Vec<Fix>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Compiled {
    pub ok: bool,
    /// Of the last document that compiled.
    pub pages: Vec<PageInfo>,
    pub diagnostics: Vec<Diagnostic>,
    /// The packages it uses, also indirectly ("@markus/sheet:1.0.0"). While something is wrong also
    /// those of the compiles before: an error can hide an import.
    pub packages: Vec<String>,
    /// What checking the spelling needs (see `add_dictionary`).
    pub dictionaries: Vec<&'static str>,
    /// It looks like something to present (see `slides`).
    pub slides: bool,
}

/// A path of the document as Typst's file id.
fn file_id(path: &str) -> Result<FileId, String> {
    let path = VirtualPath::new(path).map_err(|e| format!("{path}: {e}"))?;
    Ok(RootedPath::new(VirtualRoot::Project, path).intern())
}

fn path_of(id: FileId) -> String {
    match id.root() {
        VirtualRoot::Project => id.vpath().get_with_slash().to_string(),
        VirtualRoot::Package(spec) => format!("{spec}{}", id.vpath().get_with_slash()),
    }
}

/// Our server doesn't tell "not released" from "doesn't exist", so the message names both.
fn message(typst: &str) -> String {
    typst
        .strip_prefix("package not found (searched for ")
        .and_then(|rest| rest.strip_suffix(')'))
        .filter(|spec| !spec.starts_with("@preview/"))
        .map_or_else(|| typst.into(), |spec| format!("{spec} is not found or not released"))
}

impl Core {
    pub fn new(fetch: Fetch) -> Self {
        Self {
            library: LazyHash::new(Library::default()),
            book: LazyHash::new(FontBook::new()),
            fonts: vec![],
            files: HashMap::new(),
            main: file_id("/main.typ").expect("a valid path"),
            packages: Packages::new(fetch),
            used: BTreeSet::new(),
            doc: None,
            pages: vec![],
            now: None,
            cache_age: CACHE_AGE,
            quiet: 0,
            speller: Default::default(),
            known: Default::default(),
        }
    }

    /// A font file (a collection has several).
    pub fn add_font(&mut self, data: Vec<u8>) {
        self.fonts.extend(Font::iter(Bytes::new(data)));
        self.book = LazyHash::new(FontBook::from_fonts(&self.fonts));
    }

    pub fn set_file(&mut self, path: &str, data: Vec<u8>) -> Result<(), String> {
        let id = file_id(path)?;
        self.files.insert(id, File::new(id, data));
        Ok(())
    }

    pub fn remove_file(&mut self, path: &str) {
        if let Ok(id) = file_id(path) {
            self.files.remove(&id);
        }
    }

    /// The file that is compiled (it may be missing: compiling says so).
    pub fn set_main(&mut self, path: &str) -> Result<(), String> {
        self.main = file_id(path)?;
        Ok(())
    }

    pub fn set_now(&mut self, millis: i64, offset_minutes: i32) {
        self.now = Some((millis, offset_minutes));
    }

    /// Results that weren't used for this many compiles are dropped: fewer = less memory.
    pub fn set_cache_age(&mut self, compiles: usize) {
        self.cache_age = compiles;
    }

    /// Packages that couldn't be fetched are asked for again at the next compile.
    pub fn retry_packages(&mut self) {
        self.packages.forget_failed();
    }

    /// The package ("@markus/name:1.0.0") has changed: fetched again at the next compile.
    pub fn forget_package(&mut self, spec: &str) {
        if let Ok(spec) = spec.parse() {
            self.packages.forget(&spec);
        }
    }

    pub fn text(&self, path: &str) -> Option<String> {
        Some(self.files.get(&file_id(path).ok()?)?.text()?.to_string())
    }

    /// Replaces the text between two positions.
    pub fn edit(&mut self, path: &str, from: usize, to: usize, text: &str) -> Result<(), String> {
        let file = self.files.get_mut(&file_id(path)?).ok_or_else(|| format!("{path}: no such file"))?;
        file.edit(from, to, text).map_err(|e| format!("{path}: {e}"))
    }

    pub fn compile(&mut self) -> Compiled {
        self.packages.take_used(); // (questions between two compiles also use some)
        let result = typst::compile::<PagedDocument>(&*self);
        let (doc, errors) = match result.output {
            Ok(doc) => (Some(doc), Default::default()),
            Err(errors) => (None, errors),
        };
        let mut diagnostics: Vec<_> =
            errors.iter().chain(&result.warnings).map(|d| self.diagnostic(d)).collect();
        let mut fixer = fixes::Fixer::new(self);
        for (d, of) in diagnostics.iter_mut().zip(errors.iter().chain(&result.warnings)).take(FIXED) {
            d.fixes = fixer.fixes(of);
        }
        let ok = doc.is_some();
        let used = self.packages.take_used();
        if ok {
            self.used = used;
        } else {
            self.used.extend(used);
        }
        let mut same = true;
        if ok {
            self.doc = doc;
            self.find_lang();
            let pages = self.pages();
            same = pages.iter().map(|p| &p.hash).eq(self.pages.iter().map(|p| &p.hash));
            self.pages = pages;
        }
        // A compile that fails, or finds every page as it was, never asks for the layout of the
        // parts. Counted as a use, it would throw them out, and the next letter would lay out
        // everything again.
        self.quiet = if same { self.quiet + 1 } else { 0 };
        if self.quiet.is_multiple_of(QUIET) {
            comemo::evict(self.cache_age);
        }
        let packages = self.used.iter().cloned().collect();
        let (dictionaries, slides) = (self.dictionaries(), self.has_slides());
        Compiled { ok, pages: self.pages.clone(), diagnostics, packages, dictionaries, slides }
    }

    fn pages(&self) -> Vec<PageInfo> {
        let Some(doc) = &self.doc else { return vec![] };
        doc.pages()
            .iter()
            .map(|p| PageInfo {
                hash: format!("{:032x}", typst::utils::hash128(p)),
                width: p.frame.width().to_pt(),
                height: p.frame.height().to_pt(),
            })
            .collect()
    }

    /// A page as SVG, counted from 0.
    pub fn page_svg(&self, page: usize) -> Option<String> {
        Some(typst_svg::svg(self.doc.as_ref()?.pages().get(page)?, &Default::default()))
    }

    /// The last document that compiled.
    pub fn pdf(&self) -> Result<Vec<u8>, String> {
        let doc = self.doc.as_ref().ok_or("nothing has compiled yet")?;
        typst_pdf::pdf(doc, &Default::default()).map_err(|errors| {
            errors.iter().map(|e| e.message.as_str()).collect::<Vec<_>>().join("; ")
        })
    }

    fn diagnostic(&self, d: &SourceDiagnostic) -> Diagnostic {
        // An error inside a package is shown where the document calls it, if it does
        let inside = |s: &DiagSpan| s.id().is_some_and(|id| *id.root() == VirtualRoot::Project);
        let span = std::iter::once(d.span)
            .chain(d.trace.iter().map(|t| t.span.into()))
            .find(inside)
            .unwrap_or(d.span);
        let range = self.utf16_range(span);
        Diagnostic {
            severity: match d.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            },
            message: message(&d.message),
            hints: d.hints.iter().map(|h| h.v.to_string()).collect(),
            path: span.id().map(path_of),
            from: range.as_ref().map_or(0, |r| r.start),
            to: range.map_or(0, |r| r.end),
            fixes: vec![],
        }
    }

    fn range_of(&self, span: DiagSpan) -> Option<Range<usize>> {
        self.range(span)
    }

    fn utf16_range(&self, span: DiagSpan) -> Option<Range<usize>> {
        let range = self.range(span)?;
        // (a file of a package, too; not text: no positions)
        let bytes = self.file(span.id()?).ok()?;
        files::to_utf16(std::str::from_utf8(&bytes).ok()?, range)
    }
}
