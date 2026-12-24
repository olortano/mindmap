import { describe, expect, it } from 'vitest';
import type { Locale } from '../tutor/words';
import { factsOf, saysSomething } from './facts';
import type { Passage } from './passages';

const passage = (text: string, about = 'Wypożyczalnia rowerów'): Passage => ({
  about,
  kind: 'topic',
  text,
  terms: [],
  question: null,
});
const first = (text: string, locale: Locale = 'pl', about?: string) =>
  factsOf(passage(text, about), locale)[0];

describe('what a question can ask about', () => {
  it.each([
    [
      'condition',
      'Kaucja wraca do klienta, jeśli rower nie ma uszkodzeń.',
      'Kaucja wraca do klienta',
    ],
    [
      'requirement',
      'Aby wypożyczyć rower dziecięcy, klient pokazuje dowód opiekuna.',
      'Aby wypożyczyć rower dziecięcy',
    ],
    [
      'outcome',
      'Gdy klient spóźni się o godzinę, płaci podwójną stawkę.',
      'Gdy klient spóźni się o godzinę',
    ],
    [
      'exception',
      'Serwis naprawia każdy model z wyjątkiem hulajnóg elektrycznych.',
      'Serwis naprawia każdy model',
    ],
    [
      'number',
      'Klub liczy obecnie 340 osób z całego miasta.',
      'Klub liczy obecnie ___ osób z całego miasta.',
    ],
    [
      'reason',
      'Zimą punkt jest zamknięty, ponieważ ścieżki są oblodzone.',
      'Zimą punkt jest zamknięty',
    ],
    [
      'purpose',
      'Mechanik notuje przebieg roweru, aby zaplanować przegląd.',
      'Mechanik notuje przebieg roweru',
    ],
    ['value', 'Miejsce zwrotu: dworzec albo rynek.', 'Miejsce zwrotu'],
    [
      'items',
      'Każda umowa wypożyczenia roweru zawiera następujące dane:\n- dane klienta\n- numer ramy',
      'Każda umowa wypożyczenia roweru zawiera następujące dane',
    ],
    [
      'object',
      'Regulamin klubu nie dotyczy rowerów prywatnych, lecz tylko sprzętu klubowego.',
      'Regulamin klubu nie dotyczy',
    ],
    ['comparison', 'Rower miejski jest cięższy niż szosowy.', 'Rower miejski jest cięższy'],
    ['items', 'Klub naprawia trzy rzeczy: hamulce, opony i lampki.', 'Klub naprawia trzy rzeczy'],
    [
      'series',
      'Umowa zawiera imię klienta, numer ramy, datę zwrotu i stawkę.',
      'Umowa zawiera imię klienta',
    ],
    ['list', 'W zestawie pompka, klucze, łatki, olej i szmatka.', 'W zestawie pompka'],
  ])('is a %s', (ask, text, quote) => {
    const fact = first(text);
    expect(fact).toMatchObject({ ask, quote });
    expect(fact?.reference).toBe(text);
  });

  it.each([
    [
      'condition',
      'The deposit returns to the client if the bike has no damage.',
      'The deposit returns to the client',
    ],
    [
      'outcome',
      'If the client is an hour late, the rate doubles.',
      'If the client is an hour late',
    ],
    [
      'exception',
      'The shop repairs every model except electric scooters.',
      'The shop repairs every model',
    ],
    [
      'number',
      'The club has 340 people from the whole city.',
      'The club has ___ people from the whole city.',
    ],
    [
      'reason',
      'The point is closed in winter because the paths are icy.',
      'The point is closed in winter',
    ],
    [
      'purpose',
      'Mechanics note the mileage in order to plan a service.',
      'Mechanics note the mileage',
    ],
    ['value', 'Place of return: the station or the market.', 'Place of return'],
  ])('is a %s in English', (ask, text, quote) => {
    expect(first(text, 'en', 'Bike rental')).toMatchObject({ ask, quote, reference: text });
  });

  it('comes from the rows of a table with the name of the column', () => {
    const table = 'Rower | Cena za dzień\nMiejski | 40 zł\nGórski | 70 zł';
    expect(factsOf(passage(table), 'pl')).toEqual([
      { ask: 'value', quote: 'Miejski · Cena za dzień', reference: '40 zł' },
      { ask: 'value', quote: 'Górski · Cena za dzień', reference: '70 zł' },
    ]);
    expect(first('Rower: Miejski | Cena: 40 zł')?.quote).toBe('Miejski · Cena');
  });

  it('comes with the most specific one first', () => {
    const text =
      'Biuro klubu oferuje przejażdżki po parku. Klub liczy obecnie 340 osób. Kaucja wraca, jeśli rower jest cały.';
    const asks = factsOf(passage(text), 'pl').map(({ ask }) => ask);
    expect(asks.slice(0, 3)).toEqual(['condition', 'number', 'object']);
  });
});

describe('the reference', () => {
  it('is a piece of the material, without bullets and references to slides', () => {
    const text = 'Wstęp\n\n• **Kaucja** wraca do klienta, jeśli rower jest cały. (slajdy 5–7)';
    const fact = first(text);
    expect(fact?.quote).toBe('Kaucja wraca do klienta');
    expect(fact?.reference).toBe('**Kaucja** wraca do klienta, jeśli rower jest cały.');
    expect(text).toContain(fact?.reference);
  });

  it('holds a sentence that a page broke in two', () => {
    const text =
      'Kaucja wraca do klienta w dniu zwrotu na podane konto,\njeśli rower nie ma żadnych uszkodzeń.';
    expect(first(text)).toEqual({
      ask: 'condition',
      quote: 'Kaucja wraca do klienta w dniu zwrotu na podane konto',
      reference: text,
    });
  });
});

describe('nothing to ask about', () => {
  it.each([
    ['the title again', 'Wypożyczalnia rowerów'],
    ['a question', 'Dlaczego klienci tak często wybierają rower zamiast auta?'],
    ['a slide in capitals', 'WYPOŻYCZALNIA KASK ROWER PLAN SEZONU'],
    ['a source', 'Źródło: raport klubu z 2024 roku, wydanie drugie'],
    ['a book', 'Nowak, J., Lis, A. (2021), Historia roweru w mieście, Wydawnictwo Koło.'],
    ['a link', 'https://example.com/rowery'],
    ['a file', 'regulamin-wypozyczalni.pdf'],
    ['missing data', 'Brak danych o cenach roweru.'],
    ['a time without a name', '15 min'],
    ['a greeting', 'Dzień dobry\nPlan zajęć\nDobre rady'],
    ['the sheets of a file', 'Arkusz1\nPrzykład 1\nPrzykład 2'],
    ['a code in a plan', 'Grupa | Zajęcia\nPoranna | ćw01'],
  ])('is in %s', (_name, text) => {
    expect(factsOf(passage(text), 'pl')).toEqual([]);
  });

  it('is what the title or the name of the subject says already', () => {
    const text = 'Rowery: naprawa w 24 godziny';
    expect(factsOf(passage(text, 'Naprawa w 24 godziny'), 'pl')).toEqual([]);
    expect(factsOf(passage(text, 'Informacje'), 'pl')).toHaveLength(1);
    expect(factsOf(passage(text, 'Informacje'), 'pl', 'Rowery: naprawa w 24 godziny')).toEqual([]);
  });

  it.each([
    ['the headings of a lecture', 'kask\nzapięcie\npompka'],
    ['a heading of one line', 'Rodzaje rowerów, ich budowa i sposoby naprawy'],
    ['the first of many points', 'Klub wypożycza rowery w kolorach:\n1. Czerwony'],
    ['a sentence about something named before', 'Klub zna tę trasę od 15 lat i ją poleca.'],
    ['a heading in capitals', 'Hamulce – DZIAŁAJĄ NA OBA KOŁA'],
    ['the name of a report', 'Trendy: raport klubu o rowerach miejskich 2026'],
    ['a slogan', 'Rower na zawsze – przyszłość miasta w ruchu!'],
    ['two lists side by side', 'Zalety | Wady\nCicha jazda | Mały bagaż'],
    ['a subtitle after a colon', 'Rowery: naprawa i serwis'],
    ['a label that sets a question', 'Hamulce: jak działają klocki i linki.'],
    ['what comes next', 'Teraz sprawdzimy, jak klub naprawia hamulce rowerów.'],
    ['the source of a text', 'Poradnik rowerowy klubu z Gdyni, Wydawnictwo Koło, 2024.'],
    ['what a lecture announces', 'Naprawa a przegląd – definicje i różnice.'],
    ['what a slide says of itself', 'Slajd wymienia cztery rowery klubu i ich ceny za dzień.'],
    ['how far the student is', 'Naprawa hamulców: klocki, linki i dźwignie — nietknięty'],
    ['a sentence about the one before', 'Ta polisa chroni klub, gdy rower zginie w trasie.'],
    ['a sentence without its link', 'Zgłoś szkodę na https://example.com/a, jeśli rower ma rysę.'],
    ['the middle of a sentence', 'Rowerów, które stoją w hali, jeśli klub tak ustali.'],
    ['a table with nameless columns', 'Rower | Cena | Dni\nMiejski | 40 zł | 3 dni | tak'],
    ['an end that says nothing', 'Klub dokładnie wyjaśnia, dlaczego ceny rosną.'],
  ])('is in %s', (_name, text) => {
    expect(factsOf(passage(text), 'pl')).toEqual([]);
  });

  it.each(['Plan zajęć', 'Lektury', 'Mapa myśli: rowery', 'Przykład 2', 'Course content'])(
    'is in a part that lists what a course holds: %s',
    (about) => {
      expect(factsOf(passage('Klub liczy 340 osób z miasta.', about), 'pl')).toEqual([]);
    },
  );

  it.each([
    'Przepis zawiera art. 12 ustawy o ruchu drogowym.',
    'Deklarację składa się na druku PIT-28 w urzędzie.',
    'Szczegóły opisuje rozdział 7 regulaminu klubu.',
    'Klub korzysta z programu Windows 11 na recepcji.',
  ])('is in the number of a name or of a chapter: %s', (text) => {
    expect(factsOf(passage(text), 'pl').map(({ ask }) => ask)).not.toContain('number');
  });

  it('is a condition that belongs to another part of the sentence', () => {
    const asks = (text: string) => factsOf(passage(text), 'pl').map(({ ask }) => ask);
    expect(asks('Latem punkt działa dłużej, podczas gdy zimą jest zamknięty.')).not.toContain(
      'condition',
    );
    expect(asks('Punkt jest otwarty, nawet jeśli pada deszcz.')).not.toContain('condition');
  });
});

it('shows a readable quote of a long sentence, or does not ask', () => {
  const long = 'klient zwraca rower czysty, z kompletem kluczy, '.repeat(8);
  expect(first(`Zwykle ${long}jeśli umowa tak stanowi.`)).toBeUndefined();
  expect(first(`Klub liczy 340 osób, a ${long}co widać.`)).toBeUndefined();
  expect(first('Hasło „Dwa kółka” wraca co roku, bo „lubią kółka” dzieci.')?.quote).toBe(
    'Hasło «Dwa kółka» wraca co roku',
  );
});

it('does not ask when the material says something', () => {
  const asks = (text: string) => factsOf(passage(text), 'pl').map(({ ask }) => ask);
  expect(asks('Dzwonek działa, jeśli bateria jest naładowana.')).toContain('condition');
  expect(asks('Lampka pokazuje, jeśli bateria jest słaba.')).not.toContain('condition');
});

it.each([['Przegląd', 'Serwis zimowy obejmuje łańcuch i hamulce.']])(
  'asks about a short statement under its title: %s',
  (about, text) => {
    expect(factsOf(passage(text, about), 'pl')).not.toEqual([]);
  },
);

it('is no list made of the cells of a table that lost its rows', () => {
  const asks = (lines: readonly string[]) =>
    factsOf(passage(['Trasa:', ...lines.map((line) => `• ${line}`)].join('\n'), 'Trasa'), 'pl').map(
      ({ ask }) => ask,
    );
  expect(asks(['leśna', 'górska', 'krótka', 'długa'])).toContain('list');
  const cells = ['łatwa', 'trudna', 'łatwa', 'łatwa', 'trudna', 'trudna', 'łatwa', 'trudna'];
  expect(asks(['leśna', ...cells])).not.toContain('list');
});

it('ends an answer before the next label of the line', () => {
  const text = 'Miejski: kosztuje 40 zł za dzień. Górski: kosztuje 60 zł za dzień.';
  const value = factsOf(passage(text), 'pl').find(({ ask }) => ask === 'value');
  expect(value?.reference).toBe('Miejski: kosztuje 40 zł za dzień.');
});

it('does not cut a fixed phrase in half', () => {
  const quotes = factsOf(passage('Klub uczy młodzież z miasta na temat bezpiecznej jazdy.'), 'pl');
  expect(quotes.filter(({ quote }) => quote.endsWith('na ___'))).toEqual([]);
});

describe('a definition', () => {
  const definition = (text: string, locale: Locale = 'pl') =>
    factsOf({ ...passage(text, locale === 'pl' ? 'szprycha' : 'spoke'), kind: 'term' }, locale);

  it.each([
    ['says what is the same', 'pl', 'Pręt koła, który łączy obręcz z piastą i ma tę samą grubość.'],
    [
      'ends with a Greek letter',
      'pl',
      'Cienki pręt koła, w pełni opisany przez średnicę δ i długość λ.',
    ],
    [
      'goes on with what it means',
      'en',
      'A thin rod of a wheel, meaning that it joins the rim with the hub.',
    ],
  ] as const)('can be asked about when it %s', (_, locale, text) => {
    expect(definition(text, locale)).not.toEqual([]);
  });

  it('that points at another sentence cannot', () => {
    expect(definition('Pręt koła, który trzyma tę obręcz od środka.')).toEqual([]);
  });
});

describe('a question about what a sentence says of its subject', () => {
  const asked = (text: string, locale: Locale = 'pl') =>
    factsOf(passage(text), locale).find(({ ask }) => ask === 'object')?.asked;

  it.each([
    ['Serwis klubu wymaga zapisu na konkretną godzinę.', 'Czego wymaga'],
    ['Biuro klubu nie oferuje własnego ubezpieczenia.', 'Czego nie oferuje'],
    ['Cena wycieczki zależy od długości wyprawy.', 'Od czego zależy'],
    ['Biuro klubu zajmuje się zgłoszeniami szkód.', 'Czym się zajmuje'],
    ['Zepsuty rower należy oddać do warsztatu klubu.', 'Dokąd należy oddać'],
    ['Budżet kontroluje kierownik warsztatu.', 'Kto kontroluje'],
    ['Nadzór sprawują m.in. Rada Klubu i Komisja Rowerowa.', 'Kto sprawuje'],
  ])('uses the question that its verb takes: %s', (text, question) => {
    expect(asked(text)).toBe(question);
  });

  it('works in English', () => {
    expect(asked('Every rental requires a signed form.', 'en')).toBe('Requires what');
  });

  it.each([
    ['one word does not say which one', 'Bariery hamują zmiany w mieście.'],
    ['it says what something is not', 'Rower miejski nie jest zabawką dla dzieci.'],
    ['nobody is named', 'Tworzy i promuje trasy po mieście.'],
    ['the verb only leads to another one', 'Projekt ma pokazać zalety jazdy.'],
    ['a preposition follows', 'Kluby mogą inwestować w szkolenia mechaników.'],
    ['it says what is not there', 'Rowerów prawie nie ma w tej części miasta.'],
  ])('is not asked when %s', (_, text) => {
    expect(asked(text)).toBeUndefined();
  });
});

describe('a sentence that cannot stand alone', () => {
  it.each([
    [
      'two lines of a slide run into one',
      'Fundamenty jazdy w mieście Li powiedział kto ma rower ten ma 2 koła',
    ],
    ['words that lost their link', 'Twoje hasło pojawia się w włamania — 3 klucze'],
    ['no subject', 'a great way to learn 3 tricks'],
    ['an end that the page cut off', '42% osób kupujących po'],
    ['nothing but a choice of words', 'Oferujemy profesjonalne kursy jazdy'],
    ['no data', 'Brak danych o cenach.'],
  ])('is never asked about: %s', (_, text) => {
    expect(factsOf(passage(text), 'pl')).toEqual([]);
  });
});

describe('what a passage says', () => {
  it('counts also in a form without a question from the device', () => {
    const text = 'Stary łańcuch głośno skrzypi podczas jazdy.';
    expect(factsOf(passage(text), 'pl')).toEqual([]);
    expect(saysSomething(passage(text), 'pl')).toBe(true);
  });

  it.each([
    ['links', 'Zobacz też:\nhttps://example.com/a', 'Linki'],
    ['a plan', 'Pierwsze spotkanie klubu odbywa się w parku.', 'Plan zajęć'],
  ])('is nothing in %s', (_, text, about) => {
    expect(saysSomething(passage(text, about), 'pl')).toBe(false);
  });
});

describe('an entry', () => {
  const quotes = (text: string, about = 'Wypożyczalnia miejska') =>
    factsOf(passage(text, about), 'pl').map(({ quote }) => quote);

  it('is answered in full when a semicolon divides its description', () => {
    const [value] = factsOf(
      passage('Rola klubu: Naprawa rowerów i szkolenia; wycieczki. Zimą kryty tor.'),
      'pl',
    );
    expect(value?.reference).toBe('Rola klubu: Naprawa rowerów i szkolenia; wycieczki.');
  });

  it('is answered by its first sentence, and not by what comes after it', () => {
    const [value] = factsOf(passage('Telefon serwisu: 112. Klub zaprasza na wycieczki.'), 'pl');
    expect(value?.reference).toBe('Telefon serwisu: 112.');
  });

  it.each([
    ['only says who was asked', 'Mieszkańcy 15-74 lata: 93% jeździ co miesiąc.'],
    ['has no word on what to look for', 'Interpretacja: wiek zmienia styl jazdy.'],
    ['names somebody', 'Jan Kowalski: elementy oferty'],
    ['repeats itself', 'Nauka i ciekawość świata: Nauka przez całe życie i ciekawość świata.'],
    ['is a half of a list', 'Uciekaj, ukryj się, walcz: UCIEKAJ: jeśli możesz, opuść to miejsce.'],
    ['holds a publisher', 'Warszawa: Wydawnictwo Rowerowe PWN.'],
  ])('is not asked about when it %s', (_, text) => {
    expect(quotes(text)).toEqual([]);
  });
});

describe('a name', () => {
  const names = (about: string, text: string) =>
    factsOf({ ...passage(text, about), within: 'Rynek rowerów' }, 'pl').filter(
      ({ ask }) => ask === 'name',
    );

  it('is asked for by its description', () => {
    expect(names('Chaos kanałowy', 'Rozpraszanie budżetu na zbyt wiele platform.')).toHaveLength(1);
  });

  it.each([
    ['a label of a slide', 'Zastosowanie modelu', 'Ocena atrakcyjności rynku i szans klubu.'],
    ['a source', 'Kowalski (2003)', 'Subiektywna reakcja klienta na kontakt z firmą.'],
    [
      'in its own description',
      'Coordination',
      'Zadania w sferze koordynacji i przepływu informacji.',
    ],
    ['what two people do', 'Konwersatorium', 'Jan Kowalski, Anna Nowak'],
  ])('is not %s', (_, about, text) => {
    expect(names(about, text)).toEqual([]);
  });
});

describe('an amount in a sentence whose subject is the title', () => {
  const missing = (text: string, about: string) =>
    factsOf(passage(text, about), 'pl').find(({ ask }) => ask === 'number')?.missing;

  it('is asked about', () => {
    const text = 'Na żądanie klienta wystawia rachunki, a kopie przechowuje 5 lat od końca roku.';
    expect(missing(text, 'Obowiązki sklepu')).toBe('5');
  });

  it.each([
    ['the title does not say who', 'Krok'],
    ['it is an example', 'Obowiązki sklepu - przykład'],
  ])('is not when %s', (_, about) => {
    const text = 'Na żądanie klienta wystawia rachunki, a kopie przechowuje 5 lat od końca roku.';
    expect(missing(text, about)).toBeUndefined();
  });
});

it('lists what a sentence leads to, also when the sentence is the title', () => {
  const text =
    'Do limitu nie wlicza się:\n- dzieci do lat 7\n- opiekunów grup\n- pracowników klubu';
  const [fact] = factsOf(passage(text, 'Do limitu nie wlicza się'), 'pl');
  expect(fact).toMatchObject({ ask: 'items', quote: 'Do limitu nie wlicza się' });
});

describe('a label that does not say what to look for', () => {
  const quotes = (text: string) =>
    factsOf(passage(text, 'Wypożyczalnia miejska'), 'pl').map(({ quote }) => quote);

  it.each([
    ['a conclusion', 'Kluczowy wniosek: rowery miejskie nie zastępują komunikacji.'],
    ['two things and one answer', 'Koszty i ryzyko: Zakup rowerów i budowa stacji.'],
    ['a share of nobody', 'Rower towarowy: 15,5%.'],
    ['what somebody said', 'Rzecznik klubu: „Rowery wracają na ulice miasta”.'],
    ['hours and rooms', 'Termin: 15.11.2026, 08:30–11:45, sala A/208'],
  ])('is no question: %s', (_, text) => {
    expect(quotes(text)).toEqual([]);
  });

  it('keeps a deadline', () => {
    expect(quotes('Termin: 30 kwietnia następnego roku.')).toEqual(['Termin']);
  });
});

it('asks what follows an action', () => {
  const text = 'Po naciśnięciu dzwonka następuje połączenie z obsługą klubu.';
  expect(factsOf(passage(text), 'pl')[0]).toMatchObject({
    ask: 'outcome',
    quote: 'Po naciśnięciu dzwonka',
  });
});

describe('a title with its description', () => {
  const first = (text: string, about: string, within = 'Rodzaje rowerów') =>
    factsOf({ ...passage(text, about), within }, 'pl')[0];

  it('leaves the examples behind a colon to the reference', () => {
    expect(
      first('oparte na sile nóg jednego kolarza: szosowy, górski, miejski.', 'Rowery klasyczne'),
    ).toMatchObject({
      ask: 'name',
      name: 'Rowery klasyczne',
      quote: 'oparte na sile nóg jednego kolarza',
      reference: 'Rowery klasyczne: oparte na sile nóg jednego kolarza: szosowy, górski, miejski.',
    });
  });

  it('skips the line that credits an effect to its author', () => {
    const text =
      'Slipstream Effect | Nowak, 1999\nMniejszy opór powietrza za innym kolarzem w grupie.';
    expect(first(text, 'Efekt tunelu')).toMatchObject({ ask: 'name', name: 'Efekt tunelu' });
  });

  it('is asked about when its own label comes before the description', () => {
    const text = 'Peleton: zwarta grupa kolarzy, która jedzie razem dla mniejszego oporu.';
    expect(first(text, 'Jazda w grupie: peleton')).toMatchObject({ ask: 'name', name: 'Peleton' });
  });

  it('is what an author says only in a list of definitions', () => {
    const text = 'Pojazd napędzany siłą mięśni jednego człowieka.';
    expect(first(text, 'Nowak (2003)', 'Definicje roweru')).toMatchObject({
      ask: 'value',
      quote: 'Nowak (2003)',
    });
    expect(first(text, 'Nowak (2003)', 'Historia klubu')?.ask).not.toBe('value');
  });

  it('is no name when it gives advice', () => {
    expect(first('Dzwonek powinien być słyszany z daleka.', 'Głośność')).toBeUndefined();
    expect(first('Dzwonek słychać z drugiego końca ulicy.', 'Głośność')?.ask).toBe('name');
  });

  it('is asked for by the definition under "Czym jest"', () => {
    const text = 'Czym jest amortyzator: Część, która tłumi drgania koła na nierównej drodze.';
    expect(first(text, 'Budowa roweru')).toMatchObject({ ask: 'name', name: 'amortyzator' });
  });
});
