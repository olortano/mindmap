import { integer } from '../decoding/decoder';

/** 9999-12-31T23:59:59.999Z, which leaves room to add any review interval. */
const MAX_TIMESTAMP = 253_402_300_799_999;

/** Epoch milliseconds. */
export const timestamp = integer((value) => value >= 0 && value <= MAX_TIMESTAMP);

/** Ends a pattern, like SLUG. */
export const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
