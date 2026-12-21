use std::{
    collections::HashMap,
    io::{Cursor, Read},
    time::Instant,
};

use zip::{ZipArchive, result::ZipError};

use super::{Failure, MAX_PAGES, MEGABYTE, xml::Element};

const PRESENTATION: &str = "ppt/presentation.xml";
/// A few kilobytes of a crafted archive can inflate to gigabytes.
const MAX_PART_MEGABYTES: u64 = 20;
const MAX_INFLATED_MEGABYTES: u64 = 200;

pub fn is_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04")
}

/// Office wraps a password-protected presentation in the container of the old binary formats. An
/// old `.ppt` renamed to `.pptx` is such a container too, without this stream.
pub fn is_protected(bytes: &[u8]) -> bool {
    let stream: Vec<u8> = "EncryptedPackage"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    bytes.starts_with(&[0xd0, 0xcf, 0x11, 0xe0])
        && bytes.windows(stream.len()).any(|window| window == stream)
}

pub fn slides(bytes: &[u8], stop: Instant) -> Result<Vec<String>, Failure> {
    let mut archive = Archive {
        zip: ZipArchive::new(Cursor::new(bytes)).map_err(|_| Failure::Damaged)?,
        room: MAX_INFLATED_MEGABYTES * MEGABYTE,
    };
    // Another kind of archive, for example a renamed `.docx`.
    let presentation = archive
        .find(PRESENTATION)?
        .ok_or(Failure::UnsupportedFormat)?;
    let ids: Vec<&str> = presentation
        .descendant(&["presentation", "sldIdLst"])
        .into_iter()
        .flat_map(Element::elements)
        .map(|slide| slide.prefixed_attribute("id").ok_or(Failure::Damaged))
        .collect::<Result<_, _>>()?;
    if ids.len() > MAX_PAGES {
        return Err(Failure::TooManyPages);
    }
    let relationships = archive.relationships(PRESENTATION)?;
    ids.iter()
        .map(|id| {
            if Instant::now() >= stop {
                return Err(Failure::TooSlow);
            }
            let slide = relationships
                .iter()
                .find(|relationship| relationship.id == *id)
                .ok_or(Failure::Damaged)?;
            slide_text(&mut archive, &slide.part)
        })
        .collect()
}

/// The slide in reading order, then what the lecturer wrote in the speaker notes.
fn slide_text(archive: &mut Archive, part: &str) -> Result<String, Failure> {
    let slide = archive.part(part)?;
    let mut diagrams = HashMap::new();
    let mut notes = Vec::new();
    for relationship in archive.relationships(part)? {
        match relationship.kind.as_str() {
            "diagramData" => {
                let diagram = archive.part(&relationship.part)?;
                let mut lines = Vec::new();
                push_lines(&diagram, &HashMap::new(), &mut lines);
                lines.retain(|line| !line.trim().is_empty());
                diagrams.insert(relationship.id, lines);
            }
            "notesSlide" => push_notes(&archive.part(&relationship.part)?, &mut notes),
            _ => {}
        }
    }
    let mut lines = Vec::new();
    push_lines(&slide, &diagrams, &mut lines);
    lines.append(&mut notes);
    Ok(lines.join("\n"))
}

fn placeholder(shape: &Element) -> Option<&str> {
    shape
        .descendant(&["nvSpPr", "nvPr", "ph"])?
        .attribute("type")
}

fn push_lines(element: &Element, diagrams: &HashMap<String, Vec<String>>, lines: &mut Vec<String>) {
    match element.name.as_str() {
        // The same content again, for programs that do not know the newer one.
        "Fallback" => {}
        "sp" if matches!(placeholder(element), Some("sldNum" | "dt" | "ftr")) => {}
        "p" => lines.push(inline_text(element)),
        "tr" => {
            let cells: Vec<String> = element
                .elements()
                .filter(|cell| cell.name == "tc")
                .map(cell_text)
                .collect();
            lines.push(cells.join("\t"));
        }
        "relIds" => lines.extend(
            element
                .prefixed_attribute("dm")
                .and_then(|id| diagrams.get(id))
                .into_iter()
                .flatten()
                .cloned(),
        ),
        _ => element
            .elements()
            .for_each(|child| push_lines(child, diagrams, lines)),
    }
}

/// A row is one line, so the paragraphs of a cell share it.
fn cell_text(cell: &Element) -> String {
    let mut lines = Vec::new();
    push_lines(cell, &HashMap::new(), &mut lines);
    lines
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Only the body: the notes page also repeats the slide number, the date and the header.
fn push_notes(element: &Element, lines: &mut Vec<String>) {
    if element.name != "sp" {
        element
            .elements()
            .for_each(|child| push_notes(child, lines));
    } else if placeholder(element) == Some("body") {
        push_lines(element, &HashMap::new(), lines);
    }
}

fn inline_text(element: &Element) -> String {
    match element.name.as_str() {
        "Fallback" => String::new(),
        "t" => element.own_text().collect(),
        "br" => "\n".to_owned(),
        _ => formula(element)
            .unwrap_or_else(|| element.elements().map(inline_text).collect::<String>()),
    }
}

/// The parts of Office Math whose layout carries meaning. Without it, a fraction bar disappears and
/// "ΔQ over Q" reads "ΔQQ".
fn formula(element: &Element) -> Option<String> {
    let part = |name: &str| element.child(name).map(inline_text).unwrap_or_default();
    let grouped = |name: &str| group(part(name));
    let setting = |properties: &str, name: &str, default: &str| {
        element
            .descendant(&[properties, name])
            .and_then(|setting| setting.prefixed_attribute("val"))
            .unwrap_or(default)
            .to_owned()
    };
    Some(match element.name.as_str() {
        "f" => format!("{}/{}", grouped("num"), grouped("den")),
        "sSup" => format!("{}^{}", grouped("e"), grouped("sup")),
        "sSub" => format!("{}_{}", grouped("e"), grouped("sub")),
        "sSubSup" => format!("{}_{}^{}", grouped("e"), grouped("sub"), grouped("sup")),
        "limLow" => format!("{}_{} ", part("e"), grouped("lim")),
        "func" => format!("{} {}", part("fName").trim_end(), part("e")),
        "rad" => match part("deg") {
            degree if degree.trim().is_empty() => format!("√{}", grouped("e")),
            degree => format!("√[{degree}]{}", grouped("e")),
        },
        "nary" => {
            let bound = |mark: char, name: &str| match grouped(name) {
                limit if limit.is_empty() => limit,
                limit => format!("{mark}{limit}"),
            };
            let symbol = setting("naryPr", "chr", "∫");
            let (from, to) = (bound('_', "sub"), bound('^', "sup"));
            format!("{symbol}{from}{to} {}", part("e"))
        }
        "d" => {
            let items: Vec<String> = element
                .elements()
                .filter(|item| item.name == "e")
                .map(inline_text)
                .collect();
            let items = items.join(&setting("dPr", "sepChr", "|"));
            let (open, close) = (setting("dPr", "begChr", "("), setting("dPr", "endChr", ")"));
            format!("{open}{items}{close}")
        }
        _ => return None,
    })
}

fn group(operand: String) -> String {
    if operand.chars().all(char::is_alphanumeric) {
        operand
    } else {
        format!("({operand})")
    }
}

struct Relationship {
    id: String,
    kind: String,
    part: String,
}

struct Archive<'a> {
    zip: ZipArchive<Cursor<&'a [u8]>>,
    /// Bytes that may still be inflated.
    room: u64,
}

impl Archive<'_> {
    fn part(&mut self, name: &str) -> Result<Element, Failure> {
        self.find(name)?.ok_or(Failure::Damaged)
    }

    /// Counts the bytes as they inflate, because the sizes in the archive are only a claim.
    fn find(&mut self, name: &str) -> Result<Option<Element>, Failure> {
        let part = match self.zip.by_name(name) {
            Ok(part) => part,
            Err(ZipError::FileNotFound) => return Ok(None),
            Err(_) => return Err(Failure::Damaged),
        };
        let (cap, megabytes) = if self.room < MAX_PART_MEGABYTES * MEGABYTE {
            (self.room, MAX_INFLATED_MEGABYTES)
        } else {
            (MAX_PART_MEGABYTES * MEGABYTE, MAX_PART_MEGABYTES)
        };
        let mut xml = Vec::new();
        part.take(cap + 1)
            .read_to_end(&mut xml)
            .map_err(|_| Failure::Damaged)?;
        let size = xml.len() as u64;
        if size > cap {
            return Err(Failure::TooLarge { megabytes });
        }
        self.room -= size;
        Element::parse(&xml).map(Some)
    }

    fn relationships(&mut self, part: &str) -> Result<Vec<Relationship>, Failure> {
        let (folder, file) = part.rsplit_once('/').unwrap_or(("", part));
        let Some(document) = self.find(&format!("{folder}/_rels/{file}.rels"))? else {
            return Ok(Vec::new());
        };
        let entries = document
            .child("Relationships")
            .into_iter()
            .flat_map(Element::elements);
        entries
            .filter(|entry| entry.attribute("TargetMode") != Some("External"))
            .map(|entry| {
                let attribute = |name| entry.attribute(name).ok_or(Failure::Damaged);
                Ok(Relationship {
                    id: attribute("Id")?.to_owned(),
                    kind: last_segment(attribute("Type")?).to_owned(),
                    part: resolve(folder, attribute("Target")?).ok_or(Failure::Damaged)?,
                })
            })
            .collect()
    }
}

fn last_segment(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// `None` when the target leaves the archive.
fn resolve(folder: &str, target: &str) -> Option<String> {
    let base = if target.starts_with('/') { "" } else { folder };
    let mut path = Vec::new();
    for segment in base.split('/').chain(target.split('/')) {
        match segment {
            "" | "." => {}
            ".." => {
                path.pop()?;
            }
            _ => path.push(segment),
        }
    }
    Some(path.join("/"))
}
