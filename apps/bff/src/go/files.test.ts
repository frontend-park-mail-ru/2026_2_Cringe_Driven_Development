import { upstream } from '../test/upstream.ts';
import { expect, test } from 'bun:test';

import { object, string, validator } from '@cdd/schemas/validate';
import { toApiError } from '../errors.ts';
import { session } from '../test/session.ts';
import { GoError } from './errors.ts';
import { filesCommand, filesError, filesFetch, filesJson } from './files.ts';

const ID = '3fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const GENERATION = '8fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const SOCKET = '4fe04fa8-51eb-4b60-8051-a172aa1d53e7';
const path = validator(object({ path: string() }));

const ready = () => Response.json({ workspace_generation: GENERATION, ready: true });
const commandResponse = (answer: () => Response) => {
    upstream.handle = (req) => (new URL(req.url).pathname.endsWith('/check') ? ready() : answer());
};

/** Ошибка, с которой отклонён вызов. */
const caught = (p: Promise<unknown>): Promise<unknown> =>
    p.then(
        () => undefined,
        (e: unknown) => e,
    );

test('код ошибки берётся из всех форм ответа Go и агента', () => {
    expect(filesError(410, { code: 'workspace_closed' })).toMatchObject({
        status: 410,
        code: 'workspace_closed',
    });
    expect(filesError(409, { error: { code: 'already_exists' } }).code).toBe('already_exists');
    expect(filesError(503, { detail: 'runtime_not_ready' }).code).toBe('runtime_not_ready');
    expect(filesError(413, undefined)).toMatchObject({ status: 413, code: undefined });
});

test('410 и 503 доходят до клиента с кодом', () => {
    expect(toApiError(filesError(410, { code: 'workspace_closed' }))).toMatchObject({
        status: 410,
        code: 'GONE',
        appCode: 'workspace_closed',
    });
    expect(toApiError(filesError(503, { code: 'runtime_not_ready' }))).toMatchObject({
        status: 502,
        appCode: 'runtime_not_ready',
    });
});

test('команда уходит в конверте протокола и возвращает result', async () => {
    let sent: unknown;
    let headers = new Headers();
    let url = '';
    const checked: string[] = [];
    upstream.handle = async (req) => {
        const requestPath = new URL(req.url).pathname;
        if (requestPath.endsWith('/check')) {
            checked.push(requestPath);
            expect(req.method).toBe('GET');
            expect(req.headers.get('Authorization')).toBe('Bearer access-token');
            return ready();
        }
        expect(checked).toEqual([`/api/v1/runtime-sessions/${ID}/workspace/check`]);
        sent = await req.json();
        headers = req.headers;
        url = new URL(req.url).pathname;
        return Response.json({ type: 'response', request_id: 'r', result: { path: 'data', x: 1 } });
    };
    const command = { type: 'list', path: 'data' };
    expect(await filesCommand(await session(), ID, SOCKET, command, path)).toEqual({
        path: 'data',
    });
    expect(url).toBe(`/api/v1/runtime-sessions/${ID}/workspace/command`);
    expect(sent).toEqual({
        protocol_version: 1,
        request_id: expect.any(String),
        session_id: ID,
        workspace_generation: GENERATION,
        type: 'list',
        path: 'data',
    });
    expect(headers.get('X-Workspace-Socket')).toBe(SOCKET);
    expect(headers.get('X-BFF-Key')).toBe('test-key');
    expect(headers.get('Authorization')).toBe('Bearer access-token');
});

test('ошибка внутри ответа 200 — отказ операции', async () => {
    commandResponse(() => Response.json({ type: 'response', error: { code: 'conflict' } }));
    const e = await caught(filesCommand(await session(), ID, SOCKET, { type: 'list' }, path));
    expect(toApiError(e)).toMatchObject({ status: 409, appCode: 'conflict' });
});

test('workspace_closed внутри ответа 200 — то же, что 410', async () => {
    commandResponse(() => Response.json({ type: 'response', error: { code: 'workspace_closed' } }));
    const e = await caught(filesCommand(await session(), ID, SOCKET, { type: 'list' }, path));
    expect(toApiError(e)).toMatchObject({ status: 410, appCode: 'workspace_closed' });
});

test('runtime_not_ready внутри ответа 200 — повторяемый сбой, как 503', async () => {
    commandResponse(() =>
        Response.json({ type: 'response', error: { code: 'runtime_not_ready' } }),
    );
    const e = await caught(filesCommand(await session(), ID, SOCKET, { type: 'list' }, path));
    expect(toApiError(e)).toMatchObject({ status: 502, appCode: 'runtime_not_ready' });
});

test('до готовности окружения команда в Go не отправляется', async () => {
    const methods: string[] = [];
    upstream.handle = (req) => {
        methods.push(req.method);
        return Response.json({ workspace_generation: GENERATION, ready: false });
    };
    const error = await caught(filesCommand(await session(), ID, SOCKET, { type: 'list' }, path));
    expect(toApiError(error)).toMatchObject({ status: 502, appCode: 'runtime_not_ready' });
    expect(methods).toEqual(['GET']);
});

test('result не по контракту — unexpected', async () => {
    commandResponse(() => Response.json({ type: 'response', result: { path: 1 } }));
    const e = await caught(filesCommand(await session(), ID, SOCKET, { type: 'list' }, path));
    expect(e).toBeInstanceOf(GoError);
    expect(e).toMatchObject({ kind: 'unexpected' });
});

test('таймаут вызова и неразбираемое тело — сбои Go, а не исключения наружу', async () => {
    upstream.handle = async () => {
        await Bun.sleep(300);
        return new Response();
    };
    const slow = filesFetch(await session(), ID, 'check', { method: 'GET' }, 50);
    expect(await caught(slow)).toMatchObject({ kind: 'timeout' });
    const text = filesJson(new Response('file message too large', { status: 413 }), path);
    expect(await caught(text)).toMatchObject({ kind: 'http', status: 413, code: undefined });
});
