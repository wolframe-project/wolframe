mod common;
use common::core;
use wolframe_core::Core;

const FILES: &[(&str, &str)] = &[
    ("/chapter.typ", "#import \"main.typ\": x"),
    ("/parts/one.typ", ""),
    ("/lib.typ", "#let note = 1\n#let _own = 2\n#let _ = 3"),
    ("/images/plot.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"/>"),
    ("/refs.bib", "@book{smith2020, title={A}, author={B}, date={2020}}"),
];

fn with(files: &[(&str, &str)], path: &str, text: &str) -> Core {
    let mut c = core(FILES);
    for (path, text) in files {
        c.set_file(path, text.as_bytes().to_vec()).unwrap();
    }
    c.set_file(path, text.as_bytes().to_vec()).unwrap();
    c
}

/// What every fix offered in `path` makes of it (and "label: text" with `labels`).
fn all(files: &[(&str, &str)], path: &str, text: &str) -> Vec<(String, String)> {
    let mut c = with(files, path, text);
    let mut out = vec![];
    for d in c.compile().diagnostics {
        for fix in d.fixes {
            let mut now = with(files, path, text);
            let mut changes = fix.changes.clone();
            changes.sort_by_key(|c| std::cmp::Reverse(c.from));
            for c in changes {
                assert_eq!(c.path, path);
                now.edit(&c.path, c.from, c.to, &c.text).unwrap();
            }
            out.push((fix.label, now.text(path).unwrap()));
        }
    }
    out
}
fn fixed(text: &str) -> Vec<String> {
    all(&[], "/main.typ", text).into_iter().map(|f| f.1).collect()
}
fn labels(text: &str) -> Vec<String> {
    all(&[], "/main.typ", text).into_iter().map(|f| f.0).collect()
}

#[test]
fn a_name_that_is_nearly_there() {
    assert_eq!(fixed("🙂 #let kind = 1\n#knid"), ["🙂 #let kind = 1\n#kind"]);
    assert_eq!(fixed("#txt(size: 3pt)[a]"), ["#text(size: 3pt)[a]"]);
    assert_eq!(fixed("#text(sise: 3pt)[a]"), ["#text(size: 3pt)[a]"]);
    assert_eq!(fixed("#calc.sqr(2)"), ["#calc.sqrt(2)"]);
    assert_eq!(fixed("#import \"lib.typ\": nte"), ["#import \"lib.typ\": note"]);
    assert_eq!(fixed("$ arrow.r.dobule $"), ["$ arrow.r.double $"]);
    // nothing is near, or it is only known further down
    assert!(fixed("#qwertz").is_empty());
    assert!(fixed("#knid\n#let kind = 1").is_empty());
    assert_eq!(labels("#txt[a]"), ["Write `text`"]);
}
#[test]
fn a_name_from_another_file() {
    assert_eq!(
        all(&[], "/main.typ", "= A\n#note"),
        [("Import from lib.typ".into(), "#import \"lib.typ\": note\n= A\n#note".into())]
    );
    // below the imports that are there, or into one of them
    assert_eq!(fixed("// a\n#import \"/parts/one.typ\"\nb\n#note").last().unwrap(), "// a\n#import \"/parts/one.typ\"\n#import \"lib.typ\": note\nb\n#note");
    let lib = ("/lib.typ", "#let note = 1\n#let hint = 2");
    let of = |text| all(&[lib], "/main.typ", text).into_iter().map(|f| f.1).collect::<Vec<_>>();
    assert_eq!(of("#import \"lib.typ\": hint\n#note"), ["#import \"lib.typ\": hint, note\n#note"]);
    assert_eq!(of("#import \"lib.typ\": (hint,)\n#note"), ["#import \"lib.typ\": (hint, note,)\n#note"]);
    // seen from a folder
    let main = ("/main.typ", "#include \"parts/one.typ\"");
    assert_eq!(all(&[main], "/parts/one.typ", "#note")[0].1, "#import \"../lib.typ\": note\n#note");
    // it would import itself in a circle; what starts with _ is the file's own
    let main = ("/main.typ", "#let title = 1\n#include \"parts/one.typ\"");
    assert!(all(&[main], "/parts/one.typ", "#title").is_empty());
    assert!(fixed("#_own").is_empty());
}
#[test]
fn a_name_in_a_formula() {
    assert_eq!(labels("$ qwz $"), ["Write `\"qwz\"`, as text", "Write `q w z`, as letters"]);
    assert_eq!(fixed("$ qwz(x) $"), ["$ \"qwz\"(x) $", "$ q w z(x) $"]);
    assert_eq!(fixed("$ alhpa $")[0], "$ alpha $");
    assert_eq!(fixed("$ x none $"), ["$ x #none $"]);
    assert_eq!(fixed("$ x + here $"), ["$ x + #here $", "$ x + std.here $"]);
}
#[test]
fn minus() {
    let ab = "#let a = 1\n#let b = 1\n";
    assert_eq!(fixed(&format!("{ab}#{{ a-b }}")), [format!("{ab}#{{ a - b }}")]);
    assert_eq!(fixed(&format!("{ab}#a-1")), [format!("{ab}#(a - 1)")]);
    assert_eq!(fixed(&format!("{ab}#(2 * a-b)")), [format!("{ab}#(2 * a - b)")]);
    assert_eq!(fixed("#let my-name = 1\n#my-nam"), ["#let my-name = 1\n#my-name"]);
}
#[test]
fn units() {
    assert_eq!(fixed("#text(size: 12)[a]"), ["#text(size: 12pt)[a]"]);
    assert_eq!(fixed("#text(size: -1.5)[a]"), ["#text(size: -1.5pt)[a]"]);
    assert_eq!(fixed("#rect(width: 12)"), ["#rect(width: 12pt)"]);
    assert_eq!(fixed("#v(5px)"), ["#v(5pt)"]);
    // here it isn't a number that is written
    assert!(fixed("#let f(w) = rect(width: w)\n#f(12)").is_empty());
    assert_eq!(labels("#v(12)"), ["Write `12pt`"]);
}
#[test]
fn signs_of_other_languages() {
    assert_eq!(fixed("#(true && false)"), ["#(true and false)"]);
    assert_eq!(fixed("#(true||false)"), ["#(true or false)"]);
    assert_eq!(fixed("#(1 ~= 2)"), ["#(1 != 2)"]);
    assert_eq!(fixed("#if !true [a]"), ["#if not true [a]"]);
    assert_eq!(fixed("#{ let x = #calc.pi }"), ["#{ let x = calc.pi }"]);
    assert_eq!(fixed("#let f (x) = x"), ["#let f(x) = x"]);
    assert_eq!(fixed("#set text (size: 3pt)"), ["#set text(size: 3pt)"]);
}
#[test]
fn markdown() {
    // both ends at once, whichever is asked about
    assert_eq!(fixed("a **bold** b"), ["a *bold* b", "a *bold* b"]);
    assert_eq!(fixed("#text[__it__]"), ["#text[_it_]", "#text[_it_]"]);
    assert!(fixed("a ** b").is_empty());
    assert_eq!(fixed("a\n# Heading"), ["a\n= Heading"]);
    assert_eq!(fixed("## Heading two\n"), ["== Heading two\n"]);
    assert_eq!(fixed("Number # of"), ["Number \\# of"]);
    assert_eq!(labels("# Heading"), ["Write `=`, a heading"]);
}
#[test]
fn never_closed() {
    assert_eq!(fixed("a *b"), ["a \\*b"]);
    assert_eq!(fixed("a _b\n\nc"), ["a \\_b\n\nc"]);
    assert_eq!(fixed("5 $ each"), ["5 \\$ each"]);
    assert_eq!(fixed("a ]"), ["a \\]"]);
    assert!(fixed("#(1, 2").is_empty());
}
#[test]
fn what_does_not_exist() {
    assert_eq!(fixed("@inrto[a]\n#set heading(numbering: \"1\")\n= A <intro>")[0], "@intro[a]\n#set heading(numbering: \"1\")\n= A <intro>");
    assert_eq!(fixed("#link(<inrto>)[a]\n= A <intro>"), ["#link(<intro>)[a]\n= A <intro>"]);
    assert_eq!(fixed("@smth2020\n#bibliography(\"refs.bib\")"), ["@smith2020\n#bibliography(\"refs.bib\")"]);
    assert_eq!(fixed("#include \"chatper.typ\""), ["#include \"chapter.typ\""]);
    assert_eq!(fixed("#image(\"plot.svg\")"), ["#image(\"images/plot.svg\")"]);
    assert_eq!(fixed("#image(\"/image/plt.svg\")"), ["#image(\"/images/plot.svg\")"]);
    let main = ("/main.typ", "#include \"parts/one.typ\"");
    assert_eq!(all(&[main], "/parts/one.typ", "#image(\"images/plot.svg\")")[0].1, "#image(\"../images/plot.svg\")");
    assert_eq!(fixed("#set text(font: \"New Computer Modrn\")\na"), ["#set text(font: \"New Computer Modern\")\na"]);
    assert_eq!(
        fixed("#set text(font: (\"Libertinus Srif\", \"DejaVu Sans Mono\"))\na"),
        ["#set text(font: (\"Libertinus Serif\", \"DejaVu Sans Mono\"))\na"]
    );
}
#[test]
fn many_problems_stay_quick() {
    let text = "#knid ".repeat(3000);
    let mut c = with(&[], "/main.typ", &format!("#let kind = 1\n{}", text));
    let t = std::time::Instant::now();
    let found = c.compile().diagnostics;
    assert!(found.iter().filter(|d| !d.fixes.is_empty()).count() <= 50);
    assert!(t.elapsed().as_millis() < 1500, "{:?}", t.elapsed());
}
