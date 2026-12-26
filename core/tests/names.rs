use wolframe_core::{Core, Renamed};

/// Files by path; `|` is the cursor.
fn at(files: &[(&str, &str)]) -> (Core, String, usize) {
    let mut core = Core::new(Box::new(|_| None));
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    let mut cursor = None;
    for (path, text) in files {
        if let Some(i) = text.find('|') {
            cursor = Some((path.to_string(), text[..i].encode_utf16().count()));
        }
        core.set_file(path, text.replacen('|', "", 1).into_bytes()).unwrap();
    }
    let (path, pos) = cursor.unwrap_or_default();
    (core, path, pos)
}
/// The files afterwards.
fn renamed(files: &[(&str, &str)], new: &str) -> Vec<String> {
    let (mut core, path, pos) = at(files);
    let count = core.named(&path, pos).expect("can be renamed").places.len();
    let r = core.rename(&path, pos, new).unwrap();
    let Renamed::Changes(changes) = r else { panic!("{r:?}") };
    assert_eq!(changes.len(), count);
    for c in changes.iter().rev() {
        core.edit(&c.path, c.from, c.to, &c.text).unwrap();
    }
    files.iter().map(|(p, _)| core.text(p).unwrap()).collect()
}
fn refused(files: &[(&str, &str)], new: &str) -> Renamed {
    let (core, path, pos) = at(files);
    core.rename(&path, pos, new).unwrap()
}
fn one(text: &str, new: &str) -> String {
    renamed(&[("/main.typ", text)], new).remove(0)
}
fn nothing(text: &str) {
    let (core, path, pos) = at(&[("/main.typ", text)]);
    assert_eq!(core.named(&path, pos), None, "{text}");
}

#[test]
fn variables_and_functions() {
    assert_eq!(one("ü 🙂 #let |a = 1\n#a #(a + 1) $#a$", "b"), "ü 🙂 #let b = 1\n#b #(b + 1) $#b$");
}
#[test]
fn from_any_place() {
    for text in ["#let |note(x) = x\n#note[a]", "#let note(x) = x\n#no|te[a]", "#let note(x) = x\n#note|[a]"] {
        assert_eq!(one(text, "box-of"), "#let box-of(x) = x\n#box-of[a]");
    }
}
#[test]
fn only_what_is_the_same() {
    // another scope, a field, a key, text, a string
    let text = "#let |a = 1\n#{ let a = 2; a }\n#[#let a = 3; #a]\n#(a: a).a a \"a\" #a";
    assert_eq!(one(text, "b"), "#let b = 1\n#{ let a = 2; a }\n#[#let a = 3; #a]\n#(a: b).a a \"a\" #b");
    // the value of a new one is still the old one
    assert_eq!(one("#let |a = 1\n#let a = a + 1\n#a", "b"), "#let b = 1\n#let a = b + 1\n#a");
    // parameters and loops
    assert_eq!(one("#let a = 1\n#let f(|a) = a\n#a", "b"), "#let a = 1\n#let f(b) = b\n#a");
    assert_eq!(one("#let a = 1\n#for |a in (a,) { a }\n#a", "b"), "#let a = 1\n#for b in (a,) { b }\n#a");
    // a list item is no scope
    assert_eq!(one("- #let |a = 1\n#a", "b"), "- #let b = 1\n#b");
    // a default doesn't see the parameters
    assert_eq!(one("#let a = 1\n#let f(|a, b: a) = a", "c"), "#let a = 1\n#let f(c, b: a) = c");
}
#[test]
fn parameters() {
    let lib = "#let note(title: 1, |body-of: 2) = [#title #body-of]\n#let mine = note.with(body-of: 3)";
    let main = "#import \"lib.typ\": note as n, mine\n#n(body-of: 1) #mine(body-of: 2) #n.with(body-of: 2) #table(body-of: 1)\n#let other(body-of: 1) = 1\n#other(body-of: 2)";
    let r = renamed(&[("/lib.typ", lib), ("/main.typ", main)], "b");
    assert_eq!(r[0], "#let note(title: 1, b: 2) = [#title #b]\n#let mine = note.with(b: 3)");
    assert_eq!(r[1], "#import \"lib.typ\": note as n, mine\n#n(b: 1) #mine(b: 2) #n.with(b: 2) #table(body-of: 1)\n#let other(body-of: 1) = 1\n#other(body-of: 2)");
}
#[test]
fn across_files() {
    let files = [
        ("/lib/a.typ", "#let |note = 1\n/// see @note, not @notes\n#let x = note"),
        ("/lib/all.typ", "#import \"a.typ\": *"),
        ("/main.typ", "#import \"lib/all.typ\": note\n#import \"/lib/a.typ\"\n#note #a.note #include \"ch.typ\""),
        ("/ch.typ", "#import \"lib/a.typ\" as m: note as n\n#n #m.note\n#let note = 2\n#note"),
        ("/star.typ", "#import \"lib/a.typ\": *\n#note"),
        ("/none.typ", "#note"),
    ];
    let r = renamed(&files, "hint");
    assert_eq!(r[0], "#let hint = 1\n/// see @hint, not @notes\n#let x = hint");
    assert_eq!(r[2], "#import \"lib/all.typ\": hint\n#import \"/lib/a.typ\"\n#hint #a.hint #include \"ch.typ\"");
    assert_eq!(r[3], "#import \"lib/a.typ\" as m: hint as n\n#n #m.hint\n#let note = 2\n#note");
    assert_eq!(r[4], "#import \"lib/a.typ\": *\n#hint");
    assert_eq!(r[5], "#note");
    // only the alias
    let r = renamed(&[("/a.typ", "#let x = 1"), ("/main.typ", "#import \"a.typ\": x as y\n#|y")], "z");
    assert_eq!(r[1], "#import \"a.typ\": x as z\n#z");
}
#[test]
fn files_that_import_each_other() {
    let r = renamed(&[("/a.typ", "#import \"b.typ\": y\n#let |x = 1"), ("/b.typ", "#import \"a.typ\"\n#let y = 1")], "z");
    assert_eq!(r[0], "#import \"b.typ\": y\n#let z = 1");
}
#[test]
fn formulas() {
    assert_eq!(one("#let |kin = 1\n$kin + kin_1 kinx$", "pot"), "#let pot = 1\n$pot + pot_1 kinx$");
    assert_eq!(one("#let |kin = 1\n$kin + kin_1$", "e-kin"), "#let e-kin = 1\n$#e-kin + #e-kin;_1$");
    // the ";" of a matrix isn't the end of the name
    assert_eq!(one("#let |kin = 1\n$mat(kin; 2)$", "e-kin"), "#let e-kin = 1\n$mat(#e-kin;; 2)$");
    assert_eq!(refused(&[("/main.typ", "#let |f(x) = x\n$f$")], "f"), Renamed::Changes(vec![]));
    assert_eq!(refused(&[("/main.typ", "#let |norm2(x) = x\n$norm2(a)$")], "my-norm"), Renamed::Formula);
}
#[test]
fn taking_apart() {
    assert_eq!(one("#let (|a, b) = (1, 2)\n#a", "c"), "#let (c, b) = (1, 2)\n#c");
    assert_eq!(one("#let d = (a: 1)\n#let (|a,) = d\n#a", "c"), "#let d = (a: 1)\n#let (a: c,) = d\n#c");
    assert_eq!(one("#let (a: |x) = (a: 1)\n#x", "c"), "#let (a: c) = (a: 1)\n#c");
    assert_eq!(one("#let (a, ..|x) = (1, 2)\n#x", "c"), "#let (a, ..c) = (1, 2)\n#c");
}
#[test]
fn taking_dictionaries_apart() {
    let data = "#let data = ((name: [A], age: 1),)\n";
    let with = |t: &str| one(&format!("{data}{t}"), "who").replacen(data, "", 1);
    assert_eq!(with("#for (|name, age) in data { name }"), "#for (name: who, age) in data { who }");
    assert_eq!(with("#data.map(((|name, age)) => name).join()"), "#data.map(((name: who, age)) => who).join()");
    assert_eq!(with("#let (|name, ..x) = data.first()\n#name"), "#let (name: who, ..x) = data.first()\n#who");
    assert_eq!(one("#let |a = 1\n#{ (a,) = (a: 5) }\n#a", "c"), "#let c = 1\n#{ (a: c,) = (a: 5) }\n#c");
    // pairs aren't dictionaries
    assert_eq!(one("#for (|k, v) in (a: 1) { k }", "c"), "#for (c, v) in (a: 1) { c }");
    assert_eq!(one("#(a: 1).pairs().map(((|k, v)) => k).join()", "c"), "#(a: 1).pairs().map(((c, v)) => c).join()");
    assert_eq!(one("#let |a = 1\n#{ (a,) = (5,) }\n#a", "c"), "#let c = 1\n#{ (c,) = (5,) }\n#c");
}
#[test]
fn calls_that_cannot_be_followed() {
    let loose = |text: &str| {
        let (core, path, pos) = at(&[("/main.typ", text)]);
        core.named(&path, pos).unwrap().loose
    };
    let note = "#let note(|body: 1) = body\n";
    assert_eq!(loose(&format!("{note}#note(body: 2) #table(body: 1) #table.cell(body: 1)")), 0);
    assert_eq!(loose(&format!("{note}#let other(body: 1) = 1\n#other(body: 2)")), 0);
    assert_eq!(loose(&format!("{note}#let ap(f) = f(body: 3)\n#ap(note)")), 1);
    assert_eq!(loose(&format!("{note}#let lib = (note: note)\n#(lib.note)(body: 2) #note(..(body: 4))")), 2);
    assert_eq!(loose("#let |body = 1\n#let ap(f) = f(body: 3)"), 0);
}
#[test]
fn taken_or_no_name() {
    let main = |t: &'static str| refused(&[("/main.typ", t)], "b");
    let taken = Renamed::Taken("/main.typ".into());
    assert_eq!(main("#let |a = 1\n#let b = 2\n#a #b"), taken);
    // it would hide one, or be hidden
    assert_eq!(main("#let b = 1\n#{ let |a = 2; b }"), taken);
    assert_eq!(main("#let |a = 1\n#{ let b = 2; a }"), taken);
    // Typst's own, used below
    assert_eq!(refused(&[("/main.typ", "#let |a = 1\n#table()")], "table"), taken);
    // in another function it doesn't matter
    assert_eq!(one("#let f(|a) = a\n#let g(b) = b", "b"), "#let f(b) = b\n#let g(b) = b");
    for bad in ["", "let", "1a", "a b", "a.b", "none", "_"] {
        assert_eq!(refused(&[("/main.typ", "#let |a = 1")], bad), Renamed::Invalid, "{bad}");
    }
    // importing everything of another file
    let files = [("/a.typ", "#let |a = 1"), ("/c.typ", "#let b = 1"), ("/main.typ", "#import \"c.typ\": *\n#import \"a.typ\": *\n#b")];
    assert_eq!(refused(&files, "b"), Renamed::Taken("/main.typ".into()));
}
#[test]
fn not_ours() {
    nothing("#ta|ble()");
    nothing("#import calc: pow\n#p|ow(1, 2)");
    nothing("so|me text");
    nothing("#nowhe|re");
    nothing("see @nowhe|re");
}
#[test]
fn labels() {
    let files = [
        ("/main.typ", "= A <|sec:a>\nSee @sec:a. #ref(<sec:a>) #link(label(\"sec:a\"))[x] <sec:ab>\n`<sec:a>`"),
        ("/b.typ", "@sec:a[Part]"),
    ];
    let r = renamed(&files, "sec:b");
    assert_eq!(r[0], "= A <sec:b>\nSee @sec:b. #ref(<sec:b>) #link(label(\"sec:b\"))[x] <sec:ab>\n`<sec:a>`");
    assert_eq!(r[1], "@sec:b[Part]");
    assert_eq!(refused(&files, "sec:ab"), Renamed::Taken("/main.typ".into()));
    for bad in ["", "a b", "a.", "ü>"] {
        assert_eq!(refused(&files, bad), Renamed::Invalid);
    }
}
#[test]
fn keys_of_sources() {
    let bib = "% @no{x}\n@Book{ turing ,\n title = {See @book{fake, x}}, crossref = {knuth}\n}\n@comment{turing}\n@article{knuth, title=\"ü\"}\n";
    let yml = "turing2:\n  type: Book\nother: 1\n";
    let files = [("/main.typ", "@tur|ing @knuth #cite(<turing>)\n#bibliography((\"refs.bib\", \"x.yml\"))"), ("/refs.bib", bib), ("/x.yml", yml)];
    let r = renamed(&files, "t36");
    assert_eq!(r[0], "@t36 @knuth #cite(<t36>)\n#bibliography((\"refs.bib\", \"x.yml\"))");
    assert_eq!(r[1], bib.replacen(" turing ", " t36 ", 1));
    assert_eq!(refused(&files, "turing2"), Renamed::Taken("/x.yml".into()));
    assert_eq!(refused(&files, "knuth"), Renamed::Taken("/refs.bib".into()));
    // from the bibliography, with the entry that refers to it
    let files = [("/main.typ", "@knuth"), ("/refs.bib", &bib.replacen("knuth,", "|knuth,", 1))];
    let r = renamed(&files, "k");
    assert_eq!((r[0].as_str(), r[1].matches("knuth").count()), ("@k", 0));
}
#[test]
fn moving_files() {
    let files = [
        ("/main.typ", "#include \"ch/one.typ\"\n#image(\"img/a.png\") #read(\"/img/a.png\") img/a.png `img/a.png` #raw(\"img/a.png\")"),
        ("/ch/one.typ", "#import \"../lib.typ\": x\n#image(\"../img/a.png\")"),
        ("/lib.typ", "#let x = 1"),
        ("/typst.toml", "[package]\nentrypoint = \"lib.typ\""),
        ("/img/a.png", "x"),
    ];
    let (mut core, ..) = at(&files);
    let mut go = |moves: &[(&str, &str)]| {
        let moves: Vec<_> = moves.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let changes = core.moved(&moves);
        for c in changes.iter().rev() {
            core.edit(&c.path, c.from, c.to, &c.text).unwrap();
        }
        let text: Vec<_> = files.iter().map(|(p, _)| core.text(p).unwrap()).collect();
        for (p, t) in files {
            core.set_file(p, t.as_bytes().to_vec()).unwrap();
        }
        text
    };
    let r = go(&[("/img/a.png", "/img/b c.png")]);
    assert_eq!(r[0], "#include \"ch/one.typ\"\n#image(\"img/b c.png\") #read(\"/img/b c.png\") img/a.png `img/a.png` #raw(\"img/a.png\")");
    assert_eq!(r[1], "#import \"../lib.typ\": x\n#image(\"../img/b c.png\")");
    // the file's own paths, when it moves
    let r = go(&[("/ch/one.typ", "/one.typ")]);
    assert!(r[0].starts_with("#include \"one.typ\""));
    assert_eq!(r[1], "#import \"lib.typ\": x\n#image(\"img/a.png\")");
    // a folder with both: only what leads out of it
    let r = go(&[("/ch/one.typ", "/x/ch/one.typ"), ("/img/a.png", "/x/img/a.png")]);
    assert_eq!(r[1], "#import \"../../lib.typ\": x\n#image(\"../img/a.png\")");
    let r = go(&[("/lib.typ", "/src/lib.typ")]);
    assert_eq!(r[3], "[package]\nentrypoint = \"src/lib.typ\"");
    assert_eq!(r[1], "#import \"../src/lib.typ\": x\n#image(\"../img/a.png\")");
}
#[test]
fn moving_what_is_called_as_its_file() {
    let go = |files: &[(&str, &str)], from: &str, to: &str| {
        let (mut core, ..) = at(files);
        for c in core.moved(&[(from.into(), to.into())]).iter().rev() {
            core.edit(&c.path, c.from, c.to, &c.text).unwrap();
        }
        core.text(files[0].0).unwrap()
    };
    let lib = ("/lib.typ", "#let a = 1");
    let main = |t: &'static str| [("/main.typ", t), lib];
    assert_eq!(go(&main("#import \"lib.typ\"\n#lib.a"), "/lib.typ", "/my tools (2).typ"), "#import \"my tools (2).typ\" as lib\n#lib.a");
    assert_eq!(go(&main("#import \"lib.typ\"\n#lib.a"), "/lib.typ", "/x/lib.typ"), "#import \"x/lib.typ\"\n#lib.a");
    assert_eq!(go(&main("#import \"lib.typ\" as l"), "/lib.typ", "/t.typ"), "#import \"t.typ\" as l");
    assert_eq!(go(&main("#import \"lib.typ\": *"), "/lib.typ", "/t.typ"), "#import \"t.typ\": *");
    // a word that is also the name of a file without an ending
    let files = [("/main.typ", "#d.at(\"intro\") #read(\"intro\")"), ("/intro", "x")];
    assert_eq!(go(&files, "/intro", "/other"), "#d.at(\"intro\") #read(\"other\")");
}
#[test]
fn moving_a_template() {
    let toml = "[package]\nentrypoint = \"main.typ\"\n[template]\npath = \"start\"\nentrypoint = \"main.typ\"\nthumbnail = \"a.png\"\n";
    let files = [("/typst.toml", toml), ("/main.typ", ""), ("/start/main.typ", ""), ("/a.png", "x")];
    let go = |from: &str, to: &str| {
        let (mut core, ..) = at(&files);
        for c in core.moved(&[(from.into(), to.into())]).iter().rev() {
            core.edit(&c.path, c.from, c.to, &c.text).unwrap();
        }
        core.text("/typst.toml").unwrap()
    };
    assert_eq!(go("/main.typ", "/lib.typ"), toml.replacen("main.typ", "lib.typ", 1));
    assert_eq!(go("/start/main.typ", "/start/doc.typ"), toml.replace("path = \"start\"\nentrypoint = \"main.typ\"", "path = \"start\"\nentrypoint = \"doc.typ\""));
    assert_eq!(go("/start/main.typ", "/new/main.typ"), toml.replace("\"start\"", "\"new\""));
    assert_eq!(go("/a.png", "/img/a.png"), toml.replace("a.png", "img/a.png"));
}
#[test]
fn broken_text() {
    for text in ["#let |a = (1\n#a", "#let |a = \n#a $", "#let |a(", "#import \"x.typ\": |a", "#let |a(b: ) = b #a(", "#for |a in", "#import \"main.typ\": *\n#let |a = 1"] {
        let (core, path, pos) = at(&[("/main.typ", text)]);
        core.named(&path, pos);
        core.rename(&path, pos, "b");
    }
}
