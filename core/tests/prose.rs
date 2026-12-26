use wolframe_core::Core;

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
fn count(text: &str) -> usize {
    core(&[("/main.typ", text)]).outline().words
}

#[test]
fn counts_what_is_read() {
    for (text, n) in [
        ("", 0),
        ("one two\nthree", 3),
        ("don't well-known *bold* 1.5 $x + y$ – ... `raw` // no\n/* no no */ end", 5),
        ("#let a = \"no\"\n#table(columns: 2)[one two][three]", 3),
        ("= Head line\n- item\n+ item\n/ Term: what it is", 8),
        ("see @key and <label> https://typst.app now", 3),
        ("un#h(1em)believable \\#hash \u{1F642} sil-?ben", 4),
        ("#if true [yes] else [no]", 2),
    ] {
        assert_eq!(count(text), n, "{text}");
    }
}
#[test]
fn printed_order() {
    let c = core(&[
        ("/main.typ", "before it\n#include \"ch/b.typ\"\n= Last\nx #include \"main.typ\""),
        ("/ch/b.typ", "= B\none two\n== Below\nthree\n#include \"../a.typ\"\n#[\n= In a block\n]"),
        ("/a.typ", "ü still below\n= A 🙂 *b*"),
        ("/0.typ", "= Not printed\nx"),
    ]);
    let o = c.outline();
    let all: Vec<_> = o.headings.iter().map(|h| (h.path.as_str(), h.pos, h.level, h.text.as_str(), h.words)).collect();
    assert_eq!(all, [
        ("/ch/b.typ", 0, 1, "B", Some(8)),
        ("/ch/b.typ", 12, 2, "Below", Some(5)),
        ("/a.typ", 14, 1, "A 🙂 b", Some(2)),
        ("/ch/b.typ", 50, 1, "In a block", Some(3)),
        ("/main.typ", 30, 1, "Last", Some(2)),
        ("/0.typ", 0, 1, "Not printed", None),
    ]);
    assert_eq!(o.words, 2 + 8 + 2 + 3 + 2);
}
#[test]
fn a_selection() {
    let text = "🙂 one two three $x$ four";
    let c = core(&[("/main.typ", text)]);
    let at = |s: &str| text[..text.find(s).unwrap()].encode_utf16().count();
    assert_eq!(c.words("/main.typ", &[(at("one"), at(" three"))]), 2);
    assert_eq!(c.words("/main.typ", &[(at("ne"), at("wo"))]), 2);
    assert_eq!(c.words("/main.typ", &[(at("one"), at(" two")), (at("four"), at("four") + 4)]), 2);
    assert_eq!(c.words("/main.typ", &[(at("one"), at("one"))]), 0);
    assert_eq!(c.words("/no.typ", &[(0, 1)]), 0);
}

// ---- spelling: small dictionaries of our own, in Hunspell's format ----

fn with_own(text: &str, own: &str) -> Vec<String> {
    let mut c = core(&[("/main.typ", text)]);
    c.add_dictionary("de", "SET UTF-8\n", "6\nHaus\nder\nVerarbeitung\nbzw.\nund\nüber\n").unwrap();
    c.add_dictionary("en", "SET UTF-8\n", "6\nhouse\nthe\ndon't\nco-author\nNewton\nis\n").unwrap();
    c.add_dictionary("en-gb", "SET UTF-8\n", "1\ncolour\n").unwrap();
    c.set_words(own.split_whitespace().map(String::from).collect());
    let units: Vec<u16> = text.encode_utf16().collect();
    let all = c.misspelt("/main.typ", 0, units.len());
    all.into_iter().map(|(a, b)| String::from_utf16(&units[a..b]).unwrap()).collect()
}
fn wrong(text: &str) -> Vec<String> {
    with_own(text, "")
}

#[test]
fn finds_what_is_wrong() {
    assert_eq!(wrong("🙂 The huose is the house, the colour!"), ["huose"]);
    assert_eq!(wrong("don't don’t co-author Newton's the-huose"), ["huose"]);
    assert_eq!(wrong("Newton et al. pre-house teh. Eq. pre"), ["teh", "pre"]);
    assert_eq!(wrong("DNA WebAssembly x2 a@b.de lib.typ/x https://huose.de"), [""; 0]);
    assert_eq!(wrong("$huose$ `huose` #let huose = 1 <huose> @huose // huose"), [""; 0]);
    assert_eq!(wrong("#table[huose] = huose"), ["huose", "huose"]);
    assert_eq!(wrong("#text(lang: \"fr\")[maison] maison"), ["maison"]);
}
#[test]
fn german() {
    let de = |t: &str| wrong(&format!("#set text(lang: \"de\")\n{t}"));
    assert_eq!(de("Das Haus und Über the house bzw. Huas"), ["Das", "Huas"]);
    assert_eq!(de("Verarbeitungs- und Haus"), [""; 0]);
    assert_eq!(wrong("#set text(lang: \"fr\")\nmaison"), [""; 0]);
    // a template of the document, given its language
    assert_eq!(wrong("#let t(lang: \"en\", b) = { set text(lang: lang); b }\n#show: t.with(lang: \"de\")\nHaus Huas"), ["Huas"]);
}
#[test]
fn own_words() {
    assert_eq!(with_own("wolframe Wolframe huose Typst typst", "wolframe Typst"), ["huose", "typst"]);
}
#[test]
fn without_dictionaries() {
    let mut c = core(&[("/main.typ", "huose")]);
    assert_eq!(c.misspelt("/main.typ", 0, 5), []);
    assert_eq!(c.compile().dictionaries, ["en", "en-gb"]);
    c.add_dictionary("en", "SET UTF-8\n", "1\nhouse\n").unwrap();
    assert_eq!(c.misspelt("/main.typ", 0, 5), []);
    c.add_dictionary("en-gb", "SET UTF-8\n", "1\nhouse\n").unwrap();
    assert_eq!(c.misspelt("/main.typ", 0, 5), [(0, 5)]);
    assert_eq!(c.suggest("huose"), ["house"]);
}
