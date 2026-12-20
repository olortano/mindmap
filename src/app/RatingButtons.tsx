import { dueAt, RATINGS, type Rating, reviewCard } from '../domain/fsrs/fsrs-state';
import type { CardProgress } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { formatWhen } from './when';

interface RatingButtonsProps {
  readonly locale: Locale;
  readonly label: string;
  readonly progress: CardProgress | null;
  readonly now: number;
  readonly isSaving: boolean;
  readonly onRate: (rating: Rating) => void;
}

export function RatingButtons(props: RatingButtonsProps) {
  const { locale, label, progress, now, isSaving, onRate } = props;
  const singleKey = useSingleKeyShortcut();
  return (
    <fieldset className="ratings" aria-label={label} aria-busy={isSaving}>
      {RATINGS.map((rating, index) => {
        const due = dueAt(reviewCard(progress?.fsrs ?? null, rating, now));
        return (
          <button
            key={rating}
            type="button"
            className="rating"
            data-rating={rating}
            aria-disabled={isSaving}
            aria-keyshortcuts={singleKey(String(index + 1))}
            onClick={() => onRate(rating)}
          >
            <span className="rating-name">
              {translate(locale, `rating.${rating}`)}
              <SingleKeyHint>{String(index + 1)}</SingleKeyHint>
            </span>
            <span className="rating-when">{formatWhen(locale, due, now, 'short')}</span>
          </button>
        );
      })}
    </fieldset>
  );
}
