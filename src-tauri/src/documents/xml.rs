use encoding_rs::UTF_8;
use quick_xml::{
    Reader, XmlVersion,
    escape::resolve_predefined_entity,
    events::{BytesStart, Event},
};

use super::Failure;

/// Real slides nest about 20 levels. The cap keeps the recursive walks off the end of the stack.
const MAX_DEPTH: usize = 256;

pub enum Node {
    Element(Element),
    Text(String),
}

/// Names are local: producers choose the namespace prefixes, and no two elements that hold text in
/// a slide share a local name.
#[derive(Default)]
pub struct Element {
    pub name: String,
    attributes: Vec<(String, String)>,
    children: Vec<Node>,
}

impl Element {
    pub fn parse(bytes: &[u8]) -> Result<Self, Failure> {
        let (xml, _, broken) = UTF_8.decode(bytes);
        if broken {
            return Err(Failure::Damaged);
        }
        parse(&xml).map_err(|_| Failure::Damaged)
    }

    fn open(tag: &BytesStart) -> quick_xml::Result<Self> {
        let attributes = tag
            .attributes()
            .map(|attribute| {
                let attribute = attribute?;
                let value = attribute.normalized_value(XmlVersion::Implicit1_0)?;
                Ok((attribute.key.as_ref().to_owned(), value.into_owned()))
            })
            .collect::<quick_xml::Result<_>>()?;
        Ok(Self {
            name: tag.local_name().as_ref().to_owned(),
            attributes,
            children: Vec::new(),
        })
    }

    pub fn elements(&self) -> impl Iterator<Item = &Self> {
        self.children.iter().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            Node::Text(_) => None,
        })
    }

    pub fn child(&self, name: &str) -> Option<&Self> {
        self.elements().find(|element| element.name == name)
    }

    pub fn descendant(&self, path: &[&str]) -> Option<&Self> {
        path.iter()
            .try_fold(self, |element, name| element.child(name))
    }

    pub fn attribute(&self, name: &str) -> Option<&str> {
        self.find_attribute(|key| key == name)
    }

    /// `r:id` next to a plain `id`, or `m:val`. The prefix is up to the producer.
    pub fn prefixed_attribute(&self, name: &str) -> Option<&str> {
        self.find_attribute(|key| key.split_once(':').is_some_and(|(_, local)| local == name))
    }

    fn find_attribute(&self, matches: impl Fn(&str) -> bool) -> Option<&str> {
        self.attributes
            .iter()
            .find(|(key, _)| matches(key))
            .map(|(_, value)| value.as_str())
    }

    pub fn own_text(&self) -> impl Iterator<Item = &str> {
        self.children.iter().filter_map(|node| match node {
            Node::Text(text) => Some(text.as_str()),
            Node::Element(_) => None,
        })
    }
}

struct Malformed;

impl<E: Into<quick_xml::Error>> From<E> for Malformed {
    fn from(_: E) -> Self {
        Self
    }
}

/// Entities a document defines itself are refused, not expanded.
fn parse(xml: &str) -> Result<Element, Malformed> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().expand_empty_elements = true;
    let mut root = Element::default();
    let mut open: Vec<Element> = Vec::new();
    loop {
        let node = match reader.read_event()? {
            Event::Start(tag) if open.len() < MAX_DEPTH => {
                open.push(Element::open(&tag)?);
                continue;
            }
            Event::Start(_) => return Err(Malformed),
            Event::End(_) => Node::Element(open.pop().ok_or(Malformed)?),
            Event::Text(text) => Node::Text(text.xml10_content().into_owned()),
            Event::CData(text) => Node::Text(text.xml10_content().into_owned()),
            Event::GeneralRef(reference) => Node::Text(match reference.resolve_char_ref()? {
                Some(character) => character.to_string(),
                None => resolve_predefined_entity(&reference)
                    .ok_or(Malformed)?
                    .to_owned(),
            }),
            Event::Eof if open.is_empty() => return Ok(root),
            Event::Eof => return Err(Malformed),
            _ => continue,
        };
        open.last_mut().unwrap_or(&mut root).children.push(node);
    }
}
