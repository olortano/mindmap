//! Rewrites the table that maps the character codes of a PDF font to Unicode.
//!
//! The parser inside pdf-extract panics on tables that every PDF viewer accepts. One of them ships
//! with the `cmap` package of LaTeX, so without this no lecture that uses the package and has a
//! formula could be read. The rewritten table has one plain entry per character.

use std::fmt::Write;

/// No font has more characters.
const MAX_ENTRIES: usize = 0x1_0000;

#[derive(Debug, PartialEq)]
enum Token<'a> {
    Hex(Vec<u8>),
    ListStart,
    ListEnd,
    Word(&'a [u8]),
}

pub fn plain_to_unicode(table: &[u8]) -> Vec<u8> {
    let entries = entries(&tokens(table));
    let mut plain = format!("{} beginbfchar\n", entries.len());
    for (code, text) in entries {
        // Writing to a string cannot fail.
        let _ = write!(plain, "<{code:08x}> <");
        for unit in String::from_utf16_lossy(&text).encode_utf16() {
            let _ = write!(plain, "{unit:04x}");
        }
        plain.push_str(">\n");
    }
    plain.push_str("endbfchar\n");
    plain.into_bytes()
}

fn tokens(table: &[u8]) -> Vec<Token<'_>> {
    let mut tokens = Vec::new();
    let mut rest = table.trim_ascii_start();
    while let Some(&first) = rest.first() {
        let length = match first {
            b'%' => length_until(rest, |byte| matches!(byte, b'\r' | b'\n')),
            b'<' if !rest.starts_with(b"<<") => {
                let length = length_until(rest, |byte| byte == b'>');
                tokens.push(Token::Hex(hex(&rest[1..length])));
                (length + 1).min(rest.len())
            }
            b'[' => {
                tokens.push(Token::ListStart);
                1
            }
            b']' => {
                tokens.push(Token::ListEnd);
                1
            }
            _ => {
                let ends = |byte: u8| byte.is_ascii_whitespace() || b"<[]%".contains(&byte);
                let length = 1 + length_until(&rest[1..], ends);
                tokens.push(Token::Word(&rest[..length]));
                length
            }
        };
        rest = rest[length..].trim_ascii_start();
    }
    tokens
}

fn length_until(bytes: &[u8], ends: impl Fn(u8) -> bool) -> usize {
    bytes
        .iter()
        .position(|&byte| ends(byte))
        .unwrap_or(bytes.len())
}

fn hex(digits: &[u8]) -> Vec<u8> {
    let digits: Vec<u8> = digits
        .iter()
        .filter_map(|&digit| char::from(digit).to_digit(16))
        .map(|digit| digit as u8)
        .collect();
    digits
        .chunks(2)
        .map(|pair| pair[0] << 4 | pair.get(1).unwrap_or(&0))
        .collect()
}

fn entries(tokens: &[Token]) -> Vec<(u32, Vec<u16>)> {
    let mut entries = Vec::new();
    let mut rest = tokens;
    let mut in_ranges = false;
    while entries.len() < MAX_ENTRIES {
        rest = match rest {
            [] => break,
            [Token::Word(b"beginbfrange"), rest @ ..] => {
                in_ranges = true;
                rest
            }
            [Token::Word(b"beginbfchar" | b"endbfrange"), rest @ ..] => {
                in_ranges = false;
                rest
            }
            // The range of all codes, which looks like an entry.
            [Token::Word(b"begincodespacerange"), rest @ ..] => {
                let end = rest
                    .iter()
                    .position(|token| *token == Token::Word(b"endcodespacerange"));
                &rest[end.unwrap_or(rest.len())..]
            }
            [
                Token::Hex(first),
                Token::Hex(last),
                Token::Hex(text),
                rest @ ..,
            ] if in_ranges => {
                let room = MAX_ENTRIES - entries.len();
                let codes = (code(first)..=code(last)).zip(0..=u16::MAX).take(room);
                entries.extend(codes.map(|(code, offset)| {
                    let mut text = units(text);
                    if let Some(unit) = text.last_mut() {
                        *unit = unit.wrapping_add(offset);
                    }
                    (code, text)
                }));
                rest
            }
            [
                Token::Hex(first),
                Token::Hex(_),
                Token::ListStart,
                rest @ ..,
            ] if in_ranges => {
                let texts: Vec<_> = rest
                    .iter()
                    .map_while(|token| match token {
                        Token::Hex(text) => Some(units(text)),
                        _ => None,
                    })
                    .collect();
                // The texts of a list must not be read again as a range.
                let rest = &rest[texts.len()..];
                entries.extend((code(first)..=u32::MAX).zip(texts));
                rest
            }
            [Token::Hex(single), Token::Hex(text), rest @ ..] if !in_ranges => {
                entries.push((code(single), units(text)));
                rest
            }
            [_, rest @ ..] => rest,
        };
    }
    entries
}

fn code(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .fold(0, |code, &byte| code << 8 | u32::from(byte))
}

/// UTF-16 in big-endian order. A single byte is a short form of the first 256 characters.
fn units(bytes: &[u8]) -> Vec<u16> {
    match bytes {
        [unit] => vec![u16::from(*unit)],
        _ => bytes
            .as_chunks()
            .0
            .iter()
            .map(|&pair| u16::from_be_bytes(pair))
            .collect(),
    }
}
