//! What people read, without the code around it: its words, and the headings in the order they are
//! printed in. Read from the text, so it is right while something doesn't compile, too.

use std::collections::HashSet;
use std::ops::Range;

use serde::Serialize;
use typst::syntax::ast::{self, AstNode};
use typst::syntax::{FileId, LinkedNode, SyntaxKind};

use crate::{Core, File, docs, files, path_of};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HeadingAt {
    pub path: String,
    pub pos: usize,
    pub level: usize,
    pub text: String,
    /// In its part, with the headings below it. None: the main file doesn't include this one.
    pub words: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Outline {
    /// First the printed ones in their order, then those of other files.
    pub headings: Vec<HeadingAt>,
    pub words: usize,
}

/// A word as it is read, and where each of its letters is written.
#[derive(Debug, Default)]
pub(crate) struct Word {
    pub text: String,
    /// The bytes in the file, for each `char`.
    pub at: Vec<Range<usize>>,
}
impl Word {
    pub fn range(&self) -> Range<usize> {
        self.at.first().map_or(0, |r| r.start)..self.at.last().map_or(0, |r| r.end)
    }
    fn push(&mut self, c: char, at: Range<usize>) {
        self.text.push(c);
        self.at.push(at);
    }
    fn end(&mut self, f: See) {
        if self.text.contains(char::is_alphanumeric) {
            f(Seen::Word(self));
        }
        self.text.clear();
        self.at.clear();
    }
}

pub(crate) enum Seen<'a> {
    Word(&'a Word),
    /// The answer says whether to go into it.
    Node(&'a LinkedNode<'a>),
}
type See<'a> = &'a mut dyn FnMut(Seen) -> bool;

/// Goes through the text in `within`, word by word.
pub(crate) fn read(root: &LinkedNode, within: Range<usize>, f: See) {
    fn walk(node: &LinkedNode, within: &Range<usize>, word: &mut Word, f: See) {
        let r = node.range();
        if r.end < within.start || r.start > within.end {
            return;
        }
        match node.kind() {
            SyntaxKind::Text => {
                for (i, c) in node.get().leaf_text().char_indices() {
                    let at = r.start + i;
                    if c.is_whitespace() { word.end(f) } else { word.push(c, at..at + c.len_utf8()) }
                }
            }
            SyntaxKind::SmartQuote if node.get().leaf_text() == "'" => word.push('\'', r),
            SyntaxKind::Escape => match node.cast::<ast::Escape>() {
                Some(e) => word.push(e.get(), r),
                None => word.end(f),
            },
            // where a word may be broken
            SyntaxKind::Shorthand if node.get().leaf_text() == "-?" => {}
            SyntaxKind::Markup => node.children().for_each(|c| walk(&c, within, word, f)),
            SyntaxKind::Equation | SyntaxKind::Raw => word.end(f),
            _ => {
                word.end(f);
                if f(Seen::Node(node)) {
                    node.children().for_each(|c| walk(&c, within, word, f));
                }
                word.end(f);
            }
        }
    }
    let mut word = Word::default();
    walk(root, &within, &mut word, f);
    word.end(f);
}

/// A heading, and the words up to the next one.
struct Part {
    id: FileId,
    at: usize,
    level: usize,
    text: String,
    words: usize,
}
struct Reader<'a> {
    core: &'a Core,
    seen: HashSet<FileId>,
    /// The first one is what stands before every heading.
    parts: Vec<Part>,
}
impl Reader<'_> {
    fn file(&mut self, id: FileId) {
        // (one that is included twice is listed once)
        let Some(File::Typst(source)) = self.core.files.get(&id) else { return };
        if !self.seen.insert(id) {
            return;
        }
        let root = LinkedNode::new(source.root());
        read(&root, root.range(), &mut |seen| {
            let node = match seen {
                Seen::Word(_) => {
                    self.parts.last_mut().unwrap().words += 1;
                    return true;
                }
                Seen::Node(node) => node,
            };
            if let Some(h) = node.cast::<ast::Heading>() {
                let text = docs::plain(h.body().to_untyped());
                let (at, level) = (node.offset(), h.depth().get());
                self.parts.push(Part { id, at, level, text, words: 0 });
            } else if let Some(include) = node.cast::<ast::ModuleInclude>()
                && let ast::Expr::Str(s) = include.source()
                && let Some(file) = self.core.near(id, &s.get())
            {
                self.file(file);
            }
            true
        });
    }
}

impl Core {
    /// The headings, and how much text there is.
    pub fn outline(&self) -> Outline {
        let first = Part { id: self.main, at: 0, level: 0, text: String::new(), words: 0 };
        let mut r = Reader { core: self, seen: HashSet::new(), parts: vec![first] };
        r.file(self.main);
        let printed = r.parts.len();
        let words = r.parts.iter().map(|p| p.words).sum();
        for source in self.sources().into_values() {
            r.file(source.id());
        }
        let parts = r.parts;
        let heading = |(i, p): (usize, &Part)| {
            let below = parts[i + 1..printed.max(i + 1)].iter().take_while(|n| n.level > p.level);
            Some(HeadingAt {
                path: path_of(p.id),
                pos: self.files.get(&p.id)?.lines()?.byte_to_utf16(p.at)?,
                level: p.level,
                text: p.text.clone(),
                words: (i < printed).then(|| p.words + below.map(|p| p.words).sum::<usize>()),
            })
        };
        let headings = parts.iter().enumerate().filter(|(_, p)| !p.text.is_empty()).filter_map(heading);
        Outline { headings: headings.collect(), words }
    }

    /// How many words are selected, also partly.
    pub fn words(&self, path: &str, ranges: &[(usize, usize)]) -> usize {
        let Some(File::Typst(source)) = crate::file_id(path).ok().and_then(|id| self.files.get(&id)) else {
            return 0;
        };
        let root = LinkedNode::new(source.root());
        let mut n = 0;
        for (from, to) in ranges {
            let to_byte = |p| files::to_bytes(source.lines(), p);
            let (Some(from), Some(to)) = (to_byte(*from), to_byte(*to)) else { continue };
            read(&root, from..to, &mut |seen| {
                if let Seen::Word(w) = seen {
                    let r = w.range();
                    n += (r.start < to && from < r.end) as usize;
                }
                true
            });
        }
        n
    }
}
