export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** Local models add their thoughts, a Markdown fence, a greeting or a comma before a bracket. */
export function readObject(text: string): unknown {
  const answer = text.slice(text.lastIndexOf('</think>') + 1);
  const json = answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1);
  return parseJson(json) ?? parseJson(withoutTrailingCommas(json));
}

function withoutTrailingCommas(json: string): string {
  return json.replace(
    /("(?:[^"\\]|\\[\s\S])*")|,(?=\s*[}\]])/g,
    (_, text: string | undefined) => text ?? '',
  );
}

/** Follows a path into untrusted JSON. Undefined when any step is missing. */
export function at(value: unknown, ...path: readonly (string | number)[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Readonly<Record<string | number, unknown>>)[key];
  }
  return current;
}
