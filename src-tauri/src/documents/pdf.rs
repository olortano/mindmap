use std::{
    collections::{HashMap, HashSet},
    io::{BufReader, Read},
    time::Instant,
};

use flate2::bufread::ZlibDecoder;
use pdf_extract::{
    Dictionary, Document, Error, Object, ObjectId, PlainTextOutput, Stream,
    content::{Content, Operation},
    dictionary, output_doc_page,
};

use super::{Failure, MAX_PAGES, MEGABYTE, cmap};

const MAX_INFLATED_MEGABYTES: u64 = 500;
const MAX_PAGE_TREE_DEPTH: usize = 256;
const MAX_FORM_DEPTH: usize = 50;
const MAX_FORMS_DRAWN: usize = 100_000;

pub fn is_pdf(bytes: &[u8]) -> bool {
    let start = &bytes[..bytes.len().min(1024)];
    start.windows(5).any(|window| window == b"%PDF-")
}

pub fn pages(bytes: &[u8], stop: Instant) -> Result<Vec<String>, Failure> {
    check_inflated_size(bytes, MAX_INFLATED_MEGABYTES)?;
    let mut document = open(bytes)?;
    let pages = page_ids(&document)?;
    keep_only_text(&mut document, &pages)?;
    simplify_unicode_tables(&mut document);
    (1..=pages.len() as u32)
        .map(|number| {
            if Instant::now() >= stop {
                return Err(Failure::TooSlow);
            }
            let mut text = String::new();
            output_doc_page(&document, &mut PlainTextOutput::new(&mut text), number)
                .map_err(|_| Failure::Damaged)?;
            Ok(text)
        })
        .collect()
}

/// The PDF reader inflates every stream it needs into memory, without a limit. This catches a
/// simple bomb before that. It does not see through encryption or stacked filters, where only the
/// deadline is left. Images are not read, and a scanned book legitimately inflates to gigabytes.
pub fn check_inflated_size(bytes: &[u8], megabytes: u64) -> Result<(), Failure> {
    let mut room = megabytes * MEGABYTE;
    let mut buffer = vec![0; 64 * 1024];
    let keyword = b"stream";
    let starts = bytes
        .windows(keyword.len())
        .enumerate()
        .filter(|(_, window)| window == keyword)
        .map(|(start, _)| start);
    for start in starts {
        let before = &bytes[start.saturating_sub(1024)..start];
        let object = before
            .windows(3)
            .rposition(|window| window == b"obj")
            .map_or(before, |object| &before[object..]);
        if before.ends_with(b"end") || object.windows(6).any(|window| window == b"/Image") {
            continue;
        }
        let data = bytes[start + keyword.len()..].trim_ascii_start();
        let mut inflated = ZlibDecoder::new(BufReader::new(data));
        while let Ok(count @ 1..) = inflated.read(&mut buffer) {
            room = room
                .checked_sub(count as u64)
                .ok_or(Failure::TooLarge { megabytes })?;
        }
    }
    Ok(())
}

fn open(bytes: &[u8]) -> Result<Document, Failure> {
    let document = Document::load_mem(bytes).map_err(|error| match error {
        Error::Decryption(_) | Error::InvalidPassword | Error::UnsupportedSecurityHandler(_) => {
            Failure::Encrypted
        }
        _ => Failure::Damaged,
    })?;
    // Loading already tried the empty password, which opens files that only forbid printing or
    // copying.
    if document.is_encrypted() {
        return Err(Failure::Encrypted);
    }
    Ok(document)
}

fn page_ids(document: &Document) -> Result<Vec<ObjectId>, Failure> {
    let pages: Vec<ObjectId> = document.page_iter().take(MAX_PAGES + 1).collect();
    if pages.len() > MAX_PAGES {
        return Err(Failure::TooManyPages);
    }
    // The reader skips objects it cannot parse, so a damaged file could lose pages silently.
    let promised = document
        .catalog()
        .and_then(|catalog| catalog.get_deref(b"Pages", document))
        .and_then(Object::as_dict)
        .and_then(|tree| tree.get_deref(b"Count", document))
        .and_then(Object::as_i64)
        .map_err(|_| Failure::Damaged)?;
    if pages.is_empty() || (pages.len() as i64) < promised {
        return Err(Failure::Damaged);
    }
    Ok(pages)
}

/// Rewrites the pages so that pdf-extract sees nothing but text.
///
/// It panics on many valid color spaces, runs the pixels of an image as if they were drawing
/// commands, ignores the text operators `'` and `"`, and recurses without a limit into forms that
/// draw themselves and page trees that contain themselves. A stack overflow would end the app.
fn keep_only_text(document: &mut Document, pages: &[ObjectId]) -> Result<(), Failure> {
    let mut forms = Forms::default();
    let mut rewritten = Vec::new();
    for &page in pages {
        let resources = page_resources(document, page)?;
        let stream = TextStream::new(document, &page_content(document, page)?, resources)?;
        forms.follow(document, &stream, 0)?;
        rewritten.push((page, stream));
    }
    for (id, form) in forms.kept {
        let form = Stream::new(
            dictionary! { "Resources" => form.resources },
            form.operators,
        );
        document.set_object(id, form);
    }
    for (id, stream) in rewritten {
        let contents = document.add_object(Stream::new(Dictionary::new(), stream.operators));
        // The page box only flips the vertical axis, so any box gives the same text.
        let page = dictionary! {
            "Type" => "Page",
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
            "Resources" => stream.resources,
            "Contents" => contents,
        };
        document.set_object(id, page);
    }
    Ok(())
}

fn simplify_unicode_tables(document: &mut Document) {
    let tables: HashSet<ObjectId> = document
        .objects
        .values()
        .filter_map(|object| object.as_dict().ok())
        .filter_map(|font| font.get(b"ToUnicode").ok()?.as_reference().ok())
        .collect();
    for id in tables {
        if let Ok(table) = document.get_object_mut(id).and_then(Object::as_stream_mut)
            && let Ok(content) = table.get_plain_content()
        {
            table.set_plain_content(cmap::plain_to_unicode(&content));
        }
    }
}

/// Pages inherit resources from the nodes above them.
fn page_resources(document: &Document, page: ObjectId) -> Result<Object, Failure> {
    let mut node = document
        .get_dictionary(page)
        .map_err(|_| Failure::Damaged)?;
    for _ in 0..MAX_PAGE_TREE_DEPTH {
        if let Some(resources) = own_resources(document, node) {
            return Ok(resources);
        }
        match node
            .get_deref(b"Parent", document)
            .and_then(Object::as_dict)
        {
            Ok(parent) => node = parent,
            Err(_) => return Ok(Dictionary::new().into()),
        }
    }
    Err(Failure::Damaged)
}

fn own_resources(document: &Document, owner: &Dictionary) -> Option<Object> {
    let resources = owner.get(b"Resources").ok()?;
    as_dictionary(document, resources)?;
    Some(resources.clone())
}

fn as_dictionary<'a>(document: &'a Document, object: &'a Object) -> Option<&'a Dictionary> {
    document.dereference(object).ok()?.1.as_dict().ok()
}

/// Unlike lopdf's own `get_page_content`, refuses a page with a missing part.
fn page_content(document: &Document, page: ObjectId) -> Result<Vec<u8>, Failure> {
    let mut content = Vec::new();
    for id in document.get_page_contents(page) {
        let stream = document
            .get_object(id)
            .and_then(Object::as_stream)
            .map_err(|_| Failure::Damaged)?;
        content.extend(plain_content(stream)?);
        content.push(b'\n');
    }
    Ok(content)
}

fn plain_content(stream: &Stream) -> Result<Vec<u8>, Failure> {
    stream.get_plain_content().map_err(|_| Failure::Damaged)
}

/// The text operators of a page or of a form it draws.
struct TextStream {
    operators: Vec<u8>,
    resources: Object,
    forms: Vec<ObjectId>,
}

impl TextStream {
    fn new(document: &Document, content: &[u8], resources: Object) -> Result<Self, Failure> {
        let drawable = as_dictionary(document, &resources)
            .and_then(|resources| resources.get_deref(b"XObject", document).ok())
            .and_then(|drawable| drawable.as_dict().ok());
        let mut forms = Vec::new();
        let mut operations = Vec::new();
        // The lenient parser would drop everything after the first byte it does not understand.
        let content = Content::decode_strict(content).map_err(|_| Failure::Damaged)?;
        for operation in content.operations {
            match operation.operator.as_str() {
                "BT" | "ET" | "Tc" | "Td" | "TD" | "Tf" | "Tj" | "TJ" | "TL" | "Tm" | "Ts"
                | "Tw" | "Tz" | "T*" | "cm" | "q" | "Q" => operations.push(operation),
                "'" => operations.extend(show_on_next_line(operation.operands)),
                "\"" => {
                    let [word_spacing, character_spacing, text] = operation
                        .operands
                        .try_into()
                        .map_err(|_| Failure::Damaged)?;
                    operations.push(Operation::new("Tw", vec![word_spacing]));
                    operations.push(Operation::new("Tc", vec![character_spacing]));
                    operations.extend(show_on_next_line(vec![text]));
                }
                "Do" => {
                    let form = operation
                        .operands
                        .first()
                        .and_then(|name| name.as_name().ok())
                        .and_then(|name| drawable?.get(name).ok()?.as_reference().ok())
                        .filter(|&id| is_form(document, id));
                    if let Some(id) = form {
                        forms.push(id);
                        operations.push(operation);
                    }
                }
                _ => {}
            }
        }
        Ok(Self {
            operators: Content { operations }
                .encode()
                .map_err(|_| Failure::Damaged)?,
            resources,
            forms,
        })
    }
}

fn show_on_next_line(text: Vec<Object>) -> [Operation; 2] {
    [Operation::new("T*", vec![]), Operation::new("Tj", text)]
}

fn is_form(document: &Document, id: ObjectId) -> bool {
    document
        .get_object(id)
        .and_then(Object::as_stream)
        .and_then(|stream| stream.dict.get(b"Subtype"))
        .and_then(Object::as_name)
        .is_ok_and(|subtype| subtype == b"Form")
}

#[derive(Default)]
struct Forms {
    kept: HashMap<ObjectId, TextStream>,
    drawn: usize,
}

impl Forms {
    /// Walks the forms exactly as pdf-extract will, so it also stops at a few forms that draw each
    /// other so often that the text would never end.
    fn follow(
        &mut self,
        document: &Document,
        stream: &TextStream,
        depth: usize,
    ) -> Result<(), Failure> {
        for &id in &stream.forms {
            self.drawn += 1;
            if depth >= MAX_FORM_DEPTH || self.drawn > MAX_FORMS_DRAWN {
                return Err(Failure::Damaged);
            }
            // Out of the map while its own forms are walked. A form that draws itself is read
            // again at every level, until the depth ends it.
            let form = match self.kept.remove(&id) {
                Some(form) => form,
                None => read_form(document, id, &stream.resources)?,
            };
            self.follow(document, &form, depth + 1)?;
            self.kept.insert(id, form);
        }
        Ok(())
    }
}

/// A form without resources of its own uses those of the page. They are written into it, so that
/// its names mean the same during the walk and during the extraction.
fn read_form(document: &Document, id: ObjectId, inherited: &Object) -> Result<TextStream, Failure> {
    let form = document
        .get_object(id)
        .and_then(Object::as_stream)
        .map_err(|_| Failure::Damaged)?;
    let resources = own_resources(document, &form.dict).unwrap_or_else(|| inherited.clone());
    TextStream::new(document, &plain_content(form)?, resources)
}
