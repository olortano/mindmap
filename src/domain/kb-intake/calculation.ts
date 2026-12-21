const CALCULATION = new RegExp(
  [
    '[^\\s=<>!]\\s*[=≈≤≥∝]\\s*[^\\s=>]',
    '[√∑Σ∏∫∮∂×÷±∞]',
    '\\\\(?:frac|d?frac|sqrt|sum|int|prod|cdot|times|begin\\{(?:equation|align))',
    '\\d\\s*[+*·^]\\s*\\d',
    '(?<!\\p{L})(?:wz[óo]r(?:u|em|y|ów|om|ami|ach)?|oblicz\\p{L}*|wylicz\\p{L}*|równa(?:ni\\p{L}*|\\s+się|ją\\s+się)|formuł\\p{L}*|pierwiast\\p{L}*|iloraz\\p{L}*)(?!\\p{L})',
    '(?<!\\p{L})(?:formula[es]?|calculat\\p{L}*|comput(?:e|es|ed|ing)|equations?|equals?|square\\s+root)(?!\\p{L})',
  ].join('|'),
  'iu',
);

/** Whether numeric exercises make sense for the text. When unsure it says yes, and the model decides. */
export function mentionsCalculation(text: string): boolean {
  return CALCULATION.test(text);
}
