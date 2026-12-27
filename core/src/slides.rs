//! The pages as the slides of a talk, with what only the speaker should read. Touying and Polylux
//! mark their pages for the presenter program pdfpc (`<pdfpc>`): where a slide begins, which of
//! its steps this is, and notes. Everything else can have notes with `<speaker-note>`.
//! The page counter they write down is no page number: the place is asked from Typst.

use std::collections::BTreeSet;

use serde::Serialize;
use typst::foundations::{Content, Dict, Label, NativeElement, Selector, StyleChain, Value};
use typst::introspection::{Introspector, MetadataElem};
use typst::layout::{Abs, Frame, FrameItem, Point};
use typst::model::{EmphElem, EnumItem, HeadingElem, LinkElem, ListItem, ParbreakElem, StrongElem};
use typst::text::{LinebreakElem, RawElem, SpaceElem, TextElem};
use typst::utils::PicoStr;
use typst_layout::PagedDocument;

use crate::docs::{Block, Inline, blocks, trim};
use crate::Core;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Slides {
    pub slides: Vec<Slide>,
    /// How long the talk should take, if the document says so.
    pub minutes: Option<f64>,
    /// By a package, not one for each page.
    pub marked: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Slide {
    /// Its first heading, or what is written largest. May be empty.
    pub title: String,
    /// To be passed over.
    pub hidden: bool,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Step {
    /// Counted from 0.
    pub page: usize,
    pub notes: Vec<Block>,
}

/// Letters of a title that is taken from what is written on the slide.
const TITLE: usize = 80;

/// What a package has said about a page.
#[derive(Default)]
struct Mark {
    page: usize,
    overlay: i64,
    logical: i64,
    hidden: bool,
}

impl Core {
    pub fn slides(&self) -> Slides {
        let Some(doc) = &self.doc else { return Slides::default() };
        let at = |c: &Content| Some(doc.introspector().page(c.location()?)?.get() - 1);
        let mut marks: Vec<Mark> = vec![];
        let mut notes: Vec<(usize, Vec<Block>)> = vec![];
        let mut minutes = None;
        for c in labelled(doc, "pdfpc") {
            let (Some(page), Some((kind, v))) = (at(&c), said(&c)) else { continue };
            match (kind.as_str(), v) {
                ("NewSlide", _) => marks.push(Mark { page, ..Mark::default() }),
                ("Overlay", Value::Int(n)) => _ = marks.last_mut().map(|m| m.overlay = n),
                ("LogicalSlide", Value::Int(n)) => _ = marks.last_mut().map(|m| m.logical = n),
                ("HiddenSlide", _) => _ = marks.last_mut().map(|m| m.hidden = true),
                ("Note", Value::Str(s)) => notes.push((page, blocks(&s, &|_| None))),
                ("Duration", Value::Int(n)) => minutes = Some(n as f64),
                ("Duration", Value::Float(n)) => minutes = Some(n),
                _ => {}
            }
        }
        for c in labelled(doc, "speaker-note") {
            let (Some(page), Some(m)) = (at(&c), c.to_packed::<MetadataElem>()) else { continue };
            match &m.value {
                Value::Str(s) => notes.push((page, blocks(s, &|_| None))),
                Value::Content(c) => notes.push((page, written(c))),
                _ => {}
            }
        }
        marks.dedup_by_key(|m| m.page);
        // Touying numbers each page of a slide that runs over, but also says where one begins
        let begins: BTreeSet<usize> = labelled(doc, "touying-metadata")
            .iter()
            .filter(|c| kind(c).is_some_and(|k| k == "touying-new-slide"))
            .filter_map(at)
            .collect();

        let titles = titles(doc);
        let marked = !marks.is_empty() || !begins.is_empty();
        let mut slides: Vec<Slide> = vec![];
        let mut before: Option<&Mark> = None;
        for page in 0..doc.pages().len() {
            let mark = marks.binary_search_by_key(&page, |m| m.page).ok().map(|i| &marks[i]);
            let goes_on = match (mark, before) {
                _ if !begins.is_empty() => !begins.contains(&page),
                // text that ran over
                (None, before) => before.is_some(),
                (Some(m), Some(b)) => m.logical == b.logical && m.overlay > b.overlay,
                (Some(_), None) => false,
            };
            before = mark.or(before);
            let of = notes.iter().filter(|(p, _)| *p == page);
            let step = Step { page, notes: of.flat_map(|(_, n)| n.clone()).collect() };
            match slides.last_mut() {
                Some(s) if goes_on => s.steps.push(step),
                _ => slides.push(Slide {
                    title: titles[page].clone(),
                    hidden: mark.is_some_and(|m| m.hidden),
                    steps: vec![step],
                }),
            }
        }
        // What stands anywhere on a slide that runs over is for all its pages. Those are the ones that
        // go on with the same step.
        let step_of = |page: usize| {
            let i = marks.partition_point(|m| m.page <= page);
            i.checked_sub(1).map(|i| (marks[i].overlay, begins.range(..=page).next_back()))
        };
        for s in &mut slides {
            for part in s.steps.chunk_by_mut(|a, b| step_of(a.page) == step_of(b.page)) {
                let all: Vec<Block> = part.iter().flat_map(|p| p.notes.clone()).collect();
                part.iter_mut().for_each(|p| p.notes = all.clone());
            }
            // Touying says a note only where it stands, and most stand after the last `#pause`:
            // the steps before show it too, as those after it do.
            for i in (1..s.steps.len()).rev() {
                if s.steps[i - 1].notes.is_empty() {
                    s.steps[i - 1].notes = s.steps[i].notes.clone();
                }
            }
            for i in 1..s.steps.len() {
                if s.steps[i].notes.is_empty() {
                    s.steps[i].notes = s.steps[i - 1].notes.clone();
                }
            }
        }
        Slides { slides, minutes, marked }
    }

    /// Whether this is something to present. Asked after every compile, so it looks at nothing big.
    pub(crate) fn has_slides(&self) -> bool {
        let Some(doc) = &self.doc else { return false };
        let has = |name| label(name).is_some_and(|l| doc.introspector().label_count(l) > 0);
        let wide = |f: &Frame| f.width() > f.height();
        let pages = doc.pages();
        has("pdfpc") || has("touying-metadata") || has("speaker-note") || (pages.len() > 1 && pages.iter().all(|p| wide(&p.frame)))
    }
}

fn label(name: &str) -> Option<Label> {
    Label::new(PicoStr::intern(name))
}
fn labelled(doc: &PagedDocument, name: &str) -> Vec<Content> {
    let Some(label) = label(name) else { return vec![] };
    doc.introspector().query(&Selector::Label(label)).into_iter().collect()
}

/// `(t: "Overlay", v: 2)`
fn said(c: &Content) -> Option<(String, Value)> {
    let Value::Dict(d) = &c.to_packed::<MetadataElem>()?.value else { return None };
    let get = |d: &Dict, k: &str| d.get(k).ok().cloned();
    let Some(Value::Str(kind)) = get(d, "t") else { return None };
    Some((kind.to_string(), get(d, "v").unwrap_or(Value::None)))
}

/// `(kind: "touying-new-slide")`
fn kind(c: &Content) -> Option<String> {
    let Value::Dict(d) = &c.to_packed::<MetadataElem>()?.value else { return None };
    let Ok(Value::Str(kind)) = d.get("kind") else { return None };
    Some(kind.to_string())
}

/// For each page: its first heading, or what is written largest.
fn titles(doc: &PagedDocument) -> Vec<String> {
    let mut out = vec![String::new(); doc.pages().len()];
    for h in doc.introspector().query(&Selector::Elem(HeadingElem::ELEM, None)) {
        let page = h.location().and_then(|l| doc.introspector().page(l)).map(|p| p.get() - 1);
        let Some(title) = page.and_then(|p| out.get_mut(p)) else { continue };
        if title.is_empty() {
            let text = h.to_packed::<HeadingElem>().map(|h| h.body.plain_text());
            *title = text.unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
        }
    }
    for (title, page) in out.iter_mut().zip(doc.pages()) {
        if title.is_empty() {
            *title = largest(&page.frame);
        }
    }
    out
}

fn largest(frame: &Frame) -> String {
    fn read(frame: &Frame, from: Point, out: &mut Vec<(Abs, Abs, String)>) {
        for (at, item) in frame.items() {
            match item {
                FrameItem::Text(t) => out.push((t.size, from.y + at.y, t.text.to_string())),
                FrameItem::Group(g) => read(&g.frame, from + *at, out),
                _ => {}
            }
        }
    }
    let mut all = vec![];
    read(frame, Point::zero(), &mut all);
    // icons are letters too, but nothing to read
    let icon = |c: char| matches!(c, '\u{e000}'..='\u{f8ff}' | '\u{f0000}'..);
    all.iter_mut().for_each(|t| t.2.retain(|c| !icon(c)));
    let reads = |t: &&(Abs, Abs, String)| t.2.chars().filter(|c| c.is_alphanumeric()).count() > 1;
    let Some(size) = all.iter().filter(reads).map(|t| t.0).max() else { return String::new() };
    let mut line = None;
    let mut out = String::new();
    let mut had: Vec<&str> = vec![];
    for (_, y, text) in all.iter().filter(|t| t.0 == size) {
        // (a shadow is the same text once more)
        if text.trim().chars().count() > 1 && had.contains(&text.as_str()) {
            continue;
        }
        had.push(text);
        if line.is_some_and(|l| l != *y) {
            out.push(' ');
        }
        line = Some(*y);
        out.push_str(text);
    }
    let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    match out.char_indices().nth(TITLE) {
        Some((end, _)) => format!("{}…", out[..end].trim_end()),
        None => out,
    }
}

/// `#metadata[…]`: what is in it, as `blocks()` reads it from a string.
fn written(c: &Content) -> Vec<Block> {
    fn end(line: &mut Vec<Inline>, out: &mut Vec<Block>) {
        trim(line);
        if !line.is_empty() {
            out.push(Block::Text { inline: std::mem::take(line) });
        }
    }
    fn push(line: &mut Vec<Inline>, s: &str) {
        match line.last_mut() {
            Some(Inline::Text { text }) => text.push_str(s),
            _ => line.push(Inline::Text { text: s.into() }),
        }
    }
    fn item(body: &Content, level: usize, out: &mut Vec<Block>) {
        let mut inner = vec![];
        let mut line = vec![];
        read(body, level + 1, &mut line, &mut inner);
        end(&mut line, &mut inner);
        for (i, b) in inner.into_iter().enumerate() {
            out.push(match b {
                Block::Text { inline } if i == 0 => Block::Item { inline, level },
                other => other,
            });
        }
    }
    fn inside(body: &Content, level: usize) -> Vec<Inline> {
        let (mut line, mut out) = (vec![], vec![]);
        read(body, level, &mut line, &mut out);
        let before = out.into_iter().flat_map(|b| match b {
            Block::Text { inline } | Block::Heading { inline } | Block::Item { inline, .. } => inline,
            Block::Code { text } => vec![Inline::Code { text }],
        });
        before.chain(line).collect()
    }
    fn read(c: &Content, level: usize, line: &mut Vec<Inline>, out: &mut Vec<Block>) {
        let styles = StyleChain::default();
        if let Some(seq) = c.to_packed::<typst::foundations::SequenceElem>() {
            seq.children.iter().for_each(|c| read(c, level, line, out));
        } else if let Some(s) = c.to_packed::<typst::foundations::StyledElem>() {
            read(&s.child, level, line, out);
        } else if let Some(t) = c.to_packed::<TextElem>() {
            push(line, &t.text);
        } else if c.is::<SpaceElem>() || c.is::<LinebreakElem>() {
            push(line, " ");
        } else if c.is::<ParbreakElem>() {
            end(line, out);
        } else if let Some(b) = c.to_packed::<StrongElem>() {
            line.push(Inline::Strong { inline: inside(&b.body, level) });
        } else if let Some(b) = c.to_packed::<EmphElem>() {
            line.push(Inline::Emph { inline: inside(&b.body, level) });
        } else if let Some(l) = c.to_packed::<LinkElem>() {
            line.extend(inside(&l.body, level));
        } else if let Some(r) = c.to_packed::<RawElem>() {
            let text = c.plain_text().to_string();
            if r.block.get(styles) {
                end(line, out);
                out.push(Block::Code { text });
            } else {
                line.push(Inline::Code { text });
            }
        } else if let Some(i) = c.to_packed::<ListItem>() {
            end(line, out);
            item(&i.body, level, out);
        } else if let Some(i) = c.to_packed::<EnumItem>() {
            end(line, out);
            item(&i.body, level, out);
        } else if let Some(h) = c.to_packed::<HeadingElem>() {
            end(line, out);
            out.push(Block::Heading { inline: inside(&h.body, level) });
        } else {
            push(line, &c.plain_text());
        }
    }
    let (mut line, mut out) = (vec![], vec![]);
    read(c, 0, &mut line, &mut out);
    end(&mut line, &mut out);
    out
}
