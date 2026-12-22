import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Locale, translate } from '../i18n/translate';
import { IntakeEditor } from './IntakeEditor';
import { IntakeGates } from './IntakeGates';
import { IntakeGithub } from './IntakeGithub';
import { IntakeResult } from './IntakeResult';
import { IntakeSource } from './IntakeSource';
import { IntakeSteps } from './IntakeSteps';
import { focusAfter, type IntakeMoment } from './intake-focus';
import { FIRST_SELECTION, fieldCandidates, openPlace, type Selection } from './intake-places';
import type { Intake } from './use-intake';

interface IntakeScreenProps {
  readonly locale: Locale;
  readonly intake: Intake;
  readonly onOpenProvider: () => void;
  readonly onGo: (section: 'map' | 'review') => void;
}

export function IntakeScreen({ locale, intake, onOpenProvider, onGo }: IntakeScreenProps) {
  const { draft, review, generation, delivery, work } = intake;
  const root = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState({ generation, selection: FIRST_SELECTION });
  // The items of one set mean nothing in the next.
  const selection = held.generation === generation ? held.selection : FIRST_SELECTION;

  // Fields to focus once the editor shows them. An empty list is the open item itself.
  const wanted = useRef<readonly string[] | null>(null);
  function select(next: Selection, focus?: readonly string[]) {
    wanted.current = focus ?? null;
    setHeld({ generation, selection: { ...next } });
  }

  useLayoutEffect(() => {
    const fields = wanted.current;
    if (fields === null) return;
    wanted.current = null;
    focusFirst(root.current, [
      ...fields.map((field) => `[data-field="${field}"]`),
      '.intake-position',
      '[data-action="add-item"]',
    ]);
  });

  const moment: IntakeMoment = {
    run: work.run.step,
    question: work.question,
    delivery: delivery.step,
    generation,
  };
  const before = useRef(moment);
  const focused = useRef<{ control: Element; card: HTMLElement | null } | null>(null);
  useEffect(() => {
    const screen = root.current;
    const remember = ({ target }: FocusEvent) => {
      if (!(target instanceof Element)) return;
      focused.current = { control: target, card: target.closest<HTMLElement>('.intake-card') };
    };
    screen?.addEventListener('focusin', remember);
    return () => screen?.removeEventListener('focusin', remember);
  }, []);
  useLayoutEffect(() => {
    const move = focusAfter(before.current, moment);
    before.current = moment;
    // A control that goes away drops the focus. One that the student left by a click is still there.
    const isLost =
      document.activeElement === document.body && focused.current?.control.isConnected === false;
    if (move !== null && (move.isAsked || isLost)) {
      if (focusFirst(root.current, move.selectors)) return;
    }
    if (!isLost) return;
    const card = focused.current?.card;
    if (card?.isConnected && !focusFirst(card, ['button, input, textarea, a'])) card.focus();
  });

  // The code and the link to the pull request must not wait below the gates.
  const isDelivering = delivery.step !== 'idle';
  const github = <IntakeGithub key="github" locale={locale} intake={intake} />;
  return (
    <div ref={root} className="intake" data-has-draft={draft !== null}>
      <IntakeSteps locale={locale} intake={intake} />
      <div className="intake-columns">
        <div className="intake-main">
          <IntakeSource locale={locale} intake={intake} onOpenProvider={onOpenProvider} />
          {draft === null ? (
            <section className="intake-card" data-editor="none" aria-labelledby="editor-title">
              <h2 id="editor-title">{translate(locale, 'intake.editor.title')}</h2>
              <p className="hint">{translate(locale, 'intake.editor.empty')}</p>
            </section>
          ) : (
            <IntakeEditor
              key={generation}
              locale={locale}
              draft={draft}
              problems={review.gates.flatMap(({ problems }) => problems)}
              save={intake.save}
              isLocked={intake.applying === 'saving'}
              selection={selection}
              onSelect={select}
              onEdit={intake.edit}
              onSaveAgain={intake.saveAgain}
            />
          )}
        </div>
        <div className="intake-side">
          <IntakeResult locale={locale} intake={intake} onGo={onGo} />
          {isDelivering && github}
          <IntakeGates
            locale={locale}
            draft={draft}
            review={review}
            onOpenPlace={(place) =>
              select(openPlace(selection, place), fieldCandidates(place.field))
            }
          />
          {!isDelivering && github}
        </div>
      </div>
    </div>
  );
}

/** Returns whether there was anything to focus. */
function focusFirst(root: Element | null, selectors: readonly string[]): boolean {
  for (const selector of selectors) {
    const target = root?.querySelector<HTMLElement>(selector);
    if (target == null) continue;
    target.focus();
    return true;
  }
  return false;
}
