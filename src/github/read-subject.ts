import { at } from '../domain/decoding/json';
import { type KbFile, subjectFolder } from '../domain/kb-contrib/kb-file';
import type { GithubApi } from './api';
import { failed, GithubStop } from './failure';
import { shaIn } from './reply-fields';

export const UPSTREAM = { owner: 'olortano', repository: 'olortano/mindmap-kb', branch: 'main' };

export interface PublishedSubject {
  readonly commit: string;
  readonly tree: string;
  /** Empty when mindmap-kb has no such subject. */
  readonly blobs: readonly PublishedBlob[];
}

interface PublishedBlob {
  readonly path: string;
  readonly sha: string;
}

const FILES_AT_ONCE = 6;

export async function findPublishedSubject(
  { get }: GithubApi,
  subjectId: string,
): Promise<PublishedSubject> {
  const git = `/repos/${UPSTREAM.repository}/git`;
  const commit = shaIn(await get(`${git}/ref/heads/${UPSTREAM.branch}`), 'object', 'sha');
  const tree = shaIn(await get(`${git}/commits/${commit}`), 'tree', 'sha');
  const listing = await get(`${git}/trees/${tree}?recursive=1`);
  const entries = at(listing, 'tree');
  if (!Array.isArray(entries) || at(listing, 'truncated') !== false) {
    throw new GithubStop(failed('bad-response'));
  }

  const folder = subjectFolder(subjectId);
  const blobs = entries.flatMap((entry: unknown) => {
    const path = at(entry, 'path');
    const isFile = typeof path === 'string' && at(entry, 'type') === 'blob';
    return isFile && path.startsWith(folder) ? [{ path, sha: shaIn(entry, 'sha') }] : [];
  });
  return { commit, tree, blobs };
}

export async function readFiles(
  { get }: GithubApi,
  blobs: readonly PublishedBlob[],
): Promise<readonly KbFile[]> {
  const files: KbFile[] = [];
  for (let start = 0; start < blobs.length; start += FILES_AT_ONCE) {
    const group = blobs.slice(start, start + FILES_AT_ONCE);
    const read = group.map(async ({ path, sha }) => ({
      path,
      text: textOf(await get(`/repos/${UPSTREAM.repository}/git/blobs/${sha}`)),
    }));
    files.push(...(await Promise.all(read)));
  }
  return files;
}

function textOf(blob: unknown): string {
  const content = at(blob, 'content');
  try {
    if (typeof content === 'string' && at(blob, 'encoding') === 'base64') {
      const bytes = Uint8Array.from(atob(content), (char) => char.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    }
  } catch {
    // Not base64, or not text. The bytes stay out of the failure.
  }
  throw new GithubStop(failed('bad-response'));
}
