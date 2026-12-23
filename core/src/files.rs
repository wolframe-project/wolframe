//! A file of a document or a package.

use std::ops::Range;

use typst::diag::{FileError, FileResult};
use typst::foundations::Bytes;
use typst::syntax::{FileId, Lines, Source};

pub enum File {
    /// Parsed once and then edited in place, so that a keystroke only reparses around it.
    Typst(Source),
    /// Other text (bibliography, data): edited like the above, but not parsed.
    Text(Lines<String>),
    Binary(Bytes),
}

impl File {
    pub fn new(id: FileId, data: Vec<u8>) -> Self {
        match String::from_utf8(data) {
            Ok(text) if id.vpath().extension() == Some("typ") => Self::Typst(Source::new(id, text)),
            Ok(text) => Self::Text(Lines::new(text)),
            Err(e) => Self::Binary(Bytes::new(e.into_bytes())),
        }
    }

    pub fn text(&self) -> Option<&str> {
        self.lines().map(|l| l.text())
    }

    pub fn lines(&self) -> Option<&Lines<String>> {
        match self {
            Self::Typst(source) => Some(source.lines()),
            Self::Text(lines) => Some(lines),
            Self::Binary(_) => None,
        }
    }

    pub fn bytes(&self) -> Bytes {
        match self {
            Self::Typst(source) => Bytes::from_string(source.clone()),
            Self::Text(lines) => Bytes::from_string(lines.clone()),
            Self::Binary(bytes) => bytes.clone(),
        }
    }

    pub fn source(&self, id: FileId) -> FileResult<Source> {
        match self {
            Self::Typst(source) => Ok(source.clone()),
            Self::Text(lines) => Ok(Source::new(id, lines.text().to_string())),
            Self::Binary(_) => Err(FileError::InvalidUtf8),
        }
    }

    pub fn edit(&mut self, from: usize, to: usize, text: &str) -> Result<(), String> {
        let lines = self.lines().ok_or("not a text file")?;
        let range = to_bytes(lines, from)
            .zip(to_bytes(lines, to))
            .filter(|(a, b)| a <= b)
            .map(|(a, b)| a..b)
            .ok_or_else(|| format!("{from}..{to} is outside the text ({})", lines.len_utf16()))?;
        match self {
            Self::Typst(source) => {
                source.edit(range, text);
            }
            Self::Text(lines) => lines.edit(range, text),
            Self::Binary(_) => unreachable!("has no lines"),
        }
        Ok(())
    }
}

/// None when the position is outside the text or in the middle of a character.
pub fn to_bytes(lines: &Lines<String>, utf16: usize) -> Option<usize> {
    let byte = lines.utf16_to_byte(utf16)?;
    (lines.byte_to_utf16(byte) == Some(utf16)).then_some(byte)
}

pub fn to_utf16(text: &str, range: Range<usize>) -> Option<Range<usize>> {
    let count = |s: &str| s.encode_utf16().count();
    let from = count(text.get(..range.start)?);
    Some(from..from + count(text.get(range)?))
}
