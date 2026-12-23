import { type Locale, translate } from '../i18n/translate';
import spritesheet from './mistrz/mistrz-spritesheet.png';
import type { ProfessorMood } from './tutor-state';

/** The size of one sprite. Any other would blur the pixel art. */
const SPRITE_SIZE = 64;

interface ProfessorProps {
  readonly locale: Locale;
  readonly mood: ProfessorMood;
}

/** One sheet holds a sprite per mood, side by side. The stylesheet shows the one of `data-professor`. */
export function Professor({ locale, mood }: ProfessorProps) {
  return (
    <img
      src={spritesheet}
      width={SPRITE_SIZE}
      height={SPRITE_SIZE}
      alt={translate(locale, `tutor.professor.${mood}`)}
      data-professor={mood}
    />
  );
}
