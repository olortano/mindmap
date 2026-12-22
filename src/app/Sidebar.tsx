import { type Locale, translate } from '../i18n/translate';
import { isActive, type ReadyState } from './app-state';
import { Glyph } from './Glyph';
import { Icon } from './Icon';
import { KeyHint } from './KeyHint';
import { percentOf } from './organizer-text';
import { dueRiskOf, masteryOf, type OrganizerView, openTasksOf, urgentOf } from './organizer-view';
import { type Place, subjectDigit, VIEWS, type View } from './sections';
import { ariaModShortcut, IS_MAC, modHint } from './shortcuts';

const DUE_GLYPHS = { high: '◆', other: '▲' } as const;

interface SidebarProps {
  readonly locale: Locale;
  readonly state: ReadyState;
  readonly view: OrganizerView;
  readonly onChoose: (place: Place) => void;
}

export function Sidebar({ locale, state, view, onChoose }: SidebarProps) {
  const { subjects, progress } = state.session.saved;
  const counts: Partial<Record<View, number>> = {
    today: openTasksOf(view.plan),
    assessments: urgentOf(view.assessments).length,
  };
  const current = (place: Place) => (isActive(state, place) ? 'page' : undefined);

  return (
    <nav className="sidebar" aria-label={translate(locale, 'nav.label')}>
      <Brand />
      <ul className="side-list">
        {VIEWS.map((name, index) => (
          <li key={name}>
            <button
              type="button"
              className="side-row"
              data-action={`go-${name}`}
              aria-current={current(name)}
              aria-keyshortcuts={ariaModShortcut(String(index + 1))}
              onClick={() => onChoose(name)}
            >
              <span className="side-name">{translate(locale, `nav.${name}`)}</span>
              {name !== 'calendar' && (
                <CountBadge locale={locale} view={name} count={counts[name] ?? 0} />
              )}
              <KeyHint>{modHint(String(index + 1), IS_MAC)}</KeyHint>
            </button>
          </li>
        ))}
      </ul>
      <p id="subjects-heading" className="side-heading">
        {translate(locale, 'nav.subjects')}
      </p>
      <div className="side-subjects">
        {subjects.length === 0 ? (
          <>
            <p className="hint side-hint">{translate(locale, 'nav.noSubjects')}</p>
            <button type="button" className="side-row" onClick={() => onChoose('intake')}>
              + {translate(locale, 'nav.addMaterial')}
            </button>
          </>
        ) : (
          <ul className="side-list" aria-labelledby="subjects-heading">
            {subjects.map((subject, index) => {
              const digit = subjectDigit(index);
              const title = subject.title[locale];
              const percent = percentOf(masteryOf(progress, subject));
              const risk = dueRiskOf(view.assessments, subject.id);
              return (
                <li key={subject.id}>
                  <button
                    type="button"
                    className="side-row"
                    data-subject-id={subject.id}
                    data-mastery={percent}
                    title={digit === null ? title : `${title} (${modHint(digit, IS_MAC)})`}
                    aria-current={current({ subject })}
                    aria-keyshortcuts={digit === null ? undefined : ariaModShortcut(digit)}
                    onClick={() => onChoose({ subject })}
                  >
                    <span className="side-name">{title}</span>
                    {risk !== null && (
                      <span
                        role="img"
                        className="due-risk"
                        data-due-risk={risk}
                        aria-label={translate(locale, `nav.dueRisk.${risk}`)}
                      >
                        <Glyph>{DUE_GLYPHS[risk]}</Glyph>
                      </span>
                    )}
                    <span className="side-percent">
                      <span aria-hidden="true">{percent}%</span>
                      <span className="visually-hidden">
                        {translate(locale, 'risk.mastery', { percent })}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <button
        type="button"
        className="drop-zone"
        data-action="go-intake"
        aria-current={current('intake')}
        onClick={() => onChoose('intake')}
      >
        + {translate(locale, 'nav.addMaterial')}
        <span className="drop-zone-text">{translate(locale, 'nav.addMaterialText')}</span>
      </button>
      <button
        type="button"
        className="side-row"
        data-action="go-data"
        aria-current={current('data')}
        onClick={() => onChoose('data')}
      >
        <Icon name="settings" />
        <span className="side-name">{translate(locale, 'nav.settings')}</span>
      </button>
    </nav>
  );
}

export function Brand() {
  return <p className="brand">MindMap</p>;
}

interface CountBadgeProps {
  readonly locale: Locale;
  readonly view: Exclude<View, 'calendar'>;
  readonly count: number;
}

function CountBadge({ locale, view, count }: CountBadgeProps) {
  if (count === 0) return null;
  return (
    <span className="count-badge" data-badge={view}>
      <span aria-hidden="true">{count}</span>
      <span className="visually-hidden">{translate(locale, `nav.${view}Badge`, { count })}</span>
    </span>
  );
}
