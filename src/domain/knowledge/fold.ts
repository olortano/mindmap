/** One spelling for names that differ only in case and accents. */
export function fold(text: string): string {
  // Compatibility decomposition also turns H₀ into h0. It leaves ł alone, so that one is mapped here.
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ł', 'l');
}
