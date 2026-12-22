import { useState } from 'react';
import type { IntakeDraft } from '../domain/kb-intake/intake-draft';
import type {
  IntakeGate,
  IntakePlace,
  IntakeProblem,
  IntakeReview,
} from '../domain/kb-intake/review-intake';
import { type Locale, translate } from '../i18n/translate';
import { GATE_LOOKS, gateName, gateText, placeText, problemText } from './intake-text';

/** More would push the other gates out of view. */
const SHOWN_PROBLEMS = 4;

interface IntakeGatesProps {
  readonly locale: Locale;
  readonly draft: IntakeDraft | null;
  readonly review: IntakeReview;
  readonly onOpenPlace: (place: IntakePlace) => void;
}

export function IntakeGates({ locale, draft, review, onOpenPlace }: IntakeGatesProps) {
  const { gates, ready } = review;
  const passed = gates.filter(
    ({ status }) => status === 'passed' || status === 'not-required',
  ).length;
  const isReady = ready !== null;
  return (
    <section className="intake-card" aria-labelledby="gates-title">
      <div className="intake-heading">
        <h2 id="gates-title">{translate(locale, 'intake.gates')}</h2>
        <span className="badge gates-passed" data-gates-passed={passed} data-ready={isReady}>
          <span aria-hidden="true">
            {isReady && '✓ '}
            {passed}/{gates.length}
          </span>
          <span className="visually-hidden">
            {translate(locale, 'intake.gatesPassed', { passed, total: gates.length })}
          </span>
        </span>
      </div>
      <ol className="gates">
        {gates.map((gate) => (
          <Gate key={gate.gate} {...{ locale, draft, gate, onOpenPlace }} />
        ))}
      </ol>
      <div role="status" className={isReady ? 'gates-ready' : undefined}>
        {isReady && (
          <>
            <strong>{translate(locale, 'intake.ready.title')}</strong>
            <p>{translate(locale, 'intake.ready.text')}</p>
          </>
        )}
      </div>
    </section>
  );
}

interface GateProps extends Omit<IntakeGatesProps, 'review'> {
  readonly gate: IntakeGate;
}

function Gate({ locale, draft, gate, onOpenPlace }: GateProps) {
  const { glyph, text } = GATE_LOOKS[gate.status];
  const [isOpen, setIsOpen] = useState(false);
  const { problems } = gate;
  const shown = isOpen ? problems : problems.slice(0, SHOWN_PROBLEMS);
  const summary = gateText(gate, draft !== null, locale);
  return (
    <li
      className="gate"
      data-gate={gate.gate}
      data-gate-status={gate.status}
      data-problems={problems.length}
    >
      <div className="gate-heading">
        <h3>
          <span aria-hidden="true">{glyph}</span> {gateName(gate, locale)}
        </h3>
        {text !== null && <span className="gate-status">{translate(locale, text)}</span>}
      </div>
      {summary !== null && <p>{summary}</p>}
      {draft !== null && problems.length > 0 && (
        // Only what is wrong interrupts a screen reader. What is not written yet does not.
        <div role={gate.status === 'blocked' ? 'alert' : undefined}>
          <ul className="gate-problems">
            {shown.map((problem) => (
              <li key={keyOf(problem)}>
                <Problem {...{ locale, draft, problem, onOpenPlace }} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {problems.length > SHOWN_PROBLEMS && (
        <button
          type="button"
          className="quiet"
          data-action="more-problems"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
        >
          {isOpen
            ? translate(locale, 'intake.fewerProblems')
            : translate(locale, 'intake.moreProblems', { count: problems.length })}
        </button>
      )}
    </li>
  );
}

interface ProblemProps extends Omit<IntakeGatesProps, 'review'> {
  readonly draft: IntakeDraft;
  readonly problem: IntakeProblem;
}

function Problem({ locale, draft, problem, onOpenPlace }: ProblemProps) {
  const { code, place } = problem;
  const text = problemText(problem, 'short', locale);
  if (place === null) return <p data-problem={code}>{text}</p>;
  return (
    <button
      type="button"
      className="gate-problem"
      data-problem={code}
      data-place={`${place.tab} ${place.field}`}
      onClick={() => onOpenPlace(place)}
    >
      <strong>{placeText(place, draft.content, locale)}</strong> {text}
    </button>
  );
}

function keyOf({ code, detail, place }: IntakeProblem): string {
  return [code, detail, place?.tab, place?.itemId, place?.field].join(' ');
}
