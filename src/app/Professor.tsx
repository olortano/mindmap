import { type Locale, translate } from '../i18n/translate';
import encouraging from './professor/prof_pixel_v3_encouraging.png';
import explaining from './professor/prof_pixel_v3_explaining.png';
import neutral from './professor/prof_pixel_v3_neutral.png';
import quizChallenging from './professor/prof_pixel_v3_quiz_challenging.png';
import type { ProfessorMood } from './tutor-state';

/** One lossless 64×64 sprite per mood. Each carries its own frame, in both themes. */
export const PORTRAITS: Readonly<Record<ProfessorMood, string>> = {
  neutral,
  explaining,
  encouraging,
  quiz_challenging: quizChallenging,
};

const SPRITE_SIZE = 64;
/** Whole pixels only: a fractional scale would blur the pixel art. */
const SCALE = 3;

interface ProfessorProps {
  readonly locale: Locale;
  readonly mood: ProfessorMood;
}

export function Professor({ locale, mood }: ProfessorProps) {
  return (
    <div className="professor">
      <img
        src={PORTRAITS[mood]}
        width={SPRITE_SIZE * SCALE}
        height={SPRITE_SIZE * SCALE}
        alt={translate(locale, `tutor.professor.${mood}`)}
        data-professor={mood}
      />
    </div>
  );
}
