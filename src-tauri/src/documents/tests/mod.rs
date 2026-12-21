mod pdf;
mod pptx;

use std::{fs, path::PathBuf, process::Command, sync::mpsc};

use serde_json::{Value, json};

use super::*;

/// The values the TypeScript tests read, so both sides test the same contract.
fn shared_document(kind: &str) -> Value {
    let documents: Value = serde_json::from_str(include_str!(
        "../../../../src/testing/extracted-documents.json"
    ))
    .unwrap();
    documents[kind].clone()
}

fn reply(name: &str, bytes: &[u8]) -> Value {
    serde_json::to_value(extract(name, bytes).unwrap()).unwrap()
}

fn page_texts(name: &str, bytes: &[u8]) -> Vec<String> {
    let document = extract(name, bytes).unwrap();
    document.pages.into_iter().map(|page| page.text).collect()
}

fn failure(name: &str, bytes: &[u8]) -> Failure {
    extract(name, bytes).unwrap_err()
}

/// Truncates `original` or damages random bytes of it, and reads the file that `build` makes of it.
/// Any answer is fine. A panic that escapes fails the test, and a stack overflow ends the test run.
fn survives_damage(name: &str, original: &[u8], build: impl Fn(Vec<u8>) -> Vec<u8>) {
    let mut state = 42_u64;
    let mut random = |below: usize| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        (state >> 33) as usize % below
    };
    let mut refused = 0;
    for round in 0..400 {
        let mut bytes = original.to_vec();
        if round % 4 == 0 {
            bytes.truncate(random(original.len()));
        } else {
            for _ in 0..=random(8) {
                let position = random(bytes.len());
                bytes[position] = random(256) as u8;
            }
        }
        refused += usize::from(extract(name, &build(bytes)).is_err());
    }
    assert!(refused > 0, "the damage never reached the reader");
}

struct TemporaryFolder(PathBuf);

impl TemporaryFolder {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("mindmap-{name}-{}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for TemporaryFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn markdown_and_text_match_the_shared_documents() {
    let markdown = "# Odwołanie\r\n\r\n\r\n\r\n- termin: **14 dni**  \r\n- wnosi strona\r\n";
    assert_eq!(
        reply("notatki.md", markdown.as_bytes()),
        shared_document("markdown")
    );
    let text = "Zażółć gęślą jaźń.\nKworum to połowa członków.";
    assert_eq!(
        reply("notatki.txt", text.as_bytes()),
        shared_document("text")
    );
}

#[test]
fn text_in_every_usual_encoding_reads_the_same() {
    let text = "Zażółć gęślą jaźń.\nKworum to połowa członków.";
    let windows_1250 = encoding_rs::WINDOWS_1250.encode(text).0.into_owned();
    let with_bom = format!("\u{feff}{text}");
    let little_endian = with_bom.encode_utf16().flat_map(u16::to_le_bytes);
    let big_endian = with_bom.encode_utf16().flat_map(u16::to_be_bytes);
    for bytes in [
        windows_1250,
        with_bom.clone().into_bytes(),
        little_endian.collect(),
        big_endian.collect(),
    ] {
        assert_eq!(reply("notatki.TXT", &bytes)["pages"][0]["text"], text);
    }
}

#[test]
fn text_is_cleaned() {
    for (raw, clean) in [
        ("a\r\nb\rc\u{2028}d\u{b}e", "a\nb\nc\nd\ne"),
        ("z\u{307}o\u{301}l\u{f8ff}\u{fffd}\u{200b}", "żól\u{200b}"),
        ("e\u{f0b7}\u{301}", "é"),
        ("a\u{0}\u{7}\tb \t\n  c", "a\tb\n  c"),
        ("\n \na\n\n \n\t\nb\n\n", "a\n\nb"),
    ] {
        assert_eq!(text::clean(raw), clean, "{raw:?}");
    }
}

#[test]
fn a_decomposed_file_name_is_composed() {
    let decomposed = "wyja\u{328}tek.md";
    assert_eq!(reply(decomposed, b"x")["name"], "wyjątek.md");
}

#[test]
fn files_of_another_kind_are_refused() {
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    let old_powerpoint = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1 PowerPoint Document";
    let pdf = pdf::shared_pdf();
    let pptx = pptx::shared_pptx();
    for (name, bytes) in [
        ("slajdy.ppt", old_powerpoint.as_slice()),
        ("slajdy.pptx", old_powerpoint),
        ("slajdy.odp", &pptx),
        ("slajdy.pdf", &pptx),
        ("skrypt.docx", &pptx),
        ("skrypt.pptx", &pdf),
        ("skrypt.pdf", png),
        ("skrypt.pdf", b""),
        ("skrypt.txt", &pdf),
        ("skrypt.md", &pptx),
        ("skrypt.txt", png),
        ("skrypt.txt", b"b\0i\0n\0"),
        ("skrypt", b"text"),
    ] {
        assert_eq!(failure(name, bytes), Failure::UnsupportedFormat, "{name}");
    }
}

#[test]
fn a_file_without_text_is_refused() {
    for bytes in [b"".as_slice(), b" \r\n\t", b"--- ***"] {
        assert_eq!(failure("puste.txt", bytes), Failure::NoText);
    }
}

#[test]
fn a_failure_has_a_code_and_a_limit() {
    for (failure, expected) in [
        (
            Failure::UnsupportedFormat,
            json!({ "code": "unsupported-format", "limit": null }),
        ),
        (
            Failure::TooLarge { megabytes: 50 },
            json!({ "code": "too-large", "limit": 50 }),
        ),
        (
            Failure::TooManyPages,
            json!({ "code": "too-many-pages", "limit": 300 }),
        ),
        (
            Failure::Encrypted,
            json!({ "code": "encrypted", "limit": null }),
        ),
        (
            Failure::Scanned,
            json!({ "code": "scanned", "limit": null }),
        ),
        (Failure::NoText, json!({ "code": "no-text", "limit": null })),
        (
            Failure::Damaged,
            json!({ "code": "damaged", "limit": null }),
        ),
        (Failure::TooSlow, json!({ "code": "too-slow", "limit": 60 })),
        (
            Failure::Unreadable,
            json!({ "code": "unreadable", "limit": null }),
        ),
    ] {
        assert_eq!(serde_json::to_value(failure).unwrap(), expected);
    }
}

#[test]
fn a_file_on_disk_is_known_by_its_name_only() {
    let folder = TemporaryFolder::new("read");
    let path = folder.0.join("notatki.md");
    fs::write(&path, "termin: 14 dni").unwrap();
    let document = serde_json::to_value(read(&path).unwrap()).unwrap();
    assert_eq!(
        document,
        json!({
            "name": "notatki.md",
            "format": "markdown",
            "pages": [{ "number": 1, "text": "termin: 14 dni" }],
        })
    );
    assert_eq!(
        read(&folder.0.join("brak.md")),
        Err(Failure::Unreadable),
        "a file that is gone"
    );
    let subfolder = folder.0.join("folder.md");
    fs::create_dir(&subfolder).unwrap();
    assert_eq!(read(&subfolder), Err(Failure::Unreadable), "a folder");
}

#[test]
fn an_oversized_file_is_refused() {
    let folder = TemporaryFolder::new("oversized");
    for (name, megabytes) in [("a.pdf", 50), ("a.pptx", 50), ("a.md", 5), ("a.txt", 5)] {
        let path = folder.0.join(name);
        // A sparse file: the size without the bytes.
        let file = File::create(&path).unwrap();
        file.set_len(megabytes * MEGABYTE + 1).unwrap();
        assert_eq!(read(&path), Err(Failure::TooLarge { megabytes }), "{name}");
        // At the limit the size is fine, and the zeros are no document.
        file.set_len(megabytes * MEGABYTE).unwrap();
        assert_eq!(read(&path), Err(Failure::UnsupportedFormat), "{name}");
    }
}

#[cfg(unix)]
#[test]
fn an_oversized_file_is_not_even_opened() {
    use std::os::unix::fs::PermissionsExt;

    let folder = TemporaryFolder::new("closed");
    let path = folder.0.join("a.pdf");
    let file = File::create(&path).unwrap();
    file.set_len(50 * MEGABYTE + 1).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    assert_eq!(read(&path), Err(Failure::TooLarge { megabytes: 50 }));
}

#[cfg(unix)]
#[test]
fn a_file_that_grows_cannot_pass_the_limit() {
    // `/dev/zero` claims to be empty and never ends.
    let folder = TemporaryFolder::new("endless");
    let path = folder.0.join("a.txt");
    std::os::unix::fs::symlink("/dev/zero", &path).unwrap();
    assert_eq!(read(&path), Err(Failure::TooLarge { megabytes: 5 }));
}

#[test]
fn a_reader_past_the_deadline_is_left_behind() {
    let (release, blocked) = mpsc::channel::<()>();
    let started = Instant::now();
    let result = contained(Duration::from_millis(20), move |_| {
        let _ = blocked.recv();
        Ok(())
    });
    assert_eq!(result, Err(Failure::TooSlow));
    assert!(started.elapsed() < Duration::from_secs(10));
    drop(release);
}

#[test]
fn readers_stop_by_themselves_after_the_deadline() {
    let past = Instant::now();
    let pdf = super::pdf::pages(&pdf::shared_pdf(), past);
    let pptx = super::pptx::slides(&pptx::shared_pptx(), past);
    assert_eq!(pdf, Err(Failure::TooSlow));
    assert_eq!(pptx, Err(Failure::TooSlow));
}

/// Runs itself in a second process, because the panic hook and stderr belong to the whole process.
#[test]
fn a_reader_panic_is_contained_and_does_not_quote_the_document() {
    const CHILD: &str = "MINDMAP_TEST_READER_PANIC";
    if std::env::var_os(CHILD).is_some() {
        let result = contained::<()>(DEADLINE, |_| panic!("the text of the document"));
        assert_eq!(result, Err(Failure::Damaged));
        let other = thread::spawn(|| panic!("a panic elsewhere"));
        assert!(other.join().is_err());
        return;
    }
    let test = thread::current().name().unwrap().to_owned();
    let child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", &test, "--nocapture"])
        .env(CHILD, "1")
        .output()
        .unwrap();
    let output = String::from_utf8_lossy(&[child.stdout, child.stderr].concat()).into_owned();
    assert!(child.status.success(), "{output}");
    assert!(output.contains("1 passed"), "{output}");
    assert!(output.contains("a panic elsewhere"), "{output}");
    assert!(!output.contains("the text of the document"), "{output}");
}
