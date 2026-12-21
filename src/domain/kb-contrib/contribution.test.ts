import { describe, expect, it } from 'vitest';
import { starterFiles } from '../../testing/kb-defects';
import { sampleSubject } from '../../testing/sample-subject';
import { buildContribution, subjectFiles } from './contribution';
import type { KbDraft, KbDraftContent } from './draft';
import type { KbFile } from './kb-file';

const text = (en: string) => ({ pl: `${en} (pl)`, en });
const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;

const topic = {
  kind: 'topic',
  node: { id: 'energy-node', label: text('Energy'), parentId: 'root' },
  topic: {
    id: 'energy',
    title: text('Energy'),
    summary: text('What can do work.'),
    body: text('A moving body has energy.'),
    glossaryIds: ['joule'],
    sourceRef,
  },
} satisfies KbDraftContent;
const term = {
  kind: 'term',
  term: { id: 'joule', term: text('joule'), definition: text('The unit of energy.'), sourceRef },
} satisfies KbDraftContent;
const exercise = {
  kind: 'exercise',
  exercise: {
    id: 'kinetic-energy',
    topicId: 'energy',
    title: text('Kinetic energy'),
    prompt: text('A body of {{m}} kg moves at {{v}} m/s.'),
    parameters: [
      { name: 'm', type: 'int', min: 1, max: 9, step: 1, unit: 'kg' },
      { name: 'v', type: 'float', min: 0.5, max: 2, step: 0.5, unit: 'm/s' },
    ],
    answer: { formula: 'm * v^2 / 2', unit: 'J', tolerance: { type: 'relative', value: 0.01 } },
    sourceRef,
  },
} satisfies KbDraftContent;

const drafts = (...contents: readonly KbDraftContent[]): KbDraft[] =>
  contents.map((content, index) => ({
    id: `00000000-0000-4000-8000-00000000000${index}`,
    subjectId: 'physics',
    content,
    updatedAt: 0,
  }));

const base = subjectFiles(sampleSubject());
const build = (...contents: readonly KbDraftContent[]) =>
  buildContribution('physics', base, drafts(...contents));

function filesOf(...contents: readonly KbDraftContent[]): readonly KbFile[] {
  const result = build(...contents);
  if (!result.ok) throw new Error(JSON.stringify(result.findings));
  return result.files;
}

function problemsOf(...contents: readonly KbDraftContent[]) {
  const result = build(...contents);
  return result.ok ? [] : result.findings.map(({ file, path, code }) => [file, path, code]);
}

const documentAt = (files: readonly KbFile[], path: string) =>
  JSON.parse(files.find((file) => file.path === path)?.text ?? 'null');

describe('subjectFiles', () => {
  it('writes a subject exactly as mindmap-kb stores it', () => {
    for (const id of ['microeconomics', 'statistics']) {
      const original = starterFiles.filter(({ path }) => path.startsWith(`subjects/${id}/`));
      const documents = (part: string) =>
        original.filter(({ path }) => path.includes(part)).map(({ text }) => withoutVersion(text));
      const [map] = documents('/subject.json');
      const written = subjectFiles({
        ...map,
        topics: documents('/topics/'),
        glossary: documents('/glossary.json')[0].terms,
        exercises: documents('/exercises/'),
      });
      const byPath = (files: readonly KbFile[]) =>
        Object.fromEntries(files.map(({ path, text }) => [path, text]));
      expect(byPath(written)).toEqual(byPath(original));
    }
  });

  it('writes no glossary file for a subject without terms', () => {
    const paths = subjectFiles({ ...sampleSubject(), glossary: [] }).map(({ path }) => path);
    expect(paths).not.toContain('subjects/physics/glossary.json');
  });
});

function withoutVersion(json: string) {
  const { schemaVersion: _, ...content } = JSON.parse(json);
  return content;
}

describe('buildContribution', () => {
  it('returns only the new and changed files', () => {
    const files = filesOf(topic, term, exercise);
    expect(files.map(({ path }) => path).sort()).toEqual([
      'subjects/physics/exercises/kinetic-energy.json',
      'subjects/physics/glossary.json',
      'subjects/physics/subject.json',
      'subjects/physics/topics/energy.json',
    ]);
    expect(documentAt(files, 'subjects/physics/subject.json').mindMap.nodes.at(-1)).toEqual({
      ...topic.node,
      topicId: 'energy',
    });
    expect(documentAt(files, 'subjects/physics/glossary.json').terms.map(idOf)).toEqual([
      'speed',
      'joule',
    ]);
    expect(documentAt(files, 'subjects/physics/topics/energy.json')).toEqual({
      schemaVersion: 1,
      ...topic.topic,
    });
  });

  it('leaves the map and the glossary alone when it adds only an exercise', () => {
    const files = filesOf({ ...exercise, exercise: { ...exercise.exercise, topicId: 'motion' } });
    expect(files.map(({ path }) => path)).toEqual([
      'subjects/physics/exercises/kinetic-energy.json',
    ]);
  });

  it('starts a glossary in a subject without one', () => {
    const { glossary: _, topics, ...subject } = sampleSubject();
    const bare = subjectFiles({
      ...subject,
      glossary: [],
      topics: topics.map((item) => ({ ...item, glossaryIds: [] })),
    });
    const result = buildContribution('physics', bare, drafts(term));
    expect(result.ok && result.files.map(({ path }) => path)).toEqual([
      'subjects/physics/glossary.json',
    ]);
  });

  it('drops everything that a draft does not define', () => {
    const extra = { author: 'Jan', apiKey: 'sk-sentinel-4f9a1c7e00aa' };
    const files = filesOf(
      {
        ...topic,
        ...extra,
        node: { ...topic.node, ...extra },
        topic: { ...topic.topic, ...extra },
      },
      { ...term, term: { ...term.term, ...extra, sourceRef: { ...sourceRef, ...extra } } },
      { ...exercise, exercise: { ...exercise.exercise, ...extra } },
    );
    expect(files).toEqual(filesOf(topic, term, exercise));
  });

  it('refuses an empty contribution', () => {
    expect(problemsOf()).toEqual([['subjects/physics/', '', 'empty-contribution']]);
  });

  it('refuses a draft of another subject', () => {
    expect(() => buildContribution('chemistry', base, drafts(term))).toThrow(RangeError);
  });

  it('says what an unfinished draft lacks', () => {
    const unfinished = {
      ...exercise.exercise,
      topicId: 'motion',
      title: { pl: 'Energia', en: '' },
      parameters: exercise.exercise.parameters.map((parameter) => ({ ...parameter, min: null })),
      sourceRef: { ...sourceRef, note: 'TODO' },
    };
    const file = 'subjects/physics/exercises/kinetic-energy.json';
    expect(problemsOf({ kind: 'exercise', exercise: unfinished })).toEqual([
      [file, 'title.en', 'blank'],
      [file, 'parameters[0].min', 'missing'],
      [file, 'parameters[1].min', 'missing'],
      [file, 'sourceRef.note', 'bad-source'],
    ]);
  });

  it('refuses ids that the subject already uses', () => {
    const map = 'subjects/physics/subject.json';
    expect(
      problemsOf({ ...topic, topic: { ...topic.topic, id: 'motion', glossaryIds: [] } }),
    ).toEqual([['subjects/physics/topics/motion.json', '', 'duplicate']]);
    expect(problemsOf(term, { ...topic, node: { ...topic.node, id: 'motion' } })).toEqual([
      [map, 'mindMap.nodes[2].id', 'duplicate'],
    ]);
    expect(problemsOf({ ...term, term: { ...term.term, id: 'speed' } })).toEqual([
      ['subjects/physics/glossary.json', 'terms[1].id', 'duplicate'],
    ]);
  });

  it.each([
    ['nowhere', 'mindMap.nodes[2].parentId', 'unknown-reference'],
    [null, 'mindMap.nodes', 'not-one-root'],
  ])('refuses a topic under the parent %s', (parentId, path, code) => {
    expect(problemsOf(term, { ...topic, node: { ...topic.node, parentId } })).toEqual([
      ['subjects/physics/subject.json', path, code],
    ]);
  });

  it.each(['subject.json', 'glossary.json'])('reports a %s that it cannot read', (name) => {
    const path = `subjects/physics/${name}`;
    const broken = base.map((file) => (file.path === path ? { path, text: '{' } : file));
    const result = buildContribution('physics', broken, drafts(topic, term));
    expect(!result.ok && result.findings).toContainEqual(
      expect.objectContaining({ file: path, code: 'not-json' }),
    );
  });
});

function idOf({ id }: { readonly id: string }): string {
  return id;
}
