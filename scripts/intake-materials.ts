/**
 * Course material for `verify-offline-boot.ts`, and what a model would make of each piece. The words
 * of `MARKERS` appear only in the material, so finding one in SQLite or in a log means that the
 * material was stored.
 */
import { crc32 } from 'node:zlib';

type Text = { readonly pl: string; readonly en: string };
const both = (pl: string, en: string): Text => ({ pl, en });

export const MARKERS = {
  pdf: 'Zażółć gęślą jaźń',
  pptx: 'fioletowy parowóz odjeżdża punktualnie',
  markdown: 'bursztynowa latarnia świeci nad portem',
  text: 'srebrzysty żuraw czeka przy moście',
  transcript: 'szmaragdowa kometa mija wieżę ratusza',
} as const;

export const MARKDOWN = `# Odwołanie\n\n- termin: **14 dni**\n- wnosi strona\n\nPrzykład: ${MARKERS.markdown}.\n`;

const LECTURE = [
  'Podatek od towarów i usług obciąża konsumenta, a przedsiębiorca jedynie przekazuje go dalej.',
  'Podatnik odejmuje kwoty z faktur zakupowych od tego, co pobrał od swoich klientów.',
  'Rozliczenie za dany miesiąc trafia do urzędu skarbowego przez internet.',
  'Drobni sprzedawcy mogą pozostać poza systemem, o ile nie doradzają zawodowo.',
];

/** Three requests for a model on this computer, which reads 4000 characters at a time. */
export const LECTURE_PARTS = 3;
export const PLAIN_TEXT = Array.from({ length: LECTURE_PARTS }, (_, part) =>
  [
    `Rozdział ${'ABC'[part]}. ${MARKERS.text}.`,
    ...Array.from({ length: 9 }, () => LECTURE.join(' ')),
  ].join('\n'),
).join('\n\n');

/** More than 15 words in a row, which is what the app calls copied. */
export const COPIED_SENTENCE =
  'Strona która nie zgadza się z decyzją urzędu może w ciągu dwóch tygodni poprosić organ wyższego stopnia o ponowne rozpatrzenie całej sprawy';
export const TRANSCRIPT = `[00:01] ${MARKERS.transcript}.\n[00:09] ${COPIED_SENTENCE}.\n[00:21] Potem decyzja staje się ostateczna.`;

export const VAT_NOTES = {
  subject: {
    title: both('Podatek VAT', 'Value added tax'),
    description: both(
      'Jak działa podatek od towarów i usług i kiedy się go rozlicza.',
      'How value added tax works and when it is settled.',
    ),
  },
  topics: [
    {
      id: 'vat',
      parentId: null,
      title: both('Zasada działania', 'How it works'),
      summary: both(
        'Podatek płaci ostateczny konsument, a firmy tylko go przekazują.',
        'The final consumer bears the tax, and companies only pass it on.',
      ),
      body: both(
        'Firma odlicza podatek zapłacony w zakupach od podatku pobranego przy sprzedaży.\n\nRóżnicę wpłaca do urzędu.',
        'A company deducts the tax paid on purchases from the tax collected on sales.\n\nIt pays the difference to the tax office.',
      ),
    },
    {
      id: 'vat-return',
      parentId: 'vat',
      title: both('Deklaracja JPK_V7M', 'The JPK_V7M return'),
      summary: both('Miesięczne rozliczenie składane online.', 'A monthly return filed online.'),
      body: both(
        'Dokument łączy ewidencję z deklaracją.',
        'The document joins the records with the return.',
      ),
    },
    {
      id: 'vat-exemption',
      parentId: 'vat',
      title: both('Zwolnienie podmiotowe', 'Small business exemption'),
      summary: both('Mała sprzedaż nie wymaga rejestracji.', 'Low sales need no registration.'),
      body: both(
        'Limit dotyczy sprzedaży w całym roku i nie obejmuje usług doradczych.',
        'The limit covers sales in the whole year and leaves out advisory services.',
      ),
    },
  ],
  flashcards: [
    {
      topicId: 'vat-return',
      question: both('Kiedy składa się deklarację JPK_V7M?', 'When is the JPK_V7M return due?'),
      answer: both(
        'Do 25. dnia następnego miesiąca.\n\nTego samego dnia mija termin zapłaty.',
        'By the 25th day of the next month.\n\nThe payment is due on the same day.',
      ),
    },
    {
      topicId: 'vat',
      question: both('Kto ponosi ciężar podatku VAT?', 'Who bears the burden of VAT?'),
      answer: both('Ostateczny konsument.', 'The final consumer.'),
    },
    {
      topicId: 'vat-exemption',
      question: both('Kto nie skorzysta ze zwolnienia?', 'Who cannot use the exemption?'),
      answer: both('Na przykład doradcy i prawnicy.', 'For example advisers and lawyers.'),
    },
  ],
  terms: [
    {
      id: 'input-tax',
      topicId: 'vat',
      term: both('podatek naliczony', 'input tax'),
      definition: both(
        'Podatek zawarty w cenie zakupów firmy.',
        'The tax included in the price of what a company buys.',
      ),
    },
    {
      id: 'output-tax',
      topicId: 'vat',
      term: both('podatek należny', 'output tax'),
      definition: both('Podatek doliczony do sprzedaży.', 'The tax added to sales.'),
    },
  ],
  exercises: [],
};

/** What a later part of the lecture adds. */
const vatAudit = (part: string) => ({
  subject: VAT_NOTES.subject,
  topics: [
    {
      id: `vat-audit-${part.toLowerCase()}`,
      parentId: 'vat',
      title: both(`Kontrola, etap ${part}`, `Audit, stage ${part}`),
      summary: both('Urząd sprawdza rozliczenia.', 'The office checks the returns.'),
      body: both('Kontrola obejmuje faktury.', 'An audit covers the invoices.'),
    },
  ],
  flashcards: [],
  terms: [],
  exercises: [],
});

export const ELASTICITY_NOTES = {
  subject: {
    title: both('Elastyczność popytu', 'Elasticity of demand'),
    description: both('Jak popyt reaguje na cenę.', 'How demand reacts to price.'),
  },
  topics: [
    {
      id: 'elasticity',
      parentId: null,
      title: both('Elastyczność cenowa', 'Price elasticity'),
      summary: both(
        'Stosunek względnej zmiany popytu do względnej zmiany ceny.',
        'The relative change of demand over the relative change of price.',
      ),
      body: both(
        'Gdy moduł przekracza 1, popyt reaguje mocniej niż cena.',
        'Above 1 in absolute value, demand reacts more than the price.',
      ),
    },
    {
      id: 'elastic-goods',
      parentId: 'elasticity',
      title: both('Dobra luksusowe', 'Luxury goods'),
      summary: both('Klienci łatwo z nich rezygnują.', 'Customers give them up easily.'),
      body: both('Wzrost ceny mocno zmniejsza sprzedaż.', 'A higher price cuts sales strongly.'),
    },
  ],
  flashcards: [
    {
      topicId: 'elasticity',
      question: both('Kiedy popyt jest elastyczny?', 'When is demand elastic?'),
      answer: both('Gdy |E| > 1.', 'When |E| > 1.'),
    },
    {
      topicId: 'elastic-goods',
      question: both('Które dobra mają elastyczny popyt?', 'Which goods have elastic demand?'),
      answer: both('Między innymi luksusowe.', 'Luxury goods, among others.'),
    },
  ],
  terms: [
    {
      id: 'elastic-demand',
      topicId: 'elasticity',
      term: both('popyt elastyczny', 'elastic demand'),
      definition: both('Popyt, dla którego |E| > 1.', 'Demand with |E| > 1.'),
    },
  ],
  exercises: [
    {
      id: 'price-elasticity',
      topicId: 'elasticity',
      title: both('Elastyczność popytu', 'Elasticity of demand'),
      prompt: both(
        'Popyt spadł o {{dq}}%, gdy cena wzrosła o {{dp}}%. Oblicz elastyczność.',
        'Demand fell by {{dq}}% when the price rose by {{dp}}%. Calculate the elasticity.',
      ),
      parameters: [
        { name: 'dq', type: 'int', min: 5, max: 25, step: 5, unit: '%' },
        { name: 'dp', type: 'int', min: 1, max: 10, step: 1, unit: '%' },
      ],
      answer: { formula: '-dq / dp', unit: '1', tolerance: { type: 'relative', value: 0.01 } },
    },
  ],
};

const APPEAL_NOTES = {
  subject: {
    title: both('Odwołanie od decyzji', 'Appeal against a decision'),
    description: both('Jak podważyć decyzję urzędu.', 'How to challenge a decision.'),
  },
  topics: [
    {
      id: 'appeal',
      parentId: null,
      title: both('Odwołanie', 'Appeal'),
      summary: both('Sprawę bada wyższy organ.', 'A higher authority looks at the case.'),
      body: both(`${COPIED_SENTENCE}.`, 'The higher authority looks at the whole case again.'),
    },
  ],
  flashcards: [
    {
      topicId: 'appeal',
      question: both('Ile jest czasu na odwołanie?', 'How long is there to appeal?'),
      answer: both('Dwa tygodnie.', 'Two weeks.'),
    },
  ],
  terms: [],
  exercises: [],
};

/** What a student has after one lecture. The PDF beside them is a fixture. */
export const LECTURE_SLIDES = [
  ['Elastyczność popytu', 'Wykład 3'],
  [
    'Elastyczność cenowa',
    'Pokazuje, jak popyt reaguje na zmianę ceny.',
    'Popyt elastyczny: klienci łatwo rezygnują z zakupu.',
    'Popyt sztywny: klienci kupują mimo wyższej ceny.',
  ],
  [
    'Elastyczność dochodowa',
    'Dobra normalne: popyt rośnie razem z dochodem.',
    'Dobra niższego rzędu: popyt maleje, gdy dochód rośnie.',
  ],
];
export const LECTURE_NOTES = `# Od czego zależy elastyczność

- **Substytuty**: im więcej zamienników, tym popyt bardziej elastyczny
- **Czas**: w długim okresie łatwiej zmienić nawyki
- **Udział w budżecie**: drogie zakupy planujemy uważniej

## Utarg a cena

- przy popycie elastycznym wyższa cena zmniejsza utarg
- przy popycie sztywnym wyższa cena zwiększa utarg
`;
export const LECTURE_TRANSCRIPT = `[00:01] Dzisiaj zajmiemy się tym, jak kupujący reagują na ceny.
[00:09] Elastyczność krzyżowa to reakcja popytu na jedno dobro, gdy zmienia się cena innego dobra.
[00:21] Kawa i herbata są substytutami, więc droższa kawa zwiększa popyt na herbatę.
[00:34] Drukarka i tusz są dobrami komplementarnymi, więc kupujemy je razem.
`;

/** What the model writes about a piece of material. It copies one sentence and never gives in. */
export function notesAbout(material: string): object {
  if (material.includes(COPIED_SENTENCE)) return APPEAL_NOTES;
  if (material.includes('ΔQ')) return ELASTICITY_NOTES;
  const part = /Rozdział ([ABC])\./.exec(material)?.[1] ?? 'A';
  return part === 'A' ? VAT_NOTES : vatAudit(part);
}

/** The body of the copied topic in the student's own words. */
export const REWRITTEN = 'Wyższy organ bada sprawę od nowa, jeśli wniosek przyjdzie na czas.';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const CONTENT = 'application/vnd.openxmlformats-officedocument.presentationml';
const SCHEMAS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;

const relationships = (...targets: readonly (readonly [type: string, target: string])[]) =>
  `${XML}<Relationships xmlns="${PACKAGE}/relationships">${targets
    .map(
      ([type, to], at) => `<Relationship Id="rId${at}" Type="${OFFICE}/${type}" Target="${to}"/>`,
    )
    .join('')}</Relationships>`;

const slide = (...lines: readonly string[]) =>
  `${XML}<p:sld ${SCHEMAS}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${lines
    .map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`)
    .join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;

const APPEAL_SLIDES = [
  ['Odwołanie od decyzji', 'Postępowanie administracyjne'],
  ['Termin na odwołanie', `Przykład: ${MARKERS.pptx}.`],
];

/** The parts of a presentation that hold its text. PowerPoint itself writes many more. */
export function presentation(texts: readonly (readonly string[])[] = APPEAL_SLIDES): Buffer {
  const slides = texts.map((lines) => slide(...lines));
  const names = slides.map((_, index) => `slides/slide${index + 1}.xml`);
  const overrides = names
    .map((name) => `<Override PartName="/ppt/${name}" ContentType="${CONTENT}.slide+xml"/>`)
    .join('');
  const ids = names.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index}"/>`).join('');
  return zip({
    '[Content_Types].xml': `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/ppt/presentation.xml" ContentType="${CONTENT}.presentation.main+xml"/>${overrides}</Types>`,
    '_rels/.rels': relationships(['officeDocument', 'ppt/presentation.xml']),
    'ppt/presentation.xml': `${XML}<p:presentation ${SCHEMAS}><p:sldIdLst>${ids}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relationships(
      ...names.map((name) => ['slide', name] as const),
    ),
    ...Object.fromEntries(names.map((name, index) => [`ppt/${name}`, slides[index] ?? ''])),
  });
}

/** An archive without compression. */
function zip(files: Readonly<Record<string, string>>): Buffer {
  const parts: Buffer[] = [];
  const entries: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const [name, data] = [Buffer.from(path), Buffer.from(text)];
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), common, name, data]);
    entries.push(
      Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), common, place, name]),
    );
    parts.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
