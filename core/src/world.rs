//! What Typst asks for while it compiles.

use chrono::{DateTime, Datelike, TimeDelta};
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime, Duration};
use typst::syntax::{FileId, Source, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, World};
use typst_ide::IdeWorld;

use crate::Core;
use crate::files::File;

impl Core {
    fn with_file<T>(&self, id: FileId, f: impl FnOnce(&File) -> FileResult<T>) -> FileResult<T> {
        match id.root() {
            VirtualRoot::Package(spec) => self.packages.with(spec, id, f),
            VirtualRoot::Project => match self.files.get(&id) {
                Some(file) => f(file),
                None => Err(FileError::NotFound(id.vpath().get_without_slash().into())),
            },
        }
    }
}

impl World for Core {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }

    fn book(&self) -> &LazyHash<FontBook> {
        &self.book
    }

    fn main(&self) -> FileId {
        self.main
    }

    fn source(&self, id: FileId) -> FileResult<Source> {
        self.with_file(id, |f| f.source(id))
    }

    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.with_file(id, |f| Ok(f.bytes()))
    }

    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.get(index).cloned()
    }

    fn today(&self, offset: Option<Duration>) -> Option<Datetime> {
        let (millis, local) = self.now?;
        let ahead = match offset {
            Some(offset) => TimeDelta::seconds(offset.seconds() as i64),
            None => TimeDelta::minutes(local.into()),
        };
        let t = DateTime::from_timestamp_millis(millis)?.checked_add_signed(ahead)?;
        Datetime::from_ymd(t.year(), t.month() as u8, t.day() as u8)
    }
}

impl IdeWorld for Core {
    fn upcast(&self) -> &dyn World {
        self
    }

    fn files(&self) -> Vec<FileId> {
        self.files.keys().copied().collect()
    }
}
