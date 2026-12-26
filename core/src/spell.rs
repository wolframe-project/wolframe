//! Spelling, with Hunspell's dictionaries. Nothing is checked until there are some.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use spellbook::Dictionary;
use typst::foundations::Smart;
use typst::model::Document;
use typst::syntax::{LinkedNode, SyntaxKind, ast};
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

use crate::names::walk;
use crate::prose::{Seen, read};
use crate::{Core, File, file_id, files};

/// Words remembered; a long thesis has fewer different ones.
const KNOWN: usize = 50_000;
/// Longer ones aren't words, or have no suggestions within a moment.
const LONG: usize = 200;
const LONG_TO_SUGGEST: usize = 30;

/// Short forms of scientific texts that no dictionary has.
const SHORT: &[&str] = &["al", "eq", "eqs", "et", "figs", "resp", "sec", "secs", "viz"];

#[derive(Default)]
pub(crate) struct Speller {
    lang: String,
    /// By name: "de", "en", "en-gb".
    dictionaries: HashMap<String, Dictionary>,
    /// Right in this document, whatever the dictionaries say.
    own: HashSet<String>,
    /// What was found out about words, and in which language.
    known: Mutex<(String, HashMap<String, bool>)>,
}

/// The dictionaries for a language, the first for suggestions. In a German text English words are
/// fine; others can't be checked.
fn wanted(lang: &str) -> &'static [&'static str] {
    match lang {
        "de" => &["de", "en", "en-gb"],
        "en" => &["en", "en-gb"],
        _ => &[],
    }
}

impl Speller {
    fn right(&self, lang: &str, word: &str) -> bool {
        let mut known = self.known.lock().unwrap();
        if known.0 != lang || known.1.len() > KNOWN {
            *known = (lang.into(), HashMap::new());
        }
        if let Some(right) = known.1.get(word) {
            return *right;
        }
        let right = self.own.contains(word)
            || lower_first(word).is_some_and(|w| self.own.contains(&w))
            || wanted(lang).iter().filter_map(|d| self.dictionaries.get(*d)).any(|d| d.check(word));
        known.1.insert(word.into(), right);
        right
    }
}

fn lower_first(word: &str) -> Option<String> {
    let first = word.chars().next().filter(|c| c.is_uppercase())?;
    Some(first.to_lowercase().chain(word.chars().skip(1)).collect())
}

/// Not written like an ordinary word: "DNA", "WebAssembly", "x2".
fn special(word: &[char]) -> bool {
    word.len() < 2 || word.iter().any(|c| c.is_numeric()) || word[1..].iter().any(|c| c.is_uppercase())
}

impl Core {
    /// A dictionary ("de", "en", "en-gb"): Hunspell's two files, in UTF-8.
    pub fn add_dictionary(&mut self, name: &str, aff: &str, dic: &str) -> Result<(), String> {
        let d = Dictionary::new(aff, dic).map_err(|e| format!("{name}: {e}"))?;
        self.speller.dictionaries.insert(name.into(), d);
        self.speller.known = Default::default();
        Ok(())
    }

    /// The words that are right in this document.
    pub fn set_words(&mut self, words: Vec<String>) {
        self.speller.own = words.into_iter().collect();
        self.speller.known = Default::default();
    }

    /// The document's language ("de"), as of the last text that compiled.
    pub fn lang(&self) -> &str {
        &self.speller.lang
    }
    /// Typst says which language comes first: that may only be a few words, `#text(lang: "fr")[…]`.
    pub(crate) fn find_lang(&mut self) {
        let lang = match self.doc.as_ref().map(|d| d.info().locale) {
            Some(Smart::Custom(l)) => l.lang.as_str().to_string(),
            _ => "en".into(),
        };
        self.speller.lang = if lang != "en" && self.only_some(&lang) { "en".into() } else { lang };
    }
    /// The text has this language, but not all of it. (A package may choose it, too.)
    fn only_some(&self, lang: &str) -> bool {
        let quoted = format!("\"{lang}\"");
        let mut some = false;
        for file in self.files.values() {
            let File::Typst(source) = file else { continue };
            if !source.text().contains(&quoted) {
                continue;
            }
            let mut all = false;
            walk(&LinkedNode::new(source.root()), &mut |n| {
                let here = n.cast::<ast::Named>().is_some_and(|n| {
                    n.name().as_str() == "lang" && matches!(n.expr(), ast::Expr::Str(s) if s.get() == lang)
                });
                let Some(call) = n.parent().and_then(|args| args.parent()).filter(|_| here) else { return };
                let text = call.kind() == SyntaxKind::FuncCall
                    && call.children().next().is_some_and(|c| c.get().leaf_text() == "text");
                if text { some = true } else { all = true }
            });
            if all {
                return false;
            }
        }
        some
    }

    /// The dictionaries it needs.
    pub(crate) fn dictionaries(&self) -> Vec<&'static str> {
        wanted(self.lang()).to_vec()
    }

    /// The words between two places that aren't right. Empty while a dictionary is missing.
    pub fn misspelt(&self, path: &str, from: usize, to: usize) -> Vec<(usize, usize)> {
        let lang = self.lang();
        let need = wanted(lang);
        if need.is_empty() || !need.iter().all(|d| self.speller.dictionaries.contains_key(*d)) {
            return vec![];
        }
        let Some(File::Typst(source)) = file_id(path).ok().and_then(|id| self.files.get(&id)) else {
            return vec![];
        };
        let lines = source.lines();
        let Some(from) = files::to_bytes(lines, from) else { return vec![] };
        let to = files::to_bytes(lines, to).unwrap_or(lines.len_bytes());
        let mut out = vec![];
        read(&LinkedNode::new(source.root()), from..to, &mut |seen| {
            let word = match seen {
                Seen::Node(node) => return !foreign(node, lang),
                Seen::Word(word) => word,
            };
            let chars: Vec<char> = word.text.chars().collect();
            let letter = |i: usize| {
                let quote = |c: char| c == '\'' || c == '’';
                let inside = i > 0 && i + 1 < chars.len();
                // (an accent of its own, or where a word may be broken)
                let part = is_combining_mark(chars[i]) || chars[i] == '\u{ad}';
                chars[i].is_alphanumeric()
                    || part && i > 0
                    || quote(chars[i]) && inside && chars[i - 1].is_alphabetic() && chars[i + 1].is_alphabetic()
            };
            // an address, a file, a citation: "a@b.de", "lib.typ", "a_b"
            if word.text.contains(['@', '_', '/', '\\']) || word.text.contains("://") || chars.len() > LONG {
                return true;
            }
            let mut i = 0;
            while i < chars.len() {
                let start = i;
                while i < chars.len() && letter(i) {
                    i += 1;
                }
                if i > start && !special(&chars[start..i]) && !self.fine(lang, &chars, start, i) {
                    let range = word.at[start].start..word.at[i - 1].end;
                    if let (Some(a), Some(b)) =
                        (lines.byte_to_utf16(range.start), lines.byte_to_utf16(range.end))
                    {
                        out.push((a, b));
                    }
                }
                i = i.max(start + 1);
            }
            true
        });
        out
    }

    fn fine(&self, lang: &str, chars: &[char], start: usize, end: usize) -> bool {
        let text = |a: usize, b: usize| -> String {
            let plain = chars[a..b].iter().filter(|c| **c != '\u{ad}').map(|c| if *c == '’' { '\'' } else { *c });
            plain.nfc().collect()
        };
        let right = |w: &str| self.speller.right(lang, w);
        let word = text(start, end);
        if right(&word) {
            return true;
        }
        let next = chars.get(end);
        let whole = text(0, chars.len());
        let whole = whole.trim_matches(|c: char| !c.is_alphanumeric());
        let hyphen = |c: Option<&char>| c == Some(&'-');
        // "bzw.", "co-author", "Verarbeitungs-" (und …), "Newton's", "Andreas'"
        SHORT.contains(&word.to_lowercase().as_str())
            // "pre-processing", "de-duplication"
            || end - start < 4 && hyphen(next) && chars.get(end + 1).is_some_and(|c| c.is_alphabetic())
            || next == Some(&'.') && right(&format!("{word}."))
            || whole != word && whole.contains('-') && right(whole)
            || hyphen(next) && lang == "de" && word.strip_suffix('s').is_some_and(|w| w.len() > 2 && right(w))
            || word.strip_suffix("'s").is_some_and(right)
            || start > 0 && chars[start - 1] == '-' && lang == "de" && {
                // the second half of a compound may be a noun written small, or the other way round
                let mut c = word.chars();
                let first = c.next().map(|f| f.to_uppercase().collect::<String>()).unwrap_or_default();
                right(&(first + c.as_str()))
            }
    }

    /// What a word could have been, the best first. Can take half a second.
    pub fn suggest(&self, word: &str) -> Vec<String> {
        let mut out = vec![];
        let word: String = word.chars().filter(|c| *c != '\u{ad}').nfc().collect();
        if word.chars().count() > LONG_TO_SUGGEST {
            return out;
        }
        if let Some(d) = wanted(self.lang()).first().and_then(|d| self.speller.dictionaries.get(*d)) {
            d.suggest(&word, &mut out);
        }
        out.truncate(5);
        out
    }
}

/// `#text(lang: "fr")[…]` in a document of another language, or a bibliography's key.
fn foreign(node: &LinkedNode, lang: &str) -> bool {
    if node.kind() != SyntaxKind::FuncCall {
        return false;
    }
    let Some(call) = node.cast::<ast::FuncCall>() else { return false };
    call.args().items().any(|arg| match arg {
        ast::Arg::Named(n) if n.name().as_str() == "lang" => {
            matches!(n.expr(), ast::Expr::Str(s) if s.get() != lang)
        }
        _ => false,
    })
}
