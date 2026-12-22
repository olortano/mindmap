import { type ReactNode, useState } from 'react';
import {
  addExercise,
  addFlashcard,
  addTerm,
  addTopic,
  changeFlashcard,
  changeSubject,
  changeTerm,
  changeTopic,
  linkTerm,
  moveTopic,
  possibleParents,
  removeExercise,
  removeFlashcard,
  removeTerm,
  removeTopic,
} from '../domain/kb-intake/edit-intake';
import type { IntakeDraft, UnfinishedSet } from '../domain/kb-intake/intake-draft';
import type { IntakeProblem, IntakeTab } from '../domain/kb-intake/review-intake';
import { outlineOf } from '../domain/knowledge/outline';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { IntakeExercise } from './IntakeExercise';
import {
  ItemFormContext,
  LinkField,
  SelectField,
  SourceField,
  TextField,
  TextPair,
} from './IntakeFields';
import {
  INTAKE_TABS,
  neighbourOf,
  positionOf,
  type Selection,
  tabAfter,
  withItem,
} from './intake-places';
import type { SaveState } from './intake-saves';
import { newIntakeId } from './intake-session';
import { nameText } from './intake-text';

const INDENT = 12;

type Change = (set: UnfinishedSet) => UnfinishedSet;

const REMOVE = {
  map: removeTopic,
  flashcards: removeFlashcard,
  glossary: removeTerm,
  exercises: removeExercise,
} satisfies Record<IntakeTab, (set: UnfinishedSet, id: string) => UnfinishedSet>;

/** The first field of a new item. */
const FIRST_FIELD = {
  map: 'title.pl',
  flashcards: 'question.pl',
  glossary: 'term.pl',
  exercises: 'title.pl',
} satisfies Record<IntakeTab, string>;

/** The set from before a removal, for as long as nothing else has changed. */
interface Removal {
  readonly name: string;
  readonly before: UnfinishedSet;
  readonly selection: Selection;
  /** The version of the draft that the removal made. */
  readonly version: number;
}

interface IntakeEditorProps {
  readonly locale: Locale;
  readonly draft: IntakeDraft;
  readonly problems: readonly IntakeProblem[];
  readonly save: SaveState;
  readonly isLocked: boolean;
  readonly selection: Selection;
  /** `focus` names the fields to look for, the best one first. Without any it is the item itself. */
  readonly onSelect: (selection: Selection, focus?: readonly string[]) => void;
  readonly onEdit: (change: Change) => IntakeDraft | null;
  readonly onSaveAgain: () => void;
}

export function IntakeEditor(props: IntakeEditorProps) {
  const { locale, draft, problems, save, isLocked, selection, onSelect, onEdit } = props;
  const { content } = draft;
  const { subject, flashcards } = content;
  const { tab } = selection;
  const [removal, setRemoval] = useState<Removal | null>(null);
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const outline = outlineOf(subject);
  // In the order of the outline beside the form.
  const topics = outline.flatMap(
    ({ node }) => subject.topics.find(({ id }) => id === node.topicId) ?? [],
  );
  const lists = {
    map: topics,
    flashcards,
    glossary: subject.glossary,
    exercises: subject.exercises,
  };
  const topicOptions = topics.map(({ id, title }) => ({ id, name: nameText(title, locale) }));
  const items: readonly { readonly id: string }[] = lists[tab];
  const isSubject = tab === 'map' && !items.some(({ id }) => id === selection.items.map);
  const position = isSubject ? -1 : positionOf(items, selection.items[tab]);
  const openId = items[position]?.id ?? null;
  const ownProblems = problems.filter(({ place }) =>
    isSubject ? place?.tab === 'subject' : place?.tab === tab && place.itemId === openId,
  );
  const topicOfNew = topics[0]?.id ?? '';

  function add() {
    const before = new Set(items.map(({ id }) => id));
    const parent = tab === 'map' ? openId : null;
    const next = onEdit((set) => {
      switch (tab) {
        case 'map':
          return addTopic(set, parent, newIntakeId);
        case 'flashcards':
          return addFlashcard(set, topicOf(set, 'flashcards') ?? topicOfNew, newIntakeId);
        case 'glossary':
          return addTerm(set, null, newIntakeId);
        case 'exercises':
          return addExercise(set, topicOf(set, 'exercises') ?? topicOfNew, newIntakeId);
      }
    });
    if (next === null) return;
    const added = itemsOf(next.content, tab).find(({ id }) => !before.has(id));
    if (added !== undefined) onSelect(withItem(selection, tab, added.id), [FIRST_FIELD[tab]]);
  }

  /** A new item most likely belongs to the topic of the one that was open. */
  function topicOf(set: UnfinishedSet, list: 'flashcards' | 'exercises'): string | undefined {
    const all = list === 'flashcards' ? set.flashcards : set.subject.exercises;
    return all.find(({ id }) => id === openId)?.topicId;
  }

  function remove(id: string) {
    const next = onEdit((set) => REMOVE[tab](set, id));
    if (next === null) return;
    setRemoval({
      name: itemName(content, tab, id, locale),
      before: content,
      selection,
      version: next.updatedAt,
    });
    onSelect(withItem(selection, tab, neighbourOf(items, id)), []);
  }

  function undo({ before, selection: old }: Removal) {
    onEdit(() => before);
    onSelect(old, []);
  }

  return (
    <section
      className="intake-card"
      aria-labelledby="editor-title"
      data-editor={tab}
      data-item={isSubject ? 'subject' : (openId ?? 'none')}
      inert={isLocked}
    >
      <div className="intake-heading">
        <h2 id="editor-title">{t('intake.editor.title')}</h2>
        <p role="status" className="hint" data-save={save}>
          {save !== 'failed' && t(`intake.save.${save}`)}
        </p>
      </div>
      {save === 'failed' && (
        <div className="undo">
          <Alert>{t('intake.save.failed')}</Alert>
          <button type="button" data-action="retry-save" onClick={props.onSaveAgain}>
            {t('intake.save.retry')}
          </button>
        </div>
      )}
      <div role="tablist" className="intake-tabs" aria-label={t('intake.tabs')}>
        {INTAKE_TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`intake-tab-${name}`}
            className="intake-tab"
            data-intake-tab={name}
            aria-selected={name === tab}
            aria-controls="intake-panel"
            tabIndex={name === tab ? 0 : -1}
            onClick={() => onSelect({ ...selection, tab: name })}
            onKeyDown={(event) => {
              const next = tabAfter(name, event.key);
              if (next === null) return;
              event.preventDefault();
              const tabs = event.currentTarget.parentElement;
              tabs?.querySelector<HTMLElement>(`[data-intake-tab="${next}"]`)?.focus();
              onSelect({ ...selection, tab: next });
            }}
          >
            {t(`intake.tab.${name}`, { count: lists[name].length })}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="intake-panel"
        className="intake-panel"
        aria-labelledby={`intake-tab-${tab}`}
      >
        {removal !== null && removal.version === draft.updatedAt && (
          <div className="undo intake-removed" data-removed>
            <p role="status">{t('intake.removed', { name: removal.name })}</p>
            <button type="button" data-action="undo-remove" onClick={() => undo(removal)}>
              {t('intake.undo')}
            </button>
          </div>
        )}
        {renderItemBar()}
        <ItemFormContext value={{ locale, problems: ownProblems }}>
          {tab === 'map' ? (
            <div className="intake-map">
              <ul className="intake-outline" aria-label={t('intake.outline')}>
                {outline.map(({ node, depth }) => {
                  const topicId = node.topicId ?? null;
                  const isOpen = isSubject ? node.parentId === null : topicId === openId;
                  return (
                    <li key={node.id}>
                      <button
                        type="button"
                        className="intake-topic"
                        data-open-topic={topicId ?? 'subject'}
                        data-depth={depth}
                        aria-current={isOpen}
                        style={{ paddingInlineStart: 12 + Math.min(depth, 5) * INDENT }}
                        onClick={() => onSelect(withItem(selection, 'map', topicId))}
                      >
                        {nameText(node.label, locale)}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div key={openId} className="intake-form">
                {renderForm()}
              </div>
            </div>
          ) : (
            <div key={openId} className="intake-form">
              {renderForm()}
            </div>
          )}
        </ItemFormContext>
      </div>
    </section>
  );

  function renderItemBar(): ReactNode {
    const step = (to: number) => () => {
      const target = items[to];
      if (target !== undefined) onSelect(withItem(selection, tab, target.id));
    };
    const isLastTopic = tab === 'map' && items.length === 1;
    return (
      <div className="intake-item-bar">
        {(isSubject || position !== -1) && (
          <p tabIndex={-1} className="intake-position" data-position={position + 1}>
            {isSubject
              ? t('intake.position.subject')
              : t(`intake.position.${tab}`, { number: position + 1, total: items.length })}
          </p>
        )}
        <div className="intake-buttons">
          {tab !== 'map' && items.length > 1 && (
            <>
              <button
                type="button"
                data-action="previous-item"
                aria-disabled={position === 0}
                onClick={step(position - 1)}
              >
                <span aria-hidden="true">←</span> {t('intake.previous')}
              </button>
              <button
                type="button"
                data-action="next-item"
                aria-disabled={position === items.length - 1}
                onClick={step(position + 1)}
              >
                {t('intake.next')} <span aria-hidden="true">→</span>
              </button>
            </>
          )}
          {openId !== null && (
            <button
              type="button"
              data-action="remove-item"
              aria-disabled={isLastTopic}
              aria-describedby={tab === 'map' ? 'intake-remove-hint' : undefined}
              onClick={() => {
                if (!isLastTopic) remove(openId);
              }}
            >
              {t(`intake.remove.${tab}`)}
            </button>
          )}
          <button type="button" data-action="add-item" onClick={add}>
            {t(tab === 'map' && !isSubject ? 'intake.add.subtopic' : `intake.add.${tab}`)}
          </button>
        </div>
        {tab === 'map' && openId !== null && (
          <p id="intake-remove-hint" className="hint">
            {t(isLastTopic ? 'intake.remove.lastTopic' : 'intake.remove.topicHint')}
          </p>
        )}
      </div>
    );
  }

  function renderForm(): ReactNode {
    if (isSubject) {
      return (
        <>
          <TextPair
            field="title"
            label={t('intake.field.subjectTitle')}
            value={subject.title}
            onChange={(title) => onEdit((set) => changeSubject(set, { title }))}
          />
          <TextPair
            field="description"
            rows={3}
            value={subject.description}
            onChange={(description) => onEdit((set) => changeSubject(set, { description }))}
          />
        </>
      );
    }
    switch (tab) {
      case 'map':
        return renderTopic();
      case 'flashcards':
        return renderFlashcard();
      case 'glossary':
        return renderTerm();
      case 'exercises': {
        const exercise = subject.exercises[position];
        if (exercise === undefined) return <p>{t('intake.empty.exercises')}</p>;
        return (
          <IntakeExercise
            exercise={exercise}
            topics={topicOptions}
            onEdit={(change, focus) => {
              onEdit(change);
              if (focus !== undefined) onSelect(selection, [focus]);
            }}
          />
        );
      }
    }
  }

  function renderTopic(): ReactNode {
    const topic = topics[position];
    if (topic === undefined) return null;
    const { id } = topic;
    const change = (part: Parameters<typeof changeTopic>[2]) =>
      onEdit((set) => changeTopic(set, id, part));
    const { nodes } = subject.mindMap;
    const parentNode = nodes.find(({ topicId }) => topicId === id)?.parentId;
    const parents = possibleParents(content, id);
    return (
      <>
        <TextPair field="title" value={topic.title} onChange={(title) => change({ title })} />
        <SelectField
          field="parentId"
          value={nodes.find((node) => node.id === parentNode)?.topicId ?? ''}
          options={[
            { id: '', name: nameText(subject.title, locale) },
            ...topicOptions.filter((option) => parents.includes(option.id)),
          ]}
          onChange={(parent) => onEdit((set) => moveTopic(set, id, parent === '' ? null : parent))}
        />
        <TextPair
          field="summary"
          rows={3}
          value={topic.summary}
          onChange={(summary) => change({ summary })}
        />
        <TextPair
          field="body"
          rows={7}
          hint={t('intake.hint.body')}
          value={topic.body}
          onChange={(body) => change({ body })}
        />
        <LinkField
          field="glossaryIds"
          label={t('intake.field.glossaryIds')}
          empty={t('intake.noTerms')}
          options={subject.glossary.map((term) => ({
            id: term.id,
            name: nameText(term.term, locale),
          }))}
          linked={new Set(topic.glossaryIds)}
          onChange={(termId, isLinked) => onEdit((set) => linkTerm(set, id, termId, isLinked))}
        />
        <SourceField source={topic.sourceRef} onChange={(sourceRef) => change({ sourceRef })} />
      </>
    );
  }

  function renderFlashcard(): ReactNode {
    const card = flashcards[position];
    if (card === undefined) return <p>{t('intake.empty.flashcards')}</p>;
    const change = (part: Parameters<typeof changeFlashcard>[2]) =>
      onEdit((set) => changeFlashcard(set, card.id, part));
    return (
      <>
        <div className="field-pair">
          <SelectField
            field="topicId"
            value={card.topicId}
            options={topicOptions}
            onChange={(topicId) => change({ topicId })}
          />
          <TextField
            field="sourceRef.note"
            rows={2}
            hint={t('intake.hint.source')}
            value={card.sourceRef.note}
            onChange={(note) => change({ sourceRef: { ...card.sourceRef, note } })}
          />
        </div>
        <TextPair
          field="question"
          rows={2}
          value={card.question}
          onChange={(question) => change({ question })}
        />
        <TextPair
          field="answer"
          rows={6}
          value={card.answer}
          onChange={(answer) => change({ answer })}
        />
      </>
    );
  }

  function renderTerm(): ReactNode {
    const term = subject.glossary[position];
    if (term === undefined) return <p>{t('intake.empty.glossary')}</p>;
    const { id } = term;
    const change = (part: Parameters<typeof changeTerm>[2]) =>
      onEdit((set) => changeTerm(set, id, part));
    const shownWith = subject.topics.filter(({ glossaryIds }) => glossaryIds.includes(id));
    return (
      <>
        <TextPair field="term" value={term.term} onChange={(name) => change({ term: name })} />
        <TextPair
          field="definition"
          rows={4}
          value={term.definition}
          onChange={(definition) => change({ definition })}
        />
        <LinkField
          field="topics"
          label={t('intake.field.topics')}
          empty=""
          options={topicOptions}
          linked={new Set(shownWith.map((topic) => topic.id))}
          onChange={(topicId, isLinked) => onEdit((set) => linkTerm(set, topicId, id, isLinked))}
        />
        <SourceField source={term.sourceRef} onChange={(sourceRef) => change({ sourceRef })} />
      </>
    );
  }
}

function itemsOf(
  { subject, flashcards }: UnfinishedSet,
  tab: IntakeTab,
): readonly { readonly id: string }[] {
  return {
    map: subject.topics,
    flashcards,
    glossary: subject.glossary,
    exercises: subject.exercises,
  }[tab];
}

function itemName(
  { subject, flashcards }: UnfinishedSet,
  tab: IntakeTab,
  id: string,
  locale: Locale,
): string {
  const names = {
    map: subject.topics.map((topic) => ({ id: topic.id, name: topic.title })),
    flashcards: flashcards.map((card) => ({ id: card.id, name: card.question })),
    glossary: subject.glossary.map((term) => ({ id: term.id, name: term.term })),
    exercises: subject.exercises.map((exercise) => ({ id: exercise.id, name: exercise.title })),
  }[tab];
  return nameText(names.find((item) => item.id === id)?.name ?? { pl: '', en: '' }, locale);
}
