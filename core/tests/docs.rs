use wolframe_core::{Block, Core, Doc, Inline};

fn core(files: &[(&str, &str)]) -> Core {
    let mut core = Core::new(Box::new(|_| None));
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    for (path, text) in files {
        core.set_file(path, text.as_bytes().to_vec()).unwrap();
    }
    core.compile();
    core
}
/// `|` is the cursor.
fn at(text: &str, more: &[(&str, &str)]) -> (Core, usize) {
    let i = text.find('|').unwrap();
    let pos = text[..i].encode_utf16().count();
    let text = text.replacen('|', "", 1);
    let mut files = vec![("/main.typ", text.as_str())];
    files.extend(more);
    (core(&files), pos)
}
fn doc(text: &str, more: &[(&str, &str)]) -> Doc {
    let (c, pos) = at(text, more);
    c.hover("/main.typ", pos).unwrap().doc.unwrap()
}
fn plain(blocks: &[Block]) -> String {
    fn of(all: &[Inline]) -> String {
        all.iter()
            .map(|i| match i {
                Inline::Text { text } | Inline::Code { text } => text.clone(),
                Inline::Strong { inline } | Inline::Emph { inline } => of(inline),
                Inline::Link { inline, .. } => of(inline),
            })
            .collect()
    }
    let one = |b: &Block| match b {
        Block::Text { inline } | Block::Heading { inline } | Block::Item { inline, .. } => of(inline),
        Block::Code { text } => text.clone(),
    };
    blocks.iter().map(one).collect::<Vec<_>>().join("\n")
}

const LIB: &str = "\
/// A box for a *remark*, see @warning.
///
/// ```example
/// >>> #import \"lib.typ\": note
/// #note[Hi]
/// ```
/// -> content
#let note(
  /// What is in the box.
  /// -> content
  body,
  /// The bold line. Default `auto`.
  /// -> str | none
  title: \"Note\",
  ..more,
) = [#title #body]
#let warning(body) = note(body)
/// How much.
/// -> int
#let amount = 3
";

#[test]
fn typsts_own() {
    let d = doc("ü #ta|ble(columns: 2)[a][b]", &[]);
    assert_eq!(d.name, "table");
    assert_eq!(d.returns, ["content"]);
    assert_eq!(d.url.as_deref(), Some("https://typst.app/docs/reference/model/table/"));
    let params = d.params.unwrap();
    let columns = params.iter().find(|p| p.name == "columns").unwrap();
    assert!(columns.types.contains(&"int".to_string()) && columns.named);
    assert!(!plain(&columns.docs).is_empty());
    assert!(params.iter().any(|p| p.name == "children" && p.variadic));
    assert!(plain(&d.docs).len() > 200);
}

#[test]
fn where_typsts_own_are_documented() {
    let url = |t: &str| doc(t, &[]).url.unwrap();
    let docs = "https://typst.app/docs/reference";
    assert_eq!(url("#table.ce|ll[a]"), format!("{docs}/model/table/#definitions-cell"));
    assert_eq!(url("#calc.ab|s(-1)"), format!("{docs}/foundations/calc/#functions-abs"));
    assert_eq!(url("$ sq|rt(2) $"), format!("{docs}/math/roots/#functions-sqrt"));
}

#[test]
fn tidy_comments() {
    let d = doc("#import \"lib.typ\": note\n#no|te[x]", &[("/lib.typ", LIB)]);
    assert_eq!(d.name, "note");
    assert_eq!(d.returns, ["content"]);
    assert_eq!(plain(&d.docs), "A box for a remark, see warning.\n#note[Hi]");
    let p = d.params.unwrap();
    assert_eq!(p.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["body", "title", "more"]);
    assert!(p[0].required && !p[0].named);
    assert_eq!(plain(&p[0].docs), "What is in the box.");
    assert_eq!(p[1].types, ["str", "none"]);
    assert_eq!(p[1].default.as_deref(), Some("\"Note\""));
    assert!(p[2].variadic);
    let at = d.at.unwrap();
    assert_eq!(at.path, "/lib.typ");
    assert_eq!(&LIB[at.from..at.to], "note");
}

#[test]
fn references_lead_to_the_definition() {
    let d = doc("#import \"lib.typ\": *\n#no|te[x]", &[("/lib.typ", LIB)]);
    let Block::Text { inline } = &d.docs[0] else { panic!() };
    let to = inline.iter().find_map(|i| match i {
        Inline::Link { at, .. } => at.clone(),
        _ => None,
    });
    let to = to.unwrap();
    assert_eq!(&LIB[to.from..to.to], "warning");
}

#[test]
fn modules_variables_and_the_definition_itself() {
    let lib = [("/lib.typ", LIB)];
    assert_eq!(doc("#import \"lib.typ\"\n#lib.no|te[x]", &lib).name, "note");
    let v = doc("#import \"lib.typ\": amount\n#amo|unt", &lib);
    assert!(v.params.is_none());
    assert_eq!((plain(&v.docs).as_str(), v.returns[0].as_str()), ("How much.", "int"));
    let (c, pos) = at("#import \"lib.typ\": amount\n#amo|unt", &lib);
    assert_eq!(c.hover("/main.typ", pos).unwrap().text, "3");
    let own = LIB.replacen("#let note", "#let no|te", 1);
    assert_eq!(doc(&own, &[]).params.unwrap().len(), 3);
}

#[test]
fn the_syntax_before_0_4() {
    let text = "/// Sine.\n/// - x (int, float): The argument\n///   in radians.\n/// -> float\n#let si|n(x) = x";
    let d = doc(text, &[]);
    assert_eq!((plain(&d.docs).as_str(), d.returns[0].as_str()), ("Sine.", "float"));
    let p = &d.params.unwrap()[0];
    assert_eq!(p.types, ["int", "float"]);
    assert_eq!(plain(&p.docs), "The argument in radians.");
}

#[test]
fn one_argument() {
    let d = doc("#import \"lib.typ\": note\n#note(ti|tle: none)[x]", &[("/lib.typ", LIB)]);
    assert_eq!((d.name.as_str(), d.returns.len()), ("title", 2));
    assert!(plain(&d.docs).starts_with("The bold line."));
}

#[test]
fn a_comment_behind_something_is_about_that() {
    let d = doc("#let a = 1 // about a\n#let |f(x) = x", &[]);
    assert!(d.docs.is_empty());
    let d = doc("#let |f(\n  x, // the x\n  y, // the y\n  // the z\n  z,\n) = x", &[]);
    let p: Vec<_> = d.params.unwrap().iter().map(|p| plain(&p.docs)).collect();
    assert_eq!(p, ["", "", "the z"]);
}

#[test]
fn a_parameter_is_not_the_function() {
    let (c, pos) = at("/// Doc\n#let f(x) = [#x|]\n#f(1)", &[]);
    assert!(c.hover("/main.typ", pos).is_none_or(|h| h.doc.is_none_or(|d| d.name != "f")));
}

#[test]
fn only_web_addresses() {
    let d = doc(
        "/// #link(\"javascript:alert(1)\")[a] #link(\"https://a.b\")[b] <img src=x onerror=y>\n#let |f(x) = x",
        &[],
    );
    let Block::Text { inline } = &d.docs[0] else { panic!() };
    let urls: Vec<_> = inline
        .iter()
        .filter_map(|i| match i {
            Inline::Link { url, .. } => Some(url.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(urls, [None, Some("https://a.b".into())]);
}

#[test]
fn signature_while_typing() {
    let sig = |text: &str| {
        let (c, pos) = at(text, &[("/lib.typ", LIB)]);
        c.signature("/main.typ", pos).map(|s| {
            let p = s.doc.params.unwrap();
            (s.doc.name, s.active.map(|i| p[i].name.clone()).unwrap_or_default(), s.from)
        })
    };
    let is = |name: &str, active: &str, from| Some((name.to_string(), active.to_string(), from));
    let import = "#import \"lib.typ\": note\n";
    let n = import.len() + 1;
    assert_eq!(sig(&format!("{import}#note(|)")), is("note", "body", n));
    assert_eq!(sig(&format!("{import}#note([a], title: |)")), is("note", "title", n));
    assert_eq!(sig(&format!("{import}#note([a], |)")), is("note", "more", n));
    // not finished, and doesn't compile
    assert_eq!(sig(&format!("{import}#note([a], title: |")), is("note", "title", n));
    assert_eq!(sig("ü #table(columns: |)"), is("table", "columns", 3));
    assert_eq!(sig("#set text(size: 1|)"), is("text", "size", 5));
    assert_eq!(sig("$ frac(1, |) $").unwrap().1, "denom");
    // the inner one counts, and prose has none
    assert_eq!(sig("#table(columns: calc.abs(|))").unwrap().0, "abs");
    assert_eq!(sig("#table([some te|xt])"), None);
    assert_eq!(sig("#table(columns: 2)|"), None);
    assert_eq!(sig("text|"), None);
}

#[test]
fn modes() {
    let mode = |text: &str| {
        let (c, pos) = at(text, &[]);
        c.mode("/main.typ", pos)
    };
    assert_eq!(mode("|"), "markup");
    assert_eq!(mode("some te|xt"), "markup");
    assert_eq!(mode("$ a| $"), "math");
    assert_eq!(mode("#let x = |1"), "code");
    assert_eq!(mode("#table(|)"), "code");
    assert_eq!(mode("#table([a|])"), "markup");
    assert_eq!(mode("// a|"), "other");
    assert_eq!(mode("`a|b`"), "other");
    assert_eq!(mode("#\"a|b\""), "other");
    assert_eq!(mode("#f(1) |text"), "markup");
    // still waiting for a value
    assert_eq!(mode("#let x = |"), "code");
    assert_eq!(mode("#let x = |\n\ntext"), "code");
    assert_eq!(mode("#show table: |"), "code");
    assert_eq!(mode("#let x = 1|"), "code");
    assert_eq!(mode("#se|t text(red)"), "code");
    assert_eq!(mode("#let x = 1\n|"), "markup");
    // over, also at the end of the file
    for text in ["#f(1)|", "#f[a]|", "#x|", "#if a {}|", "#f(1)|\ntext", "#x| text"] {
        assert_eq!(mode(text), "markup", "{text}");
    }
    assert_eq!(mode("#f(1|"), "code");
    assert_eq!(mode("$ #x| $"), "math");
}

#[test]
fn headings_of_all_files() {
    let c = core(&[
        ("/main.typ", "ü\n= One *bold*\n#include \"b.typ\""),
        ("/b.typ", "== Two `x`\n="),
        ("/c.txt", "= no"),
    ]);
    let all: Vec<_> =
        c.outline().headings.into_iter().map(|h| (h.path, h.pos, h.level, h.text)).collect();
    assert_eq!(
        all,
        [("/main.typ".into(), 2, 1, "One bold".into()), ("/b.typ".into(), 0, 2, "Two x".into())]
    );
}

#[test]
fn completes_in_comments() {
    let list = |text: &str| {
        let (c, pos) = at(text, &[]);
        let (from, list) = c.complete("/main.typ", pos, false)?;
        Some((from, list.into_iter().map(|c| c.label).collect::<Vec<_>>()))
    };
    let (from, l) = list("/// Hi\n/// -> in|\n#let f(x) = x").unwrap();
    assert!(from == 14 && l.contains(&"int".into()) && l.contains(&"none".into()));
    let c = core(&[("/main.typ", "/// -> int | \n#let f(x) = x")]);
    assert!(c.complete("/main.typ", 13, false).unwrap().1.iter().any(|c| c.label == "str"));
    assert_eq!(list("/// see @|\n#let f(x) = x\n#let g = 1").unwrap().1, ["f", "g"]);
    assert_eq!(list("/// see @f.|\n#let f(x, y: 1) = x").unwrap().1, ["x", "y"]);
    assert_eq!(list("/// just te|xt\n#let f(x) = x"), None);
}

#[test]
fn writes_the_comment() {
    let (c, pos) = at("///|\n#let f(x, title: \"a\", ..r) = x", &[]);
    let (_, list) = c.complete("/main.typ", pos, false).unwrap();
    assert_eq!(list[0].detail.as_deref(), Some("3 parameters"));
    assert_eq!(list[0].over, Some((0, 30)));
    assert_eq!(
        list[0].apply.as_deref().unwrap(),
        "/// ${}\n/// -> ${content}\n#let f(\n  /// ${}\n  /// -> ${any}\n  x,\n  /// ${}\n  /// -> ${str}\n  title: \"a\",\n  /// ${}\n  /// -> ${arguments}\n  ..r,\n)"
    );
    // it has a comment already
    let (c, pos) = at("/// a\n///|\n#let f(x) = x", &[]);
    assert!(c.complete("/main.typ", pos, false).is_none());
}

#[test]
fn colours_in_comments() {
    let text = "/// See @g. -> int | str\n/// ```example\n/// #let a = 1\n/// ```\n#let f = 1";
    let c = core(&[("/main.typ", text)]);
    let all = c.highlight("/main.typ", 0, text.len());
    let has = |s: &str, class: &str| {
        all.iter().any(|h| &text[h.from..h.to] == s && h.class == class && h.to < text.len() - 11)
    };
    assert!(has("@g", "typ-ref") && has("int", "typ-key") && has("str", "typ-key"), "{all:?}");
    assert!(has("let", "typ-key") && has("1", "typ-num"));
    // from the middle of the example it is still one
    let part = c.highlight("/main.typ", text.find("#let a").unwrap(), text.find("#let a").unwrap() + 5);
    assert!(part.iter().any(|h| &text[h.from..h.to] == "let"));
}
