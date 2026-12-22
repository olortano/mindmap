import type { Subject } from '../domain/knowledge/subject';
import { type Locale, translate } from '../i18n/translate';
import { Glyph } from './Glyph';
import { entryTitle, riskGlyph, riskName } from './organizer-text';
import { type OrganizerView, urgentOf } from './organizer-view';
import { RiskBar } from './RiskBar';
import { formatDaysLeft } from './when';

interface UrgentListProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly view: OrganizerView;
}

export function UrgentList({ locale, subjects, view }: UrgentListProps) {
  const urgent = urgentOf(view.assessments);
  return (
    <section className="organizer-card" data-urgent>
      <div className="card-heading">
        <h2>{translate(locale, 'urgent.title')}</h2>
        {urgent.length > 0 && (
          <p className="card-count">
            {translate(locale, 'urgent.count', { count: urgent.length })}
          </p>
        )}
      </div>
      {urgent.length === 0 ? (
        <p className="hint">{translate(locale, 'urgent.empty')}</p>
      ) : (
        <ul className="rows">
          {urgent.map(({ entry, risk, daysLeft }) => (
            <li
              key={entry.id}
              className="row urgent"
              data-urgent-id={entry.id}
              data-risk={risk?.tier ?? 'none'}
              data-segments={risk?.segments}
            >
              <p className="row-title">{entryTitle(entry, subjects, locale)}</p>
              {risk !== null && <RiskBar locale={locale} risk={risk} />}
              <p className="entry-status" data-risk-label>
                {risk !== null && <Glyph>{riskGlyph(risk)}</Glyph>}{' '}
                {risk === null ? translate(locale, 'organizer.passed') : riskName(risk, locale)}
              </p>
              <p className="urgent-when">{formatDaysLeft(locale, daysLeft)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
