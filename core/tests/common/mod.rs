use wolframe_core::Core;

/// A document of these files, with Typst's fonts.
#[allow(dead_code)]
pub fn core(files: &[(&str, &str)]) -> Core {
    let mut core = Core::new(Box::new(|_| None));
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    for (path, text) in files {
        core.set_file(path, text.as_bytes().to_vec()).unwrap();
    }
    core
}

/// The same with packages of Typst Universe, downloaded once into `target/packages`.
#[allow(dead_code)]
pub fn with_packages(files: &[(&str, &str)]) -> Core {
    let mut core = Core::new(Box::new(|url| {
        let name = url.strip_prefix("/packages/preview/")?;
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/target/packages");
        let file = format!("{dir}/{name}");
        if !std::path::Path::new(&file).exists() {
            std::fs::create_dir_all(dir).unwrap();
            // (tests run side by side: never half a file under its name)
            let part = format!("{file}.{:?}.part", std::thread::current().id());
            let from = format!("https://packages.typst.org/preview/{name}");
            let ok = std::process::Command::new("curl").args(["-sSfL", "-o", &part, &from]).status();
            assert!(ok.is_ok_and(|s| s.success()), "{from} can't be downloaded");
            std::fs::rename(&part, &file).unwrap();
        }
        std::fs::read(file).ok()
    }));
    for font in typst_assets::fonts() {
        core.add_font(font.to_vec());
    }
    for (path, text) in files {
        core.set_file(path, text.as_bytes().to_vec()).unwrap();
    }
    core
}
