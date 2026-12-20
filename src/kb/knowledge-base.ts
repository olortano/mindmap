export interface Concept {
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

export interface KnowledgeBase {
  readonly formatVersion: 1;
  readonly concepts: readonly Concept[];
}

/** Copies only the published fields, so anything else attached to the objects stays on the device. */
export function serializeKnowledgeBase(knowledgeBase: KnowledgeBase): string {
  const concepts = knowledgeBase.concepts.map(({ id, title, body }) => ({ id, title, body }));
  return `${JSON.stringify({ formatVersion: 1, concepts }, null, 2)}\n`;
}

export function parseKnowledgeBase(json: string): KnowledgeBase {
  const data: unknown = JSON.parse(json);
  if (!isRecord(data) || data.formatVersion !== 1 || !Array.isArray(data.concepts)) {
    throw new Error('Not a knowledge base file: expected formatVersion 1 and a concepts array');
  }
  return { formatVersion: 1, concepts: data.concepts.map(parseConcept) };
}

function parseConcept(value: unknown, index: number): Concept {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.body !== 'string'
  ) {
    throw new Error(`Concept ${index} needs text values for id, title and body`);
  }
  return { id: value.id, title: value.title, body: value.body };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
