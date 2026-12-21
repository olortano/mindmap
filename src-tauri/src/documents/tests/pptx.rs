use std::io::{Cursor, Write};

use zip::{ZipWriter, write::SimpleFileOptions};

use super::*;

const HIDDEN: &str = "UKRYTY-ZNACZNIK";
const OFFICE: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

fn archive(parts: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, content) in parts {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(content.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn relationships(entries: &[(&str, &str, &str)]) -> String {
    let entries: String = entries
        .iter()
        .map(|(id, kind, target)| {
            format!(r#"<Relationship Id="{id}" Type="{OFFICE}/{kind}" Target="{target}"/>"#)
        })
        .collect();
    format!(r#"<?xml version="1.0" encoding="UTF-8"?><Relationships>{entries}</Relationships>"#)
}

fn slide(shapes: &str) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <p:sld><p:cSld><p:spTree>
          {shapes}
        </p:spTree></p:cSld></p:sld>"#
    )
}

fn shape(placeholder: &str, paragraphs: &[&str]) -> String {
    let paragraphs: String = paragraphs
        .iter()
        .map(|text| format!(r#"<a:p><a:r><a:rPr lang="pl-PL"/><a:t>{text}</a:t></a:r></a:p>"#))
        .collect();
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="2" name="Ksztalt"/><p:cNvSpPr/><p:nvPr>{placeholder}</p:nvPr></p:nvSpPr>
        <p:spPr/><p:txBody><a:bodyPr/>{paragraphs}</p:txBody></p:sp>"#
    )
}

fn text_box(paragraphs: &[&str]) -> String {
    shape("", paragraphs)
}

/// A presentation that shows the slides in the given order. `extra` adds parts, and overrides none.
fn presentation(slides: &[(&str, String)], extra: &[(&str, String)]) -> Vec<u8> {
    let ids: String = (0..slides.len())
        .map(|index| format!(r#"<p:sldId id="{}" r:id="rId{index}"/>"#, 256 + index))
        .collect();
    let main = format!("<p:presentation><p:sldIdLst>{ids}</p:sldIdLst></p:presentation>");
    let targets: Vec<_> = slides
        .iter()
        .enumerate()
        .map(|(index, (target, _))| (format!("rId{index}"), "slide", *target))
        .collect();
    let targets: Vec<_> = targets
        .iter()
        .map(|(id, kind, target)| (id.as_str(), *kind, *target))
        .collect();
    let main_relationships = relationships(&targets);
    let names: Vec<_> = slides
        .iter()
        .map(|(target, _)| match target.strip_prefix('/') {
            Some(absolute) => absolute.to_owned(),
            None => format!("ppt/{target}"),
        })
        .collect();
    let mut parts = vec![
        ("ppt/presentation.xml", main.as_str()),
        ("ppt/_rels/presentation.xml.rels", &main_relationships),
    ];
    parts.extend(
        names
            .iter()
            .zip(slides)
            .map(|(name, (_, content))| (name.as_str(), content.as_str())),
    );
    parts.extend(
        extra
            .iter()
            .map(|(name, content)| (*name, content.as_str())),
    );
    archive(&parts)
}

fn one_slide(shapes: &str) -> Vec<u8> {
    presentation(&[("slides/slide1.xml", slide(shapes))], &[])
}

fn slide_texts(bytes: &[u8]) -> Vec<String> {
    page_texts("a.pptx", bytes)
}

fn table(rows: &[&[&str]]) -> String {
    let rows: String = rows
        .iter()
        .map(|cells| {
            let cells: String = cells
                .iter()
                .map(|cell| format!("<a:tc><a:txBody>{cell}</a:txBody><a:tcPr/></a:tc>"))
                .collect();
            format!("<a:tr>{cells}</a:tr>")
        })
        .collect();
    format!(
        "<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tblGrid/>{rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"
    )
}

fn paragraph(text: &str) -> String {
    format!("<a:p><a:r><a:t>{text}</a:t></a:r></a:p>")
}

pub fn shared_pptx() -> Vec<u8> {
    let cells = [
        "Organ",
        "Skutek",
        "wyższego stopnia",
        "uchyla albo utrzymuje decyzję",
    ]
    .map(paragraph);
    let second = [
        shape(r#"<p:ph type="title"/>"#, &["Termin na odwołanie"]),
        text_box(&["Strona ma 14 dni od doręczenia decyzji."]),
        table(&[&[&cells[0], &cells[1]], &[&cells[2], &cells[3]]]),
        shape(r#"<p:ph type="sldNum" idx="12"/>"#, &["2"]),
    ];
    let notes = [
        shape(r#"<p:ph type="sldImg"/>"#, &[]),
        shape(
            r#"<p:ph type="body" idx="1"/>"#,
            &["Wyjątek: decyzja ostateczna nie podlega odwołaniu."],
        ),
        shape(r#"<p:ph type="sldNum" idx="5"/>"#, &["2"]),
    ];
    presentation(
        &[
            (
                "slides/slide1.xml",
                slide(&text_box(&[
                    "Odwołanie od decyzji",
                    "Postępowanie administracyjne",
                ])),
            ),
            ("slides/slide2.xml", slide(&second.concat())),
        ],
        &[
            (
                "ppt/slides/_rels/slide2.xml.rels",
                relationships(&[("rId1", "notesSlide", "../notesSlides/notesSlide1.xml")]),
            ),
            ("ppt/notesSlides/notesSlide1.xml", slide(&notes.concat())),
        ],
    )
}

#[test]
fn pptx_matches_the_shared_document() {
    assert_eq!(
        reply("odwolanie.pptx", &shared_pptx()),
        shared_document("pptx")
    );
}

#[test]
fn slides_follow_the_presentation_and_not_the_file_names() {
    let bytes = presentation(
        &[
            ("slides/slide3.xml", slide(&text_box(&["pierwszy"]))),
            ("/ppt/slides/slide1.xml", slide(&text_box(&["drugi"]))),
            ("./slides/slide2.xml", slide("")),
        ],
        &[
            ("ppt/slides/slide2.xml", slide("")),
            ("ppt/slides/slide9.xml", slide(&text_box(&["usunięty"]))),
        ],
    );
    assert_eq!(slide_texts(&bytes), ["pierwszy", "drugi", ""]);
}

#[test]
fn slide_text_keeps_its_lines_and_characters() {
    let bytes = one_slide(
        "<p:grpSp><p:sp><p:txBody>
           <a:p><a:r><a:t>Zysk &amp; strata</a:t></a:r><a:br/><a:r><a:t>&#380;ó&#x142;ć &lt;1</a:t></a:r></a:p>
           <a:p><a:endParaRPr/></a:p>
           <a:p><a:r><a:t>ko</a:t></a:r><a:r><a:t>niec</a:t></a:r><a:r><a:t><![CDATA[ > 0]]></a:t></a:r></a:p>
         </p:txBody></p:sp></p:grpSp>",
    );
    assert_eq!(
        slide_texts(&bytes),
        ["Zysk & strata\nżółć <1\n\nkoniec > 0"]
    );
}

#[test]
fn slide_numbers_dates_and_footers_are_skipped() {
    let bytes = one_slide(
        &[
            text_box(&["Treść"]),
            shape(r#"<p:ph type="sldNum"/>"#, &["17"]),
            shape(r#"<p:ph type="dt"/>"#, &["1 X 2026"]),
            shape(r#"<p:ph type="ftr"/>"#, &["Katedra"]),
            shape(r#"<p:ph type="body"/>"#, &["Koniec"]),
        ]
        .concat(),
    );
    assert_eq!(slide_texts(&bytes), ["Treść\nKoniec"]);
}

#[test]
fn a_table_row_is_one_line() {
    let (two_paragraphs, empty) = (paragraph("a") + &paragraph("b"), "<a:p/>");
    let bytes = one_slide(&table(&[
        &[&two_paragraphs, &paragraph("c")],
        &[empty, &paragraph("d")],
    ]));
    assert_eq!(slide_texts(&bytes), ["a b\tc\n\td"]);
}

#[test]
fn smartart_text_stands_where_the_diagram_is() {
    let diagram = |id: &str| {
        format!(
            r#"<p:graphicFrame><a:graphic><a:graphicData><dgm:relIds r:dm="{id}" r:lo="rId8"/></a:graphicData></a:graphic></p:graphicFrame>"#
        )
    };
    let data = |texts: &[&str]| {
        let points: String = texts
            .iter()
            .map(|text| {
                format!(
                    "<dgm:pt><dgm:t><a:bodyPr/>{}</dgm:t></dgm:pt>",
                    paragraph(text)
                )
            })
            .collect();
        format!(
            "<dgm:dataModel><dgm:ptLst>{points}<dgm:pt type=\"pres\"><dgm:t><a:p/></dgm:t></dgm:pt></dgm:ptLst></dgm:dataModel>"
        )
    };
    let shapes = [
        text_box(&["przed"]),
        diagram("rId7"),
        text_box(&["po"]),
        diagram("rId6"),
    ];
    let bytes = presentation(
        &[("slides/slide1.xml", slide(&shapes.concat()))],
        &[
            (
                "ppt/slides/_rels/slide1.xml.rels",
                relationships(&[
                    ("rId6", "diagramData", "../diagrams/data2.xml"),
                    ("rId7", "diagramData", "/ppt/diagrams/data1.xml"),
                ]),
            ),
            ("ppt/diagrams/data1.xml", data(&["wniosek", "decyzja"])),
            ("ppt/diagrams/data2.xml", data(&["skarga"])),
        ],
    );
    assert_eq!(slide_texts(&bytes), ["przed\nwniosek\ndecyzja\npo\nskarga"]);
}

fn math(formula: &str) -> String {
    let bytes = one_slide(&format!(
        r#"<p:sp><p:txBody><a:p><a:r><a:t>Wzór: </a:t></a:r><mc:AlternateContent>
          <mc:Choice Requires="a14"><a14:m><m:oMathPara><m:oMath>{formula}</m:oMath></m:oMathPara></a14:m></mc:Choice>
          <mc:Fallback><a:r><a:t>obraz zamiast wzoru</a:t></a:r></mc:Fallback>
        </mc:AlternateContent></a:p></p:txBody></p:sp>"#
    ));
    slide_texts(&bytes).remove(0)
}

fn run(text: &str) -> String {
    format!("<m:r><m:t>{text}</m:t></m:r>")
}

#[test]
fn formulas_keep_their_meaning_and_are_not_repeated() {
    let fraction = |top: &str, bottom: &str| {
        format!("<m:f><m:fPr/><m:num>{top}</m:num><m:den>{bottom}</m:den></m:f>")
    };
    let elasticity = fraction(
        &fraction(&run("ΔQ"), &run("Q")),
        &fraction(&run("ΔP"), &run("P")),
    );
    assert_eq!(
        math(&(run("E = ") + &elasticity)),
        "Wzór: E = (ΔQ/Q)/(ΔP/P)"
    );
    for (formula, text) in [
        (
            format!(
                "<m:sSup><m:e><m:d><m:dPr/><m:e>{}</m:e></m:d></m:e><m:sup>{}</m:sup></m:sSup>",
                run("1+r"),
                run("n")
            ),
            "Wzór: ((1+r))^n",
        ),
        (
            format!(
                "<m:sSub><m:e>{}</m:e><m:sub>{}</m:sub></m:sSub>",
                run("x"),
                run("i+1")
            ),
            "Wzór: x_(i+1)",
        ),
        (
            format!(
                "<m:rad><m:radPr><m:degHide m:val=\"1\"/></m:radPr><m:deg/><m:e>{}</m:e></m:rad>",
                run("2")
            ),
            "Wzór: √2",
        ),
        (
            format!(
                "<m:nary><m:naryPr><m:chr m:val=\"∑\"/></m:naryPr><m:sub>{}</m:sub><m:sup>{}</m:sup><m:e>{}</m:e></m:nary>",
                run("i=1"),
                run("n"),
                run("xi")
            ),
            "Wzór: ∑_(i=1)^n xi",
        ),
        (
            format!(
                "<m:d><m:dPr><m:begChr m:val=\"|\"/><m:endChr m:val=\"|\"/></m:dPr><m:e>{}</m:e></m:d>",
                run("E")
            ),
            "Wzór: |E|",
        ),
    ] {
        assert_eq!(math(&formula), text);
    }
}

#[test]
fn a_presentation_may_have_300_slides_and_no_more() {
    let mut slides = vec![("slides/slide1.xml", slide(&text_box(&["a"])))];
    let names: Vec<_> = (2..=301)
        .map(|number| format!("slides/slide{number}.xml"))
        .collect();
    slides.extend(names.iter().map(|name| (name.as_str(), slide(""))));
    assert_eq!(
        failure("a.pptx", &presentation(&slides, &[])),
        Failure::TooManyPages
    );
    slides.pop();
    assert_eq!(slide_texts(&presentation(&slides, &[])).len(), 300);
}

/// Sets the uncompressed size that the archive claims for a part, in both of its headers.
fn claim_size(archive: &mut [u8], part: &str, size: u32) {
    let mut claims = 0;
    for (signature, size_at, name_at) in [(b"PK\x03\x04", 22, 30), (b"PK\x01\x02", 24, 46)] {
        for start in 0..archive.len() - name_at - part.len() {
            if archive[start..].starts_with(signature)
                && archive[start + name_at..].starts_with(part.as_bytes())
            {
                archive[start + size_at..][..4].copy_from_slice(&size.to_le_bytes());
                claims += 1;
            }
        }
    }
    assert_eq!(claims, 2);
}

#[test]
fn a_part_that_inflates_past_the_limit_is_refused() {
    let part = slide(&" ".repeat(20 * MEGABYTE as usize));
    let mut bytes = presentation(&[("slides/slide1.xml", part)], &[]);
    assert!(bytes.len() < 100_000);
    assert_eq!(
        failure("a.pptx", &bytes),
        Failure::TooLarge { megabytes: 20 }
    );
    claim_size(&mut bytes, "ppt/slides/slide1.xml", 100);
    assert_eq!(failure("a.pptx", &bytes), Failure::Damaged);
}

#[test]
fn parts_that_inflate_past_the_limit_together_are_refused() {
    let part = slide(&" ".repeat(19 * MEGABYTE as usize));
    let mut slides = vec![("slides/slide1.xml", part)];
    // The same part behind eleven slides.
    slides.extend((1..11).map(|_| ("/ppt/slides/slide1.xml", String::new())));
    let whole = presentation(&slides[..1], &[]);
    assert_eq!(failure("a.pptx", &whole), Failure::NoText);
    let ids: Vec<_> = slides.iter().map(|_| r#"<p:sldId r:id="rId0"/>"#).collect();
    let main = format!(
        "<p:presentation><p:sldIdLst>{}</p:sldIdLst></p:presentation>",
        ids.concat()
    );
    let bytes = archive(&[
        ("ppt/presentation.xml", &main),
        (
            "ppt/_rels/presentation.xml.rels",
            &relationships(&[("rId0", "slide", "slides/slide1.xml")]),
        ),
        ("ppt/slides/slide1.xml", &slides[0].1),
    ]);
    assert_eq!(
        failure("a.pptx", &bytes),
        Failure::TooLarge { megabytes: 200 }
    );
}

#[test]
fn a_password_protected_presentation_is_reported() {
    let mut bytes = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1".to_vec();
    bytes.resize(1024, 0);
    bytes.extend("EncryptedPackage".encode_utf16().flat_map(u16::to_le_bytes));
    assert_eq!(failure("a.pptx", &bytes), Failure::Encrypted);
}

#[test]
fn a_damaged_presentation_is_refused() {
    let bytes = shared_pptx();
    let half = &bytes[..bytes.len() / 2];
    assert_eq!(failure("a.pptx", half), Failure::Damaged);

    let missing = |target| {
        archive(&[
            (
                "ppt/presentation.xml",
                r#"<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>"#,
            ),
            (
                "ppt/_rels/presentation.xml.rels",
                &relationships(&[("rId1", "slide", target)]),
            ),
            ("a.xml", &slide(&text_box(&["poza folderem"]))),
        ])
    };
    assert_eq!(
        failure("a.pptx", &missing("slides/slide1.xml")),
        Failure::Damaged
    );
    assert_eq!(failure("a.pptx", &missing("../../a.xml")), Failure::Damaged);
    assert_eq!(slide_texts(&missing("../a.xml")), ["poza folderem"]);

    for broken in [
        "<p:sld><a:p>",
        "<a></b>",
        "<a>&nieznane;</a>",
        "<a>&#xFFFFFFFF;</a>",
    ] {
        let bytes = presentation(&[("slides/slide1.xml", broken.to_owned())], &[]);
        assert_eq!(failure("a.pptx", &bytes), Failure::Damaged, "{broken}");
    }
    let deep = "<a>".repeat(100_000) + &"</a>".repeat(100_000);
    let bytes = presentation(&[("slides/slide1.xml", deep)], &[]);
    assert_eq!(failure("a.pptx", &bytes), Failure::Damaged);
}

#[test]
fn another_office_file_with_the_wrong_extension_is_refused() {
    let word = archive(&[("word/document.xml", "<w:document/>")]);
    assert_eq!(failure("a.pptx", &word), Failure::UnsupportedFormat);
}

#[test]
fn a_presentation_of_pictures_has_no_text() {
    assert_eq!(failure("a.pptx", &one_slide("<p:pic/>")), Failure::NoText);
    assert_eq!(failure("a.pptx", &presentation(&[], &[])), Failure::NoText);
}

#[test]
fn a_damaged_pptx_never_ends_the_app() {
    survives_damage("a.pptx", &shared_pptx(), |file| file);
    let content = slide(&(text_box(&["Termin: 14 dni"]) + &table(&[&[&paragraph("a &lt; b")]])));
    survives_damage("a.pptx", content.as_bytes(), |content| {
        let content = String::from_utf8_lossy(&content).into_owned();
        presentation(&[("slides/slide1.xml", content)], &[])
    });
}

#[test]
fn only_text_leaves_a_pptx() {
    let shapes = text_box(&["Termin: 14 dni"])
        + r#"<p:pic descr="UKRYTY-ZNACZNIK"><p:blip r:embed="rId1"/></p:pic>"#;
    let bytes = presentation(
        &[("slides/slide1.xml", slide(&shapes))],
        &[
            (
                "docProps/core.xml",
                format!("<cp:coreProperties><dc:creator>{HIDDEN}</dc:creator></cp:coreProperties>"),
            ),
            ("ppt/media/image1.png", HIDDEN.to_owned()),
            (
                "ppt/slides/_rels/slide1.xml.rels",
                relationships(&[("rId1", "image", "../media/image1.png")]),
            ),
        ],
    );
    let reply = reply("a.pptx", &bytes);
    assert_eq!(
        reply,
        json!({
            "name": "a.pptx",
            "format": "pptx",
            "pages": [{ "number": 1, "text": "Termin: 14 dni" }],
        })
    );
    let reply = reply.to_string();
    // The last one is the start of every ZIP archive in base64.
    for forbidden in [HIDDEN, "PK\u{3}\u{4}", "UEsDB"] {
        assert!(!reply.contains(forbidden), "{forbidden:?}");
    }
}
