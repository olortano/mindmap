import { describe, expect, it } from 'vitest';
import extracted from '../../testing/extracted-documents.json';
import { decode } from '../decoding/decoder';
import { studySet } from '../kb-intake/decode-study-set';
import { MAX_CHARACTERS } from '../kb-intake/source-document';
import type { StudySet } from '../kb-intake/study-set';
import { outlineOf } from '../knowledge/outline';
import type { MindMapNode } from '../knowledge/subject';
import { buildDeviceMap, leavesTextOut } from './device-map';
import { checkDetails } from './map-details';
import { noteProblems } from './map-note';
import { partsOf } from './place';
import type { CourseTopic, TopicFile } from './topic';

const topic: CourseTopic = {
  id: '3f0c8a52-1111-4222-8333-444455556666',
  subjectId: 'economics',
  label: '',
  title: 'Temat',
  position: 0,
  updatedAt: 1,
};
const NOW = 1_767_225_600_000;

type Format = TopicFile['format'];
const EXTENSIONS: Record<Format, string> = {
  pdf: 'pdf',
  pptx: 'pptx',
  markdown: 'md',
  text: 'txt',
};

function file(format: Format, pages: readonly string[], stem = 'material'): TopicFile {
  return {
    name: `${stem}.${EXTENSIONS[format]}`,
    format,
    pages: pages.map((text, index) => ({ number: index + 1, text })),
    addedAt: 1,
  };
}

/** Every map in these tests goes through the decoder that the storage and an import use. */
function validMapOf(files: readonly TopicFile[]): StudySet {
  const map = buildDeviceMap(topic, files, NOW);
  if (map === null) throw new Error('There is no map.');
  expect(decode(studySet, map)).toEqual({ ok: true, value: map });
  return map;
}

/** Every line of the files is on the map, by the rules of docs/map-spec.md. */
function mapOf(...files: readonly TopicFile[]): StudySet {
  const map = validMapOf(files);
  const parts = files.flatMap(partsOf);
  const everywhere = parts.map(({ place }) => place);
  const notes = map.subject.topics.map(({ id, title, body, place }) => {
    expect(place?.pl).toBeTruthy();
    return { id, title, note: body, places: everywhere, children: [] };
  });
  expect(
    notes.flatMap(({ id, ...note }) => noteProblems({ id, ...note }).map((it) => [id, it])),
  ).toEqual([]);
  const missing = checkDetails(parts, notes, 1).filter(({ holder }) => holder === null);
  expect(missing.map(({ text }) => text)).toEqual([]);
  return map;
}

/** The titles below the root as an indented list. */
function treeOf({ subject }: StudySet): string {
  return outlineOf(subject)
    .filter(({ depth }) => depth > 0)
    .map(({ node, depth }) => `${'  '.repeat(depth - 1)}${node.label.pl}`)
    .join('\n');
}

function topicOf({ subject }: StudySet, title: string) {
  const found = subject.topics.find((candidate) => candidate.title.pl === title);
  if (found === undefined) throw new Error(`There is no topic "${title}".`);
  return found;
}

const noteOf = (map: StudySet, title: string) => topicOf(map, title).body.pl;
const placeOf = (map: StudySet, title: string) => topicOf(map, title).place?.pl;

/** Slides of a presentation that was turned into Markdown. */
const deck = (...slides: readonly (readonly [title: string, text: string])[]) =>
  file('markdown', [
    slides.map(([title, text], index) => `## Slajd ${index + 1}: ${title}\n\n${text}`).join('\n\n'),
  ]);

const MARKDOWN = `---
tags: [mikro]
---
# Elastyczność popytu

Notatki z trzeciego wykładu i z [podręcznika](https://example.org/book).

## Elastyczność cenowa

**Elastyczność cenowa** mierzy reakcję ilości na zmianę ceny. Wzór: \`E = (dQ/Q) / (dP/P)\`.

- popyt elastyczny: |E| > 1
- popyt nieelastyczny: |E| < 1
- popyt jednostkowy: |E| = 1

![wykres](img/popyt.png)

### Determinanty

1. Substytuty
2. Udział w budżecie
   - chleb kontra samochód
3. Czas

### Wzór łukowy

Używamy średniej z dwóch cen i dwóch ilości,
dlatego wynik *nie zależy* od kierunku zmiany.

Utarg
-----

| Popyt | Obniżka ceny |
| --- | --- |
| elastyczny | utarg rośnie |

> [!note] Na egzaminie zawsze pada pytanie o maksimum utargu.

\`\`\`python
# utarg
print(p * q)
\`\`\`

## Podatki

- akcyza na papierosy
- opłata cukrowa
`;

describe('Markdown', () => {
  it('follows the headings', () => {
    expect(treeOf(mapOf(file('markdown', [MARKDOWN])))).toMatchInlineSnapshot(`
      "Elastyczność cenowa
        popyt elastyczny
        popyt nieelastyczny
        popyt jednostkowy
        Determinanty
        Wzór łukowy
      Utarg
      Podatki"
    `);
  });

  it('keeps the words and drops the marks', () => {
    const map = mapOf(file('markdown', [MARKDOWN]));
    expect(noteOf(map, 'Temat')).toMatchInlineSnapshot(`
      "Elastyczność popytu

      Notatki z trzeciego wykładu i z podręcznika."
    `);
    expect(noteOf(map, 'Elastyczność cenowa')).toMatchInlineSnapshot(
      `"Elastyczność cenowa mierzy reakcję ilości na zmianę ceny. Wzór: E = (dQ/Q) / (dP/P)."`,
    );
    expect(noteOf(map, 'Determinanty')).toMatchInlineSnapshot(`
      "1. Substytuty
      2. Udział w budżecie
      • chleb kontra samochód
      3. Czas"
    `);
    expect(noteOf(map, 'Utarg')).toMatchInlineSnapshot(`
      "Popyt: elastyczny | Obniżka ceny: utarg rośnie

      Na egzaminie zawsze pada pytanie o maksimum utargu.

      # utarg
      print(p * q)"
    `);
  });

  it('keeps the text between two lines across the page', () => {
    const map = mapOf(file('markdown', ['---\n\nPopyt maleje.\n\n---\n\nPodaż rośnie.']));
    expect(noteOf(map, 'Temat')).toBe('Popyt maleje.\n\nPodaż rośnie.');
  });

  it('takes a line in bold for a heading, and leaves code, prices and names alone', () => {
    const map = mapOf(
      file('markdown', [
        '**Zapis**\n\nFunkcja `read_file` liczy 2 * 3 * 4 w pliku my_long_name.\n\n**Odczyt:**\n\nZwraca a < b oraz c > d.',
      ]),
    );
    expect(treeOf(map)).toBe('Zapis\nOdczyt');
    expect(noteOf(map, 'Zapis')).toBe('Funkcja read_file liczy 2 * 3 * 4 w pliku my_long_name.');
    expect(noteOf(map, 'Odczyt')).toBe('Zwraca a < b oraz c > d.');
  });

  it('keeps the numbers of conditions, what they belong to and what closes them', () => {
    const text = `# Spółka

Spółkę można założyć, jeżeli:

1) kapitał wynosi co najmniej 7000 zł,
2) umowa określa:
   a. firmę i siedzibę,
   b. przedmiot działalności,
3) zarząd złoży wniosek w ciągu 6 miesięcy

– chyba że ustawa stanowi inaczej.

# Koniec

Pytania.`;
    expect(noteOf(mapOf(file('markdown', [text])), 'Spółka')).toMatchInlineSnapshot(`
      "Spółkę można założyć, jeżeli:
      1) kapitał wynosi co najmniej 7000 zł,
      2) umowa określa:
      a. firmę i siedzibę,
      b. przedmiot działalności,
      3) zarząd złoży wniosek w ciągu 6 miesięcy
      – chyba że ustawa stanowi inaczej."
    `);
  });

  it('makes a node of each term that has a definition', () => {
    const text =
      '# Linki\n\n- Backlink – odnośnik z innej witryny\n- Anchor text: widoczna treść odnośnika\n\n# Koniec\n\nPytania.';
    const map = mapOf(file('markdown', [text]));
    expect(treeOf(map)).toBe('Linki\n  Backlink\n  Anchor text\nKoniec');
    expect(noteOf(map, 'Backlink')).toBe('odnośnik z innej witryny');
    expect(noteOf(map, 'Linki')).toBe('Backlink\nAnchor text');
  });

  it('makes a node of each row about one thing', () => {
    const table =
      '| Narzędzie | Przykład | Zastosowanie |\n| --- | --- | --- |\n| Audyt | Skaner | Błędy techniczne na stronie |\n| Analityka | Licznik | Źródła ruchu i zachowanie |';
    const map = mapOf(file('markdown', [`# Narzędzia\n\n${table}\n\n# Koniec\n\nPytania.`]));
    expect(treeOf(map)).toBe('Narzędzia\n  Audyt\n  Analityka\nKoniec');
    expect(noteOf(map, 'Audyt')).toBe(
      'Przykład: Skaner\nZastosowanie: Błędy techniczne na stronie',
    );
    expect(noteOf(map, 'Narzędzia')).toBe('Narzędzie:\nAudyt\nAnalityka');
  });

  it('keeps a table that compares two things in one note', () => {
    const table =
      '| Praktyki dobre | Praktyki ryzykowne |\n| --- | --- |\n| Raport z własnymi danymi | Zakup pakietu linków |\n| Współpraca z mediami | Sieć stron z linkami |';
    const map = mapOf(file('markdown', [`# Linki\n\n${table}\n\n# Koniec\n\nPytania.`]));
    expect(noteOf(map, 'Linki')).toBe(
      'Praktyki dobre: Raport z własnymi danymi | Praktyki ryzykowne: Zakup pakietu linków\nPraktyki dobre: Współpraca z mediami | Praktyki ryzykowne: Sieć stron z linkami',
    );
  });

  it('keeps the columns of a form that nobody filled in', () => {
    const form = '| Rola | Cel roli |\n| --- | --- |\n| 1. |  |\n| 2. |  |';
    expect(
      noteOf(mapOf(file('markdown', [`# Role\n\n${form}\n\n# Koniec\n\nPytania.`])), 'Role'),
    ).toContain('Cel roli');
  });
});

describe('slides', () => {
  it('take their title from the slide, and the slide is only the source', () => {
    const map = mapOf(
      deck(['Termin', '14 dni od doręczenia.'], ['Organ', 'Organ wyższego stopnia.']),
    );
    expect(treeOf(map)).toBe('Termin\nOrgan');
    expect(placeOf(map, 'Organ')).toBe('slajd 2');
  });

  it('without a title are named by their first line', () => {
    const map = mapOf(
      file('pptx', [
        'Termin\n14 dni od doręczenia',
        '12/23/2026 Stopka\nOrgan\nSprawę bada organ wyższego stopnia.',
      ]),
    );
    expect(treeOf(map)).toBe('Termin\nOrgan');
    expect(noteOf(map, 'Organ')).toContain('Stopka');
  });

  it('without a title that covers all of it give two nodes side by side', () => {
    const map = mapOf(
      file('pptx', [
        'Sprawozdanie jednostkowe\n• Raport jednej jednostki\nSprawozdanie skonsolidowane\n• Raport całej grupy',
        'Koniec\nPytania.',
      ]),
    );
    expect(treeOf(map)).toBe('Sprawozdanie jednostkowe\nSprawozdanie skonsolidowane\nKoniec');
  });

  it('with one title share a node, wherever they stand', () => {
    const map = mapOf(
      file('pptx', [
        'Termin\n14 dni od doręczenia',
        'Organ\nSprawę bada organ wyższego stopnia.',
        'Termin (cd.)\nTermin można przywrócić w ciągu 7 dni.',
      ]),
    );
    expect(treeOf(map)).toBe('Termin\nOrgan');
    expect(placeOf(map, 'Termin')).toBe('slajdy 1, 3');
    expect(noteOf(map, 'Termin')).toMatch(/14 dni[\s\S]*7 dni/);
  });

  it('give each item of a repeated agenda its own node', () => {
    const agenda = '1. Fundament\n2. Ściany\n3. Dach';
    const map = mapOf(
      deck(
        [
          'Trzy części domu',
          `${agenda}\n\nFundament: przenosi ciężar na grunt.\n\n- Beton – klasa C20/25`,
        ],
        ['Trzy części domu', `${agenda}\n\nŚciany: dzielą i niosą.\n\n- Cegła – 25 cm`],
        [
          'Trzy części domu',
          `${agenda}\n\nDach: chroni przed wodą.\n\n- Spadek – co najmniej 12 stopni`,
        ],
        ['Koniec', 'Pytania.'],
      ),
    );
    expect(treeOf(map)).toMatchInlineSnapshot(`
      "Trzy części domu
        Fundament
        Ściany
        Dach
      Koniec"
    `);
    expect(noteOf(map, 'Trzy części domu')).toBe('1. Fundament\n2. Ściany\n3. Dach');
    expect(placeOf(map, 'Trzy części domu')).toBe('slajdy 1–3');
    expect(placeOf(map, 'Dach')).toBe('slajd 3');
    expect(noteOf(map, 'Dach')).toContain('chroni przed wodą.');
  });

  it('with nothing but a title hold the slides after them', () => {
    const map = mapOf(
      deck(
        ['Część pierwsza', ''],
        ['Popyt', 'Kupujący reagują na cenę.'],
        ['Część druga', ''],
        ['Podaż', 'Sprzedawcy reagują na koszty.'],
        ['Podaż pracy – wyjątek', 'Krzywa może się cofać.'],
        ['Podaż pracy', 'Zależy od płacy.'],
        ['Podaż pracy – kobiety', 'Zależy też od opieki.'],
      ),
    );
    expect(treeOf(map)).toMatchInlineSnapshot(`
      "Część pierwsza
        Popyt
      Część druga
        Podaż
        Podaż pracy – wyjątek
        Podaż pracy
          Podaż pracy – kobiety"
    `);
    expect(noteOf(map, 'Część druga')).toContain('Podaż');
  });

  it('make a node of a line in capitals, and keep a source with the slide', () => {
    const map = mapOf(
      deck(
        [
          'Proces',
          'Proces jest cykliczny.\n\nPRIORYTETY\n\nNajpierw błędy, które blokują stronę.\n\nUWAGI\n\nSkutki widać po czasie.\n\nŹródło: Podręcznik, 2025',
        ],
        ['Koniec', 'Pytania.'],
      ),
    );
    expect(treeOf(map)).toBe('Proces\n  PRIORYTETY\n  UWAGI\nKoniec');
    expect(noteOf(map, 'Proces')).toBe('Proces jest cykliczny.\n\nŹródło: Podręcznik, 2025');
  });

  it('lose the counters of their cards, but not a number that is data', () => {
    const cards = '1\n\nAudyt\n\nStan strony i jej treści.\n\n2\n\nWdrożenie\n\nPraca nad kodem.';
    const data = '100 000\n\nwyświetleń\n\n81%\n\nbadanych konsumentów';
    const map = mapOf(deck(['Kroki', cards], ['Wyniki', data]));
    expect(treeOf(map)).toBe('Kroki\n  Audyt\n  Wdrożenie\nWyniki');
    expect(noteOf(map, 'Audyt')).toBe('Stan strony i jej treści.');
    expect(noteOf(map, 'Wyniki')).toBe('100 000 wyświetleń\n81% badanych konsumentów');
  });

  it('keep the tables and the notes of the speaker', () => {
    const map = mapOf(
      file('pptx', [
        'Organ\nRodzaj decyzji\tSkutek\nkasacyjna\tsprawa wraca do pierwszej instancji\nreformatoryjna\torgan sam zmienia rozstrzygnięcie\nNotatka: organ rozpatruje całą sprawę od nowa, a nie tylko zarzuty.',
        'Koniec\nPytania.',
      ]),
    );
    expect(treeOf(map)).toBe('Organ\n  kasacyjna\n  reformatoryjna\nKoniec');
    expect(noteOf(map, 'kasacyjna')).toBe('Skutek: sprawa wraca do pierwszej instancji');
    expect(noteOf(map, 'Organ')).toContain('rozpatruje całą sprawę od nowa');
  });
});

/** What the extractor returns for a script printed from a browser: justified, with bullets lost. */
const SCRIPT = [
  `Elastyczność popytu

Skrypt obejmuje trzeci wykład i dwa ćwiczenia. Zakłada znajomość
krzywej popytu oraz prawa popytu.

1. Elastyczność cenowa popytu

Elastyczność cenowa popytu mierzy, o ile procent zmieni się ilość
nabywana,  gdy  cena  zmieni  się  o  jeden  procent.  Jest  liczbą  bez
jednostki, więc pozwala porównywać rynki chleba i samochodów.

1.1. Wzór punktowy

Dla małych zmian używamy pochodnej funkcji popytu pomnożonej
przez  iloraz  ceny  i  ilości. Wynik  jest  zwykle  ujemny,  dlatego  w
praktyce podaje się wartość bezwzględną.

1.2. Wzór łukowy

Dla dużych zmian dzielimy przyrost przez średnią z dwóch wartości.
Dzięki temu wynik nie zależy od tego, czy cena rośnie, czy spada.

2. Od czego zależy elastyczność

Na wielkość elastyczności wpływają cztery czynniki:

dostępność bliskich substytutów,
udział wydatku w budżecie konsumenta,
długość  okresu  dostosowania,  bo  po  kilku  latach  kierowcy
zmieniają samochody na oszczędniejsze,
charakter dobra: podstawowe albo luksusowe.`,
  `3. Elastyczność a utarg

Jeżeli popyt jest elastyczny, obniżka ceny zwiększa utarg całkowity.
Jeżeli  jest  nieelastyczny,  utarg  rośnie  dopiero  po  podwyżce.  Przy
elastyczności równej jeden utarg osiąga maksimum.

3.1. Przykład z biletami

Teatr sprzedaje 200 biletów po 50 zł. Po obniżce do 45 zł sprzedaje 240
biletów, a utarg rośnie z 10 000 zł do 10 800 zł. Popyt na bilety jest
więc elastyczny.

Podsumowanie

Elastyczność łączy reakcję kupujących z przychodem sprzedawcy i
skutkami podatków.`,
];

const SCRIPT_TREE = `
1. Elastyczność cenowa popytu
  1.1. Wzór punktowy
  1.2. Wzór łukowy
2. Od czego zależy elastyczność
3. Elastyczność a utarg
  3.1. Przykład z biletami
Podsumowanie
`.trim();

describe('a PDF', () => {
  it('takes its levels from numbered headings, and its pages are the source', () => {
    const map = mapOf(file('pdf', SCRIPT));
    expect(treeOf(map)).toBe(SCRIPT_TREE);
    expect(placeOf(map, '3.1. Przykład z biletami')).toBe('strona 2');
  });

  it('joins the lines of a paragraph again, but not the items of a list', () => {
    const map = mapOf(file('pdf', SCRIPT));
    expect(noteOf(map, '1. Elastyczność cenowa popytu')).toBe(
      'Elastyczność cenowa popytu mierzy, o ile procent zmieni się ilość nabywana, gdy cena zmieni się o jeden procent. Jest liczbą bez jednostki, więc pozwala porównywać rynki chleba i samochodów.',
    );
    expect(noteOf(map, '2. Od czego zależy elastyczność')).toMatchInlineSnapshot(`
      "Na wielkość elastyczności wpływają cztery czynniki:
      dostępność bliskich substytutów,
      udział wydatku w budżecie konsumenta,
      długość okresu dostosowania, bo po kilku latach kierowcy zmieniają samochody na oszczędniejsze,

      charakter dobra: podstawowe albo luksusowe."
    `);
  });

  it('joins a word that was split between two lines', () => {
    const page = `Popyt i podaż

Kupujący porównują ceny w kilku sklepach i dopiero potem decy-
dują, w którym z nich zrobią zakupy na cały tydzień.`;
    expect(JSON.stringify(mapOf(file('pdf', [page])))).toContain('potem decydują, w którym');
  });

  it('reads wide line spacing, where every line has an empty one below', () => {
    const spaced = SCRIPT.map((page) => page.replace(/\n+/g, '\n\n'));
    expect(treeOf(mapOf(file('pdf', spaced)))).toBe(SCRIPT_TREE);
  });

  it('finds headings without numbers', () => {
    const plain = SCRIPT.map((page) => page.replace(/^\d\.(?:\d\.)? /gm, ''));
    expect(treeOf(mapOf(file('pdf', plain)))).toMatchInlineSnapshot(`
      "Elastyczność popytu
      Elastyczność cenowa popytu
      Wzór punktowy
      Wzór łukowy
      Od czego zależy elastyczność
      Elastyczność a utarg
      Przykład z biletami
      Podsumowanie"
    `);
  });

  it('drops page numbers and what the pages repeat, and goes on across a page', () => {
    const lines = [
      'Rozdział 1. Pamięć\nPamięć robocza przechowuje kilka elementów przez parę sekund i',
      'bez powtarzania szybko je traci.\nRozdział 2. Uczenie się\nPowtórki w odstępach dają trwalszy ślad niż nauka w jeden wieczór.',
      'Rozdział 3. Zapominanie\nNajwięcej zapominamy w pierwszej dobie po nauce.',
    ];
    const pages = lines.map((text, index) => `Psychologia poznawcza\n${text}\n${index + 7}`);
    const map = mapOf(file('pdf', pages));
    expect(treeOf(map)).toBe(
      'Rozdział 1. Pamięć\nRozdział 2. Uczenie się\nRozdział 3. Zapominanie',
    );
    expect(noteOf(map, 'Rozdział 1. Pamięć')).toBe(
      'Pamięć robocza przechowuje kilka elementów przez parę sekund i bez powtarzania szybko je traci.',
    );
    expect(placeOf(map, 'Rozdział 1. Pamięć')).toBe('strony 1–2');
    expect(noteOf(map, 'Temat')).toBe('Psychologia poznawcza');
  });

  it('reads slides saved as a PDF like slides', () => {
    const slides = [
      'Termin\nczternaście dni od doręczenia decyzji\nliczy się data stempla\n2',
      'Organ drugiej instancji\nUtrzymuje decyzję w mocy\nUchyla decyzję\n3',
      'Koszty\nPonosi je przegrany\nZwolnienie na wniosek strony, która nie ma środków\n4',
    ];
    const map = mapOf(file('pdf', slides));
    expect(treeOf(map)).toBe('Termin\nOrgan drugiej instancji\nKoszty');
    expect(noteOf(map, 'Koszty')).toBe(
      'Ponosi je przegrany\n\nZwolnienie na wniosek strony, która nie ma środków',
    );
    expect(placeOf(map, 'Koszty')).toBe('strona 3');
  });

  it('keeps the table of contents out of the tree, and a numbered list is not a chapter', () => {
    const map = mapOf(
      file('pdf', [
        `Spis treści
1. Popyt ........ 1
2. Podaż ........ 2

1. Popyt
Kupujący reagują na cenę. Liczą się trzy rzeczy:
1. Dochód
2. Moda
3. Pogoda

2. Podaż
Sprzedawcy reagują na koszty.`,
      ]),
    );
    expect(treeOf(map)).toBe('1. Popyt\n2. Podaż');
    expect(noteOf(map, '1. Popyt')).toMatch(/1\. Dochód\n2\. Moda\n3\. Pogoda$/);
  });

  it('starts to count again below a section', () => {
    const text = `4. Bilans

Bilans pokazuje majątek.

4.1 Rentowność

Rentowność mierzy zysk.

1. Sprzedaż

Zysk dzielimy przez przychody.

2. Aktywa

Zysk dzielimy przez aktywa.

4.2 Płynność

Płynność mierzy zdolność do zapłaty.

5. Wnioski

Bilans czytamy razem z rachunkiem zysków.`;
    expect(treeOf(mapOf(file('pdf', [text])))).toBe(
      '4. Bilans\n  4.1 Rentowność\n    1. Sprzedaż\n    2. Aktywa\n  4.2 Płynność\n5. Wnioski',
    );
  });

  it('knows chapters, sections of an act and their order', () => {
    const map = mapOf(
      file('pdf', [
        `Rozdział 1
Przepisy ogólne obejmują trzy definicje.

§ 1. Ustawa określa zasady odwołania.
Stosuje się ją do decyzji.

§ 2. Strona może działać przez pełnomocnika.

Rozdział 2
§ 3. Termin wynosi 14 dni.
Rozdział 2 opisuje też wyjątki.`,
      ]),
    );
    expect(treeOf(map)).toBe(
      'Rozdział 1\n  § 1. Ustawa określa zasady odwołania.\nRozdział 2\n  § 3. Termin wynosi 14 dni.',
    );
  });

  it('gives a chapter of an act its name from the next line', () => {
    const map = mapOf(
      file('pdf', [
        `Rozdział 10

Odwołania

Art. 127. § 1. Od decyzji służy stronie odwołanie tylko do jednej instancji.
§ 2. Właściwy jest organ wyższego stopnia.

Rozdział 11

Zażalenia

Art. 141. Na postanowienia służy stronie zażalenie, gdy kodeks tak stanowi.`,
      ]),
    );
    expect(treeOf(map)).toMatchInlineSnapshot(`
      "Rozdział 10 Odwołania
      Rozdział 11 Zażalenia"
    `);
  });
});

/** Synthetic slides: a name with the text of its neighbour would teach something untrue. */
describe('names and their explanations on a slide', () => {
  const noteAt = ({ subject }: StudySet, node: MindMapNode) =>
    subject.topics.find(({ id }) => id === node.topicId)?.body.pl ?? '';

  /** What a page says, as the titles of its nodes with their notes. */
  function readPage(page: string): string {
    const others = ['Program\nCztery spotkania i egzamin', 'Koniec\nDziękuję za uwagę'];
    const map = mapOf(file('pdf', [page, ...others]));
    return outlineOf(map.subject)
      .filter(({ node, depth }) => depth > 0 && !/^(?:Program|Koniec)$/.test(node.label.pl))
      .map(({ node, depth }) => {
        const indent = '  '.repeat(depth - 1);
        const note = noteAt(map, node).replace(/\s*\n\s*/g, ' / ');
        return `${indent}${node.label.pl} = ${note}`;
      })
      .join('\n');
  }

  it('pairs a name with the text above it when the text comes first', () => {
    const page = `Rodzaje pamięci

• przechowuje obrazy i dźwięki krócej niż sekundę

Pamięć sensoryczna

• utrzymuje kilka elementów przez kilkanaście sekund

Pamięć robocza

• nie ma znanej granicy pojemności ani czasu

Pamięć długotrwała`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Rodzaje pamięci = Pamięć sensoryczna / Pamięć robocza / Pamięć długotrwała
        Pamięć sensoryczna = • przechowuje obrazy i dźwięki krócej niż sekundę
        Pamięć robocza = • utrzymuje kilka elementów przez kilkanaście sekund
        Pamięć długotrwała = • nie ma znanej granicy pojemności ani czasu"
    `);
  });

  it('puts headings that end with the same word next to each other', () => {
    const page = `Kto korzysta ze sprawozdań

Zewnętrzni
odbiorcy

Banki

Dostawcy

Urzędy

Wewnętrzni
odbiorcy

Zarząd

Kierownicy`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Kto korzysta ze sprawozdań = Zewnętrzni odbiorcy / Wewnętrzni odbiorcy
        Zewnętrzni odbiorcy = Banki / Dostawcy / Urzędy
        Wewnętrzni odbiorcy = Zarząd / Kierownicy"
    `);
  });

  it('puts parallel headings next to each other', () => {
    const page = `Obowiązek prowadzenia dziennika

Dziennik prowadzą szkoły oraz placówki, które wydają świadectwa.

Dobrowolne prowadzenie dziennika

Pozostałe placówki decydują o tym same na początku roku.`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Obowiązek prowadzenia dziennika = Dziennik prowadzą szkoły oraz placówki, które wydają świadectwa.
      Dobrowolne prowadzenie dziennika = Pozostałe placówki decydują o tym same na początku roku."
    `);
  });

  it('keeps a formula in the point of the list where it stands', () => {
    const page = `Zasady obliczeń

1. Obie strony równania są zawsze równe:

PRĘDKOŚĆ = DROGA / CZAS

2. Jednostki zapisujemy przy każdej liczbie.
3. Wynik zaokrąglamy na końcu.`;
    expect(readPage(page)).toMatchInlineSnapshot(
      `"Zasady obliczeń = 1. Obie strony równania są zawsze równe: / PRĘDKOŚĆ = DROGA / CZAS / 2. Jednostki zapisujemy przy każdej liczbie. / 3. Wynik zaokrąglamy na końcu."`,
    );
  });

  it('makes a node of every paragraph that defines a name', () => {
    const page = `Pamięć trwała – przechowuje wiedzę i umiejętności przez wiele lat.

Pamięć (bufor) robocza – utrzymuje kilka elementów, na których właśnie pracujemy.

Ślad (engram) pamięciowy – zmiana w sieci neuronów, która zostaje po uczeniu się.`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Pamięć trwała = przechowuje wiedzę i umiejętności przez wiele lat.
      Pamięć (bufor) robocza = utrzymuje kilka elementów, na których właśnie pracujemy.
      Ślad (engram) pamięciowy = zmiana w sieci neuronów, która zostaje po uczeniu się."
    `);
  });

  it('gives a name above a repeated field all of its fields', () => {
    const page = `Trzy metody nauki

Fiszki

METODA PAMIĘCIOWA

Zaleta

Szybkie powtórki każdego dnia w tramwaju.

Wada

Gubią związki między pojęciami.

Notatki

METODA PORZĄDKUJĄCA

Zaleta

Łączą materiał z wielu wykładów naraz.

Wada

Zabierają dużo czasu w semestrze.

Testy

METODA SPRAWDZAJĄCA

Zaleta

Pokazują, czego jeszcze nie umiemy.

Wada

Wymagają gotowych pytań z odpowiedziami.`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Trzy metody nauki = Fiszki / Notatki / Testy
        Fiszki = METODA PAMIĘCIOWA
          METODA PAMIĘCIOWA = Zaleta / Wada
            Zaleta = Szybkie powtórki każdego dnia w tramwaju.
            Wada = Gubią związki między pojęciami.
        Notatki = METODA PORZĄDKUJĄCA
          METODA PORZĄDKUJĄCA = Zaleta / Wada
            Zaleta = Łączą materiał z wielu wykładów naraz.
            Wada = Zabierają dużo czasu w semestrze.
        Testy = METODA SPRAWDZAJĄCA
          METODA SPRAWDZAJĄCA = Zaleta / Wada
            Zaleta = Pokazują, czego jeszcze nie umiemy.
            Wada = Wymagają gotowych pytań z odpowiedziami."
    `);
  });

  it('follows the years of a timeline and the numbers of points', () => {
    const years = `Historia badań

1885 Krzywa zapominania

Ebbinghaus mierzy tempo utraty wiedzy.

1956 Pamięć robocza

Badacze liczą elementy, które utrzymuje.

1974 Model pamięci

Powstaje opis z kilkoma częściami.`;
    expect(readPage(years)).toMatchInlineSnapshot(
      `
      "Historia badań = 1885 Krzywa zapominania / 1956 Pamięć robocza / 1974 Model pamięci
        1885 Krzywa zapominania = Ebbinghaus mierzy tempo utraty wiedzy.
        1956 Pamięć robocza = Badacze liczą elementy, które utrzymuje.
        1974 Model pamięci = Powstaje opis z kilkoma częściami."
    `,
    );
    const points = `Plan powtórek

1 Zacznij wcześnie, najlepiej od razu

Pierwsza powtórka wypada następnego dnia.

2 Rób przerwy

Odstępy między powtórkami stale rosną.

3 Sprawdzaj się

Pytania działają lepiej niż ponowne czytanie.`;
    expect(readPage(points)).toMatchInlineSnapshot(`
      "Plan powtórek = 1 Zacznij wcześnie, najlepiej od razu / 2 Rób przerwy / 3 Sprawdzaj się
        1 Zacznij wcześnie, najlepiej od razu = Pierwsza powtórka wypada następnego dnia.
        2 Rób przerwy = Odstępy między powtórkami stale rosną.
        3 Sprawdzaj się = Pytania działają lepiej niż ponowne czytanie."
    `);
  });

  it('does not pair the labels of a chart, whose numbers stand apart from them', () => {
    const page = `Gdzie uczą się studenci

Dom

przy biurku

Biblioteka

w czytelni

Tramwaj

w drodze na zajęcia

42

31

27`;
    expect(readPage(page)).toMatchInlineSnapshot(
      `"Gdzie uczą się studenci = Dom / przy biurku / Biblioteka / w czytelni / Tramwaj / w drodze na zajęcia / 42 / 31 / 27"`,
    );
  });

  it('does not pair the rows of a table or of a timetable', () => {
    const page = `Terminy

Zjazd 1 12.10.2031 (Niedziela)

sala 10 Zjazd 2 26.10.2031 (Niedziela)

sala 11

Zjazd 3 9.11.2031 (Niedziela)

sala 12 Zjazd 4 23.11.2031 (Niedziela)

sala 13`;
    expect(readPage(page)).toMatchInlineSnapshot(
      `"Terminy = Zjazd 1 12.10.2031 (Niedziela) / sala 10 Zjazd 2 26.10.2031 (Niedziela) / sala 11 / Zjazd 3 9.11.2031 (Niedziela) / sala 12 Zjazd 4 23.11.2031 (Niedziela) / sala 13"`,
    );
  });

  it('ends the last part where it gets longer than the parts before it', () => {
    const page = `Rodzaje powtórek

POWTÓRKA BIERNA

czytanie notatek jeszcze raz

POWTÓRKA CZYNNA

odpowiadanie z pamięci

POWTÓRKA MIESZANA

pytania z kilku działów naraz

Każda powtórka działa lepiej, gdy dzieli ją od poprzedniej kilka dni.

Wybór metody zależy od tego, ile czasu zostało do egzaminu.`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Rodzaje powtórek = Każda powtórka działa lepiej, gdy dzieli ją od poprzedniej kilka dni. / Wybór metody zależy od tego, ile czasu zostało do egzaminu.
        POWTÓRKA BIERNA = czytanie notatek jeszcze raz
        POWTÓRKA CZYNNA = odpowiadanie z pamięci
        POWTÓRKA MIESZANA = pytania z kilku działów naraz"
    `);
  });

  it('joins a sentence that a slide breaks into lines', () => {
    const page = `Pamięć e-
studentów

Powtórki pomagają studentom, którzy
uczą się w domu (np. wieczorem,
w weekend) oraz
w podróży.`;
    expect(readPage(page)).toMatchInlineSnapshot(
      `"Pamięć e-studentów = Powtórki pomagają studentom, którzy uczą się w domu (np. wieczorem, w weekend) oraz w podróży."`,
    );
  });

  it('reads two slides on one page as two slides', () => {
    const page = `Szkoła 1990 – tablica i kreda

Nauczyciel pisał na tablicy, a klasa przepisywała.

Szkoła 2020 – ekran i mikrofon

Klasa słuchała lekcji w domu przez komputer.`;
    expect(readPage(page)).toMatchInlineSnapshot(`
      "Szkoła 1990 – tablica i kreda = Nauczyciel pisał na tablicy, a klasa przepisywała.
      Szkoła 2020 – ekran i mikrofon = Klasa słuchała lekcji w domu przez komputer."
    `);
  });
});

const NOTES = `Memory and learning

Encoding
Encoding turns what we perceive into a memory trace. Deep processing leaves a stronger trace than repeating how a word sounds.

Storage
Long-term memory has no known limit:
- episodic memory keeps events
- semantic memory keeps facts

Retrieval
Testing yourself strengthens memory more than reading the text again.`;

const LECTURE = `Dzień dobry państwu, dzisiaj zajmiemy się fotosyntezą, czyli tym, jak rośliny zamieniają energię światła w energię wiązań chemicznych. Zacznijmy od budowy chloroplastu. Chloroplast ma dwie błony, a w środku znajdują się tylakoidy ułożone w stosy, które nazywamy granami. W błonie tylakoidów siedzi chlorofil i to on pochłania światło. Teraz faza jasna. Światło wybija elektrony z chlorofilu, a brakujące elektrony pochodzą z rozkładu wody. Dlatego faza jasna uwalnia tlen. Transport elektronów pompuje protony do wnętrza tylakoidu, a syntaza ATP wykorzystuje ten gradient protonów do produkcji ATP. Powstaje też NADPH. No dobrze, przejdźmy dalej. Cykl Calvina zachodzi w stromie i nie potrzebuje światła bezpośrednio. Enzym rubisco przyłącza dwutlenek węgla do cukru pięciowęglowego. Potem ATP i NADPH z fazy jasnej redukują produkt do aldehydu, z którego roślina buduje glukozę. Sześć obrotów cyklu Calvina daje jedną cząsteczkę glukozy. Na koniec powiem o fotooddychaniu. Kiedy jest gorąco, rubisco myli się i przyłącza tlen zamiast dwutlenku węgla. Roślina traci wtedy energię.`;

describe('plain text', () => {
  it('takes a short line with text below it for a heading', () => {
    const map = mapOf(file('text', [NOTES]));
    expect(treeOf(map)).toBe('Encoding\nStorage\nRetrieval');
    expect(noteOf(map, 'Storage')).toBe(
      'Long-term memory has no known limit:\n– episodic memory keeps events\n– semantic memory keeps facts',
    );
  });

  it('names the parts of a long text by their first sentences', () => {
    const map = mapOf(file('text', [LECTURE]));
    expect(treeOf(map)).toMatchInlineSnapshot(`
      "Dzień dobry państwu, dzisiaj zajmiemy się fotosyntezą, czyli tym, jak rośliny zamieniają energię światła w energię wiązań chemicznych
      Transport elektronów pompuje protony do wnętrza tylakoidu, a syntaza ATP wykorzystuje ten gradient protonów do produkcji ATP"
    `);
    expect(map.subject.topics.length).toBeGreaterThan(1);
    const texts = map.subject.topics.map(({ body }) => body.pl.replaceAll('\n\n', ' '));
    expect(texts.join(' ')).toBe(LECTURE);
  });

  it('names the parts of a recording without punctuation by their own words', () => {
    const speech = LECTURE.replace(/[.,]/g, '').toLowerCase();
    const map = mapOf(file('text', [speech]));
    const titles = treeOf(map).split('\n');
    expect(titles.length).toBeGreaterThan(1);
    for (const title of titles) expect(speech).toContain(title.toLowerCase());
  });

  it('gives each long paragraph a node', () => {
    const paragraphs = ['Popyt', 'Podaż', 'Cena'].map(
      (name) =>
        `${name} jest pierwszym słowem akapitu. ${'Reszta akapitu mówi o rynku. '.repeat(12).trim()}`,
    );
    expect(treeOf(mapOf(file('text', [paragraphs.join('\n\n')])))).toBe(
      'Popyt jest pierwszym słowem akapitu\nPodaż jest pierwszym słowem akapitu\nCena jest pierwszym słowem akapitu',
    );
  });

  it('reads the same speech from subtitles', () => {
    const lines = LECTURE.match(/.{1,45}(?: |$)/g) ?? [];
    const subtitles = lines.map((line, index) => {
      const time = (second: number) =>
        `00:0${Math.floor(second / 60)}:${`${second % 60}`.padStart(2, '0')},000`;
      return `${index + 1}\n${time(index * 5)} --> ${time(index * 5 + 5)}\n${line.trim()}`;
    });
    const spoken = mapOf(file('text', [subtitles.join('\n\n')]));
    expect(treeOf(spoken)).toBe(treeOf(mapOf(file('text', [LECTURE]))));
  });

  it('keeps a short note on the root', () => {
    const map = mapOf({ ...extracted.text, format: 'text', addedAt: 1 });
    expect(treeOf(map)).toBe('');
    expect(noteOf(map, 'Temat')).toBe('Zażółć gęślą jaźń.\n\nKworum to połowa członków.');
  });
});

describe('the study set', () => {
  it('has the names of the topic, and says where the text is from', () => {
    const map = buildDeviceMap(
      { ...topic, label: 'Wykład 3', title: 'Popyt' },
      [file('markdown', ['# A\n\nPierwsze zdanie. Drugie zdanie.\n\n# B\n\nTekst.'])],
      NOW,
    );
    const name = { pl: 'Wykład 3 · Popyt', en: 'Wykład 3 · Popyt' };
    const text = 'Pierwsze zdanie. Drugie zdanie.';
    expect(map).toMatchObject({
      subject: {
        id: `topic-${topic.id}`,
        title: name,
        description: {
          pl: 'Mapa powstała z 1 pliku.',
          en: 'This map was made from 1 file.',
        },
        glossary: [],
        exercises: [],
      },
      flashcards: [],
      appliedAt: NOW,
    });
    expect(map?.subject.mindMap.nodes[0]).toEqual({ id: 'root', label: name, parentId: null });
    expect(map?.subject.topics[0]).toMatchObject({
      id: 'a',
      title: { pl: 'A', en: 'A' },
      body: { pl: text, en: text },
      place: { pl: 'material.md', en: 'material.md' },
      sourceRef: {
        type: 'textbook-citation',
        note: "Taken word for word from the student's own file.",
      },
    });
  });

  it('gives each of several files a branch, and counts those with text', () => {
    const map = mapOf(
      file('pptx', ['Termin\n14 dni od doręczenia', 'Organ\nSprawę bada wyższy organ.'], 'slajdy'),
      file('text', ['...\n---'], 'pusty'),
      file('text', [NOTES], 'notatki'),
      file('markdown', ['# Popyt\n\nTekst.'], 'notatki'),
    );
    expect(treeOf(map)).toMatchInlineSnapshot(`
      "slajdy
        Termin
        Organ
      notatki.txt
        Encoding
        Storage
        Retrieval
      notatki.md
        Popyt"
    `);
    expect(map.subject.description.pl).toBe('Mapa powstała z 3 plików.');
    expect(placeOf(map, 'Organ')).toBe('slajdy.pptx, slajd 2');
  });

  it('is the same each time, with ids that follow from the titles', () => {
    const files = [file('pdf', SCRIPT, 'skrypt'), file('text', [LECTURE], 'nagranie')];
    expect(mapOf(...files)).toEqual(mapOf(...files));
    const ids = (text: string) =>
      mapOf(file('markdown', [text])).subject.topics.map(({ id }) => id);
    expect(ids('# Popyt\n\nA.\n\n# Łuk\n\nB.\n\n# Popyt\n\nC.\n\n# Δ\n\nD.\n\n# Ω\n\nE.')).toEqual([
      'popyt',
      'luk',
      'popyt-2',
      'part',
      'part-2',
    ]);
    expect(ids('# Łuk\n\nNowy tekst.\n\n# Popyt\n\nA.')).toEqual(['luk', 'popyt']);
  });

  it('writes a paragraph once, because the screen tells paragraphs apart by their text', () => {
    const map = mapOf(file('markdown', ['# A\n\nTo samo.\n\nInne.\n\nTo samo.\n\n# B\n\nKoniec.']));
    expect(noteOf(map, 'A')).toBe('To samo.\n\nInne.');
  });

  it('explains a title that only lists its parts', () => {
    const map = mapOf(
      deck(
        ['Popyt ≠ podaż', 'POPYT\n\nIle kupią klienci.\n\nPODAŻ\n\nIle sprzedadzą firmy.'],
        ['Koniec', 'Pytania.'],
      ),
    );
    expect(noteOf(map, 'Popyt ≠ podaż')).toBe(
      'POPYT: Ile kupią klienci.\n\nPODAŻ: Ile sprzedadzą firmy.',
    );
  });
});

describe('a large material', () => {
  it('keeps every level, every branch and every title', () => {
    const levels = Array.from(
      { length: 6 },
      (_, index) => `${'#'.repeat(index + 1)} Poziom ${index}\n\nTekst ${index}.`,
    );
    const chapters = Array.from(
      { length: 90 },
      (_, index) => `# Rozdział o numerze ${index}\n\nTreść ${index}.`,
    );
    const title = `Wpływ podatku akcyzowego ${'na równowagę rynkową '.repeat(8)}w długim okresie`;
    const map = mapOf(
      file('markdown', [[...levels, ...chapters, `# ${title}\n\nTekst.`].join('\n\n')]),
    );
    const outline = outlineOf(map.subject);
    expect(outline.filter(({ depth }) => depth === 1)).toHaveLength(92);
    expect(Math.max(...outline.map(({ depth }) => depth))).toBe(6);
    expect(outline.at(-1)?.node.label.pl).toBe(title);
  });

  it('keeps a list and a text of any length', () => {
    const list = Array.from({ length: 120 }, (_, index) => `- punkt ${index + 1}`).join('\n');
    const long = Array.from({ length: 300 }, (_, index) => `Zdanie ${index} mówi o popycie.`).join(
      ' ',
    );
    const map = mapOf(file('markdown', [`# Lista\n\n${list}\n\n# Tekst\n\n${long}`]));
    expect(noteOf(map, 'Lista').split('\n')).toHaveLength(120);
    expect(noteOf(map, 'Tekst')).toBe(long);
  });

  it('leaves no text out, and knows a saved map that did', () => {
    const set = mapOf(file('markdown', ['# A\n\nTekst.\n\n# B\n\nTekst.']));
    expect(leavesTextOut({ madeBy: 'device', sources: [], set })).toBe(false);
    const topics = set.subject.topics.map(({ place: _, ...it }) => ({
      ...it,
      body: { pl: `${it.body.pl}\n\n[…]`, en: '' },
    }));
    const old = { ...set, subject: { ...set.subject, topics } };
    expect(leavesTextOut({ madeBy: 'device', sources: [], set: old })).toBe(true);
    expect(leavesTextOut({ madeBy: 'model', sources: [], set: old })).toBe(false);
    const quoting = mapOf(file('markdown', ['# A\n\nAutor pisze: „popyt rośnie” […]']));
    expect(leavesTextOut({ madeBy: 'device', sources: [], set: quoting })).toBe(false);
  });
});

function expectSound({ subject }: StudySet) {
  expect(subject.topics.length).toBeGreaterThan(0);
  for (const { id, title, body } of subject.topics) {
    const note = {
      id,
      title,
      note: body,
      places: [{ kind: 'file', file: 'a' } as const],
      children: [],
    };
    expect(noteProblems(note)).toEqual([]);
    const paragraphs = body.pl.split('\n\n');
    expect(new Set(paragraphs).size).toBe(paragraphs.length);
  }
}

describe('any input', () => {
  const filled = (unit: string, size: number) =>
    unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  /** Long enough to stall on quadratic time, and short enough for eighty maps on a slow machine. */
  const full = (unit: string) => filled(unit, MAX_CHARACTERS / 8);
  const formats: readonly Format[] = ['markdown', 'pptx', 'pdf', 'text'];
  const nothing = ['', '   \n\t\n', '...\n---\n***\n?!', '🙂🙂', '\ud83d', full('.'), full('- ')];

  it.each(formats)('is null for a %s file with nothing to read', (format) => {
    for (const text of nothing) {
      expect(buildDeviceMap(topic, [file(format, [text])], NOW)).toBeNull();
    }
    expect(buildDeviceMap(topic, [], NOW)).toBeNull();
  });

  it('is null for a transcript with nothing but times', () => {
    const times = file('text', ['WEBVTT\n\n00:01.000 --> 00:04.000\n\n00:04.000 --> 00:09.000']);
    expect(buildDeviceMap(topic, [times], NOW)).toBeNull();
  });

  const hostile: readonly [string, string][] = [
    ['one letter', full('a')],
    ['one digit', full('1')],
    ['a real lecture', full(`${LECTURE} `)],
    ['a sentence on each line', full(LECTURE.replaceAll('. ', '.\n'))],
    ['the same short line', full('Popyt i podaż\n')],
    ['headings only', full('## Popyt\n')],
    ['the same heading and text', full('# Popyt\n\ntekst\n\n')],
    ['numbers', full('1.2 Popyt\ntekst\n')],
    ['colons', full('a:\n')],
    ['open brackets', `x${full('[')}`],
    ['open links', full('[a](')],
    ['open tags', full('<b x=')],
    ['stars', full('*a ')],
    ['underscores', full('_a')],
    ['pipes', full('|a')],
    ['tabs', `x${full('\t')}x`],
    ['full stops', full('a. ')],
    ['Chinese', full('需求彈性。')],
    ['half of an emoji', full('a\ud83d b\ude00 ')],
    [
      'something like an API key',
      '# sk-learn linear regression\n\nA.\n\n# sk-learn linear regression\n\nB.',
    ],
  ];

  it.each(hostile)('gives a sound map with %s', (_name, text) => {
    const pages = text.match(/[\s\S]{1,2000}/g) ?? [];
    for (const format of formats) {
      const isPaged = format === 'pdf' || format === 'pptx';
      expectSound(validMapOf([file(format, isPaged ? pages : [text])]));
    }
  });

  it('reads as much text as a file may hold', { timeout: 30_000 }, () => {
    expectSound(validMapOf([file('text', [filled(`${LECTURE} `, MAX_CHARACTERS)])]));
  });
});
