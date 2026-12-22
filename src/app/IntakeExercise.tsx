import { useContext, useState } from 'react';
import { drawTask } from '../domain/exercises/task';
import {
  addParameter,
  changeExercise,
  changeParameter,
  removeParameter,
} from '../domain/kb-intake/edit-intake';
import type { UnfinishedSet } from '../domain/kb-intake/intake-draft';
import { runnableExercise } from '../domain/kb-intake/review-intake';
import { type MessageKey, translate } from '../i18n/translate';
import { acceptedText, promptText, solutionTexts } from './exercise-text';
import {
  ItemFormContext,
  Mistakes,
  NumberField,
  SelectField,
  SourceField,
  TextField,
  TextPair,
} from './IntakeFields';

const MOST_PARAMETERS = 6;

type UnfinishedExercise = UnfinishedSet['subject']['exercises'][number];

interface IntakeExerciseProps {
  readonly exercise: UnfinishedExercise;
  readonly topics: readonly { readonly id: string; readonly name: string }[];
  /** `focus` names the field that gets the focus after the change. */
  readonly onEdit: (change: (set: UnfinishedSet) => UnfinishedSet, focus?: string) => void;
}

export function IntakeExercise({ exercise, topics, onEdit }: IntakeExerciseProps) {
  const { locale } = useContext(ItemFormContext);
  const { id, parameters, answer } = exercise;
  const t = (key: MessageKey) => translate(locale, key);
  const change = (part: Parameters<typeof changeExercise>[2]) =>
    onEdit((set) => changeExercise(set, id, part));
  const changeNumber = (index: number, part: Parameters<typeof changeParameter>[3]) =>
    onEdit((set) => changeParameter(set, id, index, part));
  return (
    <>
      <TextPair field="title" value={exercise.title} onChange={(title) => change({ title })} />
      <SelectField
        field="topicId"
        value={exercise.topicId}
        options={topics}
        onChange={(topicId) => change({ topicId })}
      />
      <TextPair
        field="prompt"
        rows={4}
        hint={translate(locale, 'intake.hint.prompt', { example: '{{a}}' })}
        value={exercise.prompt}
        onChange={(prompt) => change({ prompt })}
      />
      <fieldset className="field">
        <legend>{t('intake.field.parameters')}</legend>
        <p className="hint">{t('intake.hint.parameters')}</p>
        <Mistakes field="parameters" />
        <ol className="parameters">
          {parameters.map((parameter, index) => {
            const at = `parameters[${index}]`;
            return (
              // Numbers have no identity of their own, and every field takes its text from props.
              <li key={at} className="parameter" data-parameter={index}>
                <TextField
                  field={`${at}.name`}
                  label={t('intake.field.name')}
                  isCode
                  value={parameter.name}
                  onChange={(name) => changeNumber(index, { name })}
                />
                <SelectField
                  field={`${at}.type`}
                  label={t('intake.field.type')}
                  value={parameter.type}
                  options={[
                    { id: 'int', name: t('intake.whole') },
                    { id: 'float', name: t('intake.decimal') },
                  ]}
                  onChange={(type) =>
                    changeNumber(index, { type: type === 'int' ? 'int' : 'float' })
                  }
                />
                {(['min', 'max', 'step'] as const).map((part) => (
                  <NumberField
                    key={part}
                    field={`${at}.${part}`}
                    label={t(`intake.field.${part}`)}
                    value={parameter[part]}
                    onChange={(value) => changeNumber(index, { [part]: value })}
                  />
                ))}
                <TextField
                  field={`${at}.unit`}
                  label={t('intake.field.unit')}
                  value={parameter.unit}
                  onChange={(unit) => changeNumber(index, { unit })}
                />
                <button
                  type="button"
                  className="remove-parameter"
                  data-action="remove-parameter"
                  aria-label={translate(locale, 'intake.removeParameter', { number: index + 1 })}
                  onClick={() => onEdit((set) => removeParameter(set, id, index), 'parameters')}
                >
                  ×
                </button>
                <Mistakes field={at} />
              </li>
            );
          })}
        </ol>
        {parameters.length < MOST_PARAMETERS && (
          <button
            type="button"
            className="add-parameter"
            data-action="add-parameter"
            data-field="parameters"
            onClick={() =>
              onEdit((set) => addParameter(set, id), `parameters[${parameters.length}].name`)
            }
          >
            {t('intake.addParameter')}
          </button>
        )}
      </fieldset>
      <div className="field-pair">
        <TextField
          field="answer.formula"
          isCode
          hint={t('intake.hint.formula')}
          value={answer.formula}
          onChange={(formula) => change({ answer: { ...answer, formula } })}
        />
        <TextField
          field="answer.unit"
          hint={t('intake.hint.unit')}
          value={answer.unit}
          onChange={(unit) => change({ answer: { ...answer, unit } })}
        />
      </div>
      <div className="field-pair">
        <SelectField
          field="answer.tolerance.type"
          value={answer.tolerance.type}
          options={[
            { id: 'relative', name: t('intake.relative') },
            { id: 'absolute', name: t('intake.absolute') },
          ]}
          onChange={(chosen) => {
            const type = chosen === 'absolute' ? 'absolute' : 'relative';
            change({ answer: { ...answer, tolerance: { ...answer.tolerance, type } } });
          }}
        />
        <NumberField
          field="answer.tolerance.value"
          hint={t('intake.hint.tolerance')}
          value={answer.tolerance.value}
          onChange={(value) =>
            change({ answer: { ...answer, tolerance: { ...answer.tolerance, value } } })
          }
        />
      </div>
      <SourceField source={exercise.sourceRef} onChange={(sourceRef) => change({ sourceRef })} />
      <Preview exercise={exercise} />
    </>
  );
}

function Preview({ exercise }: { readonly exercise: UnfinishedExercise }) {
  const { locale } = useContext(ItemFormContext);
  const [variant, setVariant] = useState(1);
  const runnable = runnableExercise(exercise);
  const task = runnable === null ? null : drawTask(runnable, variant);
  return (
    <section
      className="intake-preview"
      aria-labelledby="preview-title"
      data-preview-task={task === null ? 'waiting' : 'ready'}
      data-preview-variant={variant}
    >
      <div className="intake-heading">
        <h3 id="preview-title">{translate(locale, 'intake.preview')}</h3>
        {task !== null && (
          <button type="button" data-action="new-numbers" onClick={() => setVariant(variant + 1)}>
            {translate(locale, 'intake.newNumbers')}
          </button>
        )}
      </div>
      {task === null ? (
        <p className="hint">{translate(locale, 'intake.previewWaiting')}</p>
      ) : (
        <div role="status">
          <p>{promptText(task, locale)}</p>
          <ol>
            {solutionTexts(task, locale).map((line) => (
              <li key={line}>
                <code>{line}</code>
              </li>
            ))}
          </ol>
          <p className="hint">{acceptedText(task, locale)}</p>
        </div>
      )}
    </section>
  );
}
