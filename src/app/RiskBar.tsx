import { RISK_SEGMENTS, type Risk } from '../domain/organizer/risk';
import type { Locale } from '../i18n/translate';
import { riskBarText } from './organizer-text';

export function RiskBar({ locale, risk }: { readonly locale: Locale; readonly risk: Risk }) {
  return (
    <div className="risk-bar" role="img" aria-label={riskBarText(risk, locale)}>
      {Array.from({ length: RISK_SEGMENTS }, (_, index) => index + 1).map((segment) => (
        <span key={segment} data-segment={segment <= risk.segments ? 'filled' : 'empty'} />
      ))}
    </div>
  );
}
