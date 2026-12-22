import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { isRunning } from './intake-delivery';
import { currentStep, documentOf, INTAKE_STEPS } from './intake-run';
import type { Intake, IntakeObstacle } from './use-intake';

const OBSTACLES = {
  empty: 'intake.obstacle.empty',
  gates: 'intake.obstacle.gates',
  'not-configured': 'intake.obstacle.not-configured',
  offline: 'intake.obstacle.offline',
} satisfies Record<IntakeObstacle, MessageKey>;

interface IntakeStepsProps {
  readonly locale: Locale;
  readonly intake: Intake;
}

export function IntakeSteps({ locale, intake }: IntakeStepsProps) {
  const { work, draft, applying, delivery, exporting, obstacle } = intake;
  const t = (key: MessageKey) => translate(locale, key);
  const isLeaving = applying === 'done' || (delivery.step !== 'idle' && delivery.step !== 'failed');
  const current = currentStep(work.run, draft !== null, isLeaving);
  const isUnfinished = obstacle === 'empty' || obstacle === 'gates';
  const isApplied = draft !== null && draft.appliedAt !== null;
  return (
    <div className="intake-bar">
      <ol className="intake-steps" aria-label={t('intake.steps')} data-intake-step={current}>
        {INTAKE_STEPS.map((step) => (
          <li
            key={step}
            className="intake-step"
            data-step={step}
            data-step-state={step === current ? 'current' : step < current ? 'done' : 'next'}
            aria-current={step === current ? 'step' : undefined}
          >
            {step < current && (
              <>
                <span className="intake-step-mark" aria-hidden="true">
                  ✓
                </span>
                <span className="visually-hidden">{t('intake.stepDone')}</span>
              </>
            )}
            {t(`intake.step.${step}`)}
          </li>
        ))}
      </ol>
      <div className="intake-actions">
        <button
          type="button"
          data-action="apply-set"
          aria-disabled={isUnfinished || applying === 'saving'}
          aria-describedby="intake-obstacle"
          onClick={intake.apply}
        >
          {t('intake.apply')}
        </button>
        <button
          type="button"
          data-action="export-set"
          aria-disabled={isUnfinished || exporting === 'saving'}
          aria-describedby="intake-obstacle"
          onClick={intake.exportFile}
        >
          {t('intake.export')}
        </button>
        <button
          type="button"
          className="primary"
          data-action="open-pull-request"
          aria-disabled={obstacle !== null || isRunning(delivery)}
          aria-describedby="intake-obstacle"
          onClick={intake.propose}
        >
          {t('intake.propose')}
        </button>
      </div>
      <p id="intake-obstacle" className="hint" data-obstacle={obstacle ?? 'none'}>
        {t(
          obstacle !== null
            ? obstacle === 'empty' && documentOf(work.run) !== null
              ? 'intake.obstacle.material'
              : OBSTACLES[obstacle]
            : isApplied
              ? 'intake.obstacle.applied'
              : 'intake.obstacle.none',
        )}
      </p>
    </div>
  );
}
