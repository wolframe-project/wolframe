//! Packages, fetched from our own server: `@preview` from its cache of Typst Universe, the
//! others, one for each user, from the documents that are packages.

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::sync::{Arc, Mutex};

use typst::diag::{FileError, FileResult, PackageError};
use typst::syntax::package::PackageSpec;
use typst::syntax::{FileId, RootedPath, VirtualPath, VirtualRoot};

use crate::files::File;

/// Gets a URL path of our server; None = not there. Called while Typst compiles, so it blocks.
pub type Fetch = Box<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>;

type Files = HashMap<FileId, File>;

pub struct Packages {
    fetch: Fetch,
    loaded: Mutex<HashMap<PackageSpec, Result<Arc<Files>, PackageError>>>,
    /// Asked for since `take_used`, as written in an import.
    used: Mutex<BTreeSet<String>>,
}

impl Packages {
    pub fn new(fetch: Fetch) -> Self {
        Self { fetch, loaded: Mutex::default(), used: Mutex::default() }
    }

    pub fn forget_failed(&self) {
        self.loaded.lock().unwrap().retain(|_, r| r.is_ok());
    }

    /// Fetched again at its next use.
    pub fn forget(&self, spec: &PackageSpec) {
        self.loaded.lock().unwrap().remove(spec);
    }

    /// Typst asks for every file it needs in each compile, also for what it has in its cache.
    pub fn take_used(&self) -> BTreeSet<String> {
        std::mem::take(&mut self.used.lock().unwrap())
    }

    /// Runs `f` with a file of a package, loading the package at its first use.
    pub fn with<T>(
        &self,
        spec: &PackageSpec,
        id: FileId,
        f: impl FnOnce(&File) -> FileResult<T>,
    ) -> FileResult<T> {
        self.used.lock().unwrap().insert(spec.to_string());
        let files = self
            .loaded
            .lock()
            .unwrap()
            .entry(spec.clone())
            .or_insert_with(|| self.load(spec).map(Arc::new))
            .clone()
            .map_err(FileError::Package)?;
        match files.get(&id) {
            Some(file) => f(file),
            None => Err(FileError::NotFound(id.vpath().get_without_slash().into())),
        }
    }

    fn load(&self, spec: &PackageSpec) -> Result<Files, PackageError> {
        let url = format!("/packages/{}/{}-{}.tar.gz", spec.namespace, spec.name, spec.version);
        let data = (self.fetch)(&url).ok_or_else(|| PackageError::NotFound(spec.clone()))?;
        let malformed = |e: std::io::Error| PackageError::MalformedArchive(Some(e.to_string().into()));
        let mut files = Files::new();
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(&data[..]));
        for entry in archive.entries().map_err(malformed)? {
            let mut entry = entry.map_err(malformed)?;
            if !entry.header().entry_type().is_file() {
                continue;
            }
            let path = entry.path().map_err(malformed)?.to_string_lossy().into_owned();
            let Ok(path) = VirtualPath::new(&path) else { continue };
            let id = RootedPath::new(VirtualRoot::Package(spec.clone()), path).intern();
            let mut data = vec![];
            entry.read_to_end(&mut data).map_err(malformed)?;
            files.insert(id, File::new(id, data));
        }
        Ok(files)
    }
}
