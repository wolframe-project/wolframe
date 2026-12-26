mod common;
use common::core;

/// "what is written = its colour" for every colour in a text.
fn colours(text: &str) -> Vec<String> {
    let files = [("/main.typ", text), ("/lib.typ", "#let red = 1\n#let brand = blue"), ("/other.typ", "")];
    let c = core(&files);
    let all: Vec<_> = text.encode_utf16().collect();
    let found = c.colours("/main.typ", 0, all.len());
    found.iter().map(|f| format!("{} = {}", String::from_utf16(&all[f.from..f.to]).unwrap(), f.hex)).collect()
}

#[test]
fn calls_with_plain_values() {
    assert_eq!(colours("🙂 #let a = rgb(\"#1e6fd9\")"), ["rgb(\"#1e6fd9\") = #1e6fd9"]);
    assert_eq!(colours("#rgb(\"1e6fd922\")"), ["rgb(\"1e6fd922\") = #1e6fd922"]);
    assert_eq!(colours("#rgb(30, 111, 217)"), ["rgb(30, 111, 217) = #1e6fd9"]);
    assert_eq!(colours("#luma(15%)"), ["luma(15%) = #262626"]);
    assert_eq!(colours("#oklch(100%, 0, 0deg, 50%)"), ["oklch(100%, 0, 0deg, 50%) = #ffffff80"]);
    assert_eq!(colours("#color.hsv(0deg, 100%, 100%)"), ["color.hsv(0deg, 100%, 100%) = #ff0000"]);
    assert_eq!(colours("#oklab(50%, -0.1, 0)").len(), 1);
    assert_eq!(colours("#cmyk(0%, 0%, 0%, 100%)").len(), 1);
}
#[test]
fn never_runs_code_or_shows_nonsense() {
    assert!(colours("#rgb(\"nope\")").is_empty());
    assert!(colours("#let x = 1\n#rgb(x, 2, 3)").is_empty());
    assert!(colours("#rgb(calc.max(1, 2), 2, 3)").is_empty());
    assert!(colours("#rgb(").is_empty());
    assert!(colours("rgb(1, 2, 3) red").is_empty());
}
#[test]
fn names() {
    assert_eq!(colours("#text(fill: red)[a]"), ["red = #ff4136"]);
    assert_eq!(colours("#gray.lighten(80%)"), ["gray = #aaaaaa"]);
    assert_eq!(colours("#text(stroke: 1pt + navy)[red]"), ["navy = #001f3f"]);
    // not a colour here
    assert!(colours("#(red: 1).red").is_empty());
    assert!(colours("#f(red: 1)").is_empty());
    assert!(colours("$ red $").is_empty());
}
#[test]
fn names_that_mean_something_else() {
    assert_eq!(colours("#let red = blue\n#red"), ["blue = #0074d9"]);
    assert!(colours("#let f(red) = red").is_empty());
    assert!(colours("#let f(red: 1) = red").is_empty());
    assert!(colours("#for red in (1, 2) { red }").is_empty());
    assert!(colours("#import \"lib.typ\": red\n#red").is_empty());
    assert!(colours("#import \"lib.typ\": brand as red\n#red").is_empty());
    assert!(colours("#import \"lib.typ\": *\n#red").is_empty());
    assert_eq!(colours("#import \"lib.typ\": *\n#navy").len(), 1);
    assert!(colours("#let rgb(x) = 1\n#rgb(\"#fff\")").is_empty());
}
#[test]
fn only_what_is_asked_for() {
    let text = "#red #red #red";
    let c = core(&[("/main.typ", text)]);
    assert_eq!(c.colours("/main.typ", 5, 9).len(), 1);
    assert!(c.colours("/no.typ", 0, 9).is_empty());
    let many = "#rgb(\"#1e6fd9\") ".repeat(1000);
    let c = core(&[("/main.typ", &many)]);
    let t = std::time::Instant::now();
    assert_eq!(c.colours("/main.typ", 0, many.len()).len(), 1000);
    assert!(t.elapsed().as_millis() < 300, "{:?}", t.elapsed());
}
#[test]
fn free_names() {
    let c = core(&[("/main.typ", "#let red = 1\n#import \"lib.typ\": *\n"), ("/lib.typ", "#let navy = 2")]);
    let names = c.colour_names("/main.typ");
    assert_eq!(names.len(), 16);
    assert!(!names.iter().any(|n| n == "red" || n == "navy"));
    assert_eq!(c.colour_names("/lib.typ").len(), 17);
}
