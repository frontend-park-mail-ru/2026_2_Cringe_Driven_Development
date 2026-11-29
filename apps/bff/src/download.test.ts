import { upstream } from './test/upstream.ts';
import { afterAll, expect, test } from 'bun:test';
import { connect } from 'node:net';

import { createApp } from './app.ts';
import { DOWNLOAD_PATH, downloadFile } from './download.ts';
import { cookie } from './test/session.ts';

const ID = '3fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const TRANSFER = '4fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const PATH = `/api/runtime-sessions/${ID}/files/downloads/${TRANSFER}`;
const MIB = 1024 * 1024;
const DISPOSITION = `attachment; filename="_ #1.csv"; filename*=UTF-8''%D0%94%20%231%25.csv`;

const bff = Bun.serve({ port: 0, ...createApp({ template: '', publicFiles: new Map() }) });
const auth = await cookie();
afterAll(() => bff.stop(true));

const get = (headers: Record<string, string> = {}, init: RequestInit = {}) =>
    fetch(new URL(PATH, bff.url), { ...init, headers: { Cookie: auth, ...headers } });

test('диапазон за 2 ГиБ и заголовки проходят в обе стороны', async () => {
    let seen = new Headers();
    let path = '';
    upstream.handle = (req) => {
        seen = req.headers;
        path = new URL(req.url).pathname;
        return new Response('part', {
            status: 206,
            headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': DISPOSITION,
                'Content-Range': 'bytes 2147483648-2147483651/3221225472',
                'Accept-Ranges': 'bytes',
                ETag: '"v1"',
                'X-Content-Type-Options': 'nosniff',
                'X-Internal': 'secret',
            },
        });
    };
    const res = await get({ Range: 'bytes=2147483648-', 'If-Range': '"v1"' });
    expect(path).toEndWith(`/${ID}/workspace/transfers/${TRANSFER}/download`);
    expect(seen.get('Range')).toBe('bytes=2147483648-');
    expect(seen.get('If-Range')).toBe('"v1"');
    expect(seen.get('Cookie')).toBeNull();
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 2147483648-2147483651/3221225472');
    expect(res.headers.get('Content-Disposition')).toBe(DISPOSITION);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('ETag')).toBe('"v1"');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(res.headers.get('X-Internal')).toBeNull();
    expect(await res.text()).toBe('part');
});

test('обработчик переносит длину полного и частичного потоков из Go', async () => {
    const server = { timeout() {} };
    for (const { status, body, range } of [
        { status: 200, body: 'whole file' },
        { status: 206, body: 'part', range: 'bytes 2147483648-2147483651/3221225472' },
    ]) {
        upstream.handle = () =>
            new Response(body, {
                status,
                headers: {
                    'Content-Length': String(body.length),
                    ...(range ? { 'Content-Range': range } : {}),
                },
            });
        const req = Object.assign(
            new Request(new URL(PATH, bff.url).href, { headers: { Cookie: auth } }),
            { params: { id: ID, transferId: TRANSFER } },
        ) as Bun.BunRequest<typeof DOWNLOAD_PATH>;
        const res = await downloadFile(req, server);
        expect(res.status).toBe(status);
        expect(res.headers.get('Content-Length')).toBe(String(body.length));
        expect(res.headers.get('Content-Range')).toBe(range ?? null);
        expect(await res.text()).toBe(body);
    }
});

test('отказы: 416 с размером, код ошибки файла и закрытое окружение', async () => {
    upstream.handle = () =>
        new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */10' } });
    const range = await get({ Range: 'bytes=99-' });
    expect(range.status).toBe(416);
    expect(range.headers.get('Content-Range')).toBe('bytes */10');
    upstream.handle = () => Response.json({ error: { code: 'file_changed' } }, { status: 409 });
    const changed = await get();
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: { appCode: 'file_changed' } });
    upstream.handle = () => Response.json({ code: 'workspace_closed' }, { status: 410 });
    expect((await get()).status).toBe(410);
});

test('чужой сайт, нет сессии, неверный ID и HEAD до Go не доходят', async () => {
    let calls = 0;
    upstream.handle = () => {
        calls++;
        return new Response('x');
    };
    expect((await get({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
    expect((await get({ 'Sec-Fetch-Site': 'same-site' })).status).toBe(403);
    expect((await get({ Cookie: '' })).status).toBe(401);
    expect((await get({}, { method: 'HEAD' })).status).toBe(404);
    const bad = new URL(PATH.replace(TRANSFER, 'x'), bff.url);
    expect((await fetch(bad, { headers: { Cookie: auth } })).status).toBe(404);
    expect(calls).toBe(0);
    expect((await get({ 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200);
    expect((await get({ 'Sec-Fetch-Site': 'none' })).status).toBe(200);
    expect((await get()).status).toBe(200);
});

test('обрыв источника — ошибка чтения, а не короткий файл', async () => {
    upstream.handle = () => {
        let n = 0;
        return new Response(
            new ReadableStream({
                async pull(c) {
                    if (n++ === 2) throw new Error('обрыв');
                    c.enqueue(new Uint8Array(1000));
                    await Bun.sleep(20);
                },
            }),
        );
    };
    const failed = await get()
        .then((res) => res.arrayBuffer())
        .then(
            () => false,
            () => true,
        );
    expect(failed).toBe(true);
});

test('отмена браузером доходит до Go', async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    upstream.handle = (req) => {
        req.signal.addEventListener('abort', () => resolve());
        return new Response(
            new ReadableStream({
                async pull(c) {
                    c.enqueue(new Uint8Array(1000));
                    await Bun.sleep(20);
                },
            }),
        );
    };
    const abort = new AbortController();
    const res = await get({}, { signal: abort.signal });
    await res.body!.getReader().read();
    abort.abort();
    await promise;
});

test('стоящий получатель не заставляет читать весь файл', async () => {
    let produced = 0;
    upstream.handle = () =>
        new Response(
            new ReadableStream(
                {
                    pull(c) {
                        if (produced === 256) return c.close();
                        produced++;
                        c.enqueue(new Uint8Array(MIB));
                    },
                },
                { highWaterMark: 0 },
            ),
        );
    const socket = connect(bff.port!, '127.0.0.1');
    socket.pause();
    socket.write(`GET ${PATH} HTTP/1.1\r\nHost: x\r\nCookie: ${auth}\r\n\r\n`);
    await Bun.sleep(1500);
    expect(produced).toBeGreaterThan(0);
    expect(produced).toBeLessThan(64);
    socket.destroy();
});
