import { ORIGIN, upstream } from '../test/upstream.ts';
import { afterAll, beforeEach, expect, test } from 'bun:test';

import { createApp } from '../app.ts';
import { cookie } from '../test/session.ts';

const ID = '3fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const TRANSFER = '4fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const SOCKET = '5fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const OPERATION = '6fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const MIB = 1024 * 1024;

const transfer = {
    transfer_id: TRANSFER,
    direction: 'upload',
    path: 'a.bin',
    size_bytes: 3221225472,
    sha256: null,
    version: null,
    offset: 2148532224,
    state: 'active',
    updated: 1795000000.5,
    workspace_generation: ID,
    chunk_bytes: MIB,
    credit_bytes: 4 * MIB,
};

const entry = {
    name: 'a #1%.bin',
    path: 'a #1%.bin',
    type: 'file',
    size_bytes: 3221225472,
    modified_at: '2026-11-18T00:00:00+00:00',
    version: 'v',
    actions: ['download', 'rename', 'delete'],
};

const quota = {
    capacity_bytes: 5368709120,
    used_bytes: 3288334336,
    available_bytes: 2080374784,
    source: 'filesystem',
};

const bff = Bun.serve({
    port: 0,
    ...createApp({ template: '', publicFiles: new Map() }),
});
const auth = await cookie();
let calls: { method: string; url: URL; headers: Headers; body: Uint8Array }[] = [];
let answer: () => Response | Promise<Response>;

upstream.handle = () => new Response();
beforeEach(() => {
    calls = [];
    answer = () => Response.json({});
    upstream.handle = async (req) => {
        if (new URL(req.url).pathname.endsWith('/workspace/check')) {
            return Response.json({ workspace_generation: ID, ready: true });
        }
        calls.push({
            method: req.method,
            url: new URL(req.url),
            headers: req.headers,
            body: await req.bytes(),
        });
        return answer();
    };
});
afterAll(() => bff.stop(true));

const post = (path: string, body: string | FormData, headers: Record<string, string> = {}) =>
    fetch(new URL(`/api/runtime/files/${path}`, bff.url), {
        method: 'POST',
        body,
        headers: { Cookie: auth, Origin: ORIGIN, 'X-CSRF': '1', ...headers },
    });
const json = (path: string, body: object) =>
    post(path, JSON.stringify(body), { 'Content-Type': 'application/json' });
const form = (over: Record<string, string | Blob> = {}): FormData => {
    const data = new FormData();
    const fields = {
        sessionId: ID,
        transferId: TRANSFER,
        offset: '2147483648',
        chunk: new Blob([new Uint8Array(MIB).fill(7)]),
        ...over,
    };
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
};
const sent = (i = 0): Record<string, unknown> =>
    JSON.parse(new TextDecoder().decode(calls[i]!.body)) as Record<string, unknown>;
const ok = (result: unknown) => () => Response.json({ type: 'response', result });

test('часть уходит в Go теми же байтами и смещением за 2 ГиБ', async () => {
    answer = () => Response.json(transfer);
    const res = await post('chunk', form());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ offset: 2148532224, size_bytes: 3221225472 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.pathname).toEndWith(`/${ID}/workspace/transfers/${TRANSFER}/chunks`);
    expect(calls[0]!.url.searchParams.get('offset')).toBe('2147483648');
    expect(calls[0]!.body).toEqual(new Uint8Array(MIB).fill(7));
});

test.each([
    ['часть больше 1 МиБ', { chunk: new Blob([new Uint8Array(MIB + 1)]) }],
    ['пустая часть', { chunk: new Blob([]) }],
    ['смещение на границе 3 ГиБ', { offset: '3221225472' }],
    ['смещение не целым', { offset: '1e3' }],
    ['отрицательное смещение', { offset: '-1' }],
    ['чужой формат сессии', { sessionId: '../x' }],
    ['чужой формат передачи', { transferId: 'x' }],
])('400 до Go: %s', async (_, over) => {
    expect((await post('chunk', form(over))).status).toBe(400);
    expect(calls).toHaveLength(0);
});

test('без CSRF и без сессии запрос до Go не доходит', async () => {
    expect((await post('chunk', form(), { 'X-CSRF': '0' })).status).toBe(403);
    expect((await post('chunk', form(), { Cookie: '' })).status).toBe(401);
    expect((await json('list', { sessionId: '1', socketId: SOCKET, path: '' })).status).toBe(400);
    expect(calls).toHaveLength(0);
});

test('список: страница 500, размер больше 2 ГиБ и имя без потерь', async () => {
    answer = ok({
        path: '',
        items: [entry],
        next_cursor: null,
        revision: 'r',
        workspace_generation: ID,
        seq: 7,
        quota,
    });
    const res = await json('list', { sessionId: ID, socketId: SOCKET, path: '' });
    expect(await res.json()).toEqual({
        path: '',
        items: [{ ...entry }],
        next_cursor: null,
        seq: 7,
        quota,
    });
    expect(sent()).toMatchObject({ type: 'list', path: '', limit: 500, session_id: ID });
    expect(sent()).not.toHaveProperty('cursor');
    expect(calls[0]!.headers.get('X-Workspace-Socket')).toBe(SOCKET);
});

test('список принимает записи с отсутствующим и null size_bytes', async () => {
    const { size_bytes: _size, ...withoutSize } = entry;
    const folder = {
        ...withoutSize,
        name: 'data',
        path: 'data',
        type: 'directory',
        actions: ['list'],
    };
    const symlink = {
        ...withoutSize,
        name: 'link',
        path: 'link',
        type: 'symlink',
        size_bytes: null,
    };
    answer = ok({ path: '', items: [folder, symlink], next_cursor: null, seq: 7, quota });
    const res = await json('list', { sessionId: ID, socketId: SOCKET, path: '' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ items: [folder, symlink] });
});

test('подписка и отписка', async () => {
    answer = ok({
        snapshots: [{ path: '', revision: 'r', workspace_generation: ID }],
        seq: 3,
        events: [],
        synchronization: 'live',
    });
    const body = { sessionId: ID, socketId: SOCKET, paths: ['', 'data'] };
    expect(await (await json('subscribe', body)).json()).toEqual({ seq: 3, events: [] });
    answer = ok({});
    expect((await json('unsubscribe', body)).status).toBe(204);
    expect(calls.map((_, i) => sent(i).type)).toEqual(['subscribe', 'unsubscribe']);
    const many = { ...body, paths: Array.from({ length: 65 }, (_, i) => `d${i}`) };
    expect((await json('subscribe', many)).status).toBe(400);
});

test('загрузка, скачивание, состояние и отмена передачи', async () => {
    answer = ok(transfer);
    const op = { sessionId: ID, socketId: SOCKET, operationId: OPERATION, path: 'a.bin' };
    const on = { sessionId: ID, socketId: SOCKET, transferId: TRANSFER };
    const routes: [string, object][] = [
        ['upload-begin', { ...op, size: 3221225472 }],
        ['download-begin', op],
        ['upload-commit', on],
        ['transfer', on],
        ['cancel', on],
    ];
    for (const [path, body] of routes) {
        const res = await json(path, body);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
            transfer_id: TRANSFER,
            direction: 'upload',
            path: 'a.bin',
            size_bytes: 3221225472,
            offset: 2148532224,
            state: 'active',
        });
    }
    expect(sent(0)).toMatchObject({
        type: 'upload_begin',
        operation_id: OPERATION,
        size_bytes: 3221225472,
    });
    expect(calls.map((_, i) => sent(i).type)).toEqual([
        'upload_begin',
        'download_begin',
        'upload_commit',
        'transfer_status',
        'transfer_cancel',
    ]);
    expect((await json('upload-begin', { ...op, size: 3221225473 })).status).toBe(400);
    expect(calls).toHaveLength(5);
});

test('удаление: версия и recursive уходят в Go, ответ без тела', async () => {
    answer = ok({ operation_id: OPERATION });
    const body = {
        sessionId: ID,
        socketId: SOCKET,
        operationId: OPERATION,
        path: 'data',
        version: 'v',
        recursive: true,
    };
    expect((await json('delete', body)).status).toBe(204);
    expect(sent()).toMatchObject({ type: 'delete', path: 'data', version: 'v', recursive: true });
});

test('события: ожидание дольше умолчания Bun не обрывает соединение', async () => {
    answer = async () => {
        await Bun.sleep(11_000);
        return Response.json({
            events: [
                { protocol_version: 1, type: 'created', seq: 8, directory: '', path: 'a', entry },
                { protocol_version: 1, type: 'transfer_updated', seq: 9, transfer },
            ],
            seq: 9,
        });
    };
    const res = await json('events', { sessionId: ID, socketId: SOCKET, after: 7 });
    expect(res.status).toBe(200);
    const page = (await res.json()) as { seq: number; events: { type: string }[] };
    expect(page.seq).toBe(9);
    expect(page.events.map((e) => e.type)).toEqual(['created', 'transfer_updated']);
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.url.searchParams.get('after')).toBe('7');
}, 20_000);

test('отказы Go: код доходит, закрытие подписчика терпит завершённое окружение', async () => {
    answer = () => Response.json({ code: 'runtime_not_ready' }, { status: 503 });
    const res = await json('list', { sessionId: ID, socketId: SOCKET, path: '' });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: { appCode: 'runtime_not_ready' } });
    answer = () => Response.json({ code: 'workspace_closed' }, { status: 410 });
    expect((await json('close', { sessionId: ID, socketId: SOCKET })).status).toBe(204);
    answer = () => new Response(null, { status: 204 });
    expect((await json('close', { sessionId: ID, socketId: SOCKET })).status).toBe(204);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE' });
});
