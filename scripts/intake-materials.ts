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

/** A map with one topic for each slide, page or file of the material, and all of its text. */
export function mapAbout(material: string): object {
  const topics = material.split(/\n\n(?=\[[A-Z0-9-]+\])/).map((part, index) => {
    const [, key, title = '', text = ''] = /^\[([A-Z0-9-]+)\](.*)\n([\s\S]*)$/.exec(part) ?? [];
    const first = text.split('\n').find((line) => line.trim() !== '');
    const name = title.trim() || first?.replace(/^#+ /, '') || 'Temat';
    const note = `Treść: ${title}\n${text}`;
    return {
      id: `part-${index + 1}`,
      parentId: null,
      title: both(name, name),
      note: both(note, note),
      source: [key],
    };
  });
  return {
    description: both('Mapa z modelu.', 'A map by a model.'),
    topics,
    flashcards: [],
    terms: [],
  };
}

interface OpenPoint {
  /** One of these in an answer is enough for the model to find the point. */
  readonly words: readonly string[];
  readonly score: number;
  readonly right: Text;
  readonly missing: Text;
}

interface AskedByModel {
  /** The title of the topic, or the term, that the passage is about. */
  readonly about: Text;
  /** A request to a local model holds it in parts, and the first one opens with the title. */
  readonly isLong?: true;
  readonly question: Text;
  readonly reference: Text;
  readonly terms: { readonly pl: readonly string[]; readonly en: readonly string[] };
  /** The scores make 100. */
  readonly points: readonly OpenPoint[];
  readonly answer: Text;
}

/** Questions that a model writes about the topic of price elasticity in the starter subject. */
export const OPEN_QUESTIONS: readonly AskedByModel[] = [
  {
    about: both('Elastyczność cenowa popytu', 'Price elasticity of demand'),
    isLong: true,
    question: both(
      'Piekarnia podnosi cenę chleba o 10%, a sprzedaż spada o 4%. Oceń, czy popyt jest elastyczny, i wyjaśnij, co stanie się z utargiem.',
      'A bakery raises the price of bread by 10%, and sales fall by 4%. Decide whether demand is elastic, and explain what happens to revenue.',
    ),
    reference: both(
      'Elastyczność cenowa wynosi −4% / 10% = −0,4. Jej wartość bezwzględna jest mniejsza od 1, więc popyt jest nieelastyczny: klienci reagują słabiej, niż zmieniła się cena. Utarg wzrośnie o około 6%, bo wyższa cena z nawiązką wyrównuje mniejszą sprzedaż.',
      'Price elasticity is −4% / 10% = −0.4. Its absolute value is below 1, so demand is inelastic: customers react less than the price changed. Revenue rises by about 6%, because the higher price more than makes up for the lower sales.',
    ),
    terms: {
      pl: ['popyt nieelastyczny', 'wartość bezwzględna', 'utarg'],
      en: ['inelastic demand', 'absolute value', 'revenue'],
    },
    points: [
      {
        words: ['−0,4', '−0.4'],
        score: 30,
        right: both(
          'Elastyczność jest policzona dobrze: −4% / 10% = −0,4.',
          'The elasticity is right: −4% / 10% = −0.4.',
        ),
        missing: both(
          'Brakuje obliczenia: −4% / 10% = −0,4.',
          'The calculation is missing: −4% / 10% = −0.4.',
        ),
      },
      {
        words: ['nieelastyczny', 'inelastic'],
        score: 35,
        right: both(
          'Popyt jest nieelastyczny, a przykład z chlebem dobrze to tłumaczy.',
          'Demand is inelastic, and the example with bread explains it well.',
        ),
        missing: both('Popyt jest tu nieelastyczny.', 'Demand is inelastic here.'),
      },
      {
        words: ['utarg wzrośnie', 'revenue will rise'],
        score: 25,
        right: both('Utarg rzeczywiście wzrośnie.', 'Revenue does rise.'),
        missing: both(
          'Utarg wzrośnie o około 6%, bo cena rośnie mocniej, niż spada sprzedaż.',
          'Revenue rises by about 6%, because the price rises more than sales fall.',
        ),
      },
      {
        words: ['bezwzględn', 'absolute'],
        score: 10,
        right: both(
          'Porównujesz z jedynką wartość bezwzględną.',
          'You compare the absolute value with 1.',
        ),
        missing: both(
          'O tym, czy popyt jest elastyczny, decyduje wartość bezwzględna, a nie znak.',
          'The absolute value decides whether demand is elastic, not the sign.',
        ),
      },
    ],
    answer: both(
      'Elastyczność to −4% podzielone przez 10%, czyli −0,4. Popyt jest nieelastyczny, bo ludzie potrzebują chleba codziennie i kupują go prawie tyle samo mimo wyższej ceny.\n\nUtarg raczej się nie zmieni.',
      'The elasticity is −4% divided by 10%, so −0.4. Demand is inelastic, because people need bread every day and buy almost as much of it at the higher price.\n\nRevenue will probably stay the same.',
    ),
  },
  {
    about: both('popyt', 'demand'),
    question: both(
      'Dlaczego spadek ceny kawy nie przesuwa krzywej popytu na kawę, a spadek ceny herbaty może ją przesunąć?',
      'Why does a lower price of coffee not shift the demand curve for coffee, while a lower price of tea can shift it?',
    ),
    reference: both(
      'Krzywa popytu pokazuje ilości przy każdej cenie kawy, więc zmiana tej ceny oznacza tylko ruch wzdłuż krzywej. Cena herbaty jest jednym z pozostałych czynników. Gdy herbata tanieje, część osób zamienia na nią kawę i popyt na kawę maleje przy każdej cenie.',
      'The demand curve shows the quantities at each price of coffee, so a change of that price is only a move along the curve. The price of tea is one of the other factors. When tea gets cheaper, some people swap coffee for it, and demand for coffee falls at every price.',
    ),
    terms: { pl: ['krzywa popytu', 'substytut'], en: ['demand curve', 'substitute'] },
    points: [
      {
        words: ['wzdłuż', 'along'],
        score: 50,
        right: both(
          'Dobrze odróżniasz ruch wzdłuż krzywej od jej przesunięcia.',
          'You tell a move along the curve from a shift of it.',
        ),
        missing: both(
          'Zmiana ceny kawy to ruch wzdłuż tej samej krzywej.',
          'A change of the price of coffee is a move along the same curve.',
        ),
      },
      {
        words: ['substytut', 'substitute'],
        score: 45,
        right: both(
          'Wiesz, że herbata jest substytutem kawy.',
          'You know that tea is a substitute for coffee.',
        ),
        missing: both(
          'Herbata jest substytutem, więc jej niższa cena zmniejsza popyt na kawę.',
          'Tea is a substitute, so its lower price reduces demand for coffee.',
        ),
      },
      {
        words: ['w lewo', 'to the left'],
        score: 5,
        right: both('Kierunek przesunięcia jest podany.', 'The direction of the shift is there.'),
        missing: both(
          'Można dodać kierunek: krzywa przesuwa się w lewo.',
          'You could add the direction: the curve shifts to the left.',
        ),
      },
    ],
    answer: both(
      'Cena kawy jest na osi, więc jej zmiana to ruch wzdłuż krzywej. Herbata to substytut kawy: gdy tanieje, ludzie kupują mniej kawy przy każdej cenie.',
      'The price of coffee is on the axis, so its change is a move along the curve. Tea is a substitute for coffee: when it gets cheaper, people buy less coffee at every price.',
    ),
  },
  {
    about: both('elastyczność cenowa popytu', 'price elasticity of demand'),
    question: both(
      'Cena biletu rośnie o 5%, a liczba widzów spada o 10%. Co mówi o tym elastyczność cenowa popytu?',
      'The price of a ticket rises by 5%, and the quantity demanded falls by 10%. What does the price elasticity of demand say about it?',
    ),
    reference: both(
      'To stosunek procentowej zmiany wielkości popytu do procentowej zmiany ceny, czyli −10% / 5% = −2. Widzowie reagują dwa razy mocniej, niż zmieniła się cena, więc popyt jest elastyczny.',
      'It is the ratio of the percentage change in quantity demanded to the percentage change in price, so −10% / 5% = −2. The audience reacts twice as strongly as the price changed, so demand is elastic.',
    ),
    terms: { pl: ['stosunek zmian'], en: ['ratio of changes'] },
    points: [
      {
        words: ['−2'],
        score: 60,
        right: both('Wynik −2 jest poprawny.', 'The result of −2 is right.'),
        missing: both('Brakuje wyniku: −10% / 5% = −2.', 'The result is missing: −10% / 5% = −2.'),
      },
      {
        words: ['elastyczny', 'elastic'],
        score: 40,
        right: both('Wiesz, że popyt jest tu elastyczny.', 'You know that demand is elastic here.'),
        missing: both('Popyt jest tu elastyczny.', 'Demand is elastic here.'),
      },
    ],
    answer: both(
      'Dzielę −10% przez 5% i mam −2, więc popyt jest elastyczny.',
      'I divide −10% by 5% and get −2, so demand is elastic.',
    ),
  },
  {
    about: both('wzór łukowy', 'midpoint formula'),
    question: both(
      'Po co przy liczeniu elastyczności między dwoma punktami krzywej używa się wzoru łukowego?',
      'Why is the midpoint formula used for the elasticity between two points of a curve?',
    ),
    reference: both(
      'Zwykły procent zależy od tego, który punkt uznamy za początkowy, więc podwyżka i obniżka ceny dałyby różne wyniki. Wzór łukowy dzieli zmiany przez średnie z obu punktów, dlatego wynik jest ten sam w obie strony.',
      'An ordinary percentage depends on which point counts as the first one, so a rise and a cut of the price would give different results. The midpoint formula divides the changes by the averages of both points, so the result is the same in both directions.',
    ),
    terms: { pl: ['średnia'], en: ['average'] },
    points: [
      {
        words: ['średni', 'average'],
        score: 100,
        right: both(
          'Dzielenie przez średnie to sedno tego wzoru.',
          'Dividing by the averages is the point of this formula.',
        ),
        missing: both(
          'Wzór dzieli zmiany przez średnie z obu punktów.',
          'The formula divides the changes by the averages of both points.',
        ),
      },
    ],
    answer: both(
      'Nie pamiętam tego wzoru dokładnie. Chodzi chyba o wygodniejsze liczenie.',
      'I do not remember this formula well. It is probably easier to calculate.',
    ),
  },
];

/** About a passage that `OPEN_QUESTIONS` leave out, the model asks what follows its first words. */
export function questionsAbout(asked: string, count: number, locale: 'pl' | 'en'): object {
  const passages = [
    ...asked.matchAll(/^<passage number="(\d+)">\nAbout: (.+)\n([\s\S]*?)\n<\/passage>$/gm),
  ];
  const questions = passages.map(([, number, about = '', rest = ''], index) => {
    const text = rest.replace(/^(?:Part of|Terms|Question on a flashcard): .+\n/gm, '').trim();
    const isFirstPart = passages.findIndex(([, , other]) => other === about) === index;
    const known = OPEN_QUESTIONS.find((one) => one.about[locale] === about);
    // The app refuses the same question about a later part, which another request can hold alone.
    const isLaterPart = known?.isLong === true && !text.startsWith(about);
    if (isFirstPart && known !== undefined && !isLaterPart) {
      const { question, reference, terms } = known;
      return {
        passage: Number(number),
        question: question[locale],
        reference: reference[locale],
        terms: terms[locale],
      };
    }
    // The app refuses a question that only repeats the title, or holds its whole answer.
    const beyondTitle = text.startsWith(about) ? text.slice(about.length).trim() : '';
    const words = (beyondTitle || text).split(/\s+/);
    const opening = words.slice(0, Math.min(8, Math.ceil(words.length / 2))).join(' ');
    return {
      passage: Number(number),
      question: both(
        `Co materiał mówi dalej po słowach „${opening}…”?`,
        `What does the material say after the words "${opening}…"?`,
      )[locale],
      reference: text.slice(0, 400),
      terms: [about],
    };
  });
  return { questions: questions.slice(0, count) };
}

/**
 * The grade of the answer in `asked`, worked out from the points that the answer makes. To an answer
 * without any point the model replies in plain words, which the app cannot use.
 */
export function gradeOf(asked: string, locale: 'pl' | 'en'): string {
  const between = (tag: string) =>
    new RegExp(`<${tag}>\\n(.*?)\\n</${tag}>`, 's').exec(asked)?.[1] ?? '';
  const answer = between('answer');
  const { points = [] } =
    OPEN_QUESTIONS.find(({ question }) => question[locale] === between('question')) ?? {};
  const isMade = ({ words }: OpenPoint) => words.some((word) => answer.includes(word));
  const made = points.filter(isMade);
  if (made.length === 0) return 'Nic nie szkodzi! Wróć do notatek i spróbuj jeszcze raz.';
  return JSON.stringify({
    score: made.reduce((sum, { score }) => sum + score, 0),
    right: made.map(({ right }) => right[locale]),
    missing: points.filter((point) => !isMade(point)).map(({ missing }) => missing[locale]),
  });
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
