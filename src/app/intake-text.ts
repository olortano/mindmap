import type { DistillResult } from '../ai/distill';
import type { SourceFailure } from '../domain/kb-intake/source-document';
import { type Locale, translate } from '../i18n/translate';

/** For a file that was refused and for a pasted transcript. */
export function sourceFailureText({ code, limit }: SourceFailure, locale: Locale): string {
  const values = limit === null ? {} : { limit: new Intl.NumberFormat(locale).format(limit) };
  return translate(locale, `intake.failure.${code}`, values);
}

export type DistillFailure = Exclude<DistillResult, { readonly status: 'ok' }>;

export function distillFailureText(failure: DistillFailure, locale: Locale): string {
  switch (failure.status) {
    case 'ai':
      return translate(
        locale,
        failure.code === 'cancelled' ? 'intake.failure.cancelled' : `tutor.failure.${failure.code}`,
      );
    case 'unusable-reply': {
      const isCutOff = failure.problems.some(({ code }) => code === 'cut-off');
      return translate(
        locale,
        isCutOff ? 'intake.failure.cut-off' : 'intake.failure.unusable-reply',
      );
    }
    case 'blocked':
      return translate(locale, 'intake.failure.blocked');
  }
}
