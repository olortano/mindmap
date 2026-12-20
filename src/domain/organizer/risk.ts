import { DAYS_IN_WEEK } from '../calendar/civil-date';

export type RiskTier = 'low' | 'medium' | 'high';

export const RISK_SEGMENTS = 8;

const MEDIUM_FROM = 3;
const HIGH_FROM = 5;

export interface Risk {
  readonly tier: RiskTier;
  /** From 1 to 8. */
  readonly segments: number;
}

export function urgencyOf(daysLeft: number): number {
  return DAYS_IN_WEEK / (DAYS_IN_WEEK + Math.max(0, daysLeft));
}

export function priorityOf({
  daysLeft,
  weight,
  need,
}: {
  readonly daysLeft: number;
  readonly weight: number;
  readonly need: number;
}): number {
  return urgencyOf(daysLeft) * (weight / 100) * need;
}

/** Leaves the weight out: it says how much a failure costs, not how likely it is. */
export function riskOf({
  daysLeft,
  need,
}: {
  readonly daysLeft: number;
  readonly need: number;
}): Risk {
  const level = Math.sqrt(urgencyOf(daysLeft) * need);
  const segments = Math.max(1, Math.ceil(level * RISK_SEGMENTS));
  return { tier: tierOf(segments), segments };
}

function tierOf(segments: number): RiskTier {
  if (segments >= HIGH_FROM) return 'high';
  return segments >= MEDIUM_FROM ? 'medium' : 'low';
}
