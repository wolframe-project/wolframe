//! Tables as a grid of cells: read from the text, and changed in the text. A change is worked out
//! on the grid, written as few edits, and read again: if that isn't the grid that was meant, or
//! anything else has changed, nothing is written.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use serde::{Deserialize, Serialize};
use typst::foundations::Value;
use typst::layout::{GridCell, GridFooter, GridHLine, GridHeader, GridVLine};
use typst::model::{TableCell, TableFooter, TableHLine, TableHeader, TableVLine};
use typst::syntax::{LinkedNode, Side, SyntaxKind, SyntaxNode, parse_code};
use typst_ide::analyze_expr;

use crate::names::walk;
use crate::{Change, Core, files};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Cell {
    pub x: usize,
    pub y: usize,
    pub colspan: usize,
    pub rowspan: usize,
    /// As it is written, without the brackets.
    pub text: String,
    /// It is code, not text in brackets.
    pub code: bool,
    /// Where the text is. None: the row ends before it.
    pub at: Option<(usize, usize)>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Column {
    /// "auto", "1fr", "3cm"; None: can't be read from the text.
    pub width: Option<String>,
    /// "left", "center", "right" or None: something else.
    pub align: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Table {
    /// The call.
    pub from: usize,
    pub to: usize,
    pub columns: Vec<Column>,
    pub rows: usize,
    /// So many rows from the top are its header.
    pub header: usize,
    pub cells: Vec<Cell>,
    /// Why rows and columns can't be changed.
    pub shape: Option<No>,
    /// … or the columns alone.
    pub widths: Option<No>,
    pub aligns: Option<No>,
}

/// Why something can't be done.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum No {
    /// Cells, columns or alignment are made by code.
    Code,
    /// There is an error in the table.
    Error,
    /// Cells are placed by hand (`x:`, `y:`).
    Placed,
    /// Merged cells are in the way.
    Merged,
    /// It would be in the header (or footer) and outside it.
    Header,
    /// It is the last one.
    Last,
    /// It would change something else.
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Looked {
    Table(Table),
    No(No),
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "do", rename_all = "camelCase")]
pub enum TableOp {
    /// (column, row, text) each.
    Write { cells: Vec<(usize, usize, String)> },
    /// A row beside row `at`.
    AddRow { at: usize, after: bool },
    AddColumn { at: usize, after: bool },
    RemoveRow { at: usize },
    RemoveColumn { at: usize },
    /// So that it is number `to` afterwards.
    MoveRow { at: usize, to: usize },
    MoveColumn { at: usize, to: usize },
    Merge { x: usize, y: usize, w: usize, h: usize },
    Split { x: usize, y: usize },
    Header { on: bool },
    Align { columns: Vec<usize>, to: String },
    Width { column: usize, to: String },
    /// Rows of texts from a cell on; the table grows if it has to.
    Paste { x: usize, y: usize, rows: Vec<Vec<String>> },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Edited {
    /// The new text of the table. The same text: nothing to do.
    Change(Change),
    /// The text isn't complete yet: this sign is open, or another reason ("": it hides the end).
    Half { open: Option<String>, message: String },
    No(No),
}

enum Fail {
    No(No),
    Half(Option<String>, String),
    /// `table(…)[a][b]` can only take this inside its parentheses.
    Fold,
}
impl From<No> for Fail {
    fn from(no: No) -> Self {
        Self::No(no)
    }
}
type Res<T> = Result<T, Fail>;
type Edit = (Range<usize>, String);

/// What can only be known from the whole document.
#[derive(Default)]
struct Hints {
    columns: Option<usize>,
    /// What the functions return that aren't Typst's: `toprule()`.
    calls: HashMap<String, Kind>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Cell,
    Line,
    Group,
}

/// An argument list: that of the table, its header or its footer.
#[derive(Debug, Default)]
struct List {
    /// After `(` and before `)`.
    parens: Option<Range<usize>>,
    /// All in the parentheses.
    args: Vec<Range<usize>>,
    named: Vec<(String, Range<usize>)>,
    items: Vec<Item>,
    header: bool,
}
#[derive(Debug, Clone)]
struct Item {
    at: Range<usize>,
    /// Behind the parentheses.
    block: bool,
    what: What,
}
#[derive(Debug, Clone, Copy, PartialEq)]
enum What {
    Cell(usize),
    Line,
    /// Which list.
    Group(usize),
}

#[derive(Debug, Clone)]
struct Spot {
    x: usize,
    y: usize,
    cols: usize,
    rows: usize,
    list: usize,
    /// All of it, and only its text.
    at: Range<usize>,
    body: Range<usize>,
    code: bool,
    number: bool,
    block: bool,
    wrap: Option<Wrap>,
}
/// `table.cell(…)`.
#[derive(Debug, Clone)]
struct Wrap {
    callee: String,
    open: Option<usize>,
    /// The arguments that aren't `colspan` or `rowspan`.
    others: Vec<Range<usize>>,
    spans: Vec<(bool, Range<usize>)>,
    /// `[…]` behind the parentheses.
    tail: Option<Range<usize>>,
    /// Its text with brackets.
    whole: Range<usize>,
    comments: bool,
}

#[derive(Debug, Clone, PartialEq)]
enum Form {
    Missing,
    /// `3`, or one alignment for all.
    One,
    /// `(1fr,) * 3`.
    Repeat,
    List,
    Code,
}

struct Grid<'a> {
    text: &'a str,
    /// "table" or "grid".
    name: String,
    lists: Vec<List>,
    cells: Vec<Spot>,
    cols: usize,
    /// For each row the list it is in.
    rows: Vec<usize>,
    widths: (Form, Vec<String>, Range<usize>),
    aligns: (Form, Vec<String>, Range<usize>),
    placed: bool,
}

/// A cell as it should be.
#[derive(Debug, Clone)]
struct Want {
    old: Option<usize>,
    /// A new text, and whether it is code.
    text: Option<(String, bool)>,
    x: usize,
    y: usize,
    cols: usize,
    rows: usize,
}
#[derive(Clone)]
struct Shape {
    cells: Vec<Want>,
    rows: Vec<usize>,
    cols: usize,
}

fn trivia(n: &LinkedNode) -> bool {
    n.kind().is_trivia()
}
fn comment(n: &LinkedNode) -> bool {
    matches!(n.kind(), SyntaxKind::LineComment | SyntaxKind::BlockComment)
}
fn full(n: &LinkedNode) -> String {
    n.get().full_text().to_string()
}
fn parts<'a>(call: &LinkedNode<'a>) -> Option<(LinkedNode<'a>, LinkedNode<'a>)> {
    let callee = call.children().next()?;
    Some((callee, call.children().find(|c| c.kind() == SyntaxKind::Args)?))
}
/// The name and the value of `name: value`.
fn pair<'a>(n: &LinkedNode<'a>) -> Option<(String, LinkedNode<'a>)> {
    let value = n.children().filter(|c| !trivia(c)).last()?;
    Some((full(&n.children().next()?), value))
}
fn trimmed(text: &str, r: Range<usize>) -> Range<usize> {
    let inner = &text[r.clone()];
    let start = r.start + inner.len() - inner.trim_start().len();
    // (a backslash and a space is a line break)
    let mut end = r.start + inner.trim_end().len();
    if end > start && text[start..end].ends_with('\\') && end < r.end {
        end += text[end..].chars().next().map_or(0, char::len_utf8);
    }
    if start >= end { r.start..r.start } else { start..end }
}
/// The text in `[…]`.
fn inside(text: &str, block: Range<usize>) -> Range<usize> {
    trimmed(text, block.start + 1..block.end - 1)
}

/// Reads an argument list; `false` for something that can't be a table's.
fn list(args: &LinkedNode, table: bool, hints: &Hints, name: &str, lists: &mut Vec<List>, cells: &mut Vec<Cellish>) -> Result<usize, No> {
    let me = lists.len();
    lists.push(List::default());
    let mut l = List::default();
    let mut open = None;
    let mut behind = false;
    for n in args.children() {
        match n.kind() {
            SyntaxKind::LeftParen => open = Some(n.range().end),
            SyntaxKind::RightParen => {
                l.parens = Some(open.ok_or(No::Error)?..n.offset());
                behind = true;
            }
            SyntaxKind::Comma => {}
            SyntaxKind::Named => {
                let (key, value) = pair(&n).ok_or(No::Error)?;
                l.args.push(n.range());
                l.named.push((key, value.range()));
            }
            SyntaxKind::Spread => return Err(No::Code),
            _ if trivia(&n) => {}
            _ => {
                let block = behind || open.is_none();
                if !block {
                    l.args.push(n.range());
                }
                let mut what = What::Cell(cells.len());
                let callee = parts(&n).filter(|_| n.kind() == SyntaxKind::FuncCall);
                let called = callee.as_ref().map_or_else(|| full(&n), |(c, _)| full(c));
                let own = called.strip_prefix("std.").unwrap_or(&called).strip_prefix(name).and_then(|r| r.strip_prefix('.'));
                match (own, &callee) {
                    (Some("cell"), Some((_, args))) => cells.push(Cellish { list: me, node: wrapped(&n, &called, args)? }),
                    (Some("hline" | "vline"), _) => what = What::Line,
                    (Some(kind @ ("header" | "footer")), Some((_, args))) if table => {
                        let group = list(args, false, hints, name, lists, cells)?;
                        lists[group].header = kind == "header";
                        what = What::Group(group);
                    }
                    _ => match hints.calls.get(&called) {
                        Some(Kind::Line) => what = What::Line,
                        Some(Kind::Group) => return Err(No::Code),
                        _ => cells.push(Cellish { list: me, node: plain(&n, block)? }),
                    },
                }
                l.items.push(Item { at: n.range(), block, what });
            }
        }
    }
    l.header = lists[me].header;
    lists[me] = l;
    Ok(me)
}
struct Cellish {
    list: usize,
    node: (Spot, Option<usize>, Option<usize>),
}
fn plain(n: &LinkedNode, block: bool) -> Result<(Spot, Option<usize>, Option<usize>), No> {
    let text = n.kind() == SyntaxKind::ContentBlock;
    let number = matches!(n.kind(), SyntaxKind::Int | SyntaxKind::Float | SyntaxKind::Numeric | SyntaxKind::Unary);
    Ok((
        Spot { x: 0, y: 0, cols: 1, rows: 1, list: 0, at: n.range(), body: n.range(), code: !text, number, block, wrap: None },
        None,
        None,
    ))
}
fn wrapped(n: &LinkedNode, callee: &str, args: &LinkedNode) -> Result<(Spot, Option<usize>, Option<usize>), No> {
    let mut wrap = Wrap { callee: callee.into(), open: None, others: vec![], spans: vec![], tail: None, whole: 0..0, comments: false };
    let (mut cols, mut rows, mut x, mut y) = (1, 1, None, None);
    let mut body = None;
    for a in args.children() {
        match a.kind() {
            SyntaxKind::LeftParen => wrap.open = Some(a.range().end),
            SyntaxKind::Named => {
                let (key, value) = pair(&a).ok_or(No::Error)?;
                let number = || full(&value).parse::<usize>().map_err(|_| No::Code);
                match key.as_str() {
                    "colspan" => cols = number()?,
                    "rowspan" => rows = number()?,
                    "x" if full(&value) != "auto" => x = Some(number()?),
                    "y" if full(&value) != "auto" => y = Some(number()?),
                    _ => {}
                }
                match key.as_str() {
                    "colspan" => wrap.spans.push((true, value.range())),
                    "rowspan" => wrap.spans.push((false, value.range())),
                    _ => wrap.others.push(a.range()),
                }
            }
            SyntaxKind::Spread => return Err(No::Code),
            SyntaxKind::Comma | SyntaxKind::RightParen => {}
            _ if comment(&a) => wrap.comments = true,
            _ if trivia(&a) => {}
            _ => {
                if body.is_some() {
                    return Err(No::Error);
                }
                if a.kind() == SyntaxKind::ContentBlock && a.next_sibling().is_none_or(|s| s.kind() == SyntaxKind::ContentBlock) {
                    wrap.tail = Some(a.range());
                } else {
                    wrap.others.push(a.range());
                }
                body = Some((plain(&a, false)?.0, a.range()));
            }
        }
    }
    let (inner, whole) = body.ok_or(No::Error)?;
    if cols == 0 || rows == 0 {
        return Err(No::Error);
    }
    wrap.whole = whole;
    Ok((Spot { at: n.range(), cols, rows, wrap: Some(wrap), ..inner }, x, y))
}

/// The entries of `columns:` or `align:`.
fn entries(value: Option<&LinkedNode>) -> (Form, Vec<String>, Range<usize>) {
    let Some(value) = value else { return (Form::Missing, vec![], 0..0) };
    let at = value.range();
    let items = |n: &LinkedNode| -> Option<Vec<String>> {
        let all: Vec<_> = n.children().filter(|c| !matches!(c.kind(), SyntaxKind::LeftParen | SyntaxKind::RightParen | SyntaxKind::Comma)).collect();
        if all.iter().any(|c| comment(c) || c.kind() == SyntaxKind::Spread) {
            return None;
        }
        Some(all.iter().filter(|c| !trivia(c)).map(full).collect())
    };
    let made = match value.kind() {
        SyntaxKind::Array => items(value).map(|l| (Form::List, l)),
        SyntaxKind::Binary => {
            let all: Vec<_> = value.children().filter(|c| !trivia(c)).collect();
            match &all[..] {
                [a, by, n] if a.kind() == SyntaxKind::Array && by.kind() == SyntaxKind::Star => {
                    let n = full(n).parse::<usize>().ok().filter(|n| *n < 1000);
                    items(a).zip(n).map(|(l, n)| (Form::Repeat, std::iter::repeat_n(l, n).flatten().collect()))
                }
                [a, by, b] if by.kind() == SyntaxKind::Plus && a.kind() == SyntaxKind::Ident && b.kind() == SyntaxKind::Ident => {
                    Some((Form::One, vec![full(value)])) // `right + horizon`
                }
                _ => None,
            }
        }
        SyntaxKind::Int | SyntaxKind::Numeric | SyntaxKind::Auto => Some((Form::One, vec![full(value)])),
        SyntaxKind::Ident if horizontal(&full(value)).is_some() => Some((Form::One, vec![full(value)])),
        _ => None,
    };
    let (form, list) = made.unwrap_or((Form::Code, vec![]));
    (form, list, at)
}

fn horizontal(align: &str) -> Option<&'static str> {
    align.split('+').find_map(|p| match p.trim() {
        "left" | "start" => Some("left"),
        "center" => Some("center"),
        "right" | "end" => Some("right"),
        _ => None,
    })
}

impl<'a> Grid<'a> {
    fn read(text: &'a str, call: &LinkedNode, hints: &Hints) -> Result<Self, No> {
        if call.get().diagnosis().errors {
            return Err(No::Error);
        }
        let (callee, args) = parts(call).ok_or(No::Error)?;
        let name = full(&callee);
        let name = name.strip_prefix("std.").unwrap_or(&name).to_string();
        let (mut lists, mut found) = (vec![], vec![]);
        list(&args, true, hints, &name, &mut lists, &mut found)?;
        let named = |key: &str| args.children().filter(|n| n.kind() == SyntaxKind::Named).filter_map(|n| pair(&n)).find(|p| p.0 == key).map(|p| p.1);
        let mut widths = entries(named("columns").as_ref());
        let cols = match (&widths.0, &widths.1[..]) {
            (Form::Missing, _) => hints.columns.unwrap_or(1),
            (Form::One, [n]) => n.parse().unwrap_or(1),
            (Form::Code, _) => hints.columns.ok_or(No::Code)?,
            (_, all) => all.len().max(1),
        };
        if cols == 0 || cols > 1000 {
            return Err(No::Error);
        }
        if widths.0 == Form::Missing && cols > 1 {
            widths.0 = Form::Code;
        }
        if widths.0 == Form::Missing || widths.0 == Form::One && widths.1[0].parse::<usize>().is_ok() {
            widths.1 = vec!["auto".into(); cols];
        }
        let mut aligns = entries(named("align").as_ref());
        if aligns.0 == Form::List && aligns.1.is_empty() {
            aligns.0 = Form::Code;
        }
        if !aligns.1.is_empty() {
            aligns.1 = (0..cols).map(|i| aligns.1[i % aligns.1.len()].clone()).collect();
        } else {
            aligns.1 = vec!["auto".into(); cols];
        }
        let mut grid = Self { text, name, lists, cells: vec![], cols, rows: vec![], widths, aligns, placed: false };
        grid.place(found)?;
        Ok(grid)
    }

    /// Where every cell is, as Typst places them.
    fn place(&mut self, found: Vec<Cellish>) -> Result<(), No> {
        let cols = self.cols;
        let mut taken: Vec<bool> = vec![];
        let mut rows: Vec<Option<usize>> = vec![];
        let mut next = 0; // the next cell that has no place of its own
        let mut group = 0;
        let mut first = 0; // row of the group
        let empty_row = |taken: &Vec<bool>, from: usize| {
            let mut y = from.div_ceil(cols);
            while taken.get(y * cols..).is_some_and(|r| r.iter().take(cols).any(|t| *t)) {
                y += 1;
            }
            y
        };
        // (cells are found in the order of the text, a group in one piece)
        let mut order: Vec<_> = vec![];
        for item in &self.lists[0].items {
            match item.what {
                What::Cell(i) => order.push((0, i)),
                What::Group(g) => order.extend(self.lists[g].items.iter().filter_map(|it| match it.what {
                    What::Cell(i) => Some((g, i)),
                    _ => None,
                })),
                What::Line => {}
            }
        }
        for (g, i) in order {
            let Cellish { list, node: (mut spot, x, y) } = Cellish { list: found[i].list, node: found[i].node.clone() };
            if g != group {
                first = if g == 0 { 0 } else { empty_row(&taken, next) };
                if group != 0 {
                    next = next.max(empty_row(&taken, 0) * cols);
                    next = empty_row(&taken, next) * cols;
                }
                if g != 0 {
                    next = first * cols;
                }
                group = g;
            }
            let free = |at: usize| taken.get(at) != Some(&true) && (g != 0 || rows.get(at / cols).copied().flatten().is_none_or(|r| r == 0));
            let at = match (x, y) {
                (Some(x), Some(y)) => y * cols + x,
                (None, None) => (next..).find(|at| free(*at)).ok_or(No::Error)?,
                (Some(x), None) => (first..).map(|y| y * cols + x).find(|at| free(*at)).ok_or(No::Error)?,
                (None, Some(y)) => (y * cols..(y + 1) * cols).find(|at| free(*at)).ok_or(No::Error)?,
            };
            if x.is_some() || y.is_some() {
                self.placed = true;
            } else {
                next = if spot.cols == cols { at + cols * spot.rows } else { at + spot.cols };
            }
            (spot.x, spot.y, spot.list) = (at % cols, at / cols, list);
            if spot.x + spot.cols > cols || at > 1_000_000 || spot.rows > 100_000 {
                return Err(No::Error);
            }
            let end = (spot.y + spot.rows) * cols;
            if taken.len() < end {
                taken.resize(end, false);
                rows.resize(end / cols, None);
            }
            for y in spot.y..spot.y + spot.rows {
                if rows[y].is_some_and(|r| r != g) {
                    return Err(No::Error);
                }
                rows[y] = Some(g);
                for x in spot.x..spot.x + spot.cols {
                    if std::mem::replace(&mut taken[y * cols + x], true) {
                        return Err(No::Error);
                    }
                }
            }
            self.cells.push(spot);
        }
        // `cells` are in the order of the table, items point to that of the text
        let mut to = HashMap::new();
        for (i, spot) in self.cells.iter().enumerate() {
            to.insert(spot.at.start, i);
        }
        for item in self.lists.iter_mut().flat_map(|l| &mut l.items) {
            if let What::Cell(i) = &mut item.what {
                *i = to[&item.at.start];
            }
        }
        self.rows = rows.into_iter().map(|r| r.unwrap_or(0)).collect();
        for spot in &mut self.cells {
            if !spot.code {
                spot.body = inside(self.text, spot.body.clone());
            }
        }
        Ok(())
    }

    /// The places no cell is at.
    fn gaps(&self) -> Vec<(usize, usize)> {
        let mut taken = HashSet::new();
        for c in &self.cells {
            taken.extend((c.y..c.y + c.rows).flat_map(|y| (c.x..c.x + c.cols).map(move |x| (x, y))));
        }
        let all = (0..self.rows.len()).flat_map(|y| (0..self.cols).map(move |x| (x, y)));
        all.filter(|p| !taken.contains(p)).collect()
    }

    fn shape(&self) -> Shape {
        let of = |(i, c): (usize, &Spot)| Want { old: Some(i), text: None, x: c.x, y: c.y, cols: c.cols, rows: c.rows };
        Shape { cells: self.cells.iter().enumerate().map(of).collect(), rows: self.rows.clone(), cols: self.cols }
    }

    /// The text of a cell, and whether it is code.
    fn content(&self, w: &Want) -> (String, bool) {
        match (&w.text, w.old) {
            (Some(t), _) => t.clone(),
            (None, Some(i)) => (self.text[self.cells[i].body.clone()].into(), self.cells[i].code),
            _ => (String::new(), false),
        }
    }

    /// A cell as it is written.
    fn write(&self, w: &Want) -> String {
        let spans = |cols: usize, rows: usize| {
            let all = [("colspan", cols), ("rowspan", rows)];
            all.into_iter().filter(|s| s.1 > 1).map(|(k, n)| format!("{k}: {n}")).collect::<Vec<_>>()
        };
        let old = w.old.map(|i| &self.cells[i]);
        // the text alone, with brackets if it isn't code
        let body = match (&w.text, old) {
            // (spaces and new lines around it stay)
            (Some((text, false)), Some(c)) if !c.code => {
                let whole = c.wrap.as_ref().map_or(&c.at, |w| &w.whole);
                format!("{}{text}{}", &self.text[whole.start..c.body.start], &self.text[c.body.end..whole.end])
            }
            (Some((text, code)), _) => if *code { text.clone() } else { format!("[{text}]") },
            (None, Some(c)) => match &c.wrap {
                Some(wrap) => self.text[wrap.whole.clone()].to_string(),
                None => self.text[c.at.clone()].to_string(),
            },
            _ => "[]".into(),
        };
        let call = |callee: &str, mut args: Vec<String>, body: String| {
            if args.is_empty() {
                return body;
            }
            if body.starts_with('[') {
                return format!("{callee}({}){body}", args.join(", "));
            }
            args.push(body);
            format!("{callee}({})", args.join(", "))
        };
        let Some(wrap) = old.and_then(|c| c.wrap.as_ref()) else {
            return call(&format!("{}.cell", self.name), spans(w.cols, w.rows), body);
        };
        let c = old.expect("it has a wrap");
        let same = (c.cols, c.rows) == (w.cols, w.rows);
        if same || wrap.comments {
            let mut edits: Vec<Edit> = vec![];
            for (n, wide) in [(w.cols, true), (w.rows, false)] {
                if same {
                    break;
                }
                match wrap.spans.iter().find(|s| s.0 == wide) {
                    Some((_, at)) => edits.push((at.clone(), n.to_string())),
                    None if n > 1 => {
                        let key = if wide { "colspan" } else { "rowspan" };
                        let at = wrap.open.unwrap_or(c.at.start);
                        edits.push((at..at, format!("{key}: {n}, ")));
                    }
                    None => {}
                }
            }
            if w.text.is_some() {
                edits.push((wrap.whole.clone(), body));
            }
            return apply(self.text, c.at.clone(), edits).unwrap_or_default();
        }
        let whole = &wrap.whole;
        let others = wrap.others.iter().filter(|r| *r != whole).map(|r| self.text[r.clone()].to_string());
        let args = spans(w.cols, w.rows).into_iter().chain(others).collect();
        call(&wrap.callee, args, body)
    }

    /// The edits that make this shape of the grid. `above`: new rows belong to the one below them.
    fn emit(&self, new: &Shape, above: bool) -> Res<Vec<Edit>> {
        let mut edits: Vec<Edit> = vec![];
        let mut cells = new.cells.clone();
        cells.sort_by_key(|c| (c.y, c.x));
        if self.placed {
            // (in the text they are in another order; only what is in them changes)
            let changed = cells.iter().filter(|c| c.text.is_some());
            return Ok(changed.filter_map(|w| Some((self.cells[w.old?].at.clone(), self.write(w)))).collect());
        }
        for (l, list) in self.lists.iter().enumerate() {
            let here: Vec<&Want> = cells.iter().filter(|c| new.rows[c.y] == l).collect();
            let old: Vec<usize> = list.items.iter().filter_map(|i| match i.what {
                What::Cell(c) => Some(c),
                _ => None,
            }).collect();
            if here.is_empty() && l > 0 {
                // the group goes as a whole
                let gone = self.lists[0].items.iter().position(|i| i.what == What::Group(l)).ok_or(No::Other)?;
                if list.items.iter().any(|i| i.what == What::Line) {
                    return Err(No::Other.into());
                }
                self.remove(&self.lists[0], &[gone], &mut edits);
                continue;
            }
            let kept = longest(&here.iter().map(|w| w.old.filter(|i| self.cells[*i].list == l)).collect::<Vec<_>>());
            let is_kept = |i: &usize| kept.contains(i);
            if old.iter().any(|i| !is_kept(i)) && kept.is_empty() && !here.is_empty() {
                // all cells are others: at the place of the first
                let first = &self.cells[old[0]];
                let texts: Vec<_> = here.iter().map(|w| self.write(w)).collect();
                edits.push((first.at.clone(), self.join(&texts, first.block)?));
                let gone: Vec<_> = list.items.iter().enumerate().filter(|(_, i)| matches!(i.what, What::Cell(c) if c != old[0])).map(|i| i.0).collect();
                self.remove(list, &gone, &mut edits);
                continue;
            }
            let gone: Vec<_> = list.items.iter().enumerate().filter(|(_, i)| matches!(i.what, What::Cell(c) if !is_kept(&c))).map(|i| i.0).collect();
            self.remove(list, &gone, &mut edits);
            // changed where they are
            for w in here.iter().filter(|w| w.old.is_some_and(|i| is_kept(&i))) {
                let c = &self.cells[w.old.expect("it is kept")];
                let now = self.write(w);
                if now != self.text[c.at.clone()] {
                    if c.block && !(now.starts_with('[') && parse_code(&now).children().count() == 1) {
                        return Err(Fail::Fold);
                    }
                    edits.push((c.at.clone(), now));
                }
            }
            // new between them, row by row
            let keeps = |w: &&&Want| w.old.is_some_and(|i| is_kept(&i));
            for row in here.chunk_by(|a, b| a.y == b.y) {
                let mut i = 0;
                while i < row.len() {
                    if keeps(&&row[i]) {
                        i += 1;
                        continue;
                    }
                    let end = (i..row.len()).find(|j| keeps(&&row[*j])).unwrap_or(row.len());
                    let texts: Vec<_> = row[i..end].iter().map(|w| self.write(w)).collect();
                    let spot = |w: &Want| &self.cells[w.old.expect("it is kept")];
                    if i > 0 {
                        let p = spot(row[i - 1]);
                        self.after(p.at.end, p.block, &texts, None, &mut edits)?;
                    } else if end < row.len() {
                        let q = spot(row[end]);
                        self.before(q.at.start, q.block, &texts, None, &mut edits)?;
                    } else {
                        let y = row[0].y;
                        let p = here.iter().rev().filter(|w| w.y < y).find(|w| keeps(w)).map(|w| spot(w));
                        let q = here.iter().filter(|w| w.y > y).find(|w| keeps(w)).map(|w| spot(w));
                        let joined = y > 0 && new.rows[y - 1] == l;
                        match (p, q) {
                            (Some(p), _) if joined && !(above && q.is_some()) => {
                                self.after(p.at.end, p.block, &texts, Some(p), &mut edits)?;
                            }
                            (_, Some(q)) => self.before(q.at.start, q.block, &texts, Some(q), &mut edits)?,
                            (Some(p), _) if l > 0 => self.after(p.at.end, p.block, &texts, Some(p), &mut edits)?,
                            _ => self.alone(&texts, &mut edits)?,
                        }
                    }
                    i = end;
                }
            }
        }
        Ok(edits)
    }

    fn join(&self, texts: &[String], block: bool) -> Res<String> {
        if !block {
            return Ok(texts.join(", "));
        }
        if texts.iter().any(|t| !t.starts_with('[')) {
            return Err(Fail::Fold);
        }
        Ok(texts.concat())
    }
    /// How a new row begins beside this one: on a line of its own if that does.
    fn newline(&self, c: &Spot) -> String {
        let row = self.cells.iter().filter(|o| o.y == c.y && o.list == c.list).min_by_key(|o| o.x).unwrap_or(c);
        self.indent(row.at.start).map_or(" ".into(), |i| format!("\n{i}"))
    }
    /// What is before it on its line, if that is only space.
    fn indent(&self, at: usize) -> Option<&str> {
        let line = &self.text[self.text[..at].rfind('\n')? + 1..at];
        line.trim().is_empty().then_some(line)
    }
    fn after(&self, at: usize, block: bool, texts: &[String], row: Option<&Spot>, edits: &mut Vec<Edit>) -> Res<()> {
        let text = self.join(texts, block)?;
        let sep = row.map_or(" ".into(), |c| self.newline(c));
        edits.push((at..at, if block { text } else { format!(",{sep}{text}") }));
        Ok(())
    }
    fn before(&self, at: usize, block: bool, texts: &[String], row: Option<&Spot>, edits: &mut Vec<Edit>) -> Res<()> {
        let text = self.join(texts, block)?;
        let sep = row.map_or(" ".into(), |c| self.newline(c));
        edits.push((at..at, if block { text } else { format!("{text},{sep}") }));
        Ok(())
    }
    /// The first row outside header and footer.
    fn alone(&self, texts: &[String], edits: &mut Vec<Edit>) -> Res<()> {
        let list = &self.lists[0];
        let parens = list.parens.clone().ok_or(Fail::Fold)?;
        let text = texts.join(", ");
        let footer = list.items.iter().find(|i| matches!(i.what, What::Group(g) if !self.lists[g].header));
        let line = |at: usize| self.indent(at).map_or(" ".into(), |i| format!("\n{i}"));
        if let Some(f) = footer {
            edits.push((f.at.start..f.at.start, format!("{text},{}", line(f.at.start))));
        } else if let Some(last) = list.args.last() {
            edits.push((last.end..last.end, format!(",{}{text}", line(last.start))));
        } else {
            edits.push((parens.start..parens.start, text));
        }
        Ok(())
    }

    /// Takes items out of a list, with one of the separators beside them. Comments stay.
    fn remove(&self, list: &List, gone: &[usize], edits: &mut Vec<Edit>) {
        let text = self.text;
        for run in gone.chunk_by(|a, b| b - a == 1) {
            let (first, last) = (&list.items[run[0]], &list.items[run[run.len() - 1]]);
            if first.block || last.block {
                // (what is in the parentheses and what is behind them has nothing between)
                run.iter().filter(|i| list.items[**i].block).for_each(|i| edits.push((list.items[*i].at.clone(), String::new())));
                let inside: Vec<_> = run.iter().copied().filter(|i| !list.items[*i].block).collect();
                if !inside.is_empty() {
                    self.remove(list, &inside, edits);
                }
                continue;
            }
            // a named argument between them
            let named = list.args.iter().find(|a| a.start > first.at.start && a.end < last.at.start && !list.items.iter().any(|i| i.at == **a));
            if named.is_some() {
                run.iter().for_each(|i| self.remove(list, &[*i], edits));
                continue;
            }
            let at = first.at.start..last.at.end;
            let before = list.args.iter().filter(|a| a.end <= at.start).map(|a| a.end).max();
            let after = list.args.iter().filter(|a| a.start >= at.end).map(|a| a.start).min();
            let close = list.parens.as_ref().map_or(at.end, |p| p.end);
            let lead = before.map(|b| &text[b..at.start]);
            let trail = &text[at.end..after.unwrap_or(close)];
            let noted = |s: &str| s.contains("//") || s.contains("/*");
            let run_text = &text[at.clone()];
            // (comments between the items of a run)
            if run.len() > 1 && noted(run_text) {
                let mut spaces = run.windows(2).map(|w| &text[list.items[w[0]].at.end..list.items[w[1]].at.start]);
                if spaces.any(noted) {
                    run.iter().for_each(|i| edits.push((list.items[*i].at.clone(), String::new())));
                    for w in run.windows(2) {
                        let (a, b) = (list.items[w[0]].at.end, list.items[w[1]].at.start);
                        edits.extend(comma(text, a..b));
                    }
                    edits.extend(comma(text, at.end..after.unwrap_or(close)));
                    continue;
                }
            }
            match (lead, after) {
                (_, Some(_)) if noted(trail) => {
                    let c = comma(text, at.end..at.end + trail.len());
                    match c {
                        Some((c, _)) if !noted(&text[at.end..c.start]) => {
                            let spaces = text[c.end..].len() - text[c.end..].trim_start_matches(' ').len();
                            edits.push((at.start..c.end + spaces, String::new()));
                        }
                        c => {
                            edits.push((at, String::new()));
                            edits.extend(c);
                        }
                    }
                }
                (Some(lead), Some(_)) if !lead.contains('\n') && trail.contains('\n') && !noted(lead) => {
                    edits.push((at.start - lead.len()..at.end, String::new()));
                }
                (_, Some(next)) => edits.push((at.start..next, String::new())),
                (Some(lead), None) if !noted(lead) => edits.push((at.start - lead.len()..at.end, String::new())),
                (_, None) => {
                    edits.extend(comma(text, at.end..at.end + trail.len()));
                    edits.push((at, String::new()));
                }
            }
        }
    }

    /// `name: value` among the arguments of the table.
    fn set(&self, at: &(Form, Vec<String>, Range<usize>), name: &str, value: Option<String>) -> Res<Vec<Edit>> {
        let Some(value) = value else { return Ok(vec![]) };
        if at.0 != Form::Missing {
            return Ok(if self.text[at.2.clone()] == value { vec![] } else { vec![(at.2.clone(), value)] });
        }
        let list = &self.lists[0];
        let parens = list.parens.clone().ok_or(Fail::Fold)?;
        // after the columns, or first
        let columns = list.named.iter().find(|n| n.0 == "columns" && name != "columns");
        if let Some((_, c)) = columns {
            let start = list.args.iter().find(|a| a.end == c.end).map_or(c.start, |a| a.start);
            let sep = self.indent(start).map_or(" ".into(), |i| format!("\n{i}"));
            return Ok(vec![(c.end..c.end, format!(",{sep}{name}: {value}"))]);
        }
        let Some(first) = list.args.first() else {
            return Ok(vec![(parens.start..parens.start, format!("{name}: {value}"))]);
        };
        let sep = self.indent(first.start).map_or(" ".into(), |i| format!("\n{i}"));
        Ok(vec![(first.start..first.start, format!("{name}: {value},{sep}"))])
    }

    fn set_widths(&self, new: Vec<String>) -> Res<Vec<Edit>> {
        let (form, old, _) = &self.widths;
        if *old == new {
            return Ok(vec![]);
        }
        let same = new.iter().all(|w| *w == new[0]);
        let text = match form {
            Form::Code => return Err(No::Code.into()),
            _ if same && new[0] == "auto" && *form != Form::List => new.len().to_string(),
            Form::Repeat if same => format!("({},) * {}", new[0], new.len()),
            _ => array(&new),
        };
        self.set(&self.widths, "columns", Some(text))
    }
    fn set_aligns(&self, new: Vec<String>, simplify: bool) -> Res<Vec<Edit>> {
        let (form, old, _) = &self.aligns;
        if *old == new || !simplify && matches!(form, Form::Missing | Form::One) {
            return Ok(vec![]);
        }
        if *form == Form::Code {
            return if simplify { Err(No::Code.into()) } else { Ok(vec![]) };
        }
        let same = new.iter().all(|w| *w == new[0]);
        self.set(&self.aligns, "align", Some(if same && simplify { new[0].clone() } else { array(&new) }))
    }
}

fn array(all: &[String]) -> String {
    format!("({}{})", all.join(", "), if all.len() == 1 { "," } else { "" })
}
/// Takes the comma out that isn't in a comment.
fn comma(text: &str, r: Range<usize>) -> Option<Edit> {
    let mut at = r.start;
    let mut rest = &text[r.clone()];
    loop {
        let skip = if rest.starts_with("//") {
            rest.find('\n').unwrap_or(rest.len())
        } else if rest.starts_with("/*") {
            rest.find("*/")? + 2
        } else if rest.starts_with(',') {
            return Some((at..at + 1, String::new()));
        } else {
            rest.chars().next()?.len_utf8()
        };
        at += skip;
        rest = &rest[skip..];
    }
}

/// The longest part of these that is in order: they stay where they are.
fn longest(all: &[Option<usize>]) -> HashSet<usize> {
    let mut ends: Vec<usize> = vec![];
    let mut back = vec![None; all.len()];
    for (i, v) in all.iter().enumerate() {
        let Some(v) = v else { continue };
        let at = ends.partition_point(|e| all[*e].is_some_and(|x| x < *v));
        back[i] = at.checked_sub(1).map(|b| ends[b]);
        if at == ends.len() { ends.push(i) } else { ends[at] = i }
    }
    std::iter::successors(ends.last().copied(), |i| back[*i]).filter_map(|i| all[i]).collect()
}

/// The text in a range after edits.
fn apply(text: &str, r: Range<usize>, mut edits: Vec<Edit>) -> Option<String> {
    edits.sort_by_key(|e| (e.0.start, e.0.end));
    let (mut out, mut at) = (String::new(), r.start);
    for (range, new) in edits {
        out.push_str(text.get(at..range.start)?);
        out.push_str(&new);
        at = range.end;
    }
    out.push_str(text.get(at..r.end)?);
    Some(out)
}

/// The call in the text of a table.
fn call_in(root: &SyntaxNode) -> Option<LinkedNode<'_>> {
    LinkedNode::new(root).children().find(|n| n.kind() == SyntaxKind::FuncCall)
}

/// `table(…)[a][b]` is `table(…, [a], [b])`, and the same for header and footer.
fn fold(text: &str, hints: &Hints) -> Res<String> {
    let root = parse_code(text);
    let call = call_in(&root).ok_or(No::Error)?;
    let grid = Grid::read(text, &call, hints)?;
    let mut edits = vec![];
    for list in &grid.lists {
        let blocks: Vec<_> = list.items.iter().filter(|i| i.block).collect();
        let (Some(first), Some(last)) = (blocks.first(), blocks.last()) else { continue };
        let texts: Vec<_> = blocks.iter().map(|b| &text[b.at.clone()]).collect();
        let at = first.at.start..last.at.end;
        match &list.parens {
            Some(p) => {
                let inner = &text[p.clone()];
                let end = list.args.last().map_or(p.end, |a| a.end);
                let sep = if inner.trim().is_empty() { "" } else { ", " };
                edits.push((end..end, format!("{sep}{}", texts.join(", "))));
                edits.push((at, String::new()));
            }
            None => edits.push((at, format!("({})", texts.join(", ")))),
        }
    }
    if edits.is_empty() {
        return Err(No::Other.into());
    }
    Ok(apply(text, 0..text.len(), edits).ok_or(No::Other)?)
}

/// Whether a text can be a cell: `Half` if not.
fn check(text: &str, code: bool) -> Res<()> {
    let whole = if code { text.to_string() } else { format!("[{text}]") };
    let root = parse_code(&whole);
    let (errors, _) = root.errors_and_warnings();
    let nodes: Vec<_> = root.children().filter(|n| !n.kind().is_trivia()).map(|n| n.kind()).collect();
    if errors.is_empty() && nodes.len() == 1 && (code || nodes[0] == SyntaxKind::ContentBlock) {
        return Ok(());
    }
    // which one is open; without the brackets around it, or they are to blame
    let alone = if code { root } else { typst::syntax::parse(text) };
    let (errors, _) = alone.errors_and_warnings();
    let mut open = None;
    walk(&LinkedNode::new(&alone), &mut |n| {
        if n.kind() == SyntaxKind::Error {
            let sign = n.get().leaf_text().to_string();
            if matches!(sign.as_str(), "[" | "(" | "{" | "$" | "*" | "_" | "\"") {
                open.get_or_insert(sign);
            }
        }
    });
    let message = errors.first().map_or(String::new(), |e| e.message.to_string());
    Err(Fail::Half(open, message))
}

/// As text, so that it can be joined with others.
fn as_text(text: &str, code: bool) -> String {
    if !code || text.starts_with('$') || text.parse::<f64>().is_ok() {
        return text.into();
    }
    let simple = parse_code(text).children().all(|n| matches!(n.kind(), SyntaxKind::Ident | SyntaxKind::FuncCall | SyntaxKind::FieldAccess | SyntaxKind::Str));
    if simple { format!("#{text}") } else { format!("#({text})") }
}

impl Shape {
    fn fill_row(&mut self, y: usize) {
        let taken: Vec<_> = self.cells.iter().filter(|c| c.y <= y && y < c.y + c.rows).flat_map(|c| c.x..c.x + c.cols).collect();
        let free = (0..self.cols).filter(|x| !taken.contains(x));
        self.cells.extend(free.map(|x| Want { old: None, text: None, x, y, cols: 1, rows: 1 }).collect::<Vec<_>>());
    }
    fn fill_column(&mut self, x: usize) {
        let taken: Vec<_> = self.cells.iter().filter(|c| c.x <= x && x < c.x + c.cols).flat_map(|c| c.y..c.y + c.rows).collect();
        let free = (0..self.rows.len()).filter(|y| !taken.contains(y));
        self.cells.extend(free.map(|y| Want { old: None, text: None, x, y, cols: 1, rows: 1 }).collect::<Vec<_>>());
    }
}
/// Adds one at `at` to a cell from `start` with `len`.
fn grow(start: &mut usize, len: &mut usize, at: usize) {
    if *start >= at {
        *start += 1;
    } else if *start + *len > at {
        *len += 1;
    }
}
/// Where a row (or column) is after another was moved.
fn moved(i: usize, at: usize, to: usize) -> usize {
    match i {
        _ if i == at => to,
        _ if at < i && i <= to => i - 1,
        _ if to <= i && i < at => i + 1,
        _ => i,
    }
}
fn move_span(start: &mut usize, len: usize, at: usize, to: usize) -> Res<()> {
    let mut all: Vec<_> = (*start..*start + len).map(|i| moved(i, at, to)).collect();
    all.sort();
    *start = all[0];
    if all[len - 1] - all[0] == len - 1 { Ok(()) } else { Err(No::Merged.into()) }
}

/// One change of the text of a table.
fn step(text: &str, hints: &Hints, op: &TableOp) -> Res<String> {
    match once(text, hints, op) {
        Err(Fail::Fold) => once(&fold(text, hints)?, hints, op),
        // The only row of a header or footer that has lines or comments too: they stay.
        Err(Fail::No(No::Other)) => match op {
            TableOp::RemoveRow { at } => once(&dissolved(text, hints, *at)?, hints, op),
            _ => Err(No::Other.into()),
        },
        done => done,
    }
}
/// Without the header or footer that has only this row.
fn dissolved(text: &str, hints: &Hints, row: usize) -> Res<String> {
    let root = parse_code(text);
    let call = call_in(&root).ok_or(No::Error)?;
    let grid = Grid::read(text, &call, hints)?;
    let group = *grid.rows.get(row).ok_or(No::Other)?;
    if group == 0 || grid.rows.iter().filter(|r| **r == group).count() > 1 {
        return Err(No::Other.into());
    }
    dissolve(&grid, group)
}
fn once(text: &str, hints: &Hints, op: &TableOp) -> Res<String> {
    let root = parse_code(text);
    let call = call_in(&root).ok_or(No::Error)?;
    let grid = Grid::read(text, &call, hints)?;
    let mut new = grid.shape();
    let mut above = false;
    let mut edits = vec![];
    let changes_shape = !matches!(op, TableOp::Write { .. } | TableOp::Align { .. } | TableOp::Width { .. });
    if changes_shape {
        if grid.placed {
            return Err(No::Placed.into());
        }
        let gaps = grid.gaps();
        if !gaps.is_empty() {
            let cells = gaps.into_iter().map(|(x, y)| (x, y, String::new())).collect();
            return step(&step(text, hints, &TableOp::Write { cells })?, hints, op);
        }
    }
    let (rows, cols) = (grid.rows.len(), grid.cols);
    let in_columns = |at: usize| if at < cols { Ok(()) } else { Err(No::Other) };
    let in_rows = |at: usize| if at < rows { Ok(()) } else { Err(No::Other) };
    let columns = matches!(op, TableOp::AddColumn { .. } | TableOp::RemoveColumn { .. } | TableOp::MoveColumn { .. });
    if columns && grid.widths.0 == Form::Code {
        return Err(No::Code.into());
    }
    let mut widths = grid.widths.1.clone();
    let mut aligns = grid.aligns.1.clone();
    match op {
        TableOp::Write { cells } => {
            for (x, y, written) in cells {
                let cell = new.cells.iter().position(|c| (c.x..c.x + c.cols).contains(x) && (c.y..c.y + c.rows).contains(y));
                match cell {
                    Some(i) => {
                        let old = &grid.cells[new.cells[i].old.ok_or(No::Other)?];
                        let written = written.trim_matches('\n');
                        let code = old.code && !written.trim().is_empty();
                        // (Typst takes no numbers: they were meant as text; and a formula can become text)
                        let formula = grid.text[old.body.clone()].starts_with('$');
                        let code = code && !old.number && (!formula || check(written, true).is_ok() && written.starts_with('$'));
                        check(written, code)?;
                        if written != &grid.text[old.body.clone()] || code != old.code {
                            new.cells[i].text = Some((written.into(), code));
                        }
                    }
                    None => {
                        in_columns(*x)?;
                        in_rows(*y)?;
                        if grid.placed {
                            return Err(No::Placed.into());
                        }
                        check(written, false)?;
                        // all the row has before it
                        let missing: Vec<_> = grid.gaps().into_iter().filter(|g| g.1 == *y && g.0 <= *x).collect();
                        for (gx, gy) in missing {
                            if !new.cells.iter().any(|c| (c.x, c.y) == (gx, gy)) {
                                new.cells.push(Want { old: None, text: None, x: gx, y: gy, cols: 1, rows: 1 });
                            }
                        }
                        let own = new.cells.iter_mut().find(|c| (c.x, c.y) == (*x, *y)).ok_or(No::Other)?;
                        own.text = Some((written.clone(), false));
                    }
                }
            }
        }
        TableOp::AddRow { at, after } => {
            let y = if rows == 0 { 0 } else { *at + usize::from(*after) };
            let list = if rows == 0 {
                0
            } else {
                in_rows(*at)?;
                let own = grid.rows[*at];
                let head = grid.lists[own].header;
                let edge = if *after { grid.rows.get(at + 1) != Some(&own) && head } else { (*at == 0 || grid.rows[at - 1] != own) && !head };
                if own > 0 && edge { 0 } else { own }
            };
            above = !after;
            new.cells.iter_mut().for_each(|c| grow(&mut c.y, &mut c.rows, y));
            new.rows.insert(y, list);
            new.fill_row(y);
        }
        TableOp::AddColumn { at, after } => {
            in_columns(*at)?;
            let x = *at + usize::from(*after);
            new.cells.iter_mut().for_each(|c| grow(&mut c.x, &mut c.cols, x));
            new.cols += 1;
            new.fill_column(x);
            widths.insert(x, widths[*at..].first().cloned().unwrap_or_default());
            aligns.insert(x, aligns[*at].clone());
        }
        TableOp::RemoveRow { at } => {
            in_rows(*at)?;
            if rows == 1 {
                return Err(No::Last.into());
            }
            new.cells.retain(|c| c.y != *at || c.rows > 1);
            for c in &mut new.cells {
                if c.y > *at {
                    c.y -= 1;
                } else if c.y + c.rows > *at {
                    c.rows -= 1;
                }
            }
            new.rows.remove(*at);
        }
        TableOp::RemoveColumn { at } => {
            in_columns(*at)?;
            if cols == 1 {
                return Err(No::Last.into());
            }
            new.cells.retain(|c| c.x != *at || c.cols > 1);
            for c in &mut new.cells {
                if c.x > *at {
                    c.x -= 1;
                } else if c.x + c.cols > *at {
                    c.cols -= 1;
                }
            }
            new.cols -= 1;
            widths.remove(*at);
            aligns.remove(*at);
        }
        TableOp::MoveRow { at, to } => {
            in_rows(*at)?;
            in_rows(*to)?;
            for c in &mut new.cells {
                move_span(&mut c.y, c.rows, *at, *to)?;
            }
            above = to < at;
        }
        TableOp::MoveColumn { at, to } => {
            in_columns(*at)?;
            in_columns(*to)?;
            for c in &mut new.cells {
                move_span(&mut c.x, c.cols, *at, *to)?;
            }
            for list in [&mut widths, &mut aligns] {
                let own = list.remove(*at);
                list.insert(*to, own);
            }
        }
        TableOp::Merge { x, y, w, h } => {
            in_columns((x + w).wrapping_sub(1))?;
            in_rows((y + h).wrapping_sub(1))?;
            if grid.rows[*y..y + h].iter().any(|r| *r != grid.rows[*y]) {
                return Err(No::Header.into());
            }
            let apart = |c: &Want| c.x + c.cols <= *x || x + w <= c.x || c.y + c.rows <= *y || y + h <= c.y;
            let within = |c: &Want| c.x >= *x && c.x + c.cols <= x + w && c.y >= *y && c.y + c.rows <= y + h;
            if new.cells.iter().any(|c| !apart(c) && !within(c)) {
                return Err(No::Merged.into());
            }
            let (mut own, rest): (Vec<_>, Vec<_>) = new.cells.into_iter().partition(within);
            own.sort_by_key(|c| (c.y, c.x));
            let texts: Vec<_> = own.iter().map(|c| grid.content(c)).filter(|t| !t.0.is_empty()).collect();
            let mut one = own.into_iter().next().ok_or(No::Other)?;
            (one.cols, one.rows) = (*w, *h);
            let all = match &texts[..] {
                [] => (String::new(), false),
                [t] => t.clone(),
                all => (all.iter().map(|t| as_text(&t.0, t.1)).collect::<Vec<_>>().join(" "), false),
            };
            if all != grid.content(&one) {
                check(&all.0, all.1).map_err(|_| No::Other)?;
                one.text = Some(all);
            }
            new.cells = rest;
            new.cells.push(one);
        }
        TableOp::Split { x, y } => {
            let c = new.cells.iter_mut().find(|c| (c.x..c.x + c.cols).contains(x) && (c.y..c.y + c.rows).contains(y)).ok_or(No::Other)?;
            let (from, to) = (c.y, c.y + c.rows);
            (c.cols, c.rows) = (1, 1);
            (from..to).for_each(|y| new.fill_row(y));
        }
        TableOp::Header { on } => return header(&grid, *on),
        TableOp::Align { columns, to } => {
            if grid.aligns.0 == Form::Code {
                return Err(No::Code.into());
            }
            for c in columns {
                in_columns(*c)?;
                let vertical = aligns[*c].split('+').map(str::trim).find(|p| matches!(*p, "top" | "horizon" | "bottom"));
                aligns[*c] = vertical.map_or(to.clone(), |v| format!("{to} + {v}"));
            }
            edits.extend(grid.set_aligns(aligns.clone(), true)?);
        }
        TableOp::Width { column, to } => {
            in_columns(*column)?;
            check(to, true)?;
            widths[*column] = to.trim().into();
            edits.extend(grid.set_widths(widths.clone())?);
        }
        TableOp::Paste { x, y, rows: pasted } => {
            let wide = pasted.iter().map(Vec::len).max().unwrap_or(0);
            let mut now = text.to_string();
            for i in cols..x + wide {
                now = step(&now, hints, &TableOp::AddColumn { at: i - 1, after: true })?;
            }
            for i in rows..y + pasted.len() {
                now = step(&now, hints, &TableOp::AddRow { at: i.saturating_sub(1), after: true })?;
            }
            // (a merged cell takes what comes to its first place)
            let root = parse_code(&now);
            let call = call_in(&root).ok_or(No::Error)?;
            let grid = Grid::read(&now, &call, hints)?;
            let first: HashSet<_> = grid.cells.iter().map(|c| (c.x, c.y)).collect();
            let cells = pasted.iter().enumerate().flat_map(|(j, r)| r.iter().enumerate().map(move |(i, t)| (x + i, y + j, t.clone())));
            let cells = cells.filter(|(x, y, _)| first.contains(&(*x, *y))).collect();
            return step(&now, hints, &TableOp::Write { cells });
        }
    }
    if new.cols != cols || matches!(op, TableOp::MoveColumn { .. }) {
        edits.extend(grid.set_widths(widths)?);
        edits.extend(grid.set_aligns(aligns, false)?);
    }
    // (a merged cell half in the header)
    if new.cells.iter().any(|c| new.rows[c.y..c.y + c.rows].iter().any(|r| *r != new.rows[c.y])) {
        return Err(No::Header.into());
    }
    edits.extend(grid.emit(&new, above)?);
    let done = apply(text, 0..text.len(), edits).ok_or(No::Other)?;
    // read again: is it what was meant, and all else as it was?
    let hints = Hints { columns: hints.columns.map(|_| new.cols), calls: hints.calls.clone() };
    let root = parse_code(&done);
    let call = call_in(&root).filter(|c| c.range() == (0..done.len())).ok_or(No::Other)?;
    let now = Grid::read(&done, &call, &hints).map_err(|_| No::Other)?;
    let seen = |g: &Grid, cells: &[Want]| {
        let mut all: Vec<_> = cells.iter().map(|c| (c.y, c.x, c.rows, c.cols, g.content(c))).collect();
        all.sort();
        all.iter_mut().for_each(|c| c.4.0 = c.4.0.trim().into());
        all
    };
    let heads = |g: &Grid, rows: &[usize]| rows.iter().map(|r| (*r > 0, g.lists[*r].header)).collect::<Vec<_>>();
    let same = now.cols == new.cols
        && seen(&grid, &new.cells) == seen(&now, &now.shape().cells)
        && heads(&grid, &new.rows) == heads(&now, &now.rows)
        && rest(&grid, text) == rest(&now, &done);
    if same { Ok(done) } else { Err(No::Other.into()) }
}

/// What a change of cells must leave alone: lines, comments and the other arguments.
fn rest(grid: &Grid, text: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for list in &grid.lists {
        let named = list.named.iter().filter(|n| !matches!(n.0.as_str(), "columns" | "align"));
        out.extend(named.map(|n| format!("{}: {}", n.0, &text[n.1.clone()])));
        out.extend(list.items.iter().filter(|i| i.what == What::Line).map(|i| text[i.at.clone()].into()));
    }
    let root = parse_code(text);
    let cells: Vec<_> = grid.cells.iter().map(|c| c.at.clone()).collect();
    walk(&LinkedNode::new(&root), &mut |n| {
        // (those in a cell go with it)
        if comment(n) && !cells.iter().any(|c| c.start <= n.offset() && n.offset() < c.end) {
            out.push(full(n));
        }
    });
    out.sort();
    out
}

/// The first row becomes `table.header(…)`, or is taken out of it.
fn header(grid: &Grid, on: bool) -> Res<String> {
    let text = grid.text;
    let first = *grid.rows.first().ok_or(No::Other)?;
    if on == (first > 0) {
        return Ok(text.into());
    }
    if on {
        let mut rows = 1;
        while let Some(c) = grid.cells.iter().find(|c| c.y < rows && c.y + c.rows > rows) {
            rows = c.y + c.rows;
        }
        if grid.rows[..rows.min(grid.rows.len())].iter().any(|r| *r != 0) {
            return Err(No::Header.into());
        }
        let own: Vec<_> = grid.cells.iter().filter(|c| c.y < rows).collect();
        if own.iter().any(|c| c.block) {
            return Err(Fail::Fold);
        }
        let at = own.iter().map(|c| c.at.start).min().ok_or(No::Other)?..own.iter().map(|c| c.at.end).max().ok_or(No::Other)?;
        let named = grid.lists[0].args.iter().any(|a| a.start > at.start && a.end < at.end && !grid.lists[0].items.iter().any(|i| i.at == *a));
        if named {
            return Err(No::Other.into());
        }
        let inner = format!("{}.header({})", grid.name, &text[at.clone()]);
        return Ok(apply(text, 0..text.len(), vec![(at, inner)]).ok_or(No::Other)?);
    }
    if !grid.lists[first].header {
        return Err(No::Header.into());
    }
    dissolve(grid, first)
}
/// What is in a header or footer, without it.
fn dissolve(grid: &Grid, group: usize) -> Res<String> {
    let text = grid.text;
    let list = &grid.lists[group];
    let item = grid.lists[0].items.iter().find(|i| i.what == What::Group(group)).ok_or(No::Other)?;
    let (blocks, others): (Vec<_>, Vec<_>) = list.items.iter().partition(|i| i.block);
    let mut texts: Vec<String> = vec![];
    if let (Some(a), Some(b)) = (others.first(), others.last()) {
        let named = list.args.iter().any(|r| r.start > a.at.start && r.end < b.at.end && !list.items.iter().any(|i| i.at == *r));
        if named {
            return Err(No::Other.into());
        }
        texts.push(text[a.at.start..b.at.end].into());
    }
    texts.extend(blocks.iter().map(|b| text[b.at.clone()].into()));
    let done = apply(text, 0..text.len(), vec![(item.at.clone(), texts.join(", "))]).ok_or(No::Other)?;
    let comments = |t: &str| {
        let mut n = 0;
        walk(&LinkedNode::new(&parse_code(t)), &mut |c| n += usize::from(comment(c)));
        n
    };
    if comments(&done) == comments(text) { Ok(done) } else { Err(No::Other.into()) }
}

/// The cells in copied Typst: a whole table, or `[a], [b],` with each row on a line.
pub fn copied_cells(text: &str) -> Option<Vec<Vec<String>>> {
    let text = text.trim();
    let whole = parse_code(text.strip_prefix('#').unwrap_or(text));
    if let Some(call) = call_in(&whole).filter(|c| c.range() == (0..whole.len())) {
        let text = call.get().full_text();
        let grid = Grid::read(&text, &call, &Hints::default()).ok()?;
        if !matches!(grid.name.as_str(), "table" | "grid") {
            return None;
        }
        let mut rows = vec![vec![String::new(); grid.cols]; grid.rows.len()];
        for c in &grid.cells {
            rows[c.y][c.x] = as_text(&text[c.body.clone()], c.code);
        }
        return Some(rows).filter(|r| !r.is_empty());
    }
    let start = "f(\n";
    let list = format!("{start}{text}\n)");
    let root = parse_code(&list);
    if root.diagnosis().errors {
        return None;
    }
    let (_, args) = parts(&call_in(&root).filter(|c| c.range() == (0..list.len()))?)?;
    let mut rows: Vec<Vec<String>> = vec![vec![]];
    for n in args.children() {
        match n.kind() {
            SyntaxKind::ContentBlock => rows.last_mut()?.push(list[inside(&list, n.range())].into()),
            SyntaxKind::Space if full(&n).contains('\n') && !rows.last()?.is_empty() => rows.push(vec![]),
            SyntaxKind::LeftParen | SyntaxKind::RightParen | SyntaxKind::Comma => {}
            _ if trivia(&n) => {}
            _ => return None,
        }
    }
    rows.retain(|r| !r.is_empty());
    // (one alone is just a text)
    (rows.iter().map(Vec::len).sum::<usize>() > 1).then_some(rows)
}

impl Core {
    /// The table or grid around a place, its text and what is only known from the document.
    fn table_at(&self, path: &str, pos: usize) -> Option<(crate::File, Range<usize>, String, Hints)> {
        let id = crate::file_id(path).ok()?;
        let crate::File::Typst(source) = self.files.get(&id)? else { return None };
        let at = files::to_bytes(source.lines(), pos)?;
        let root = LinkedNode::new(source.root());
        let is = |n: &LinkedNode| {
            let name = n.children().next().map(|c| full(&c)).unwrap_or_default();
            n.kind() == SyntaxKind::FuncCall && matches!(name.strip_prefix("std.").unwrap_or(&name), "table" | "grid")
        };
        let around = |side| std::iter::successors(root.leaf_at(at, side), |n| n.parent().cloned()).find(is);
        let call = match (around(Side::Before), around(Side::After)) {
            (Some(a), Some(b)) => if a.range().len() <= b.range().len() { a } else { b },
            (a, b) => a.or(b)?,
        };
        let mut hints = Hints::default();
        if let Some((_, args)) = parts(&call) {
            self.hint(&args, &mut hints, &full(&call.children().next()?));
            let lists = args.children().filter(|c| c.kind() == SyntaxKind::Named).filter_map(|n| pair(&n));
            match lists.into_iter().find(|p| p.0 == "columns") {
                Some((_, value)) if entries(Some(&value)).0 == Form::Code => {
                    hints.columns = analyze_expr(self, &value).into_iter().next().and_then(|(v, _)| match v {
                        Value::Int(n) => usize::try_from(n).ok(),
                        Value::Array(a) => Some(a.len().max(1)),
                        Value::Auto | Value::Length(_) | Value::Relative(_) | Value::Ratio(_) | Value::Fraction(_) => Some(1),
                        _ => None,
                    });
                }
                _ => {}
            }
        }
        let text = source.text()[call.range()].to_string();
        Some((crate::File::Typst(source.clone()), call.range(), text, hints))
    }

    /// What functions of the document or a package put into the table. One call of each is enough.
    fn hint(&self, args: &LinkedNode, hints: &mut Hints, name: &str) {
        let mut own = None;
        for n in args.children().filter(|n| matches!(n.kind(), SyntaxKind::FuncCall | SyntaxKind::Ident)) {
            let callee = n.children().next().map_or_else(|| full(&n), |c| full(&c));
            if matches!(callee.strip_prefix(name), Some(".header" | ".footer")) {
                if let Some((_, args)) = parts(&n) {
                    self.hint(&args, hints, name);
                }
            }
            let known = callee.starts_with(&format!("{name}.")) || hints.calls.contains_key(&callee) || hints.calls.len() > 8;
            if known {
                continue;
            }
            // Typst's own functions make none of these
            if self.library.global.scope().get(&callee).is_some() {
                let mut root = args.clone();
                while let Some(up) = root.parent() {
                    root = up.clone();
                }
                if !own.get_or_insert_with(|| self.bound_in(&root)).contains(&callee) {
                    continue;
                }
            }
            let kind = analyze_expr(self, &n).into_iter().next().map_or(Kind::Cell, |(v, _)| match v {
                Value::Content(c) if c.is::<TableHLine>() || c.is::<TableVLine>() || c.is::<GridHLine>() || c.is::<GridVLine>() => Kind::Line,
                Value::Content(c) if c.is::<TableHeader>() || c.is::<TableFooter>() || c.is::<GridHeader>() || c.is::<GridFooter>() => Kind::Group,
                Value::Content(c) if c.is::<TableCell>() || c.is::<GridCell>() => {
                    let one = |key| c.get_by_name(key).ok().is_none_or(|v| matches!(v, Value::Int(1)));
                    let free = |key| c.get_by_name(key).ok().is_none_or(|v| v == Value::Auto);
                    if one("colspan") && one("rowspan") && free("x") && free("y") { Kind::Cell } else { Kind::Group }
                }
                _ => Kind::Cell,
            });
            hints.calls.insert(callee, kind);
        }
    }

    /// The innermost table around a place. None: there is none.
    pub fn table(&self, path: &str, pos: usize) -> Option<Looked> {
        let (file, range, text, hints) = self.table_at(path, pos)?;
        let lines = file.lines()?;
        let root = parse_code(&text);
        let grid = match call_in(&root).ok_or(No::Error).and_then(|c| Grid::read(&text, &c, &hints)) {
            Ok(grid) => grid,
            Err(no) => return Some(Looked::No(no)),
        };
        let place = |at: usize| lines.byte_to_utf16(range.start + at);
        let mut cells = vec![];
        for c in &grid.cells {
            let at = Some((place(c.body.start)?, place(c.body.end)?));
            cells.push(Cell { x: c.x, y: c.y, colspan: c.cols, rowspan: c.rows, text: text[c.body.clone()].into(), code: c.code, at });
        }
        let none = |(x, y)| Cell { x, y, colspan: 1, rowspan: 1, text: String::new(), code: false, at: None };
        cells.extend(grid.gaps().into_iter().map(none));
        cells.sort_by_key(|c| (c.y, c.x));
        let code = |form: &Form| (*form == Form::Code).then_some(No::Code);
        Some(Looked::Table(Table {
            from: place(0)?,
            to: place(text.len())?,
            columns: (0..grid.cols)
                .map(|x| Column { width: grid.widths.1.get(x).cloned(), align: horizontal(&grid.aligns.1[x]) })
                .collect(),
            rows: grid.rows.len(),
            header: grid.rows.iter().take_while(|r| grid.lists[**r].header && **r > 0).count(),
            cells,
            shape: grid.placed.then_some(No::Placed),
            widths: code(&grid.widths.0),
            aligns: code(&grid.aligns.0),
        }))
    }

    /// Changes the innermost table around a place.
    pub fn table_edit(&self, path: &str, pos: usize, op: &TableOp) -> Option<Edited> {
        let (file, range, text, hints) = self.table_at(path, pos)?;
        let lines = file.lines()?;
        Some(match step(&text, &hints, op) {
            Ok(now) => Edited::Change(Change {
                path: path.into(),
                from: lines.byte_to_utf16(range.start)?,
                to: lines.byte_to_utf16(range.end)?,
                text: now,
            }),
            Err(Fail::Half(open, message)) => Edited::Half { open, message },
            Err(Fail::No(no)) => Edited::No(no),
            Err(Fail::Fold) => Edited::No(No::Other),
        })
    }
}
