//! Reads the text of a document the student picked. Everything happens in memory: no network, no
//! other program, no temporary file. Only text leaves this module, never bytes of the file.

mod cmap;
mod pdf;
mod pptx;
#[cfg(test)]
mod tests;
mod text;
mod xml;

use std::{
    fs::File,
    io::Read,
    path::Path,
    sync::{Once, mpsc},
    thread,
    time::{Duration, Instant},
};

use serde::{Serialize, Serializer};
use unicode_normalization::UnicodeNormalization;

const MEGABYTE: u64 = 1024 * 1024;
const MAX_FILE_MEGABYTES: u64 = 50;
const MAX_TEXT_FILE_MEGABYTES: u64 = 5;
const MAX_PAGES: usize = 300;
const DEADLINE: Duration = Duration::from_secs(60);
const READER_THREAD: &str = "document-reader";
/// The PDF reader and the XML walk are recursive. Their depth is capped, and this leaves room for
/// the largest stack frames of a debug build at that depth.
const READER_STACK_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
pub struct Document {
    name: String,
    format: Format,
    pages: Vec<Page>,
}

#[derive(Debug, PartialEq, Serialize)]
struct Page {
    number: usize,
    text: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Format {
    Pdf,
    Pptx,
    Markdown,
    Text,
}

impl Format {
    fn of(name: &str) -> Option<Self> {
        let (_, extension) = name.rsplit_once('.')?;
        match extension.to_ascii_lowercase().as_str() {
            "pdf" => Some(Self::Pdf),
            "pptx" => Some(Self::Pptx),
            "md" => Some(Self::Markdown),
            "txt" => Some(Self::Text),
            _ => None,
        }
    }

    fn max_megabytes(self) -> u64 {
        match self {
            Self::Pdf | Self::Pptx => MAX_FILE_MEGABYTES,
            Self::Markdown | Self::Text => MAX_TEXT_FILE_MEGABYTES,
        }
    }

    fn check_size(self, bytes: u64) -> Result<(), Failure> {
        let megabytes = self.max_megabytes();
        if bytes > megabytes * MEGABYTE {
            return Err(Failure::TooLarge { megabytes });
        }
        Ok(())
    }
}

/// Why a document gave no text. The page turns the code into a sentence for the student.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Failure {
    UnsupportedFormat,
    TooLarge { megabytes: u64 },
    TooManyPages,
    Encrypted,
    Scanned,
    NoText,
    Damaged,
    TooSlow,
    Unreadable,
}

impl Serialize for Failure {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Reply {
            code: &'static str,
            limit: Option<u64>,
        }
        let (code, limit) = match *self {
            Self::UnsupportedFormat => ("unsupported-format", None),
            Self::TooLarge { megabytes } => ("too-large", Some(megabytes)),
            Self::TooManyPages => ("too-many-pages", Some(MAX_PAGES as u64)),
            Self::Encrypted => ("encrypted", None),
            Self::Scanned => ("scanned", None),
            Self::NoText => ("no-text", None),
            Self::Damaged => ("damaged", None),
            Self::TooSlow => ("too-slow", Some(DEADLINE.as_secs())),
            Self::Unreadable => ("unreadable", None),
        };
        Reply { code, limit }.serialize(serializer)
    }
}

pub fn read(path: &Path) -> Result<Document, Failure> {
    let name = path
        .file_name()
        .ok_or(Failure::Unreadable)?
        .to_string_lossy();
    let format = Format::of(&name).ok_or(Failure::UnsupportedFormat)?;
    let metadata = path.metadata().map_err(|_| Failure::Unreadable)?;
    format.check_size(metadata.len())?;
    let file = File::open(path).map_err(|_| Failure::Unreadable)?;
    let mut bytes = Vec::new();
    // The file can grow after the check above. One byte over the cap is enough for `extract` to
    // refuse it.
    file.take(format.max_megabytes() * MEGABYTE + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::Unreadable)?;
    extract(&name, &bytes)
}

fn extract(name: &str, bytes: &[u8]) -> Result<Document, Failure> {
    let format = Format::of(name).ok_or(Failure::UnsupportedFormat)?;
    format.check_size(bytes.len() as u64)?;
    let texts = match format {
        Format::Pdf if pdf::is_pdf(bytes) => {
            let bytes = bytes.to_vec();
            contained(DEADLINE, move |stop| pdf::pages(&bytes, stop))?
        }
        Format::Pptx if pptx::is_protected(bytes) => return Err(Failure::Encrypted),
        Format::Pptx if pptx::is_zip(bytes) => {
            let bytes = bytes.to_vec();
            contained(DEADLINE, move |stop| pptx::slides(&bytes, stop))?
        }
        Format::Markdown | Format::Text if !pdf::is_pdf(bytes) && !pptx::is_zip(bytes) => {
            vec![text::decode(bytes)?]
        }
        _ => return Err(Failure::UnsupportedFormat),
    };
    let pages: Vec<Page> = texts
        .iter()
        .enumerate()
        .map(|(index, page)| Page {
            number: index + 1,
            text: text::clean(page),
        })
        .collect();
    if !pages
        .iter()
        .any(|page| page.text.contains(char::is_alphanumeric))
    {
        return Err(match format {
            Format::Pdf => Failure::Scanned,
            Format::Pptx | Format::Markdown | Format::Text => Failure::NoText,
        });
    }
    Ok(Document {
        // macOS hands out decomposed names of files from old disks.
        name: name.nfc().collect(),
        format,
        pages,
    })
}

/// Runs a third-party reader on its own thread, so that its panic or endless loop cannot take the
/// app down. `read` gets the moment after which nobody waits for it and should stop by itself.
/// Rust cannot kill a thread: one that never looks at the clock keeps its core and memory until the
/// app quits.
fn contained<T: Send + 'static>(
    deadline: Duration,
    read: impl FnOnce(Instant) -> Result<T, Failure> + Send + 'static,
) -> Result<T, Failure> {
    silence_reader_panics();
    let (sender, receiver) = mpsc::channel();
    let stop = Instant::now() + deadline;
    thread::Builder::new()
        .name(READER_THREAD.to_owned())
        .stack_size(READER_STACK_BYTES)
        .spawn(move || sender.send(read(stop)))
        .map_err(|_| Failure::Unreadable)?;
    match receiver.recv_timeout(deadline) {
        Ok(result) => result,
        Err(mpsc::RecvTimeoutError::Timeout) => Err(Failure::TooSlow),
        // A panic drops the sender.
        Err(mpsc::RecvTimeoutError::Disconnected) => Err(Failure::Damaged),
    }
}

/// The panic message of a document reader can quote the document, and the default hook prints it.
/// The hook is shared by the whole process, so every other thread keeps the one it had.
fn silence_reader_panics() {
    static INSTALLED: Once = Once::new();
    INSTALLED.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |panic| {
            if thread::current().name() != Some(READER_THREAD) {
                previous(panic);
            }
        }));
    });
}
