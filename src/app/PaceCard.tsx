import type { Subject } from '../domain/knowledge/subject';
import type { Outlook } from '../domain/organizer/plan';
import type { Risk } from '../domain/organizer/risk';
import { type Locale, translate } from '../i18n/translate';
import { percentOf, riskGlyph, riskName } from './organizer-text';
import type { OrganizerView } from './organizer-view';

interface PaceCardProps {
  readonly locale: Locale;
  readonly view: OrganizerView;
}

export function PaceCard({ locale, view: { outlook } }: PaceCardProps) {
  const subject = outlook?.assessment.subject ?? null;
  if (outlook === null || subject === null) return null;
  return (
    <section className="organizer-card pace" data-pace>
      <h2>{translate(locale, 'pace.title')}</h2>
      <p>{outlookText(outlook, subject, locale)}</p>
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
