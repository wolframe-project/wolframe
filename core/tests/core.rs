use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use wolframe_core::{Core, Fetch, Jump};

const PNG: &[u8] = &[
    0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, b'I', b'H', b'D', b'R', 0, 0, 0, 1,
    0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0d, b'I', b'D', b'A', b'T', 0x78,
    0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0, 5, 0, 1, 0xff, 0x89, 0x99, 0x3d, 0x1d, 0, 0, 0, 0,
    b'I', b'E', b'N', b'D', 0xae, 0x42, 0x60, 0x82,
];

fn with(fetch: Fetch, files: &[(&str, &str)]) -> Core {
    let mut core = Core::new(fetch);
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    for (path, text) in files {
        core.set_file(path, text.as_bytes().to_vec()).unwrap();
    }
    core
}
fn core(files: &[(&str, &str)]) -> Core {
    with(Box::new(|_| None), files)
}
fn targz(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut tar = tar::Builder::new(vec![]);
    for (path, data) in files {
        let mut h = tar::Header::new_gnu();
        h.set_size(data.len() as u64);
        h.set_mode(0o644);
        h.set_cksum();
        tar.append_data(&mut h, path, *data).unwrap();
    }
    let mut gz = flate2::write::GzEncoder::new(vec![], Default::default());
    gz.write_all(&tar.into_inner().unwrap()).unwrap();
    gz.finish().unwrap()
}

#[test]
fn compiles_to_pages_svg_and_pdf() {
    let mut c = core(&[("/main.typ", "= Hello\n$x^2$")]);
    let r = c.compile();
    assert!(r.ok, "{:?}", r.diagnostics);
    assert_eq!(r.pages.len(), 1);
    assert!((r.pages[0].width - 595.28).abs() < 0.1);
    assert!(c.page_svg(0).unwrap().starts_with("<svg"));
    assert!(c.page_svg(1).is_none());
    assert!(c.pdf().unwrap().starts_with(b"%PDF"));
}

#[test]
fn edits_count_in_utf16() {
    for path in ["/main.typ", "/refs.bib"] {
        let mut c = core(&[(path, "ä😀bc")]);
        c.edit(path, 3, 4, "X").unwrap(); // ä = 1, 😀 = 2
        assert_eq!(c.text(path).unwrap(), "ä😀Xc");
    }
}

#[test]
fn a_bad_edit_is_an_error_and_nothing_breaks() {
    let mut c = core(&[("/main.typ", "a😀b")]);
    assert!(c.edit("/main.typ", 3, 99, "x").is_err());
    assert!(c.edit("/main.typ", 3, 1, "x").is_err());
    assert!(c.edit("/main.typ", 2, 2, "x").is_err(), "in the middle of the emoji");
    assert!(c.edit("/nope.typ", 0, 0, "x").is_err());
    assert_eq!(c.text("/main.typ").unwrap(), "a😀b");
    assert!(c.compile().ok);
}

#[test]
fn an_error_names_its_place_and_keeps_the_pages() {
    let mut c = core(&[("/main.typ", "#include \"ch1.typ\""), ("/ch1.typ", "ü ok")]);
    let before = c.compile().pages;
    c.edit("/ch1.typ", 2, 4, "#foo").unwrap();
    let r = c.compile();
    assert!(!r.ok);
    assert_eq!(r.pages, before);
    let d = &r.diagnostics[0];
    assert_eq!((d.severity, d.path.as_deref()), ("error", Some("/ch1.typ")));
    assert_eq!((d.from, d.to), (3, 6));
    assert!(d.message.contains("unknown variable"));
    assert!(c.page_svg(0).is_some());
}

#[test]
fn a_missing_main_file_is_a_diagnostic() {
    let r = core(&[]).compile();
    assert!(!r.ok);
    assert!(!r.diagnostics.is_empty());
}

#[test]
fn only_the_edited_page_changes() {
    let mut c = core(&[("/main.typ", "one\n#pagebreak()\ntwo\n#pagebreak()\nthree")]);
    let a = c.compile().pages;
    let at = c.text("/main.typ").unwrap().find("two").unwrap();
    c.edit("/main.typ", at, at + 3, "TWO").unwrap();
    let b = c.compile().pages;
    assert_eq!(a[0], b[0]);
    assert_ne!(a[1], b[1]);
    assert_eq!(a[2], b[2]);
}

#[test]
fn pictures_are_bytes() {
    let mut c = core(&[("/main.typ", "#image(\"img/a.png\")")]);
    c.set_file("/img/a.png", PNG.to_vec()).unwrap();
    let r = c.compile();
    assert!(r.ok, "{:?}", r.diagnostics);
    assert!(c.edit("/img/a.png", 0, 0, "x").is_err());
}

#[test]
fn packages_come_from_our_server_once_and_byte_for_byte() {
    let asked = Arc::new(Mutex::new(vec![]));
    let log = asked.clone();
    let tar = targz(&[
        ("typst.toml", b"[package]\nname = \"greet\"\nversion = \"1.0.0\"\nentrypoint = \"lib.typ\""),
        ("lib.typ", b"#let bytes = read(\"b.bin\", encoding: none)\n#let logo = image(\"a.png\")"),
        ("b.bin", &[0xff, 0x00, 0xfe]),
        ("a.png", PNG),
    ]);
    let mut c = with(
        Box::new(move |url| {
            log.lock().unwrap().push(url.to_string());
            Some(tar.clone())
        }),
        &[(
            "/main.typ",
            "#import \"@wolframe/greet:1.0.0\": bytes, logo\n#assert.eq(array(bytes), (255, 0, 254))\n#logo",
        )],
    );
    let r = c.compile();
    assert!(r.ok, "{:?}", r.diagnostics);
    c.edit("/main.typ", 0, 0, "x ").unwrap();
    assert!(c.compile().ok);
    assert_eq!(*asked.lock().unwrap(), ["/packages/wolframe/greet-1.0.0.tar.gz"]);
}

#[test]
fn a_package_that_failed_is_tried_again() {
    let (up, asked) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicUsize::new(0)));
    let (up2, asked2) = (up.clone(), asked.clone());
    let tar = targz(&[
        ("typst.toml", b"[package]\nname = \"p\"\nversion = \"0.1.0\"\nentrypoint = \"lib.typ\""),
        ("lib.typ", b"#let x = 1"),
    ]);
    let mut c = with(
        Box::new(move |_| {
            asked2.fetch_add(1, Ordering::SeqCst);
            up2.load(Ordering::SeqCst).then(|| tar.clone())
        }),
        &[("/main.typ", "#import \"@preview/p:0.1.0\": x\n#x")],
    );
    let r = c.compile();
    assert!(!r.ok);
    assert!(r.diagnostics[0].message.contains("@preview/p:0.1.0"), "{:?}", r.diagnostics);
    c.compile();
    assert_eq!(asked.load(Ordering::SeqCst), 1, "not asked again at every keystroke");
    up.store(true, Ordering::SeqCst);
    c.retry_packages();
    assert!(c.compile().ok);
}

#[test]
fn a_forgotten_package_is_fetched_again_and_the_others_are_not() {
    let (version, asked) = (Arc::new(AtomicUsize::new(1)), Arc::new(Mutex::new(vec![])));
    let (v, log) = (version.clone(), asked.clone());
    let mut c = with(
        Box::new(move |url| {
            log.lock().unwrap().push(url.to_string());
            let name = if url.contains("/one-") { "one" } else { "two" };
            let toml = format!(
                "[package]\nname = \"{name}\"\nversion = \"1.0.0\"\nentrypoint = \"lib.typ\""
            );
            let lib = match v.load(Ordering::SeqCst) {
                0 => "#let x = ".to_string(),
                n => format!("#let x = [{}]", "x".repeat(n)),
            };
            Some(targz(&[("typst.toml", toml.as_bytes()), ("lib.typ", lib.as_bytes())]))
        }),
        &[(
            "/main.typ",
            "#import \"@wolframe/one:1.0.0\"\n#import \"@wolframe/two:1.0.0\"\n#one.x #two.x",
        )],
    );
    let first = c.compile();
    assert!(first.ok, "{:?}", first.diagnostics);
    // broken for a moment, then mended
    version.store(0, Ordering::SeqCst);
    c.forget_package("@wolframe/one:1.0.0");
    let r = c.compile();
    assert!(!r.ok);
    assert_eq!(r.diagnostics[0].path.as_deref(), Some("/main.typ"), "shown at the import");
    version.store(2, Ordering::SeqCst);
    c.forget_package("@wolframe/one:1.0.0");
    c.forget_package("no package");
    let last = c.compile();
    assert!(last.ok, "{:?}", last.diagnostics);
    assert_ne!(first.pages[0].hash, last.pages[0].hash);
    let of = |n: &str| asked.lock().unwrap().iter().filter(|u| u.contains(n)).count();
    assert_eq!((of("/one-"), of("/two-")), (3, 1));
}

#[test]
fn a_missing_package_of_our_own_may_only_be_unreleased() {
    let mut c = core(&[("/main.typ", "#import \"@markus/plots:1.0.0\": *")]);
    let r = c.compile();
    assert_eq!(r.diagnostics[0].message, "@markus/plots:1.0.0 is not found or not released");
    assert_eq!(r.packages, ["@markus/plots:1.0.0"]);
    let mut c = core(&[("/main.typ", "#import \"@preview/plots:1.0.0\": *")]);
    assert!(c.compile().diagnostics[0].message.starts_with("package not found"));
}

#[test]
fn says_which_packages_are_used() {
    let mut c = with(
        Box::new(|url| {
            let (name, lib) = match url {
                "/packages/ann/one-1.0.0.tar.gz" => ("one", "#import \"@eve/two:1.0.0\": x"),
                _ => ("two", "#let x = [x]"),
            };
            let toml = format!(
                "[package]\nname = \"{name}\"\nversion = \"1.0.0\"\nentrypoint = \"lib.typ\""
            );
            Some(targz(&[("typst.toml", toml.as_bytes()), ("lib.typ", lib.as_bytes())]))
        }),
        &[("/main.typ", "#import \"@ann/one:1.0.0\": x\n#x"), ("/b.typ", "")],
    );
    let both = ["@ann/one:1.0.0", "@eve/two:1.0.0"];
    assert_eq!(c.compile().packages, both);
    // also when nothing, or only something else, has to be computed again
    assert_eq!(c.compile().packages, both);
    c.edit("/main.typ", 30, 30, "\nmore").unwrap();
    let r = c.compile();
    assert!(r.ok, "{:?}", r.diagnostics);
    assert_eq!(r.packages, both);
    // an error hides the import for a while
    c.edit("/main.typ", 0, 0, "#let\n").unwrap();
    let r = c.compile();
    assert!(!r.ok);
    assert_eq!(r.packages, both);
    c.set_file("/main.typ", b"#import \"@eve/two:1.0.0\": x\n#x".to_vec()).unwrap();
    assert_eq!(c.compile().packages, ["@eve/two:1.0.0"]);
    c.set_file("/main.typ", b"none".to_vec()).unwrap();
    assert!(c.compile().packages.is_empty());
}

#[test]
fn today_is_local() {
    let mut c = core(&[(
        "/main.typ",
        "#assert.eq(datetime.today().display(), \"2026-12-24\")\n#assert.eq(datetime.today(offset: 0).display(), \"2026-12-23\")",
    )]);
    c.set_now(1_798_068_600_000, 60); // 2026-12-23T23:30Z
    let r = c.compile();
    assert!(r.ok, "{:?}", r.diagnostics);
}

#[test]
fn completes_with_the_place_it_replaces() {
    let mut c = core(&[("/main.typ", "ü #tab")]);
    c.compile();
    let (from, list) = c.complete("/main.typ", 6, false).unwrap();
    assert_eq!(from, 3);
    assert!(list.iter().any(|c| c.label == "table" && c.kind == "func"));
}

#[test]
fn hover_and_definition() {
    let mut c = core(&[
        ("/main.typ", "#import \"lib.typ\": answer\n#answer"),
        ("/lib.typ", "// ü\n#let answer = 42"),
    ]);
    assert!(c.compile().ok);
    let pos = c.text("/main.typ").unwrap().rfind("answer").unwrap() + 1;
    assert!(c.hover("/main.typ", pos).unwrap().text.contains("42"));
    let t = c.definition("/main.typ", pos).unwrap();
    assert_eq!(t.path, "/lib.typ");
    let lib: Vec<u16> = c.text("/lib.typ").unwrap().encode_utf16().collect();
    assert!(String::from_utf16_lossy(&lib[t.from..t.to]).starts_with("answer"));
}

#[test]
fn highlights_a_range() {
    let c = core(&[("/main.typ", "= Title\ntext\n= Other")]);
    let h = c.highlight("/main.typ", 0, 7);
    assert!(h.iter().any(|h| h.class == "typ-heading" && (h.from, h.to) == (0, 7)), "{h:?}");
    assert!(h.iter().all(|h| h.from < 7));
}

#[test]
fn jumps_there_and_back() {
    let mut c = core(&[("/main.typ", "ü first\n#pagebreak()\nsecond")]);
    c.compile();
    let pos = "ü first\n#pagebreak()\nsec".encode_utf16().count();
    let place = c.jump_from_cursor("/main.typ", pos)[0].clone();
    assert_eq!(place.page, 1);
    match c.jump_from_click(place.page, place.x + 2.0, place.y - 2.0) {
        Some(Jump::File { path, pos: p }) => {
            assert_eq!(path, "/main.typ");
            assert!((pos - 3..=pos + 3).contains(&p), "{p}");
        }
        other => panic!("{other:?}"),
    }
}
