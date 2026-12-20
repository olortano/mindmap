/** A clock that only moves when a test moves it. Times are epoch milliseconds. */
export function fixedClock(startIso: string) {
  let now = Date.parse(startIso);
  return {
    now: () => now,
    advanceDays(days: number): void {
      now += days * 86_400_000;
    },
  };
}
