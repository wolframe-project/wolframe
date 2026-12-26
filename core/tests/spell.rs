use wolframe_core::Core;

/// The words marked in a text, with a small dictionary.
fn marked(text: &str) -> Vec<String> {
    let mut core = Core::new(Box::new(|_| None));
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    core.set_file("/main.typ", text.as_bytes().to_vec()).unwrap();
    core.compile();
    let words = "5\nMüller\nhouse\nis\nthe\nwell\n";
    for name in ["en", "en-gb"] {
        core.add_dictionary(name, "SET UTF-8\nTRY aehilmnorstuw\n", words).unwrap();
    }
    let all: Vec<u16> = text.encode_utf16().collect();
    let found = core.misspelt("/main.typ", 0, all.len());
    found.iter().map(|(a, b)| String::from_utf16(&all[*a..*b]).unwrap()).collect()
}

#[test]
fn marks_only_what_is_wrong() {
    assert_eq!(marked("The house 🙂 is teh well $x$ `teh` DNA"), ["teh"]);
}
#[test]
fn accents_of_their_own_and_hidden_hyphens() {
    assert!(marked("Mu\u{308}ller is well").is_empty());
    assert!(marked("the ho\u{ad}use").is_empty());
    assert_eq!(marked("Mu\u{308}lller is"), ["Mu\u{308}lller"]);
}
#[test]
fn text_without_spaces_is_quick() {
    let t = std::time::Instant::now();
    assert!(marked(&"abcdef.".repeat(6000)).is_empty());
    assert!(t.elapsed().as_secs() < 5);
}
