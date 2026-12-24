//! On its own: Typst's cache belongs to the process, and other tests would age it.
use std::time::{Duration, Instant};

use wolframe_core::Core;

/// Typing makes many texts that change no page: a space at the end of a paragraph, code that is
/// wrong until it is finished. The compile after them must not start from nothing.
#[test]
fn edits_that_change_no_page_keep_the_cache() {
    let mut core = Core::new(Box::new(|_| None));
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    let para = "Some words that fill a line or two, with $x^2 + y_1$ and *more* of _it_. ".repeat(8);
    let text = format!("#set par(justify: true)\n{}Here", format!("== Title\n{para}\n\n").repeat(150));
    core.set_file("/main.typ", text.clone().into_bytes()).unwrap();
    let end = text.encode_utf16().count();
    let timed = |core: &mut Core| {
        let t = Instant::now();
        let ok = core.compile().ok;
        (t.elapsed(), ok)
    };
    let (cold, _) = timed(&mut core);
    let mut at = end;
    let mut type_ = |core: &mut Core, s: &str| {
        core.edit("/main.typ", at, at, s).unwrap();
        at += s.len();
    };
    for s in ["a", "b", "c"] {
        type_(&mut core, s);
        timed(&mut core);
    }
    for (quiet, loud) in [([" ", " ", " ", " "], "x"), (["#s", "tr", "o", "n"], "g[y]")] {
        // the best of three: the machine may be busy with something else
        let mut best = Duration::MAX;
        for _ in 0..3 {
            for s in quiet {
                type_(&mut core, s);
                timed(&mut core);
            }
            type_(&mut core, loud);
            let (took, ok) = timed(&mut core);
            assert!(ok);
            best = best.min(took);
        }
        assert!(best < cold / 2, "{best:?} after {quiet:?}, {cold:?} from nothing");
    }
}
