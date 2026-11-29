import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import type { App } from './app.ts';

/** Лимит тела совпадает с прежним значением Bun.serve по умолчанию. */
const MAX_BODY_BYTES = 128 * 1024 * 1024;

async function respond(app: App, origin: string, incoming: IncomingMessage, out: ServerResponse) {
    const abort = new AbortController();
    out.once('close', () => {
        if (!out.writableFinished) abort.abort();
    });
    out.setTimeout(10_000, () => out.destroy());

    const headers = new Headers();
    for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
        headers.append(incoming.rawHeaders[i]!, incoming.rawHeaders[i + 1]!);
    }
    let tooLarge = Number(headers.get('Content-Length')) > MAX_BODY_BYTES;
    const payloadTooLarge = () =>
        new Response('Payload Too Large', {
            status: 413,
            headers: { 'Content-Type': 'text/plain' },
        });
    let response: Response;
    if (tooLarge) {
        response = payloadTooLarge();
    } else {
        const url = new URL(origin);
        const target = incoming.url ?? '/';
        const query = target.indexOf('?');
        url.pathname = query === -1 ? target : target.slice(0, query);
        url.search = query === -1 ? '' : target.slice(query);
        const method = incoming.method ?? 'GET';
        let bytes = 0;
        const body =
            method === 'POST' && (headers.has('Content-Length') || headers.has('Transfer-Encoding'))
                ? (Readable.toWeb(incoming) as ReadableStream<Uint8Array>).pipeThrough(
                      new TransformStream<Uint8Array, Uint8Array>({
                          transform(chunk, controller) {
                              bytes += chunk.byteLength;
                              if (bytes > MAX_BODY_BYTES) {
                                  tooLarge = true;
                                  controller.error(new Error('Payload Too Large'));
                              } else controller.enqueue(chunk);
                          },
                      }),
                  )
                : undefined;
        const req = new Request(url.href, {
            method,
            headers,
            body,
            signal: abort.signal,
            duplex: 'half',
        });
        response = await app(req, { timeout: (_req, seconds) => out.setTimeout(seconds * 1000) });
        if (tooLarge) {
            await response.body?.cancel();
            response = payloadTooLarge();
        }
    }

    out.statusCode = response.status;
    for (const [key, value] of response.headers) {
        if (key !== 'set-cookie') out.setHeader(key, value);
    }
    const cookies = response.headers.getSetCookie();
    if (cookies.length) out.setHeader('Set-Cookie', cookies);
    if (incoming.method === 'HEAD' || !response.body) {
        out.end();
        await response.body?.cancel();
        return;
    }
    // ServerResponse сохраняет Content-Length и учитывает скорость получателя потока.
    await pipeline(Readable.fromWeb(response.body), out, { signal: abort.signal });
}

/**
 * HTTP-вход BFF с потоковой отдачей ответа фиксированной длины.
 * @param app обработчик приложения
 * @param origin origin для построения URL запроса
 */
export function createHttpServer(app: App, origin: string) {
    return createServer((req, res) => {
        void respond(app, origin, req, res).catch((cause: unknown) => {
            if (res.destroyed) return;
            console.error(cause instanceof Error ? cause.message : 'HTTP request failed');
            if (res.headersSent) res.destroy();
            else {
                for (const name of res.getHeaderNames()) res.removeHeader(name);
                res.writeHead(500, { 'Content-Type': 'text/plain' }).end('Internal Server Error');
            }
        });
    });
}
