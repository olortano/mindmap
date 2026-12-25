import type { Passage } from './passages';
import { linesOf } from './statements';

const MIN_WORDS = 4;

/** False for a list of links and for a plan, which come after all that can be asked about. */
export function saysSomething({ about, text }: Passage): boolean {
  if (about.split(' · ').some((title) => ABOUT_COURSE.test(title))) return false;
  const said = linesOf(text).filter((line) => !line.text.endsWith(':'));
  // All lines together, because an item of a list can be one word.
  return said.reduce((sum, line) => sum + countWords(line.text), 0) >= MIN_WORDS;
}

/** "Zakres materiału" and "Cel szkolenia" tell about the course itself, and so would a question. */
export const isAboutItself = ({ about }: Passage): boolean => ABOUT_ITSELF.test(about);

const ABOUT_ITSELF =
  /^\W*(?:zakres materiału|cele? (?:szkolenia|kursu|zajęć|wykładu|przedmiotu)|scope of the (?:material|course)|(?:aims?|goals?|purpose) of the (?:training|course))(?!\p{L})/iu;

const countWords = (text: string) => text.match(/\p{L}{2,}/gu)?.length ?? 0;

/** Parts that list what a course holds, and teach nothing of it. */
const ABOUT_COURSE =
  /^\W*(?:agenda|plan (?:zajęć|wykład|kursu)|program (?:zajęć|przedmiotu|kursu)|tematy(?:ka)?$|część [ivx\d]+: .*zakres|zakres (?:materiału|do|tematyczny)|podsumowani[ea] zajęć|mapa myśli|lektur|literatura|bibliografia|[źż]ródł[ao]$|sources$|obowiązkowe|zalecane|dodatkowe$|efekty uczenia|treści programowe|kompetencje społeczne$|umiejętności$|wiedza$|ogłoszenia|zadania (?:z zajęć|do przećwiczenia)|syllabus|sylabus|reading list|bibliography|references|contents?(?: of the course)?$|course (?:plan|content|outline)|mind map|_|\S*_\S*_|krok \d+$|(?:wykład|zajęcia|spotkanie|lekcja|moduł|lecture|class|module)(?: nr)? ?(?:\d+|«[^»]*»|„[^”]*”)?$|po t(?:ych|ej) (?:zajęciach|lekcji)|efekty zajęć|opis zajęć|umi[eę]dzynarodowienie|zespół prowadzący|quiz$|do (?:wyjaśnienia|przemyślenia)$|pytania (?:do|na)|step \d+$|lista$|cele kształcenia|zakładane efekty|metody dydaktyczne|przygotowanie lub udział|polityka wobec|jak prowadzić|jak przygotować się|jak będziemy pracować|o mnie$|skład grupy|blok\s|.*poza klasyfikacją|opis każdego|wytyczne dla|.*poniżej|inspiracje$|[źż]ródła i materiały|przedstawcie|instrukcja|pytanie \d+\/|co mówię|głosowanie|.*(?:harmonogram|zakres do samodzielnego))/iu;
