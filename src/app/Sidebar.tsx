import { type KeyboardEvent, useRef, useState } from 'react';
import { type Locale, translate } from '../i18n/translate';
import { isActive, type ReadyState } from './app-state';
import { Glyph } from './Glyph';
import { Icon } from './Icon';
import { KeyHint } from './KeyHint';
import { percentOf } from './organizer-text';
import { dueRiskOf, masteryOf, type OrganizerView, urgentOf } from './organizer-view';
import { type Place, subjectRows, VIEWS } from './sections';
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
  const [query, setQuery] = useState('');
  const rows = subjectRows(subjects, query);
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
              {name === 'assessments' && (
                <UrgentBadge locale={locale} count={urgentOf(view.assessments).length} />
              )}
              <KeyHint>{modHint(String(index + 1), IS_MAC)}</KeyHint>
            </button>
          </li>
        ))}
      </ul>
      <div className="side-heading-row">
        <p id="subjects-heading" className="side-heading">
          {translate(locale, 'nav.subjects')}
        </p>
        <button
          type="button"
          className="quiet-button side-add"
          data-action="new-subject"
          aria-label={translate(locale, 'nav.addSubjectLabel')}
          aria-current={current('new-subject')}
          onClick={() => onChoose('new-subject')}
        >
          {translate(locale, 'nav.addSubject')}
        </button>
      </div>
      {subjects.length > 0 && <SubjectFilter locale={locale} query={query} onChange={setQuery} />}
      <div className="side-subjects">
        {/* Stays in place, because a new region is not read out. */}
        <div role="status">
          {subjects.length > 0 && rows.length === 0 && (
            <p className="hint side-hint" data-filter-empty>
              {translate(locale, 'nav.filterEmpty')}
            </p>
          )}
        </div>
        {subjects.length === 0 ? (
          <>
            <p className="hint side-hint">{translate(locale, 'nav.noSubjects')}</p>
            <button type="button" className="side-row" onClick={() => onChoose('intake')}>
              + {translate(locale, 'nav.addMaterial')}
            </button>
          </>
        ) : (
          <ul className="side-list" aria-labelledby="subjects-heading">
            {rows.map(({ subject, digit }) => {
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

interface SubjectFilterProps {
  readonly locale: Locale;
  readonly query: string;
  readonly onChange: (query: string) => void;
}

function SubjectFilter({ locale, query, onChange }: SubjectFilterProps) {
  const field = useRef<HTMLInputElement>(null);

  function clearOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || query === '') return;
    event.preventDefault();
    onChange('');
  }

  return (
    <div className="side-filter">
      <input
        ref={field}
        type="text"
        className="text-field"
        data-action="filter-subjects"
        aria-label={translate(locale, 'nav.filter')}
        placeholder={translate(locale, 'nav.filter')}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={({ currentTarget: { value } }) => onChange(value)}
        onKeyDown={clearOnEscape}
      />
      {query !== '' && (
        <button
          type="button"
          data-action="clear-subject-filter"
          aria-label={translate(locale, 'nav.filterClear')}
          onClick={() => {
            onChange('');
            field.current?.focus();
          }}
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
    </div>
  );
}

function UrgentBadge({ locale, count }: { readonly locale: Locale; readonly count: number }) {
  if (count === 0) return null;
  return (
    <span className="count-badge" data-badge="assessments">
      <span aria-hidden="true">{count}</span>
      <span className="visually-hidden">
        {translate(locale, 'nav.assessmentsBadge', { count })}
      </span>
    </span>
  );
}
