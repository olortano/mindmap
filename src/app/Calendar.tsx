import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import {
  addDays,
  addMonths,
  type CivilDate,
  DAYS_IN_WEEK,
  isSameMonth,
  monthWeeksOf,
  partsOf,
  weekdayOf,
  weekOf,
} from '../domain/calendar/civil-date';
import type { Subject } from '../domain/knowledge/subject';
import { type Locale, translate } from '../i18n/translate';
import type { EntryPanel } from './calendar-panel';
import { EntryForm } from './EntryForm';
import { Glyph } from './Glyph';
import { CALENDAR_VIEWS } from './organizer-state';
import {
  dayLabel,
  entryTitle,
  messageText,
  reviewsText,
  riskGlyph,
  riskName,
} from './organizer-text';
import { agendaOf, type DayAgenda, highestRisk } from './organizer-view';
import { TextRefused } from './TextRefused';
import type { CalendarScreenProps } from './use-calendar-panel';
import { formatDay, formatMonth, formatWeekday } from './when';

/**
 * The date grid of WAI-ARIA is a table with these roles. The lint rules ask for a table when the roles
 * are on other elements, and for other elements when they are on a table, so they are set here.
 */
const GRID = { role: 'grid' } as const;
const gridCell = (isChosen: boolean) => ({ role: 'gridcell', 'aria-selected': isChosen }) as const;

const REVIEWS_GLYPH = '↻';

interface CalendarProps extends CalendarScreenProps {
  readonly form: EntryPanel | null;
}

export function Calendar(props: CalendarProps) {
  const { locale, subjects, entries, state, view, controls, form, onAction } = props;
  const { today } = view;
  const { message, refusal } = state;
  const chosen = state.day ?? today;
  const weeks = state.view === 'month' ? monthWeeksOf(chosen) : [weekOf(chosen)];
  const choose = (day: CivilDate) =>
    onAction({ type: 'choose-day', day: day === today ? null : day });
  const openDay = (day: CivilDate) => {
    choose(day);
    controls.openEntry(day);
  };
  const turn = (step: 1 | -1) =>
    choose(state.view === 'month' ? addMonths(chosen, step) : addDays(chosen, step * DAYS_IN_WEEK));

  const grid = useRef<HTMLTableElement>(null);
  const shouldFocusChosenDay = useRef(false);
  useLayoutEffect(() => {
    if (!shouldFocusChosenDay.current) return;
    shouldFocusChosenDay.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${chosen}"]`)?.focus();
  }, [chosen]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const day = dayAfterKey(event.key, chosen);
    if (day === null) return;
    event.preventDefault();
    if (day === chosen) return;
    shouldFocusChosenDay.current = true;
    choose(day);
  }

  return (
    <section className="organizer-card" data-calendar={state.view}>
      <div className="calendar-heading">
        <h2 data-calendar-title aria-live="polite">
          {formatMonth(locale, chosen)}
        </h2>
        <div className="calendar-steps">
          <button
            type="button"
            className="icon-button"
            data-action="calendar-previous"
            aria-label={translate(locale, `calendar.previous.${state.view}`)}
            onClick={() => turn(-1)}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <button type="button" data-action="calendar-today" onClick={() => choose(today)}>
            {translate(locale, 'calendar.today')}
          </button>
          <button
            type="button"
            className="icon-button"
            data-action="calendar-next"
            aria-label={translate(locale, `calendar.next.${state.view}`)}
            onClick={() => turn(1)}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>
        <fieldset className="toggle">
          <legend className="visually-hidden">{translate(locale, 'calendar.view')}</legend>
          {CALENDAR_VIEWS.map((option) => (
            <button
              key={option}
              type="button"
              data-calendar-view={option}
              aria-pressed={option === state.view}
              onClick={() => onAction({ type: 'choose-view', view: option })}
            >
              {translate(locale, `calendar.${option}`)}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          className="primary"
          data-action="add-assessment"
          onClick={() => controls.openEntry(chosen)}
        >
          {translate(locale, 'calendar.add')}
        </button>
      </div>
      <table
        {...GRID}
        ref={grid}
        className="calendar"
        aria-label={formatMonth(locale, chosen)}
        onKeyDown={onKeyDown}
      >
        <thead>
          <tr>
            {weekOf(chosen).map((day) => (
              <th key={weekdayOf(day)} scope="col">
                {formatWeekday(locale, day)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => (
                <td key={day} {...gridCell(day === chosen)}>
                  <DayButton
                    label={dayLabel(agendaOf(day, view), subjects, locale)}
                    agenda={agendaOf(day, view)}
                    isChosen={day === chosen}
                    isToday={day === today}
                    isOutside={state.view === 'month' && !isSameMonth(day, chosen)}
                    onOpen={() => openDay(day)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="calendar-side" data-has-form={form !== null}>
        {(message?.type === 'added' || message?.type === 'imported') && (
          <p className="calendar-message" data-message={message.type}>
            ✓ {messageText(message, subjects, locale)}
          </p>
        )}
        {form !== null && (
          <EntryForm
            locale={locale}
            subjects={subjects}
            entries={entries}
            today={today}
            panel={form}
            hasDetails={false}
            onAction={controls.onPanel}
            onSubmit={controls.submitEntry}
          />
        )}
        <Agenda
          locale={locale}
          subjects={subjects}
          days={(state.view === 'month' ? [chosen] : weekOf(chosen)).map((day) =>
            agendaOf(day, view),
          )}
          today={today}
        />
        <div className="text-drop">
          <p>{translate(locale, 'import.zone')}</p>
          <p className="hint">{translate(locale, 'import.zoneHint')}</p>
          <button
            type="button"
            data-action="choose-text-file"
            aria-disabled={controls.isReading}
            onClick={controls.chooseFile}
          >
            {translate(locale, 'import.choose')}
          </button>
          <TextRefused locale={locale} refusal={refusal} />
        </div>
      </div>
    </section>
  );
}

function dayAfterKey(key: string, day: CivilDate): CivilDate | null {
  switch (key) {
    case 'ArrowLeft':
      return addDays(day, -1);
    case 'ArrowRight':
      return addDays(day, 1);
    case 'ArrowUp':
      return addDays(day, -DAYS_IN_WEEK);
    case 'ArrowDown':
      return addDays(day, DAYS_IN_WEEK);
    case 'Home':
      return addDays(day, -weekdayOf(day));
    case 'End':
      return addDays(day, DAYS_IN_WEEK - 1 - weekdayOf(day));
    case 'PageUp':
      return addMonths(day, -1);
    case 'PageDown':
      return addMonths(day, 1);
    default:
      return null;
  }
}

interface DayButtonProps {
  readonly label: string;
  readonly agenda: DayAgenda;
  readonly isChosen: boolean;
  readonly isToday: boolean;
  readonly isOutside: boolean;
  readonly onOpen: () => void;
}

function DayButton({ label, agenda, isChosen, isToday, isOutside, onOpen }: DayButtonProps) {
  const { day, open, reviews } = agenda;
  const risk = highestRisk(open);
  return (
    <button
      type="button"
      className="day"
      data-day={day}
      data-mark={risk?.tier}
      data-reviews={reviews === 0 ? undefined : reviews}
      data-outside={isOutside || undefined}
      tabIndex={isChosen ? 0 : -1}
      aria-label={label}
      aria-current={isToday ? 'date' : undefined}
      onClick={onOpen}
    >
      {partsOf(day).day}
      <span className="day-marks">
        {risk !== null && <Glyph className="day-risk">{riskGlyph(risk)}</Glyph>}
        {reviews > 0 && <Glyph>{REVIEWS_GLYPH}</Glyph>}
      </span>
    </button>
  );
}

interface AgendaProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly days: readonly DayAgenda[];
  readonly today: CivilDate;
}

function Agenda({ locale, subjects, days, today }: AgendaProps) {
  const busy = days.filter(({ open, reviews }) => open.length > 0 || reviews > 0);
  const shown = days.length === 1 ? days : busy;
  return (
    <div className="agenda" data-agenda>
      {shown.map(({ day, open, reviews }) => (
        <section key={day}>
          <h3>{formatDay(locale, day, today)}</h3>
          {(open.length > 0 || reviews > 0) && (
            <ul>
              {open.map(({ entry, risk }) => (
                <li key={entry.id} className="agenda-item">
                  {entry.time !== null && <span className="agenda-time">{entry.time}</span>}
                  <span>{entryTitle(entry, subjects, locale)}</span>
                  <span className="agenda-risk" data-risk={risk?.tier ?? 'none'}>
                    {risk !== null && <Glyph>{riskGlyph(risk)}</Glyph>}{' '}
                    {risk === null ? translate(locale, 'organizer.passed') : riskName(risk, locale)}
                  </span>
                </li>
              ))}
              {reviews > 0 && (
                <li className="agenda-item">
                  <Glyph>{REVIEWS_GLYPH}</Glyph> {reviewsText(reviews, locale)}
                </li>
              )}
            </ul>
          )}
        </section>
      ))}
      {busy.length === 0 && (
        <p className="hint">
          {translate(locale, days.length === 1 ? 'calendar.freeDay' : 'calendar.freeWeek')}
        </p>
      )}
    </div>
  );
}
