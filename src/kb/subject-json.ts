import { copyKnownFields } from '../domain/decoding/decoder';
import { decodeSubject, subject as subjectDecoder } from '../domain/knowledge/decode-subject';
import type { Subject } from '../domain/knowledge/subject';

/** Copies only the published fields, so anything else attached to the objects stays on the device. */
export function serializeSubject(subject: Subject): string {
  return `${JSON.stringify(copyKnownFields(subjectDecoder, subject), null, 2)}\n`;
}

export function parseSubject(json: string): Subject {
  return decodeSubject(JSON.parse(json));
}
