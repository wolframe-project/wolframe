mod common;
use common::core;
use wolframe_core::{Core, Edited, Looked, No, Table, TableOp, copied_cells};
use TableOp::*;

const LIB: &str = "#let strong-cell(x) = table.cell(fill: red)[#x]\n#let toprule = table.hline()\n#let line() = table.hline()\n#let wide(x) = table.cell(colspan: 2)[#x]";

/// The same one again and again: reading the fonts takes longer than all the rest.
fn open<T>(text: &str, f: impl FnOnce(&mut Core) -> T) -> T {
    thread_local!(static CORE: std::cell::RefCell<Core> = core(&[("/lib.typ", LIB)]).into());
    CORE.with_borrow_mut(|c| {
        c.set_file("/main.typ", text.as_bytes().to_vec()).unwrap();
        f(c)
    })
}
/// Where the first table is.
fn at(text: &str) -> usize {
    let byte = text.find("#table").or_else(|| text.find("#grid")).unwrap_or(0) + 1;
    text[..byte].encode_utf16().count()
}
fn look(text: &str) -> Looked {
    open(text, |c| c.table("/main.typ", at(text))).expect("a table")
}
fn read(text: &str) -> Table {
    match look(text) {
        Looked::Table(t) => t,
        Looked::No(no) => panic!("{no:?}: {text}"),
    }
}
fn edit(text: &str, op: TableOp) -> Edited {
    open(text, |c| c.table_edit("/main.typ", at(text), &op)).expect("a table")
}
/// The text after a change.
fn done(text: &str, op: TableOp) -> String {
    match edit(text, op) {
        Edited::Changes(all) => open(text, |c| {
            for d in all.iter().rev() {
                c.edit("/main.typ", d.from, d.to, &d.text).unwrap();
            }
            c.text("/main.typ").unwrap()
        }),
        other => panic!("{other:?}: {text}"),
    }
}
/// "x y colspan rowspan text", in the order of the grid.
fn shown(t: &Table) -> Vec<String> {
    let size = |c: &wolframe_core::Cell| match (c.colspan, c.rowspan) {
        (1, 1) => String::new(),
        (w, h) => format!(" {w}x{h}"),
    };
    t.cells.iter().map(|c| format!("{},{}{} {}", c.x, c.y, size(c), if c.at.is_none() { "-" } else { &c.text })).collect()
}
/// The same as Typst sees it: "x,y", with the size.
fn typst(text: &str) -> Vec<String> {
    let name = if text.contains("#table") { "table" } else { "grid" };
    let asked = format!(
        "#show {name}.cell: it => [x#metadata((it.x, it.y, it.colspan, it.rowspan))<seen>]\n{text}\n#context panic(query(<seen>).map(it => it.value).map(v => v.map(str).join(\" \")).join(\";\"))"
    );
    let found = open(&asked, |c| c.compile().diagnostics);
    let message = &found.first().expect("it panics").message;
    let list = message.strip_prefix("panicked with: ").unwrap_or_else(|| panic!("{message}\n{text}"));
    let mut all: Vec<Vec<usize>> = list.split(';').map(|c| c.split(' ').map(|n| n.parse().unwrap()).collect()).collect();
    all.sort_by_key(|c| (c[1], c[0]));
    all.dedup();
    all.iter().map(|c| format!("{} {} {}x{}", c[0], c[1], c[2], c[3])).collect()
}
fn ours(t: &Table) -> Vec<String> {
    t.cells.iter().map(|c| format!("{} {} {}x{}", c.x, c.y, c.colspan, c.rowspan)).collect()
}

const PLAIN: &str = "🙂\n#table(\n  columns: 2,\n  [a], [b],\n  [c], [d],\n)\nend";

#[test]
fn reads_every_cell() {
    let t = read(PLAIN);
    assert_eq!(shown(&t), ["0,0 a", "1,0 b", "0,1 c", "1,1 d"]);
    let all: Vec<_> = PLAIN.encode_utf16().collect();
    let (from, to) = t.cells[3].at.unwrap();
    assert_eq!(String::from_utf16(&all[from..to]).unwrap(), "d");
    assert_eq!((t.columns.len(), t.rows, t.header), (2, 2, 0));
    assert_eq!(t.columns[0].width.as_deref(), Some("auto"));
    assert_eq!(all[t.to - 1], u16::from(b')'));
}
#[test]
fn reads_header_spans_and_code() {
    let t = read("#table(\n  columns: (auto, 1fr, 2cm), align: (left, center + horizon, right),\n  table.header[*A*][B][ C ],\n  table.cell(colspan: 2)[x], 12,\n  table.hline(),\n  table.cell(rowspan: 2, fill: red)[y], [a\n  b], $x$,\n  [q],\n)");
    assert_eq!(shown(&t), ["0,0 *A*", "1,0 B", "2,0 C", "0,1 2x1 x", "2,1 12", "0,2 1x2 y", "1,2 a\n  b", "2,2 $x$", "1,3 q", "2,3 -"]);
    assert_eq!(t.header, 1);
    assert_eq!(t.columns.iter().map(|c| (c.width.clone().unwrap(), c.align.unwrap())).collect::<Vec<_>>(), [
        ("auto".into(), "left"), ("1fr".into(), "center"), ("2cm".into(), "right")
    ]);
    assert_eq!(t.cells.iter().map(|c| c.code).collect::<Vec<_>>(), [false, false, false, false, true, false, false, true, false, false]);
}
#[test]
fn places_cells_as_typst_does() {
    for text in [
        "#table(columns: 3, [a], table.cell(x: 2)[b], [c], [d], table.cell(x: 0, y: 3)[e], table.cell(y: 3)[f])",
        "#table(columns: 3, table.cell(rowspan: 2)[a], [b], [c], table.cell(colspan: 2)[d], table.cell(colspan: 3, rowspan: 2)[e], [f], [g], [h])",
        "#table(columns: 2, table.header([a], [b], [c], [d]), [e], table.footer[f][g])",
        "#table(columns: 2, table.header([a], [b]), [e], [f], [g], [h], table.footer[f][g])",
        "#table(columns: (1fr, auto) * 2)[a][b][c][d][e][f][g][h]",
        "#grid(columns: 2, [a], [b], grid.cell(colspan: 2)[c], [d], [e])",
        "#table([a], [b])",
    ] {
        let t = read(text);
        assert_eq!(ours(&t).into_iter().filter(|c| c != "-").collect::<Vec<_>>(), typst(text), "{text}");
    }
}
#[test]
fn the_innermost_one() {
    let text = "#table(columns: 1, [a #table(columns: 2, [b], [c])])\nno";
    let of = |pos| match open(text, |c| c.table("/main.typ", pos)) {
        Some(Looked::Table(t)) => t.columns.len(),
        _ => 0,
    };
    assert_eq!([of(2), of(19), of(text.find("[b]").unwrap()), of(text.len())], [1, 1, 2, 0]);
}
#[test]
fn what_cannot_be_read() {
    assert_eq!(look("#table(columns: 2, ..range(4).map(str))"), Looked::No(No::Code));
    assert_eq!(look("#let n = 2\n#table(columns: 2, table.cell(colspan: n)[a])"), Looked::No(No::Code));
    assert_eq!(look("#table(columns: 2, [a], [b"), Looked::No(No::Error));
    assert_eq!(look("#table(columns: 2, [a], table.cell(colspan: 2)[b])"), Looked::No(No::Error));
    assert_eq!(look("#import \"lib.typ\": *\n#table(columns: 2, wide[a])"), Looked::No(No::Code));
}
#[test]
fn what_code_makes() {
    // the number of columns, lines and cells of a function
    let text = "#import \"lib.typ\": *\n#let cols = (1fr, 2fr)\n#table(columns: cols, toprule, strong-cell[a], [b], line(), [c], upper[d])";
    let t = read(text);
    assert_eq!(shown(&t), ["0,0 strong-cell[a]", "1,0 b", "0,1 c", "1,1 upper[d]"]);
    assert_eq!((t.widths, t.shape), (Some(No::Code), None));
    assert_eq!(edit(text, AddColumn { at: 0, after: true }), Edited::No(No::Code));
    assert!(done(text, AddRow { at: 0, after: true }).contains("[b], [], [], line()"));
}

fn write(x: usize, y: usize, text: &str) -> TableOp {
    Write { cells: vec![(x, y, text.into())] }
}
#[test]
fn writes_a_cell() {
    assert_eq!(done(PLAIN, write(1, 0, "*new*")), PLAIN.replace("[b]", "[*new*]"));
    assert_eq!(done(PLAIN, write(0, 1, "")), PLAIN.replace("[c]", "[]"));
    assert_eq!(done("#table(columns: 1, [ a ])", write(0, 0, "b")), "#table(columns: 1, [ b ])");
    let cell = "#table(columns: 2, table.cell(colspan: 2, fill: red)[a])";
    assert_eq!(done(cell, write(1, 0, "b")), cell.replace("[a]", "[b]"));
    assert_eq!(done("#table(columns: 1, table.cell(fill: red, [a]))", write(0, 0, "b")), "#table(columns: 1, table.cell(fill: red, [b]))");
    // where nothing is yet
    assert_eq!(done("#table(columns: 3,\n  [a],\n)", write(2, 0, "c")), "#table(columns: 3,\n  [a], [], [c],\n)");
    // placed by hand is no problem here
    let placed = "#table(columns: 2, table.cell(x: 1)[a], [b])";
    assert_eq!(done(placed, write(1, 0, "c")), placed.replace("[a]", "[c]"));
}
#[test]
fn code_stays_code() {
    let text = "#table(columns: 2, $x$, 12, calc.pi, \"s\")";
    assert_eq!(done(text, write(0, 0, "$y$")), text.replace("$x$", "$y$"));
    assert_eq!(done(text, write(1, 0, "13.5")), text.replace("12", "[13.5]"));
    assert_eq!(done(text, write(1, 0, "1,300")), text.replace("12", "[1,300]"));
    assert_eq!(done(text, write(1, 0, "about 3")), text.replace("12", "[about 3]"));
    assert_eq!(done(text, write(0, 0, "about $y$")), text.replace("$x$", "[about $y$]"));
    assert!(matches!(edit(text, write(0, 0, "$y")), Edited::Half { .. }));
    assert_eq!(done(text, write(0, 1, "")), text.replace("calc.pi", "[]"));
    assert!(matches!(edit(text, write(0, 1, "calc.round(")), Edited::Half { open: Some(s), .. } if s == "("));
    assert!(matches!(edit(text, write(0, 1, "a, b")), Edited::Half { .. }));
}
#[test]
fn a_text_that_is_not_complete() {
    for (text, sign) in [("a #footnote[b", "["), ("a $x", "$"), ("*a", "*"), ("#f(a", "(")] {
        match edit(PLAIN, write(0, 0, text)) {
            Edited::Half { open, .. } => assert_eq!(open.as_deref(), Some(sign), "{text}"),
            other => panic!("{text}: {other:?}"),
        }
    }
    for text in ["a]", "a] , [b", "// a", "a ]["] {
        assert!(matches!(edit(PLAIN, write(0, 0, text)), Edited::Half { .. }), "{text}");
    }
}
#[test]
fn rows() {
    assert_eq!(done(PLAIN, AddRow { at: 0, after: true }), PLAIN.replace("[b],\n", "[b],\n  [], [],\n"));
    assert_eq!(done(PLAIN, AddRow { at: 0, after: false }), PLAIN.replace("  [a]", "  [], [],\n  [a]"));
    assert_eq!(done(PLAIN, AddRow { at: 1, after: true }), PLAIN.replace("[d],\n", "[d],\n  [], [],\n"));
    assert_eq!(done(PLAIN, RemoveRow { at: 0 }), PLAIN.replace("  [a], [b],\n", ""));
    assert_eq!(done(PLAIN, RemoveRow { at: 1 }), PLAIN.replace("  [c], [d],\n", ""));
    assert_eq!(done(PLAIN, MoveRow { at: 0, to: 1 }), PLAIN.replace("[a], [b],\n  [c], [d]", "[c], [d],\n  [a], [b]"));
    assert_eq!(done("#table(columns: 2, [a], [b], [c], [d])", AddRow { at: 1, after: true }), "#table(columns: 2, [a], [b], [c], [d], [], [])");
    assert_eq!(done("#table(columns: 2, [a], [b], [c], [d])", RemoveRow { at: 1 }), "#table(columns: 2, [a], [b])");
    assert_eq!(done("#table(columns: 2)", AddRow { at: 0, after: false }), "#table(columns: 2, [], [])");
    assert_eq!(done("#table(columns: 2)[a][b]", AddRow { at: 0, after: true }), "#table(columns: 2)[a][b][][]");
    assert_eq!(edit("#table(columns: 2, [a], [b])", RemoveRow { at: 0 }), Edited::No(No::Last));
}
#[test]
fn columns() {
    let text = "#table(\n  columns: (auto, 1fr),\n  align: (left, right),\n  table.header[A][B],\n  [c], [d],\n)";
    assert_eq!(
        done(text, AddColumn { at: 1, after: true }),
        "#table(\n  columns: (auto, 1fr, 1fr),\n  align: (left, right, right),\n  table.header[A][B][],\n  [c], [d], [],\n)"
    );
    assert_eq!(
        done(text, AddColumn { at: 0, after: false }),
        "#table(\n  columns: (auto, auto, 1fr),\n  align: (left, left, right),\n  table.header[][A][B],\n  [], [c], [d],\n)"
    );
    assert_eq!(
        done(text, RemoveColumn { at: 1 }),
        "#table(\n  columns: (auto,),\n  align: (left,),\n  table.header[A],\n  [c],\n)"
    );
    assert_eq!(
        done(text, MoveColumn { at: 0, to: 1 }),
        "#table(\n  columns: (1fr, auto),\n  align: (right, left),\n  table.header[B][A],\n  [d], [c],\n)"
    );
    assert_eq!(done(PLAIN, AddColumn { at: 1, after: true }), PLAIN.replace("2,", "3,").replace("[b]", "[b], []").replace("[d]", "[d], []"));
    assert_eq!(done("#table(columns: (1fr,) * 2, [a], [b])", AddColumn { at: 1, after: true }), "#table(columns: (1fr,) * 3, [a], [b], [])");
    assert_eq!(done("#table([a], [b])", AddColumn { at: 0, after: true }), "#table(columns: 2, [a], [], [b], [])");
    assert_eq!(done("#table[a][b]", AddColumn { at: 0, after: true }), "#table(columns: 2, [a], [], [b], [])");
    // moved in the grid only
    assert_eq!(done("#table(columns: 2, align: center, [a], [b])", MoveColumn { at: 0, to: 1 }), "#table(columns: 2, align: center, [b], [a])");
}
#[test]
fn comments_lines_and_other_arguments_stay() {
    let text = "#table(\n  columns: 2, // two\n  stroke: none,\n  table.hline(),\n  [a], [b], // first\n  // between\n  table.hline(),\n  [c], /* , */ [d], // second\n  [e], [f] // last\n)";
    for op in [
        AddRow { at: 0, after: true }, AddRow { at: 1, after: false }, AddRow { at: 2, after: true }, AddColumn { at: 0, after: true },
        AddColumn { at: 1, after: true }, RemoveRow { at: 0 }, RemoveRow { at: 1 }, RemoveRow { at: 2 }, RemoveColumn { at: 0 }, RemoveColumn { at: 1 },
        MoveRow { at: 0, to: 2 }, MoveRow { at: 2, to: 0 }, MoveColumn { at: 0, to: 1 }, Merge { x: 0, y: 1, w: 2, h: 2 }, Header { on: true },
    ] {
        let now = done(text, op.clone());
        for part in ["// two", "// first", "// between", "/* , */", "// second", "// last", "stroke: none"] {
            assert_eq!(now.matches(part).count(), 1, "{op:?} {part}\n{now}");
        }
        assert_eq!(now.matches("table.hline(").count(), 2, "{op:?}\n{now}");
        assert_eq!(ours(&read(&now)), typst(&now), "{now}");
    }
    assert_eq!(done(text, RemoveRow { at: 0 }), text.replace("[a], [b], // first", "// first"));
}
#[test]
fn merges_and_splits() {
    assert_eq!(done(PLAIN, Merge { x: 0, y: 0, w: 2, h: 1 }), PLAIN.replace("[a], [b]", "table.cell(colspan: 2)[a b]"));
    assert_eq!(done(PLAIN, Merge { x: 1, y: 0, w: 1, h: 2 }), PLAIN.replace("[b]", "table.cell(rowspan: 2)[b d]").replace("[c], [d]", "[c]"));
    let both = done(PLAIN, Merge { x: 0, y: 0, w: 2, h: 2 });
    assert_eq!(shown(&read(&both)), ["0,0 2x2 a b c d"]);
    let split = done(&both, Split { x: 1, y: 1 });
    assert_eq!(split, PLAIN.replace("[a], [b],\n  [c], [d]", "[a b c d], [],\n  [], []"));
    // what else is said about the cell stays
    let text = "#table(columns: 2, table.cell(colspan: 2, fill: red)[a], [b], [c])";
    assert_eq!(done(text, Split { x: 0, y: 0 }), "#table(columns: 2, table.cell(fill: red)[a], [], [b], [c])");
    let text = "#table(columns: 2, table.cell(fill: red)[a], [], [b], [c])";
    assert_eq!(done(text, Merge { x: 0, y: 0, w: 2, h: 1 }), "#table(columns: 2, table.cell(colspan: 2, fill: red)[a], [b], [c])");
    // code and text together
    assert_eq!(done("#table(columns: 3, $x$, calc.pi, 1 + 2)", Merge { x: 0, y: 0, w: 3, h: 1 }), "#table(columns: 3, table.cell(colspan: 3)[$x$ #calc.pi #(1 + 2)])");
    assert_eq!(done("#table(columns: 2, $x$, [])", Merge { x: 0, y: 0, w: 2, h: 1 }), "#table(columns: 2, table.cell(colspan: 2, $x$))");
    assert_eq!(done("#table(columns: 2)[a][b]", Merge { x: 0, y: 0, w: 2, h: 1 }), "#table(columns: 2, table.cell(colspan: 2)[a b])");
    let head = "#table(columns: 2, table.header[a][b], [c], [d])";
    assert_eq!(done(head, Merge { x: 0, y: 0, w: 2, h: 1 }), "#table(columns: 2, table.header(table.cell(colspan: 2)[a b]), [c], [d])");
    assert_eq!(edit(head, Merge { x: 0, y: 0, w: 1, h: 2 }), Edited::No(No::Header));
    let part = "#table(columns: 3, table.cell(colspan: 2)[a], [b], [c], [d], [e])";
    assert_eq!(edit(part, Merge { x: 1, y: 0, w: 2, h: 1 }), Edited::No(No::Merged));
}
#[test]
fn rows_and_columns_through_merged_cells() {
    let text = "#table(\n  columns: 3,\n  table.cell(rowspan: 2)[a], [b], [c],\n  [d], [e],\n  [f], table.cell(colspan: 2)[g],\n)";
    assert_eq!(shown(&read(&done(text, AddRow { at: 0, after: true }))), ["0,0 1x3 a", "1,0 b", "2,0 c", "1,1 ", "2,1 ", "1,2 d", "2,2 e", "0,3 f", "1,3 2x1 g"]);
    assert_eq!(shown(&read(&done(text, RemoveRow { at: 0 }))), ["0,0 a", "1,0 d", "2,0 e", "0,1 f", "1,1 2x1 g"]);
    assert_eq!(shown(&read(&done(text, RemoveColumn { at: 1 }))), ["0,0 1x2 a", "1,0 c", "1,1 e", "0,2 f", "1,2 g"]);
    assert_eq!(shown(&read(&done(text, AddColumn { at: 1, after: true }))), ["0,0 1x2 a", "1,0 b", "2,0 ", "3,0 c", "1,1 d", "2,1 ", "3,1 e", "0,2 f", "1,2 3x1 g"]);
    assert_eq!(edit(text, MoveRow { at: 0, to: 2 }), Edited::No(No::Merged));
    assert_eq!(edit(text, MoveColumn { at: 0, to: 1 }), Edited::No(No::Merged));
    assert_eq!(shown(&read(&done(text, MoveColumn { at: 1, to: 2 })))[1..3], ["1,0 c", "2,0 b"]);
}
#[test]
fn header() {
    let on = done(PLAIN, Header { on: true });
    assert_eq!(on, PLAIN.replace("[a], [b]", "table.header([a], [b])"));
    assert_eq!(done(&on, Header { on: false }), PLAIN);
    assert_eq!(done(&on, Header { on: true }), on);
    let blocks = "#table(columns: 2, table.header(repeat: false)[a][b], [c], [d])";
    assert_eq!(done(blocks, Header { on: false }), "#table(columns: 2, [a], [b], [c], [d])");
    // a row below it isn't in it, one above is
    assert_eq!(shown(&read(&done(&on, AddRow { at: 0, after: true }))).len(), 6);
    assert_eq!(read(&done(&on, AddRow { at: 0, after: true })).header, 1);
    assert_eq!(read(&done(&on, AddRow { at: 0, after: false })).header, 2);
    // the row that comes first is the header then
    let moved = done(&on, MoveRow { at: 0, to: 1 });
    assert_eq!((read(&moved).header, shown(&read(&moved))), (1, vec!["0,0 c".into(), "1,0 d".into(), "0,1 a".into(), "1,1 b".into()]));
    assert_eq!(done(&on, RemoveRow { at: 0 }), PLAIN.replace("  [a], [b],\n", ""));
    // what else is in it stays
    let line = "#table(columns: 2, table.header([a], [b], table.hline()), [c], [d])";
    assert_eq!(done(line, RemoveRow { at: 0 }), "#table(columns: 2, table.hline(), [c], [d])");
    let foot = "#table(columns: 2, [c], [d], table.footer(table.hline(), [a], [b]))";
    assert_eq!(done(foot, RemoveRow { at: 1 }), "#table(columns: 2, [c], [d], table.hline())");
    let note = "#table(columns: 2, table.header([a], /* one */ [b]), [c], [d])";
    assert_eq!(done(note, RemoveRow { at: 0 }), "#table(columns: 2,  /* one */  [c], [d])");
    assert_eq!(read(&done("#table(columns: 2, table.header[a][b])", AddRow { at: 0, after: true })).rows, 2);
}
#[test]
fn alignment_and_widths() {
    let align = |text, columns: &[usize], to: &str| done(text, Align { columns: columns.into(), to: to.into() });
    let text = "#table(columns: 2, [a], [b])";
    assert_eq!(align(text, &[1], "right"), "#table(columns: 2, align: (auto, right), [a], [b])");
    assert_eq!(align(text, &[0, 1], "center"), "#table(columns: 2, align: center, [a], [b])");
    assert_eq!(align("#table(columns: 2, align: left + horizon, [a], [b])", &[1], "right"), "#table(columns: 2, align: (left + horizon, right + horizon), [a], [b])");
    assert_eq!(align(PLAIN, &[0], "left"), PLAIN.replace("2,", "2,\n  align: (left, auto),"));
    let made = "#table(columns: 2, align: (x, y) => left, [a], [b])";
    assert_eq!(edit(made, Align { columns: vec![0], to: "left".into() }), Edited::No(No::Code));
    assert_eq!(read(made).aligns, Some(No::Code));

    let width = |text, column, to: &str| done(text, Width { column, to: to.into() });
    assert_eq!(width(text, 1, "1fr"), "#table(columns: (auto, 1fr), [a], [b])");
    assert_eq!(width("#table(columns: (auto, 1fr), [a], [b])", 0, "3cm"), "#table(columns: (3cm, 1fr), [a], [b])");
    assert_eq!(width("#table([a], [b])", 0, "1fr"), "#table(columns: (1fr,), [a], [b])");
    assert!(matches!(edit(text, Width { column: 0, to: "1fr,".into() }), Edited::Half { .. }));
}
#[test]
fn pastes() {
    let rows = |t: &[&[&str]]| t.iter().map(|r| r.iter().map(|c| c.to_string()).collect()).collect::<Vec<Vec<String>>>();
    let now = done(PLAIN, Paste { x: 1, y: 1, rows: rows(&[&["1", "2"], &["3"]]) });
    assert_eq!(now, "🙂\n#table(\n  columns: 3,\n  [a], [b], [],\n  [c], [1], [2],\n  [], [3], [],\n)\nend");
    assert!(matches!(edit(PLAIN, Paste { x: 0, y: 0, rows: rows(&[&["]"]]) }), Edited::Half { .. }));
}
#[test]
fn copied_from_typst() {
    let of = |t: &str| copied_cells(t).map(|r| r.iter().map(|r| r.join("|")).collect::<Vec<_>>());
    assert_eq!(of("[a], [*b*],\n  [c],[d $x$],\n").unwrap(), ["a|*b*", "c|d $x$"]);
    assert_eq!(of("#table(columns: 2, table.header[a][b], table.cell(colspan: 2)[c], $x$)").unwrap(), ["a|b", "c|", "$x$|"]);
    for no in ["a, b", "[a]", "[a], b", "[a] and [b]", "", "f(x)", "[a], [b"] {
        assert_eq!(of(no), None, "{no}");
    }
}
#[test]
fn placed_by_hand() {
    assert_eq!(look("#table(columns: 2, table.header(table.cell(y: 3)[a], [b]), [c])"), Looked::No(No::Other));
    let text = "#table(columns: 2, table.cell(x: 1)[a], [b])";
    assert_eq!(read(text).shape, Some(No::Placed));
    assert_eq!(edit(text, AddRow { at: 0, after: true }), Edited::No(No::Placed));
}
#[test]
fn a_big_one_is_quick() {
    let rows = "  [abc], [def], [12.5], [x $a$], [e], [f], [g], [h], [i], [j],\n".repeat(100);
    let text = format!("#table(\n  columns: 10,\n{rows})");
    let c = core(&[("/main.typ", &text)]);
    let t = std::time::Instant::now();
    c.table("/main.typ", 1);
    let read = t.elapsed();
    for op in [write(3, 50, "new"), AddRow { at: 50, after: true }, RemoveColumn { at: 4 }, MoveRow { at: 90, to: 3 }] {
        assert!(matches!(c.table_edit("/main.typ", 1, &op), Some(Edited::Changes(_))));
    }
    println!("read {read:?}, four changes {:?}", t.elapsed() - read);
    assert!(t.elapsed().as_millis() < 1000, "{:?}", t.elapsed());
}

/// The same places as Typst's.
fn like_typst(text: &str) {
    assert_eq!(ours(&read(text)), typst(text), "{text}");
}
#[test]
fn what_functions_make() {
    like_typst("#let c = table.cell\n#table(columns: 2, c(fill: red)[a], [b], c(fill: blue)[c], [d])");
    like_typst("#import \"lib.typ\" as lib\n#table(columns: 2, lib.toprule, [a], [b], lib.line(), [c], [d])");
    let all: String = (0..12).map(|i| format!("#let l{i}() = [a]\n")).collect();
    let calls: String = (0..12).map(|i| format!("l{i}(), ")).collect();
    like_typst(&format!("{all}#let rule() = table.hline()\n#table(columns: 2, {calls}rule(), [x], [y])"));
    like_typst("#table(columns: 2, {table.hline()}, [a], [c], (table.hline()), [d], [e])");
    // every call of a function that makes cells is looked at, and what else there may be
    for text in [
        "#let c = table.cell\n#table(columns: 2, c(fill: red)[a], [b], c(colspan: 2)[d], [e], [f])",
        "#import table: cell\n#table(columns: 2, cell(fill: red)[a], [b], cell(colspan: 2)[d], [e], [f])",
        "#let c(n, b) = table.cell(colspan: n, b)\n#table(columns: 2, c(1)[a], [b], c(2)[d], [e])",
        "#let big = true\n#table(columns: 2, if big { table.cell(colspan: 2)[a] } else [b], [c], [d])",
        "#set table(columns: 3)\n#table([a], [b], [c])",
    ] {
        let path = |c: &mut Core| c.table("/main.typ", text.rfind("table(").unwrap() + 1);
        assert_eq!(open(text, path), Some(Looked::No(No::Code)), "{text}");
    }
    // nobody calls it, so nobody knows
    let unused = "#let f(c) = table(columns: 2, c[a], [b])";
    assert_eq!(core(&[("/main.typ", unused)]).table("/main.typ", 14), Some(Looked::No(No::Code)));
    read("#set table(stroke: none)\n#table([a], [b], [c])");
}
#[test]
fn an_error_changes_no_kind() {
    let text = "#let c(n) = table.cell(fill: red)[#n]\n#let r = table.hline()\n#table(columns: 2, c(1), [b], r, c(2), [d])";
    let mut c = core(&[("/main.typ", text)]);
    let pos = text.rfind("table(").unwrap() + 1;
    let see = |c: &Core| match c.table("/main.typ", pos) {
        Some(Looked::Table(t)) => shown(&t).join("; "),
        other => format!("{other:?}"),
    };
    let first = see(&c);
    assert_eq!(first, "0,0 c(1); 1,0 b; 0,1 c(2); 1,1 d");
    // an unknown name before the table, in the table, and a call just being written
    c.edit("/main.typ", text.len(), text.len(), "\n#nothing").unwrap();
    c.edit("/main.typ", 0, 0, "#nothing\n").unwrap();
    let moved = pos + 9;
    assert_eq!(match c.table("/main.typ", moved) { Some(Looked::Table(t)) => shown(&t).join("; "), o => format!("{o:?}") }, first);
    c.edit("/main.typ", 0, 9, "").unwrap();
    let b = text.find("[b]").unwrap() + 1;
    c.edit("/main.typ", b, b, "#emp").unwrap();
    assert_eq!(see(&c), first.replace(" b;", " #empb;"));
}
#[test]
fn lines_move_along() {
    let ends = |text: &str, op: TableOp, end: &str| {
        let now = done(text, op.clone());
        assert!(now.contains(end), "{op:?} {text}\n→ {now}");
        let e = open(&now, |c| c.compile().diagnostics);
        assert!(e.is_empty(), "{now}: {e:?}");
    };
    ends("#table(columns: 2, table.vline(x: 2), [a], [b])", RemoveColumn { at: 0 }, "table.vline(x: 1)");
    ends("#table(columns: 1, [a], [b], table.hline(y: 2))", RemoveRow { at: 0 }, "table.hline(y: 1)");
    let y = "#table(columns: 2, [a], [b], [c], [d], table.hline(y: 1, end: 1))";
    ends(y, AddRow { at: 0, after: false }, "(y: 2, end: 1)");
    ends(y, AddRow { at: 0, after: true }, "(y: 2, end: 1)");
    ends(y, AddRow { at: 1, after: false }, "(y: 1, end: 1)");
    ends(y, AddColumn { at: 0, after: false }, "(y: 1, end: 2)");
    ends(y, AddColumn { at: 1, after: false }, "(y: 1, end: 1)");
    ends(y, MoveRow { at: 0, to: 1 }, "(y: 1, end: 1)");
    assert_eq!(edit(y, RemoveColumn { at: 0 }), Edited::No(No::Other));
    // one that goes by the cell before it stays between the same rows
    ends("#table(columns: 1, [a], table.hline(), [b], [c])", MoveRow { at: 0, to: 2 }, "table.hline(y: 1), [b], [c], [a]");
    ends("#table(columns: 1, [a], table.hline(), [b], [c])", MoveRow { at: 1, to: 2 }, "[a], table.hline(), [c], [b]");
    let code = "#let n = 1\n#table(columns: 1, [a], [b], table.hline(y: n))";
    assert_eq!(edit(code, AddRow { at: 0, after: true }), Edited::No(No::Code));
    ends(code, write(0, 0, "x"), "table.hline(y: n)");
}
#[test]
fn only_what_differs() {
    let of = |text: &str, op: TableOp| match edit(text, op) {
        Edited::Changes(all) => all.into_iter().map(|c| {
            let was: Vec<_> = text.encode_utf16().collect();
            format!("{}→{}", String::from_utf16(&was[c.from..c.to]).unwrap(), c.text)
        }).collect::<Vec<_>>(),
        other => panic!("{other:?}"),
    };
    // a new row is put before the brackets of the next, never between them and their text
    let rows = "🙂#table(\n  columns: 1,\n  [a],\n  [b],\n)";
    assert_eq!(of(rows, AddRow { at: 1, after: false }), ["→[],\n  "]);
    assert_eq!(of(rows, RemoveRow { at: 0 }), ["[a],\n  →"]);
    assert_eq!(of(rows, write(0, 0, "a😀")), ["→😀"]);
    assert_eq!(of(rows, write(0, 0, "a")), Vec::<String>::new());
    assert_eq!(of("#table(columns: 2, [a], [b])", Header { on: true }), ["→table.header(", "→)"]);
    assert_eq!(of("#table(columns: 2, table.header([a], [b]), [c], [d])", Header { on: false }), ["table.header(→", ")→"]);
    assert_eq!(of("#table[a][b]", AddColumn { at: 0, after: true }), ["→(columns: 2, ", "→, [], ", "→, [])"]);
    assert_eq!(of("#table(columns: 2, [a], [b])", Merge { x: 0, y: 0, w: 2, h: 1 }), ["→table.cell(colspan: 2)", "→ b", ", [b]→"]);
}
#[test]
fn a_cell_that_ends_in_a_comment() {
    let text = "#table(columns: 1,\n  [a // note\n  ], [b])";
    assert_eq!(done(text, write(0, 0, "ab // note")), text.replace("[a ", "[ab "));
}
#[test]
fn only_widths() {
    let text = "#table(columns: 2, [a], [b])";
    for w in ["1fr", "3cm", "40%", "50% - 1em", "1.5fr"] {
        assert!(done(text, Width { column: 0, to: w.into() }).contains(w));
    }
    for w in ["foo", "3", "90deg", "1fr + 1cm", "", "[a]", "1cm // x"] {
        assert!(matches!(edit(text, Width { column: 0, to: w.into() }), Edited::Half { .. }), "{w}");
    }
}

/// Changes one after the other, in every order: always what Typst sees too, and nothing gets lost.
#[test]
fn any_changes() {
    // (more of them: `SEED=1 ROUNDS=4000`)
    let set = |name: &str, or: u64| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
    let mut seed = set("SEED", 7);
    let mut pick = move |n: usize| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as usize % n
    };
    let starts = [
        PLAIN,
        "#table(columns: 3, [a], [b], [c], [d])",
        "#table(columns: 3)[a][b][c][d]",
        "#table(\n  columns: (auto, 1fr, 2fr),\n  align: (left, right),\n  table.header[*A*][B][C],\n  table.cell(rowspan: 2)[a], $b$, // one\n  [c],\n  table.hline(stroke: red),\n  $12$, [e],\n  [f], table.cell(fill: red, colspan: 2, [g]),\n  table.footer([x], [y], [z]),\n)",
        "#table(\n  columns: 2,\n  [a],\n  [b],\n\n  [c],\n  [d], /* , */\n  table.vline(),\n)",
        "#grid(columns: (1fr,) * 4, gutter: 3pt, grid.cell(colspan: 4)[a], [b], [c], grid.cell(rowspan: 2, colspan: 2)[d], [e], [f])",
        "#table[a][b]",
        "#table(\n  columns: 3,\n  table.hline(),\n  table.header([A], [B], [C]),\n  table.hline(start: 1, end: 3),\n  [a], [b], [c],\n  table.hline(y: 3),\n  [d], [e], [f],\n  table.vline(x: 1, start: 1),\n  [g], [h], [i],\n  table.hline(),\n)",
    ];
    let (mut changed, mut refused) = (0, 0);
    for round in 0..set("ROUNDS", 160) as usize {
        let mut text = starts[round % starts.len()].to_string();
        for _ in 0..8 {
            let t = read(&text);
            let (w, h) = (t.columns.len(), t.rows);
            let (x, y) = (pick(w), pick(h));
            let op = match pick(12) {
                0 => write(x, y, ["", "new", "*x* $y$", "#text(red)[r]"][pick(4)]),
                1 | 2 => AddRow { at: y, after: pick(2) == 0 },
                3 | 4 => AddColumn { at: x, after: pick(2) == 0 },
                5 => RemoveRow { at: y },
                6 => RemoveColumn { at: x },
                7 => MoveRow { at: y, to: pick(h) },
                8 => MoveColumn { at: x, to: pick(w) },
                9 => Merge { x, y, w: 1 + pick(w - x), h: 1 + pick(h - y) },
                10 => Split { x, y },
                _ => Header { on: pick(2) == 0 },
            };
            let words = |t: &Table| t.cells.iter().filter(|c| !c.text.is_empty()).count();
            match edit(&text, op.clone()) {
                Edited::Changes(_) => {
                    let now = done(&text, op.clone());
                    let after = read(&now);
                    let mine: Vec<_> = after.cells.iter().filter(|c| c.at.is_some()).map(|c| format!("{} {} {}x{}", c.x, c.y, c.colspan, c.rowspan)).collect();
                    let theirs: Vec<_> = typst(&now);
                    // (Typst fills up the last row)
                    assert!(mine.iter().all(|c| theirs.contains(c)), "{op:?}\n{text}\n→ {now}\n{mine:?}\n{theirs:?}");
                    assert_eq!(theirs.len(), after.cells.len(), "{op:?}\n{text}\n→ {now}");
                    if !matches!(op, Write { .. } | RemoveRow { .. } | RemoveColumn { .. } | Merge { .. }) {
                        assert_eq!(words(&t), words(&after), "{op:?}\n{text}\n→ {now}");
                    }
                    changed += 1;
                    text = now;
                }
                // (a line that would have no columns left)
                Edited::No(No::Other) if text.contains("start: ") && matches!(op, RemoveRow { .. } | RemoveColumn { .. }) => refused += 1,
                Edited::No(No::Other) => panic!("{op:?}\n{text}"),
                Edited::No(_) => refused += 1,
                // text where a string or a call was
                Edited::Half { .. } if matches!(op, Write { .. }) && t.cells.iter().any(|c| c.code && c.at.is_some()) => refused += 1,
                half => panic!("{half:?} {op:?}\n{text}"),
            }
        }
    }
    println!("{changed} changes, {refused} refused");
    assert!(changed > refused);
}
