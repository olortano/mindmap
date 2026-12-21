use std::fmt::Write;

use pdf_extract::{
    Dictionary, Document, EncryptionState, EncryptionVersion, Object, ObjectId, Permissions,
    Stream, dictionary,
};

use super::*;

const HIDDEN: &str = "UKRYTY-ZNACZNIK";

/// A PDF whose font has no usable codes of its own: only the ToUnicode table gives the letters,
/// as in every PDF that embeds a part of a font.
struct Pdf {
    document: Document,
    tree: ObjectId,
    font: ObjectId,
    resources: ObjectId,
}

impl Pdf {
    fn new() -> Self {
        let mut document = Document::with_version("1.5");
        let tree = document.new_object_id();
        let descriptor = document.add_object(dictionary! {
            "Type" => "FontDescriptor", "FontName" => "Test", "Flags" => 4,
        });
        let descendant = document.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "CIDFontType2", "BaseFont" => "Test",
            "FontDescriptor" => descriptor, "DW" => 500,
        });
        let table = document.add_object(Stream::new(
            Dictionary::new(),
            b"2 beginbfrange\n<0020> <017f> <0020>\n<0394> <0394> <0394>\nendbfrange".to_vec(),
        ));
        let font = document.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type0", "BaseFont" => "Test",
            "Encoding" => "Identity-H", "DescendantFonts" => vec![descendant.into()],
            "ToUnicode" => table,
        });
        let resources = document.add_object(dictionary! {
            "Font" => dictionary! { "F1" => font },
        });
        document.set_object(
            tree,
            dictionary! {
                "Type" => "Pages", "Kids" => Vec::<Object>::new(), "Count" => 0,
                "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
                "Resources" => resources,
            },
        );
        let catalog = document.add_object(dictionary! { "Type" => "Catalog", "Pages" => tree });
        document.trailer.set("Root", catalog);
        Self {
            document,
            tree,
            font,
            resources,
        }
    }

    fn with_pages(contents: &[String]) -> Self {
        let mut pdf = Self::new();
        for content in contents {
            pdf.add_page(content);
        }
        pdf
    }

    fn add_page(&mut self, content: &str) -> ObjectId {
        let mut stream = Stream::new(Dictionary::new(), content.as_bytes().to_vec());
        stream.compress().unwrap();
        let contents = self.document.add_object(stream);
        let page = self.document.add_object(dictionary! {
            "Type" => "Page", "Parent" => self.tree, "Contents" => contents,
        });
        let tree = self.dictionary(self.tree);
        tree.get_mut(b"Kids")
            .and_then(Object::as_array_mut)
            .unwrap()
            .push(page.into());
        let count = tree.get(b"Count").and_then(Object::as_i64).unwrap();
        tree.set("Count", count + 1);
        page
    }

    fn dictionary(&mut self, id: ObjectId) -> &mut Dictionary {
        self.document.get_dictionary_mut(id).unwrap()
    }

    fn add_drawable(&mut self, name: &str, subtype: &str, content: &str) -> ObjectId {
        let stream = Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => subtype,
                "Width" => 1, "Height" => 1, "BitsPerComponent" => 8, "ColorSpace" => "DeviceGray",
            },
            content.as_bytes().to_vec(),
        );
        let id = self.document.add_object(stream);
        let resources = self.dictionary(self.resources);
        if !resources.has(b"XObject") {
            resources.set("XObject", Dictionary::new());
        }
        let drawables = resources.get_mut(b"XObject").unwrap();
        drawables.as_dict_mut().unwrap().set(name, id);
        id
    }

    fn encrypt(&mut self, user_password: &str) {
        let id = Object::string_literal("0123456789abcdef");
        self.document.trailer.set("ID", vec![id.clone(), id]);
        let state = EncryptionState::try_from(EncryptionVersion::V2 {
            document: &self.document,
            owner_password: "wlasciciel",
            user_password,
            key_length: 128,
            permissions: Permissions::empty(),
        })
        .unwrap();
        self.document.encrypt(&state).unwrap();
    }

    fn save(&mut self) -> Vec<u8> {
        let mut bytes = Vec::new();
        self.document.save_to(&mut bytes).unwrap();
        bytes
    }
}

fn show(line: &str) -> String {
    let mut codes = String::new();
    for unit in line.encode_utf16() {
        write!(codes, "{unit:04x}").unwrap();
    }
    format!("<{codes}>")
}

/// Drawing commands for lines of text below each other.
fn lines(lines: &[&str]) -> String {
    let mut content = "BT /F1 12 Tf 50 800 Td".to_owned();
    for line in lines {
        write!(content, " {} Tj 0 -14 Td", show(line)).unwrap();
    }
    content + " ET"
}

pub fn shared_pdf() -> Vec<u8> {
    Pdf::with_pages(&[
        lines(&[
            "Elastyczność cenowa popytu",
            "Prowadzący: dr hab. Jan Kowalski, jan.kowalski@example.edu",
        ]),
        lines(&[
            "Wzór: E = (ΔQ / Q) / (ΔP / P)",
            "Popyt jest elastyczny, gdy |E| > 1.",
        ]),
        String::new(),
    ])
    .save()
}

fn texts(pdf: &mut Pdf) -> Vec<String> {
    page_texts("a.pdf", &pdf.save())
}

#[test]
fn pdf_matches_the_shared_document() {
    assert_eq!(
        reply("elastycznosc.pdf", &shared_pdf()),
        shared_document("pdf")
    );
}

#[test]
fn pdf_printed_by_chrome_is_read() {
    let bytes = include_bytes!("../../../tests/fixtures/chrome-lecture.pdf");
    assert_eq!(
        page_texts("wyklad.PDF", bytes),
        [
            "Zażółć gęślą jaźń\n\nTermin na odwołanie: 14 dni.",
            "E = (ΔQ / Q) / (ΔP / P)",
        ]
    );
}

#[test]
fn a_scanned_pdf_is_recognized() {
    let mut pdf = Pdf::with_pages(&["q 595 0 0 842 0 0 cm /Skan Do Q".to_owned()]);
    pdf.add_drawable("Skan", "Image", "\u{1}\u{2}\u{3}");
    assert_eq!(failure("skan.pdf", &pdf.save()), Failure::Scanned);
}

#[test]
fn a_pdf_may_have_300_pages_and_no_more() {
    let mut pdf = Pdf::with_pages(&vec![lines(&["strona"]); 300]);
    assert_eq!(texts(&mut pdf).len(), 300);
    pdf.add_page("");
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::TooManyPages);
}

#[test]
fn a_password_to_open_is_reported_and_a_password_to_edit_is_not_needed() {
    let mut pdf = Pdf::with_pages(&[lines(&["Termin: 14 dni"])]);
    pdf.encrypt("student");
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::Encrypted);

    let mut pdf = Pdf::with_pages(&[lines(&["Termin: 14 dni"])]);
    pdf.encrypt("");
    let bytes = pdf.save();
    assert!(bytes.windows(8).any(|window| window == b"/Encrypt"));
    assert_eq!(page_texts("a.pdf", &bytes), ["Termin: 14 dni"]);
}

#[test]
fn a_damaged_pdf_is_refused() {
    let bytes = shared_pdf();
    let half = &bytes[..bytes.len() / 2];
    assert_eq!(failure("a.pdf", half), Failure::Damaged);
    assert_eq!(failure("a.pdf", b"%PDF-1.7\n"), Failure::Damaged);
}

#[test]
fn a_pdf_that_lost_a_page_is_refused_instead_of_shortened() {
    let mut pdf = Pdf::with_pages(&[lines(&["pierwsza"])]);
    let second = pdf.add_page(&lines(&["druga"]));
    pdf.document.objects.remove(&second);
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::Damaged);
}

#[test]
fn a_pdf_page_that_lost_its_content_is_refused_instead_of_emptied() {
    let mut pdf = Pdf::with_pages(&[lines(&["pierwsza"])]);
    let second = pdf.add_page(&lines(&["druga"]));
    let contents = pdf.dictionary(second).get(b"Contents");
    let contents = contents.and_then(Object::as_reference).unwrap();
    pdf.document.objects.remove(&contents);
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::Damaged);
}

#[test]
fn a_damaged_pdf_never_ends_the_app() {
    survives_damage("a.pdf", &shared_pdf(), |file| file);
    let content = format!(
        "q 1 0 0 1 5 5 cm {} Q /Ramka Do",
        lines(&["Termin: 14 dni"])
    );
    survives_damage("a.pdf", content.as_bytes(), |content| {
        let mut pdf = Pdf::with_pages(&[String::from_utf8_lossy(&content).into_owned()]);
        pdf.add_drawable("Ramka", "Form", &lines(&["ramka"]));
        pdf.save()
    });
}

#[test]
fn only_text_leaves_a_pdf() {
    let mut pdf = Pdf::with_pages(&[format!("{} /Obraz Do", lines(&["Termin: 14 dni"]))]);
    // The pixels of the image read like a drawing command.
    pdf.add_drawable("Obraz", "Image", &lines(&[HIDDEN]));
    let metadata = pdf.document.add_object(dictionary! {
        "Title" => Object::string_literal(HIDDEN), "Author" => Object::string_literal(HIDDEN),
    });
    pdf.document.trailer.set("Info", metadata);
    let bytes = pdf.save();
    assert!(String::from_utf8_lossy(&bytes).contains(HIDDEN));
    let expected = json!({
        "name": "a.pdf",
        "format": "pdf",
        "pages": [{ "number": 1, "text": "Termin: 14 dni" }],
    });
    let reply = reply("a.pdf", &bytes);
    assert_eq!(reply, expected);
    let reply = reply.to_string();
    // The last one is the start of every PDF in base64.
    for forbidden in [HIDDEN, "%PDF", "JVBERi"] {
        assert!(!reply.contains(forbidden), "{forbidden}");
    }
}

/// The color spaces are valid, and pdf-extract panics on them.
#[test]
fn colors_do_not_get_in_the_way_of_text() {
    let content = format!(
        "/Indeksowana cs 0 sc /Szara CS {}",
        lines(&["Kolorowy tekst"])
    );
    let mut pdf = Pdf::with_pages(&[content]);
    let resources = pdf.resources;
    let palette = Object::string_literal("abc");
    let gray = vec!["CalGray".into(), Object::Null];
    pdf.dictionary(resources).set(
        "ColorSpace",
        dictionary! {
            "Indeksowana" => vec!["Indexed".into(), "DeviceRGB".into(), 0.into(), palette],
            "Szara" => gray,
        },
    );
    assert_eq!(texts(&mut pdf), ["Kolorowy tekst"]);
}

/// pdf-extract knows neither of the two operators that also move to the next line.
#[test]
fn every_text_operator_is_read() {
    let content = format!(
        "BT /F1 12 Tf 14 TL 50 800 Td {} Tj {} ' 0 0 {} \" [{} -500 {}] TJ ET",
        show("pierwszy"),
        show("drugi"),
        show("trzeci"),
        show(" i"),
        show("czwarty"),
    );
    let mut pdf = Pdf::with_pages(&[content]);
    assert_eq!(texts(&mut pdf), ["pierwszy\ndrugi\ntrzeci i czwarty"]);
}

#[test]
fn text_inside_forms_is_read() {
    let mut pdf = Pdf::with_pages(&["/Ramka Do".to_owned(), "/Ramka Do".to_owned()]);
    pdf.add_drawable(
        "Ramka",
        "Form",
        &format!("q {} Q /Srodek Do", lines(&["ramka"])),
    );
    let inner = "BT /F1 12 Tf 50 700 Td <0073> Tj ET";
    pdf.add_drawable("Srodek", "Form", inner);
    assert_eq!(texts(&mut pdf), ["ramka\n\ns", "ramka\n\ns"]);
}

#[test]
fn forms_that_never_end_are_refused() {
    let mut pdf = Pdf::with_pages(&["/A Do".to_owned()]);
    pdf.add_drawable("A", "Form", "/B Do");
    pdf.add_drawable("B", "Form", "/A Do");
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::Damaged);

    // Twelve forms, each drawing the next one ten times.
    let mut pdf = Pdf::with_pages(&["/F0 Do".to_owned()]);
    for level in 0..12 {
        let content = format!("/F{} Do ", level + 1).repeat(10);
        pdf.add_drawable(&format!("F{level}"), "Form", &content);
    }
    pdf.add_drawable("F12", "Form", &lines(&["x"]));
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::Damaged);
}

#[test]
fn a_page_tree_that_contains_itself_is_refused() {
    let mut pdf = Pdf::with_pages(&[lines(&["a"])]);
    let tree = pdf.tree;
    pdf.dictionary(tree).remove(b"Resources");
    pdf.dictionary(tree).set("Parent", tree);
    assert_eq!(failure("a.pdf", &pdf.save()), Failure::Damaged);
}

/// The first entry is from the `cmap` package of LaTeX: a one-byte text in a range. pdf-extract
/// panics on it, and on ranges of ligatures.
#[test]
fn unusual_unicode_tables_are_read() {
    let mut pdf = Pdf::with_pages(&[
        "BT /F1 12 Tf 50 800 Td <0001000200050006000a000b0010> Tj ET".to_owned(),
    ]);
    let table = "/CIDInit /ProcSet findresource begin % <0001> <0001> <0058>\n\
        << /Registry (Adobe) >> def\n\
        1 begincodespacerange <0000> <FFFF> endcodespacerange\n\
        3 beginbfrange <0001> <0002> <C5>\n<0005><0006><006600660069>\n\
        <000a> <000b> [<0105> <0119>] endbfrange\n\
        2 beginbfchar <0010> <D835DC34> <0011> <D835> endbfchar end";
    let id = pdf
        .document
        .add_object(Stream::new(Dictionary::new(), table.as_bytes().to_vec()));
    let font = pdf.font;
    pdf.dictionary(font).set("ToUnicode", id);
    assert_eq!(texts(&mut pdf), ["ÅÆffiffjąę\u{1d434}"]);
}

#[test]
fn a_pdf_that_inflates_past_the_limit_is_refused() {
    let mut pdf = Pdf::with_pages(&[" ".repeat(3 * MEGABYTE as usize)]);
    let bytes = pdf.save();
    assert!(bytes.len() < 100_000);
    let check = super::super::pdf::check_inflated_size;
    assert_eq!(check(&bytes, 2), Err(Failure::TooLarge { megabytes: 2 }));
    assert_eq!(check(&bytes, 4), Ok(()));
}
