/** Parameters of Bayesian Knowledge Tracing. All values are probabilities. */
export interface TracingParameters {
  /** Learning the concept from one practice opportunity. */
  readonly learn: number;
  /** Answering wrong despite knowing the concept. */
  readonly slip: number;
  /** Answering right without knowing the concept. */
  readonly guess: number;
}

const DEFAULT_PARAMETERS: TracingParameters = { learn: 0.15, slip: 0.1, guess: 0.2 };

/** Returns the updated probability that the student knows the concept after one answer. */
export function updateMastery(
  mastery: number,
  answeredCorrectly: boolean,
  { learn, slip, guess }: TracingParameters = DEFAULT_PARAMETERS,
): number {
  if (!(mastery >= 0 && mastery <= 1)) {
    throw new RangeError(`mastery must be between 0 and 1, got ${mastery}`);
  }
  const known = mastery * (answeredCorrectly ? 1 - slip : slip);
  const unknown = (1 - mastery) * (answeredCorrectly ? guess : 1 - guess);
  const posterior = known / (known + unknown);
  return posterior + (1 - posterior) * learn;
}
