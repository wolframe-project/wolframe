mod common;
use common::core;
use wolframe_core::Formatted;

/// The file after formatting what is between the two `|` (without them: all of it).
fn tidy(text: &str) -> Result<String, String> {
    let parts: Vec<_> = text.split('|').collect();
    let (text, from, to) = match parts[..] {
        [a, b, c] => {
            let from = a.encode_utf16().count();
            ([a, b, c].concat(), from, from + b.encode_utf16().count())
        }
        _ => (text.to_string(), 0, 0),
    };
    let mut c = core(&[("/main.typ", &text)]);
    match c.format("/main.typ", from, to).unwrap() {
        Formatted::Same => Ok(text),
        Formatted::Change(d) => {
            c.edit("/main.typ", d.from, d.to, &d.text).unwrap();
            Ok(c.text("/main.typ").unwrap())
        }
        Formatted::Error(e) => {
            let all: Vec<_> = text.encode_utf16().collect();
            Err(format!("{} | {}", String::from_utf16(&all[e.from..e.to]).unwrap(), e.message))
        }
    }
}

const LONG: &str = r##"#import "a.typ":b,a
#let  f(x,y:2)={x+y
  y}
// 🙂 a comment
=   Heading
A line that was broken
by the writer stays so.   #f( 1,y:3 )
#table(columns:2,[a],[b],
[c],[d])
$ a&=b \
 cc&=d $
// @typstyle off
#let m=(1,0,
        0,1)
"##;

#[test]
fn a_whole_file() {
    let once = tidy(LONG).unwrap();
    assert!(once.contains("#import \"a.typ\": a, b\n"), "{once}");
    assert!(once.contains("#f(1, y: 3)"), "{once}");
    assert!(once.contains("was broken\nby the writer"), "{once}");
    assert!(once.contains("#let m=(1,0,\n        0,1)"), "{once}");
    assert_eq!(tidy(&once).unwrap(), once);
    let c = core(&[("/main.typ", &once)]);
    assert_eq!(c.format("/main.typ", 0, 0), Some(Formatted::Same));
}
#[test]
fn only_what_is_selected() {
    assert_eq!(tidy("🙂 #f( 1 )\n\n|#f( 2 )|\n\n#f( 3 )\n").unwrap(), "🙂 #f( 1 )\n\n#f(2)\n\n#f( 3 )\n");
    // (between two words: nothing)
    assert_eq!(tidy("a|  |b #f( 1 )\n").unwrap(), "a  b #f( 1 )\n");
}
#[test]
fn an_error_changes_nothing() {
    assert_eq!(tidy("🙂 a\n\n#f( 1\n").unwrap_err(), "( | unclosed delimiter");
    // … unless what is selected is one whole piece without it
    assert_eq!(tidy("#|f( 2 )|\n\n#f( 1\n").unwrap(), "#f(2)\n\n#f( 1\n");
    assert!(tidy("|#f( 2 )|\n\n#f( 1\n").is_err());
    assert!(tidy("#let = 2\n\n|#f( 1|\n").unwrap_err().starts_with("( |"));
}
#[test]
fn only_typst() {
    let c = core(&[("/refs.bib", "@a{b,}")]);
    assert_eq!(c.format("/refs.bib", 0, 0), None);
    assert_eq!(c.format("/no.typ", 0, 0), None);
}
#[test]
fn looks_the_same() {
    let text = r#"#set heading(numbering:"1.")
= One   two
Text  with   spaces, *bold* and _it_: $x_1/2 + sum_(i=0)^n   i$ and
#grid(columns:(1fr,2fr),gutter:4pt,[a
 b],[ c ],  grid.cell(colspan:2)[x])
- a
  - b
+ c
/ T: d
#{ let x=1;[ #x ]; [y] }
$ mat(1,2;3,4) a&=b\ c&=d $
```rs
fn  x( ) {}
```
#figure(table(columns:3,table.header[*A*][*B*][*C*],[1],[2],[3],table.hline(),..range(3).map(str)),caption:[C])<t>
See @t."#;
    let mut a = core(&[("/main.typ", text)]);
    let mut b = core(&[("/main.typ", &tidy(text).unwrap())]);
    assert!(a.compile().ok && b.compile().ok);
    assert_eq!(a.page_svg(0), b.page_svg(0));
}
