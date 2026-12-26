use wolframe_core::Core;

/// A document of these files, with Typst's fonts.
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
