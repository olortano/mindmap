import type { Subject } from '../domain/knowledge/subject';
import { MINUTES_PER_TASK, type Outlook } from '../domain/organizer/plan';
import type { Risk } from '../domain/organizer/risk';
import { type Locale, translate } from '../i18n/translate';
import { percentOf, riskGlyph, riskName } from './organizer-text';
import type { OrganizerView } from './organizer-view';

interface PaceCardProps {
  readonly locale: Locale;
  readonly view: OrganizerView;
}

export function PaceCard({ locale, view: { plan, outlook } }: PaceCardProps) {
  const done = plan.filter(({ isDone }) => isDone).length;
  const subject = outlook?.assessment.subject ?? null;
  return (
    <section className="organizer-card pace" data-pace>
      <h2>{translate(locale, 'pace.title')}</h2>
      {plan.length === 0 ? (
        <p>{translate(locale, 'pace.empty')}</p>
      ) : (
        <p>
          {translate(locale, 'pace.goal', {
            goal: plan.length * MINUTES_PER_TASK,
            done: done * MINUTES_PER_TASK,
          })}
        </p>
      )}
      {plan.length > 0 && done === plan.length && <p>{translate(locale, 'pace.done')}</p>}
      {done < plan.length && outlook !== null && subject !== null && (
        <p>{outlookText(outlook, subject, locale)}</p>
      )}
    </section>
  );
}

function outlookText(
  { assessment, mastery, risk }: Outlook,
  subject: Subject,
  locale: Locale,
): string {
  const named = (at: Risk) => `${riskGlyph(at)}\u00a0${riskName(at, locale)}`;
  const values = {
    subject: subject.title[locale],
    percent: percentOf(mastery),
    to: named(risk),
  };
  if (assessment.risk === null || assessment.risk.tier === risk.tier) {
    return translate(locale, 'pace.sameRisk', values);
  }
  return translate(locale, 'pace.lowerRisk', {
    ...values,
    from: named(assessment.risk),
  });
}
