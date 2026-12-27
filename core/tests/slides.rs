//! Which pages belong to one slide, and what its notes say, with the packages people use.
mod common;

use common::with_packages;
use wolframe_core::{Block, Inline, Slides};

fn slides(text: &str) -> Slides {
    let mut core = with_packages(&[("/main.typ", text)]);
    core.set_now(1_798_380_000_000, 60);
    let done = core.compile();
    assert!(done.ok, "{:?}", done.diagnostics);
    let all = core.slides();
    let pages: Vec<_> = all.slides.iter().flat_map(|s| s.steps.iter().map(|p| p.page)).collect();
    assert_eq!(pages, (0..done.pages.len()).collect::<Vec<_>>(), "every page is in one slide");
    assert_eq!(done.slides, all.marked || !text.contains("no slides"));
    all
}
fn text(all: &[Block]) -> String {
    fn of(all: &[Inline]) -> String {
        all.iter()
            .map(|i| match i {
                Inline::Text { text } => text.clone(),
                Inline::Code { text } => format!("`{text}`"),
                Inline::Strong { inline } => format!("*{}*", of(inline)),
                Inline::Emph { inline } => format!("_{}_", of(inline)),
                Inline::Link { inline, .. } => of(inline),
            })
            .collect()
    }
    all.iter()
        .map(|b| match b {
            Block::Text { inline } => of(inline),
            Block::Heading { inline } => format!("= {}", of(inline)),
            Block::Item { inline, level } => format!("{}- {}", "  ".repeat(*level), of(inline)),
            Block::Code { text } => format!("```{text}```"),
        })
        .collect::<Vec<_>>()
        .join("|")
}
/// "title: pages of each slide", and the notes of each step.
fn seen(all: &Slides) -> Vec<(String, usize, Vec<String>)> {
    let notes = |s: &wolframe_core::Slide| s.steps.iter().map(|p| text(&p.notes)).collect::<Vec<_>>();
    all.slides
        .iter()
        .map(|s| {
            let n = notes(s);
            (s.title.clone(), s.steps.len(), if n.iter().all(|t| t.is_empty()) { vec![] } else { n })
        })
        .collect()
}
fn row(title: &str, steps: usize, notes: &[&str]) -> (String, usize, Vec<String>) {
    (title.into(), steps, notes.iter().map(|s| s.to_string()).collect())
}

const DECK: &str = r#"
#title-slide[Heat in thin plates]
= Measuring
== Thin plates
- One
#pause
- Two
#pause
- Three
#speaker-note[
  *Ask first:* who has _touched_ a hot pan?

  Then $a + b$ and `code`:
  - one
    - deeper
  - two
]
== Alone
Only text.
== On one step
- One
#pause
- Two
#speaker-note(subslide: 2)[Now the second]
== On each
#speaker-note[First]
- One
#pause
#speaker-note[Second]
- Two
== Long
#lorem(400)
#speaker-note[At the end of a long one]
"#;

fn touying(version: &str, more: &str) -> Slides {
    slides(&format!(
        "#import \"@preview/touying:{version}\": *\n#import themes.simple: *\n\
         #show: simple-theme.with(aspect-ratio: \"16-9\"{more})\n{DECK}"
    ))
}

#[test]
fn touying_groups_steps_and_reads_notes() {
    for version in ["0.8.0", "0.8.1"] {
        let all = touying(version, "");
        assert!(all.marked);
        let mut got = seen(&all);
        let long = got.pop().unwrap();
        assert_eq!(long.0, "Long");
        assert!(long.1 > 1, "text that runs over is the same slide");
        assert!(long.2.iter().all(|n| n == "At the end of a long one"), "{:?}", long.2);
        let note = "*Ask first:* who has _touched_ a hot pan?|Then a + b and `code`:|- one|  - deeper|- two";
        assert_eq!(
            got,
            [
                row("Heat in thin plates", 1, &[]),
                row("Measuring", 1, &[]),
                row("Thin plates", 3, &[note, note, note]),
                row("Alone", 1, &[]),
                row("On one step", 2, &["Now the second", "Now the second"]),
                row("On each", 2, &["First", "First|Second"]),
            ],
            "{version}"
        );
    }
}

#[test]
fn a_handout_has_one_page_for_each_slide() {
    let all = touying("0.8.1", ", config-common(handout: true)");
    let got = seen(&all);
    let steps: Vec<_> = got.iter().map(|s| (s.0.as_str(), s.1)).collect();
    assert_eq!(steps[..5], [
        ("Heat in thin plates", 1),
        ("Measuring", 1),
        ("Thin plates", 1),
        ("Alone", 1),
        ("On one step", 1),
    ]);
}

#[test]
fn slides_after_the_appendix_have_the_same_number_but_are_their_own() {
    let all = slides(
        "#import \"@preview/touying:0.8.1\": *\n#import themes.simple: *\n\
         #show: simple-theme.with(aspect-ratio: \"16-9\")\n== First\na\n#pause\nb\n\
         #show: appendix\n== More\na\n#pause\nb\n== Even more\nc",
    );
    let got: Vec<_> = seen(&all).into_iter().map(|s| (s.0, s.1)).collect();
    assert_eq!(got, [("First".into(), 2), ("More".into(), 2), ("Even more".into(), 1)]);
}

#[test]
fn slides_that_do_not_count_are_their_own() {
    let all = slides(
        "#import \"@preview/touying:0.8.0\": *\n#import themes.simple: *\n\
         #show: simple-theme.with(aspect-ratio: \"16-9\")\n== First\na\n#pause\nb\n\
         #focus-slide[Look!]\n#focus-slide[And here!]\n== Last\nc",
    );
    let got: Vec<_> = seen(&all).into_iter().map(|s| (s.0, s.1)).collect();
    let want = [("First", 2), ("Look!", 1), ("And here!", 1), ("Last", 1)];
    assert_eq!(got, want.map(|(t, n)| (t.to_string(), n)));
}

#[test]
fn length_and_hidden_slides_come_from_pdfpc() {
    let all = slides(
        "#import \"@preview/touying:0.8.1\": *\n#import themes.simple: *\n\
         #show: simple-theme.with(aspect-ratio: \"16-9\", config-common(preamble: pdfpc.config(duration-minutes: 20)))\n\
         == First\na\n== Second\n#pdfpc.hidden-slide\nb",
    );
    assert_eq!(all.minutes, Some(20.0));
    assert_eq!(all.slides.iter().map(|s| s.hidden).collect::<Vec<_>>(), [false, true]);
}

#[test]
fn polylux_groups_steps_whatever_its_page_counter_says() {
    let all = slides(
        "#import \"@preview/polylux:0.4.0\": *\n#set page(paper: \"presentation-16-9\")\n\
         #counter(page).update(7)\n\
         #slide[\n= One\n#metadata(\"For *one*\") <speaker-note>\na\n#show: later\nb\n]\n\
         #slide[\n= Two\nc]\n#slide[\n= Three\n#uncover(\"2-\")[d] #uncover(3)[e]]",
    );
    assert!(all.marked);
    assert_eq!(seen(&all), [
        row("One", 2, &["For *one*", "For *one*"]),
        row("Two", 1, &[]),
        row("Three", 3, &[]),
    ]);
}

#[test]
fn without_marks_every_page_is_a_slide() {
    let all = slides(
        "#set page(paper: \"presentation-16-9\")\n#text(40pt)[Hello\\ there] \\ small\n\
         #metadata(\"- a\\n- b\") <speaker-note>\n#metadata([Then *this* and `that`]) <speaker-note>\n\
         #pagebreak()\n= Second\n== Below\n#pagebreak()\n#v(1fr)",
    );
    assert!(!all.marked);
    assert_eq!(seen(&all), [
        row("Hello there", 1, &["- a|- b|Then *this* and `that`"]),
        row("Second", 1, &[]),
        row("", 1, &[]),
    ]);
}

#[test]
fn a_title_that_is_no_heading_is_what_can_be_read() {
    let all = slides(
        "#set page(paper: \"presentation-16-9\")\n#text(60pt)[\\u{f1fc}]\n#place(dx: 1pt, text(40pt)[Related Work])\n\
         #text(40pt)[Related Work]\n\nsmall #pagebreak() #text(50pt)[7] #text(30pt)[Seven]",
    );
    assert_eq!(seen(&all), [row("Related Work", 1, &[]), row("Seven", 1, &[])]);
}

#[test]
fn a_paper_has_no_slides() {
    let all = slides("no slides here #pagebreak() b");
    assert_eq!(all.slides.len(), 2); // it can be presented all the same
}

#[test]
fn nothing_has_compiled_yet() {
    let core = with_packages(&[("/main.typ", "#panic()")]);
    assert_eq!(core.slides(), Slides::default());
}

#[test]
fn marks_that_somebody_else_made_are_no_reason_to_stop() {
    let all = slides(
        "#set page(paper: \"presentation-16-9\")\n#metadata(3) <pdfpc>\n#metadata((t: 4)) <pdfpc>\n\
         #metadata((t: \"Idx\", v: \"x\")) <pdfpc>\n#metadata((t: \"Note\")) <pdfpc>\n\
         #metadata((t: \"Duration\", v: \"x\")) <pdfpc>\n#metadata(none) <speaker-note>\na <speaker-note>\n\
         #pagebreak()\nb",
    );
    assert!(!all.marked);
    assert_eq!(all.slides.len(), 2);
}
