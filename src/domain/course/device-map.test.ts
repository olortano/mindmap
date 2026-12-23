import { describe, expect, it } from 'vitest';
import extracted from '../../testing/extracted-documents.json';
import { sampleTopic } from '../../testing/sample-topics';
import { decode } from '../decoding/decoder';
import { studySet } from '../kb-intake/decode-study-set';
import { MAX_CHARACTERS } from '../kb-intake/source-document';
import type { StudySet } from '../kb-intake/study-set';
import { outlineOf } from '../knowledge/outline';
import { buildDeviceMap, leavesTextOut } from './device-map';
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
function mapOf(...files: readonly TopicFile[]): StudySet {
  const map = buildDeviceMap(topic, files, NOW);
  if (map === null) throw new Error('There is no map.');
  expect(decode(studySet, map)).toEqual({ ok: true, value: map });
  return map;
}

/** The map as an indented list. A node with a text to study ends with "+". */
function treeOf({ subject }: StudySet): string {
  return outlineOf(subject)
    .map(({ node, depth }) => {
      const mark = node.topicId === undefined ? '' : ' +';
      return `${'  '.repeat(depth)}${node.label.pl}${mark}`;
    })
    .join('\n');
}

function topicOf({ subject }: StudySet, title: string) {
  const found = subject.topics.find((candidate) => candidate.title.pl === title);
  if (found === undefined) throw new Error(`There is no topic "${title}".`);
  return { summary: found.summary.pl, paragraphs: found.body.pl.split('\n\n') };
}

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
  it('follows the headings, and shows the list under a heading before its subheadings', () => {
    expect(treeOf(mapOf(file('markdown', [MARKDOWN])))).toBe(
      `
Temat +
  Elastyczność cenowa +
    popyt elastyczny: |E| > 1
    popyt nieelastyczny: |E| < 1
    popyt jednostkowy: |E| = 1
    Determinanty +
      1. Substytuty
      2. Udział w budżecie
      3. Czas
    Wzór łukowy +
  Utarg +
  Podatki +
    akcyza na papierosy
    opłata cukrowa
`.trim(),
    );
  });

  it('keeps the list under the title of the file when the title itself gets no node', () => {
    const notes = '# Elastyczność\n\n- Substytuty\n- Czas\n\n## Utarg\n\nRośnie razem z ceną.';
    expect(treeOf(mapOf(file('markdown', [notes])))).toBe(
      `
Temat +
  Substytuty
  Czas
  Utarg +
`.trim(),
    );
  });

  it('keeps the words and drops the marks', () => {
    const map = mapOf(file('markdown', [MARKDOWN]));
    expect(topicOf(map, 'Temat').paragraphs).toEqual([
      'Elastyczność popytu',
      'Notatki z trzeciego wykładu i z podręcznika.',
    ]);
    expect(topicOf(map, 'Elastyczność cenowa')).toEqual({
      summary: 'Elastyczność cenowa mierzy reakcję ilości na zmianę ceny.',
      paragraphs: [
        'Elastyczność cenowa mierzy reakcję ilości na zmianę ceny. Wzór: E = (dQ/Q) / (dP/P).',
        'popyt elastyczny: |E| > 1',
        'popyt nieelastyczny: |E| < 1',
        'popyt jednostkowy: |E| = 1',
      ],
    });
    expect(topicOf(map, 'Wzór łukowy').paragraphs).toEqual([
      'Używamy średniej z dwóch cen i dwóch ilości, dlatego wynik nie zależy od kierunku zmiany.',
    ]);
    expect(topicOf(map, 'Utarg').paragraphs).toEqual([
      'Popyt | Obniżka ceny',
      'elastyczny | utarg rośnie',
      'Na egzaminie zawsze pada pytanie o maksimum utargu.',
      '# utarg',
      'print(p * q)',
    ]);
  });

  it('sums up a list with its first items', () => {
    const map = mapOf(file('markdown', [MARKDOWN]));
    expect(topicOf(map, 'Podatki').summary).toBe('akcyza na papierosy; opłata cukrowa');
  });

  it('keeps the text between two lines across the page', () => {
    const map = mapOf(file('markdown', ['---\n\nPopyt maleje.\n\n---\n\nPodaż rośnie.']));
    expect(topicOf(map, 'Temat').paragraphs).toEqual(['Popyt maleje.', 'Podaż rośnie.']);
  });

  it('takes a line in bold for a heading, and leaves code, prices and names alone', () => {
    const map = mapOf(
      file('markdown', [
        '**Zapis**\n\nFunkcja `read_file` liczy 2 * 3 * 4 w pliku my_long_name.\n\n**Odczyt:**\n\nZwraca a < b oraz c > d.',
      ]),
    );
    expect(treeOf(map)).toBe('Temat\n  Zapis +\n  Odczyt +');
    expect(topicOf(map, 'Zapis').paragraphs).toEqual([
      'Funkcja read_file liczy 2 * 3 * 4 w pliku my_long_name.',
    ]);
    expect(topicOf(map, 'Odczyt').paragraphs).toEqual(['Zwraca a < b oraz c > d.']);
  });
});

const SLIDES = [
  'Odwołanie od decyzji\nPostępowanie administracyjne, wykład 5',
  'Kto może się odwołać\nstrona postępowania\nuczestnik na prawach strony, na przykład organizacja społeczna dopuszczona do udziału\nprokurator',
  'Termin\n14 dni od doręczenia decyzji\nliczy się data stempla pocztowego',
  'Termin (cd.)\nprzywrócenie terminu: 7 dni od ustania przeszkody',
  '',
  'Organ drugiej instancji\nRodzaj decyzji\tSkutek\nkasacyjna\tsprawa wraca do pierwszej instancji\nNotatka prowadzącego: podkreślić, że organ odwoławczy rozpatruje całą sprawę od nowa, a nie tylko zarzuty, które strona podniosła w odwołaniu.',
  'Zakaz reformationis in peius\nOrgan nie może pogorszyć sytuacji strony.\nWyjątek: rażące naruszenie prawa.',
];

describe('slides', () => {
  it('gives one node to each title, with its lines below', () => {
    expect(treeOf(mapOf(file('pptx', SLIDES)))).toBe(
      `
Temat
  Odwołanie od decyzji +
  Kto może się odwołać +
    strona postępowania
    uczestnik na prawach strony, na przykład organizacja…
    prokurator
  Termin +
    14 dni od doręczenia decyzji
    liczy się data stempla pocztowego
    przywrócenie terminu: 7 dni od ustania przeszkody
  Organ drugiej instancji +
  Zakaz reformationis in peius +
    Organ nie może pogorszyć sytuacji strony
    Wyjątek: rażące naruszenie prawa
`.trim(),
    );
  });

  it('keeps tables and the notes of the speaker in the text only', () => {
    const { paragraphs } = topicOf(mapOf(file('pptx', SLIDES)), 'Organ drugiej instancji');
    expect(paragraphs.slice(0, 2)).toEqual([
      'Rodzaj decyzji | Skutek',
      'kasacyjna | sprawa wraca do pierwszej instancji',
    ]);
    expect(paragraphs[2]).toContain('rozpatruje całą sprawę od nowa');
  });

  it('puts neighbours together when there are more than eight', () => {
    const names = ['Popyt', 'Podaż', 'Równowaga', 'Elastyczność', 'Podatki', 'Cła', 'Monopol'];
    const slides = [...names, 'Oligopol', 'Gry', 'Aukcje'].map((name) => `${name}\nOpis: ${name}.`);
    expect(treeOf(mapOf(file('pptx', slides)))).toBe(
      `
Temat
  Popyt – Podaż
    Popyt +
    Podaż +
  Równowaga – Podatki
    Równowaga +
    Elastyczność +
    Podatki +
  Cła – Monopol
    Cła +
    Monopol +
  Oligopol – Aukcje
    Oligopol +
    Gry +
    Aukcje +
`.trim(),
    );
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
Temat +
  1. Elastyczność cenowa popytu +
    1.1. Wzór punktowy +
    1.2. Wzór łukowy +
  2. Od czego zależy elastyczność +
    dostępność bliskich substytutów
    udział wydatku w budżecie konsumenta
    długość okresu dostosowania, bo po kilku latach kierowcy…
    charakter dobra: podstawowe albo luksusowe
  3. Elastyczność a utarg +
    3.1. Przykład z biletami +
  Podsumowanie +
`.trim();

describe('a PDF', () => {
  it('takes its levels from numbered headings', () => {
    expect(treeOf(mapOf(file('pdf', SCRIPT)))).toBe(SCRIPT_TREE);
  });

  it('joins the lines of a paragraph again, but not the items of a list', () => {
    const map = mapOf(file('pdf', SCRIPT));
    expect(topicOf(map, '1. Elastyczność cenowa popytu').paragraphs).toEqual([
      'Elastyczność cenowa popytu mierzy, o ile procent zmieni się ilość nabywana, gdy cena zmieni się o jeden procent. Jest liczbą bez jednostki, więc pozwala porównywać rynki chleba i samochodów.',
    ]);
    expect(topicOf(map, '2. Od czego zależy elastyczność').paragraphs).toHaveLength(5);
  });

  it('reads wide line spacing, where every line has an empty one below', () => {
    const spaced = SCRIPT.map((page) => page.replace(/\n+/g, '\n\n'));
    expect(treeOf(mapOf(file('pdf', spaced)))).toBe(SCRIPT_TREE);
  });

  it('finds headings without numbers', () => {
    const plain = SCRIPT.map((page) => page.replace(/^\d\.(?:\d\.)? /gm, ''));
    expect(treeOf(mapOf(file('pdf', plain)))).toBe(
      `
Temat
  Elastyczność popytu +
  Elastyczność cenowa popytu +
  Wzór punktowy +
  Wzór łukowy +
  Od czego zależy elastyczność +
    dostępność bliskich substytutów
    udział wydatku w budżecie konsumenta
    długość okresu dostosowania, bo po kilku latach kierowcy…
    charakter dobra: podstawowe albo luksusowe
  Elastyczność a utarg +
  Przykład z biletami +
  Podsumowanie +
`.trim(),
    );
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
      'Temat\n  Rozdział 1. Pamięć +\n  Rozdział 2. Uczenie się +\n  Rozdział 3. Zapominanie +',
    );
    expect(topicOf(map, 'Rozdział 1. Pamięć').paragraphs).toEqual([
      'Pamięć robocza przechowuje kilka elementów przez parę sekund i bez powtarzania szybko je traci.',
    ]);
  });

  it('reads slides saved as a PDF like slides', () => {
    const slides = [
      'Termin\nczternaście dni od doręczenia decyzji\nliczy się data stempla\n2',
      'Organ drugiej instancji\nutrzymuje decyzję w mocy\nuchyla decyzję\n3',
      'Koszty\nponosi je strona, która przegrała\nzwolnienie na wniosek\n4',
    ];
    expect(treeOf(mapOf(file('pdf', slides)))).toBe(
      `
Temat
  Termin +
    czternaście dni od doręczenia decyzji
    liczy się data stempla
  Organ drugiej instancji +
    utrzymuje decyzję w mocy
    uchyla decyzję
  Koszty +
    ponosi je strona, która przegrała
    zwolnienie na wniosek
`.trim(),
    );
  });

  it('skips the table of contents, and a numbered list is not a chapter', () => {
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
    expect(treeOf(map)).toBe(
      'Temat +\n  1. Popyt +\n    1. Dochód\n    2. Moda\n    3. Pogoda\n  2. Podaż +',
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
      `
Temat
  Rozdział 1 +
    § 1. Ustawa określa zasady odwołania +
    § 2. Strona może działać przez pełnomocnika
  Rozdział 2
    § 3. Termin wynosi 14 dni +
`.trim(),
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
    expect(treeOf(map)).toBe(
      `
Temat
  Rozdział 10 Odwołania
    Art. 127. § 1. Od decyzji służy stronie odwołanie tylko do… +
    § 2. Właściwy jest organ wyższego stopnia
  Rozdział 11 Zażalenia
    Art. 141. Na postanowienia służy stronie zażalenie, gdy… +
`.trim(),
    );
    expect(topicOf(map, 'Art. 141. Na postanowienia służy stronie zażalenie, gdy…').summary).toBe(
      'Art. 141. Na postanowienia służy stronie zażalenie, gdy kodeks tak stanowi.',
    );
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

const LECTURE_TREE = `
Temat
  Rośliny zamieniają energię światła +
  Transport elektronów pompuje protony do wnętrza +
  Roślina buduje glukozę +
`.trim();

describe('plain text', () => {
  it('takes a short line with text below it for a heading', () => {
    expect(treeOf(mapOf(file('text', [NOTES])))).toBe(
      `
Temat +
  Encoding +
  Storage +
    episodic memory keeps events
    semantic memory keeps facts
  Retrieval +
`.trim(),
    );
  });

  it('cuts speech without any structure into parts named by their own words', () => {
    const map = mapOf(file('text', [LECTURE]));
    expect(treeOf(map)).toBe(LECTURE_TREE);
    const texts = map.subject.topics.map(({ body }) => body.pl.replaceAll('\n\n', ' '));
    expect(texts.join(' ')).toBe(LECTURE);
  });

  it('reads the same speech from subtitles', () => {
    const lines = LECTURE.match(/.{1,45}(?: |$)/g) ?? [];
    const subtitles = lines.map((line, index) => {
      const time = (second: number) =>
        `00:0${Math.floor(second / 60)}:${`${second % 60}`.padStart(2, '0')},000`;
      return `${index + 1}\n${time(index * 5)} --> ${time(index * 5 + 5)}\n${line.trim()}`;
    });
    expect(treeOf(mapOf(file('text', [subtitles.join('\n\n')])))).toBe(LECTURE_TREE);
  });

  it('keeps a short note on the root', () => {
    const map = mapOf({ ...extracted.text, format: 'text', addedAt: 1 });
    expect(treeOf(map)).toBe('Temat +');
    expect(topicOf(map, 'Temat').paragraphs).toEqual([
      'Zażółć gęślą jaźń.',
      'Kworum to połowa członków.',
    ]);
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
    expect(map?.subject.topics[0]).toEqual({
      id: 'a',
      title: { pl: 'A', en: 'A' },
      summary: { pl: 'Pierwsze zdanie.', en: 'Pierwsze zdanie.' },
      body: { pl: text, en: text },
      glossaryIds: [],
      sourceRef: {
        type: 'textbook-citation',
        note: "Taken word for word from the student's own file.",
      },
    });
  });

  it('gives each of several files a branch, and counts those with text', () => {
    const map = mapOf(
      file('pptx', SLIDES.slice(2, 4), 'slajdy'),
      file('text', ['...\n---'], 'pusty'),
      file('text', [NOTES], 'notatki'),
      file('markdown', ['# Popyt\n\nTekst.'], 'notatki'),
    );
    expect(treeOf(map)).toBe(
      `
Temat
  slajdy
    Termin +
      14 dni od doręczenia decyzji
      liczy się data stempla pocztowego
      przywrócenie terminu: 7 dni od ustania przeszkody
  notatki.txt +
    Encoding +
    Storage +
      episodic memory keeps events
      semantic memory keeps facts
    Retrieval +
  notatki.md
    Popyt +
`.trim(),
    );
    expect(map.subject.description.pl).toBe('Mapa powstała z 3 plików.');
  });

  it('does not end a sentence after an abbreviation or an initial', () => {
    const map = mapOf(
      file('markdown', [
        '# A\n\nWg art. 5 ust. 2 oraz J. Kowalskiego termin biegnie dalej. Koniec.',
      ]),
    );
    expect(topicOf(map, 'A').summary).toBe(
      'Wg art. 5 ust. 2 oraz J. Kowalskiego termin biegnie dalej.',
    );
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
    expect(topicOf(map, 'A').paragraphs).toEqual(['To samo.', 'Inne.']);
  });
});

function expectWithinLimits({ subject }: StudySet) {
  const outline = outlineOf(subject);
  expect(outline.length).toBeLessThanOrEqual(60);
  for (const { node, depth, childIds } of outline) {
    expect(depth).toBeLessThan(4);
    expect(childIds.length).toBeLessThanOrEqual(8);
    if (depth > 0) expect([...node.label.pl].length).toBeLessThanOrEqual(60);
  }
  for (const { summary, body } of subject.topics) {
    expect([...summary.pl].length).toBeLessThanOrEqual(200);
    expect(body.pl.length).toBeLessThanOrEqual(4000);
    const paragraphs = body.pl.split('\n\n');
    expect(new Set(paragraphs).size).toBe(paragraphs.length);
  }
}

describe('the limits', () => {
  const chapters = (count: number, inner: (chapter: number) => string) =>
    Array.from({ length: count }, (_, index) => `# Rozdział ${index + 1}\n\n${inner(index)}`);

  it('puts what is below the fourth level into the text above it', () => {
    const map = mapOf(
      file('markdown', [
        '# A\n\n## B\n\n### C\n\nTekst C.\n\n#### D\n\nTekst D.\n\n# E\n\nTekst E.',
      ]),
    );
    expect(treeOf(map)).toBe('Temat\n  A\n    B\n      C +\n  E +');
    expect(topicOf(map, 'C').paragraphs).toEqual(['Tekst C.', 'D', 'Tekst D.']);
  });

  it('shows all chapters when their sections do not fit, and loses no section', () => {
    const sections = (chapter: number) =>
      Array.from(
        { length: 12 },
        (_, index) => `## S${chapter}x${index}\n\nTekst ${chapter}x${index}.`,
      );
    const text = chapters(8, (chapter) => sections(chapter).join('\n\n')).join('\n\n');
    const map = mapOf(file('markdown', [text]));
    expectWithinLimits(map);
    expect(outlineOf(map.subject).filter(({ depth }) => depth === 1)).toHaveLength(8);
    const all = map.subject.topics.map(({ body }) => body.pl).join('\n');
    for (let chapter = 0; chapter < 8; chapter += 1) {
      for (let index = 0; index < 12; index += 1)
        expect(all).toContain(`Tekst ${chapter}x${index}.`);
    }
  });

  it('shows eight points of a long list, and all of them in the text', () => {
    const list = Array.from({ length: 20 }, (_, index) => `- punkt ${index + 1}`).join('\n');
    const map = mapOf(file('markdown', [`# Lista\n\n${list}\n\n# Reszta\n\nTekst.`]));
    expect(outlineOf(map.subject).find(({ node }) => node.id === 'lista')?.childIds).toHaveLength(
      8,
    );
    expect(topicOf(map, 'Lista').paragraphs).toHaveLength(20);
  });

  it('cuts a label after a word, and keeps the whole title in the text', () => {
    const title =
      'Wpływ podatku akcyzowego na równowagę rynkową w krótkim oraz w długim okresie dostosowania';
    const map = mapOf(file('markdown', [`# ${title}\n\nTekst.\n\n# B\n\nTekst.`]));
    const label = 'Wpływ podatku akcyzowego na równowagę rynkową w krótkim…';
    expect(topicOf(map, label).paragraphs).toEqual([title, 'Tekst.']);
  });

  it('cuts characters outside the basic plane in one piece', () => {
    const map = mapOf(
      file('markdown', [`# x${'𝔸'.repeat(90)}\n\nTekst.\n\n# B\n\n${'𝔹'.repeat(5000)}`]),
    );
    expectWithinLimits(map);
    expect(JSON.stringify(map)).not.toMatch(/\\ud[89a-f]/i);
    expect(map.subject.mindMap.nodes[1]?.label.pl).toBe(`x${'𝔸'.repeat(58)}…`);
  });

  it('ends a long text after a sentence and marks the place', () => {
    const sentence = 'Popyt maleje, gdy cena rośnie, a inne warunki się nie zmieniają.';
    const body = Array.from({ length: 200 }, (_, index) => `${index + 1}: ${sentence}`);
    // Below a list of subheadings, so that it is not divided any more.
    const map = mapOf(
      file('markdown', [`# A\n\n${body.join(' ')}\n\n## B\n\nTekst.\n\n# C\n\nTekst.`]),
    );
    const { paragraphs } = topicOf(map, 'A');
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toMatch(/nie zmieniają\.$/);
    expect(paragraphs[1]).toBe('[…]');
    expectWithinLimits(map);
  });

  it('says when it leaves text out, and keeps all of it when it may', () => {
    const lines = Array.from({ length: 200 }, (_, index) => `Zdanie ${index} mówi o popycie.`);
    const long = file('markdown', [`# A\n\n${lines.join(' ')}\n\n## B\n\nTekst.\n\n# C\n\nTekst.`]);
    const made = (maxBody?: number) => {
      const set = buildDeviceMap(sampleTopic(), [long], 1, maxBody);
      if (set === null) throw new Error('expected a map');
      return { madeBy: 'device', sources: [], set } as const;
    };
    expect(leavesTextOut(made())).toBe(true);
    const whole = made(Number.POSITIVE_INFINITY);
    expect(leavesTextOut(whole)).toBe(false);
    expect(topicOf(whole.set, 'A').paragraphs.join(' ')).toContain(lines.join(' '));
  });

  it('divides a chapter that is too long for one text', () => {
    const map = mapOf(
      file('markdown', [`# Wstęp\n\nKrótko.\n\n# Nagranie\n\n${LECTURE.repeat(5)}`]),
    );
    const long = outlineOf(map.subject).find(({ node }) => node.id === 'nagranie');
    expect(long?.childIds.length).toBeGreaterThan(1);
  });
});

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

  it.each(hostile)('stays within the limits with %s', (_name, text) => {
    const pages = text.match(/[\s\S]{1,2000}/g) ?? [];
    for (const format of formats) {
      expectWithinLimits(
        mapOf(file(format, format === 'pdf' || format === 'pptx' ? pages : [text])),
      );
    }
  });

  it('reads as much text as a file may hold', { timeout: 30_000 }, () => {
    expectWithinLimits(mapOf(file('text', [filled(`${LECTURE} `, MAX_CHARACTERS)])));
  });

  it('gives more files than children a place', () => {
    const files = Array.from({ length: 12 }, (_, index) =>
      file('pdf', SCRIPT, `skrypt ${index + 1}`),
    );
    const map = mapOf(...files);
    expectWithinLimits(map);
    expect(map.subject.description.en).toBe('This map was made from 12 files.');
  });
});
