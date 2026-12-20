import { createServer, type IncomingHttpHeaders, type IncomingMessage, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

export interface ReceivedRequest {
  readonly method: string;
  /** Path and query. */
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

export interface MockAnswer {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Goes silent, with the connection open, before the headers or halfway through the body. */
  readonly stall?: 'before-headers' | 'inside-body';
}

export interface MockAiServer {
  /** Without a slash at the end. */
  readonly url: string;
  readonly requests: readonly ReceivedRequest[];
  close(): Promise<void>;
}

/** A real HTTP server on a free port of this computer. It answers every request with `answer`. */
export async function mockAiServer(
  answer: MockAnswer | ((request: ReceivedRequest) => MockAnswer),
): Promise<MockAiServer> {
  const requests: ReceivedRequest[] = [];
  const server = createServer(async (incoming, response) => {
    const request = await receive(incoming);
    requests.push(request);
    const {
      status = 200,
      headers = {},
      body = '',
      stall,
    } = typeof answer === 'function' ? answer(request) : answer;
    if (stall === 'before-headers') return;
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    if (stall === 'inside-body') response.write(body.slice(0, body.length / 2));
    else response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Stands in for the global `fetch`: the same request goes to `server`, whatever host it names. */
export function divertTo(server: MockAiServer) {
  return (url: string, { method = 'GET', headers, body }: RequestInit): Promise<Response> =>
    new Promise((resolve, reject) => {
      const { pathname, search } = new URL(url);
      const sent = Object.fromEntries(new Headers(headers));
      request(server.url + pathname + search, { method, headers: sent }, async (incoming) => {
        resolve(new Response(await text(incoming), { status: incoming.statusCode ?? 500 }));
      })
        .on('error', reject)
        .end(body);
    });
}

async function receive(incoming: IncomingMessage): Promise<ReceivedRequest> {
  const { method = '', url = '', headers } = incoming;
  return { method, url, headers, body: await text(incoming) };
}
