import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { reviewIntake } from '../domain/kb-intake/review-intake';
import { draftOf } from '../testing/sample-intake-draft';
import { appealReply } from '../testing/sample-study-set';
import { IntakeGithub } from './IntakeGithub';
import { IntakeSource } from './IntakeSource';
import type { Delivery } from './intake-delivery';
import { type IntakeWorkAction, NO_WORK, updateWork } from './intake-run';
import type { Intake } from './use-intake';

const draft = draftOf(appealReply);
const nothing = () => undefined;
const intake: Intake = {
  draft,
  review: reviewIntake(draft),
  work: NO_WORK,
  provider: null,
  isOnline: true,
  generation: 0,
  save: 'idle',
  applying: 'idle',
  exporting: 'idle',
  isGithubConfigured: true,
  account: 'signed-in',
  delivery: { step: 'idle' },
  obstacle: null,
  chooseFile: nothing,
  receiveDrop: nothing,
  writeTranscript: nothing,
  takeTranscript: () => false,
  dropTranscript: nothing,
  prepareNotes: nothing,
  startBlank: nothing,
  replace: nothing,
  keep: nothing,
  cancelNotes: nothing,
  edit: () => null,
  saveAgain: nothing,
  apply: nothing,
  exportFile: nothing,
  propose: nothing,
  send: nothing,
  cancelDelivery: nothing,
  checkAccount: nothing,
  disconnect: nothing,
};

/** The opening tag of the first element with this attribute. */
const tagWith = (html: string, attribute: string) =>
  html.match(/<[^>]+>/g)?.find((tag) => tag.includes(attribute)) ?? '';

describe('the card of the material', () => {
  const show = (actions: readonly IntakeWorkAction[], changes: Partial<Intake> = {}) =>
    renderToStaticMarkup(
      createElement(IntakeSource, {
        locale: 'pl',
        intake: { ...intake, ...changes, work: actions.reduce(updateWork, NO_WORK) },
        onOpenProvider: nothing,
      }),
    );
  const cloud = { provider: 'openai', model: 'm', baseUrl: null } as const;
  const local = { provider: 'custom', model: 'm', baseUrl: 'http://localhost:1234/v1' } as const;
  const read: IntakeWorkAction = {
    type: 'read-ended',
    result: {
      ok: true,
      document: { name: 'w1.txt', format: 'text', pages: [{ number: 1, text: 'material' }] },
    },
  };
  const start: IntakeWorkAction = { type: 'start', provider: cloud, done: [], total: 2 };

  it.each([null, local])('names who has the material while the model works', (provider) => {
    const working = show([read, start], { provider, draft: null });
    expect(tagWith(working, 'data-provider-place')).toContain('"cloud"');
    expect(working).toMatch(/OpenAI · w chmurze/);
    expect(working).not.toContain('data-no-provider');
    expect(tagWith(show([read], { provider: local }), 'data-provider-place')).toContain('"device"');
  });

  it('opens with the transcript that was not used yet, which waits for the model', () => {
    const write: IntakeWorkAction = { type: 'write-transcript', text: 'Dzień dobry.' };
    const use = 'data-action="use-transcript"';
    const resting = show([read, write]);
    expect(resting).toContain('>Dzień dobry.</textarea>');
    expect(tagWith(resting, use)).toContain('aria-disabled="false"');
    const working = show([read, write, start]);
    expect(working).toContain('>Dzień dobry.</textarea>');
    expect(tagWith(working, use)).toMatch(/aria-disabled="true".*"transcript-waits"/);
    expect(show([read])).not.toContain('<textarea');
  });
});

describe('the card of GitHub', () => {
  const show = (delivery: Delivery) =>
    renderToStaticMarkup(
      createElement(IntakeGithub, { locale: 'pl', intake: { ...intake, delivery } }),
    );
  const cancel = 'data-action="cancel-delivery"';

  it('is named by its question while it asks, and described by what becomes public', () => {
    const asking = show({ step: 'confirming' });
    const card = tagWith(asking, 'data-delivery="confirming"');
    expect(card).toContain('aria-labelledby="github-confirm"');
    expect(card).toContain('aria-describedby="github-what github-public"');
    expect(asking).toMatch(/id="github-confirm">Wysłać zestaw publicznie\?/);
    expect(asking).toMatch(/id="github-what">Do mindmap-kb trafią/);
    expect(asking).toMatch(/id="github-public">PR jest publiczny/);
    expect(tagWith(show({ step: 'idle' }), 'data-delivery')).toContain('"github-title"');
  });

  it('offers to cancel until the set is being published, and then says why not', () => {
    const early = show({ step: 'sending', at: 'branch' });
    expect(tagWith(early, cancel)).toContain('aria-disabled="false"');
    for (const at of ['commit', 'pull-request'] as const) {
      const late = show({ step: 'sending', at });
      expect(tagWith(late, cancel)).toMatch(/aria-disabled="true".*"github-publishing"/);
      expect(late).toMatch(/id="github-publishing"[^>]*>Zestaw jest właśnie publikowany/);
    }
  });
});
