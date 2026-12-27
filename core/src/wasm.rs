//! `Core` for JavaScript, to be run in a worker: compiling blocks, and so does fetching packages.
//! The worker defines `wolframeFetch(url)` (a synchronous request) on its global object.

use serde::Serialize;
use wasm_bindgen::prelude::*;

use crate::Core;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = wolframeFetch)]
    fn fetch(url: &str) -> Option<Vec<u8>>;
}

fn js(value: &impl Serialize) -> JsValue {
    // `None` as null, so that a missing field can be told from a misspelt one
    let to = serde_wasm_bindgen::Serializer::new().serialize_missing_as_null(true);
    value.serialize(&to).unwrap_or(JsValue::NULL)
}
fn err(e: String) -> JsValue {
    js_sys::Error::new(&e).into()
}

#[wasm_bindgen(js_name = Core)]
pub struct WasmCore(Core);

#[wasm_bindgen(js_class = Core)]
impl WasmCore {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        console_error_panic_hook::set_once();
        Self(Core::new(Box::new(fetch)))
    }
    #[wasm_bindgen(js_name = addFont)]
    pub fn add_font(&mut self, data: Vec<u8>) {
        self.0.add_font(data);
    }
    #[wasm_bindgen(js_name = setFile)]
    pub fn set_file(&mut self, path: &str, data: Vec<u8>) -> Result<(), JsValue> {
        self.0.set_file(path, data).map_err(err)
    }
    #[wasm_bindgen(js_name = removeFile)]
    pub fn remove_file(&mut self, path: &str) {
        self.0.remove_file(path);
    }
    #[wasm_bindgen(js_name = setMain)]
    pub fn set_main(&mut self, path: &str) -> Result<(), JsValue> {
        self.0.set_main(path).map_err(err)
    }
    #[wasm_bindgen(js_name = setCacheAge)]
    pub fn set_cache_age(&mut self, compiles: usize) {
        self.0.set_cache_age(compiles);
    }
    #[wasm_bindgen(js_name = retryPackages)]
    pub fn retry_packages(&mut self) {
        self.0.retry_packages();
    }
    #[wasm_bindgen(js_name = forgetPackage)]
    pub fn forget_package(&mut self, spec: &str) {
        self.0.forget_package(spec);
    }
    pub fn text(&self, path: &str) -> Option<String> {
        self.0.text(path)
    }
    pub fn edit(&mut self, path: &str, from: usize, to: usize, text: &str) -> Result<(), JsValue> {
        self.0.edit(path, from, to, text).map_err(err)
    }
    pub fn compile(&mut self) -> JsValue {
        let offset = -js_sys::Date::new_0().get_timezone_offset() as i32;
        self.0.set_now(js_sys::Date::now() as i64, offset);
        js(&self.0.compile())
    }
    #[wasm_bindgen(js_name = pageSvg)]
    pub fn page_svg(&self, page: usize) -> Option<String> {
        self.0.page_svg(page)
    }
    pub fn pdf(&self) -> Result<Vec<u8>, JsValue> {
        self.0.pdf().map_err(err)
    }
    pub fn complete(&self, path: &str, pos: usize, explicit: bool) -> JsValue {
        js(&self.0.complete(path, pos, explicit))
    }
    pub fn hover(&self, path: &str, pos: usize) -> JsValue {
        js(&self.0.hover(path, pos))
    }
    pub fn signature(&self, path: &str, pos: usize) -> JsValue {
        js(&self.0.signature(path, pos))
    }
    pub fn mode(&self, path: &str, pos: usize) -> String {
        self.0.mode(path, pos).into()
    }
    pub fn outline(&self) -> JsValue {
        js(&self.0.outline())
    }
    pub fn slides(&self) -> JsValue {
        js(&self.0.slides())
    }
    pub fn words(&self, path: &str, ranges: JsValue) -> usize {
        self.0.words(path, &serde_wasm_bindgen::from_value::<Vec<_>>(ranges).unwrap_or_default())
    }
    pub fn named(&self, path: &str, pos: usize) -> JsValue {
        js(&self.0.named(path, pos))
    }
    pub fn rename(&self, path: &str, pos: usize, new: &str) -> JsValue {
        js(&self.0.rename(path, pos, new))
    }
    pub fn moved(&self, moves: JsValue) -> JsValue {
        js(&self.0.moved(&serde_wasm_bindgen::from_value::<Vec<_>>(moves).unwrap_or_default()))
    }
    #[wasm_bindgen(js_name = addDictionary)]
    pub fn add_dictionary(&mut self, name: &str, aff: &str, dic: &str) -> Result<(), JsValue> {
        self.0.add_dictionary(name, aff, dic).map_err(err)
    }
    #[wasm_bindgen(js_name = setWords)]
    pub fn set_words(&mut self, words: Vec<String>) {
        self.0.set_words(words);
    }
    pub fn misspelt(&self, path: &str, from: usize, to: usize) -> JsValue {
        js(&self.0.misspelt(path, from, to))
    }
    pub fn suggest(&self, word: &str) -> Vec<String> {
        self.0.suggest(word)
    }
    pub fn format(&self, path: &str, from: usize, to: usize) -> JsValue {
        js(&self.0.format(path, from, to))
    }
    pub fn colours(&self, path: &str, from: usize, to: usize) -> JsValue {
        js(&self.0.colours(path, from, to))
    }
    #[wasm_bindgen(js_name = colourNames)]
    pub fn colour_names(&self, path: &str) -> JsValue {
        js(&self.0.colour_names(path))
    }
    pub fn table(&self, path: &str, pos: usize) -> JsValue {
        js(&self.0.table(path, pos))
    }
    #[wasm_bindgen(js_name = tableEdit)]
    pub fn table_edit(&self, path: &str, pos: usize, op: JsValue) -> Result<JsValue, JsValue> {
        let op = serde_wasm_bindgen::from_value(op).map_err(|e| err(e.to_string()))?;
        Ok(js(&self.0.table_edit(path, pos, &op)))
    }
    #[wasm_bindgen(js_name = copiedCells)]
    pub fn copied_cells(&self, text: &str) -> JsValue {
        js(&crate::copied_cells(text))
    }
    pub fn definition(&self, path: &str, pos: usize) -> JsValue {
        js(&self.0.definition(path, pos))
    }
    pub fn highlight(&self, path: &str, from: usize, to: usize) -> JsValue {
        js(&self.0.highlight(path, from, to))
    }
    #[wasm_bindgen(js_name = jumpFromClick)]
    pub fn jump_from_click(&self, page: usize, x: f64, y: f64) -> JsValue {
        js(&self.0.jump_from_click(page, x, y))
    }
    #[wasm_bindgen(js_name = jumpFromCursor)]
    pub fn jump_from_cursor(&self, path: &str, pos: usize) -> JsValue {
        js(&self.0.jump_from_cursor(path, pos))
    }
}
