import { type Locale, translate } from '../i18n/translate';

export function IntakeScreen({ locale }: { readonly locale: Locale }) {
  return <p className="lead">{translate(locale, 'intake.text')}</p>;
}
