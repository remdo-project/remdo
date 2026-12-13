import { Buffer } from 'node:buffer';
import { request as httpRequest } from 'node:http';

export const DJANGO_REQUEST_TIMEOUT_MS = 10_000;
// An in-flight save, the final save, and cleanup.
export const COLLABORATION_SHUTDOWN_DEADLINE_MS = 2 * DJANGO_REQUEST_TIMEOUT_MS + 5000;

// Node fetch ignores a caller-supplied Host. The internal loopback connection
// must preserve Django's canonical public host without widening ALLOWED_HOSTS.
export function requestDjango(url: URL, options: {
  method?: string;
  headers: Record<string, string>;
  body?: Buffer;
  signal: AbortSignal;
}): Promise<{ ok: boolean; status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    // Node's default agent and Uvicorn both drop idle keep-alive connections
    // after five seconds, so a pooled socket can be reset just as a request reuses it.
    const request = httpRequest(url, { ...options, agent: false }, (response) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(Buffer.from(chunk));
        resolve({ ok: response.statusCode! >= 200 && response.statusCode! < 300, status: response.statusCode!, body: Buffer.concat(chunks) });
      })().catch(reject);
    });
    request.once('error', reject);
    request.on('socket', (socket) => {
      // Django may answer and close before reading the whole body; Node then
      // reports the unfinished upload on the detached socket, which would
      // otherwise crash the process after the response has settled.
      socket.on('error', () => {});
    });
    request.end(options.body);
  });
}
