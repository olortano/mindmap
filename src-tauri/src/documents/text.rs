use encoding_rs::{Encoding, UTF_8, WINDOWS_1250};
use unicode_normalization::UnicodeNormalization;

use super::Failure;

/// Old Polish notes are often in Windows-1250, which has no mark of its own. Every byte sequence
/// is valid in it, so it comes last.
pub fn decode(bytes: &[u8]) -> Result<String, Failure> {
    if Encoding::for_bom(bytes).is_none() && bytes.contains(&0) {
        return Err(Failure::UnsupportedFormat);
    }
    let fallback = match str::from_utf8(bytes) {
        Ok(_) => UTF_8,
        Err(_) => WINDOWS_1250,
    };
    // `decode` lets a byte order mark override the fallback.
    Ok(fallback.decode(bytes).0.into_owned())
}

pub fn clean(text: &str) -> String {
    let normalized: String = text
        .replace("\r\n", "\n")
        .chars()
        .map(|character| {
            if ends_line(character) {
                '\n'
            } else {
                character
            }
        })
        .filter(|&character| is_text(character))
        .nfc()
        .collect();
    let mut cleaned = String::with_capacity(normalized.len());
    let mut empty_lines = 0;
    for line in normalized.lines().map(str::trim_end) {
        empty_lines = if line.is_empty() { empty_lines + 1 } else { 0 };
        if empty_lines < 2 {
            cleaned.push_str(line);
            cleaned.push('\n');
        }
    }
    cleaned.trim().to_owned()
}

fn ends_line(character: char) -> bool {
    matches!(
        character,
        '\r' | '\u{b}' | '\u{c}' | '\u{85}' | '\u{2028}' | '\u{2029}'
    )
}

/// PDF fonts without a proper character map give replacement and private-use characters.
fn is_text(character: char) -> bool {
    match character {
        '\n' | '\t' => true,
        '\u{fffd}'
        | '\u{e000}'..='\u{f8ff}'
        | '\u{f0000}'..='\u{ffffd}'
        | '\u{100000}'..='\u{10fffd}' => false,
        _ => !character.is_control(),
    }
}
