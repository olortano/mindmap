import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Locale } from '../i18n/translate';
import { saveStudySet } from '../storage/study-sets';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { finishedSet } from '../testing/sample-intake-draft';
import { appealReply } from '../testing/sample-study-set';
import { DataScreen } from './DataScreen';
import { checkImport, type ImportState } from './data-transfer';
import { studySetFile } from './intake-session';

const NOW = 1_767_225_600_000;
const set = finishedSet(appealReply);

const show = (importing: ImportState, locale: Locale) =>
  renderToStaticMarkup(
    createElement(DataScreen, {
      locale,
      importing,
      exporting: 'idle',
      singleKeys: true,
      theme: 'system',
      onChoose: () => undefined,
      onExport: () => undefined,
      onChooseFile: () => undefined,
      onConfirm: () => undefined,
      onCancel: () => undefined,
      onOpenProvider: () => undefined,
    }),
  );

async function preview(updatedAt: number) {
  const database = inMemoryDatabase();
  const title = { pl: 'Moje odwołania', en: 'My appeals' };
  await saveStudySet(database, { ...set, subject: { ...set.subject, title }, appliedAt: NOW });
  const { fileName, text } = studySetFile(set, updatedAt, NOW);
  return checkImport(database, new File([text], fileName), NOW);
}

it('names the sets that a file replaces before the student confirms', async () => {
  const importing = await preview(NOW + 1);
  const polish = show(importing, 'pl');
  expect(polish).toContain('data-replaced-sets="1"');
  expect(polish).toMatch(/zastąpi teksty.*Moje odwołania.*Postępy zostają.*data-action="confirm-/s);
  expect(show(importing, 'en')).toMatch(/replaces the texts.*My appeals.*Progress stays/s);
});

it('says nothing about replacing when the sets here are later', async () => {
  expect(show(await preview(NOW - 1), 'pl')).not.toContain('data-replaced-sets');
});

it('shows which look is chosen, the system one too', () => {
  const html = show({ status: 'idle' }, 'pl');
  expect(html).toMatch(
    /aria-pressed="true"[^>]*data-theme-choice="system"|data-theme-choice="system"[^>]*aria-pressed="true"/,
  );
  expect(html.match(/data-theme-choice/g)).toHaveLength(3);
  expect(html).toContain('data-action="open-provider"');
});
