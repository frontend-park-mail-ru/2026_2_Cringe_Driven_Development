// Права и коды мока Workspace по контракту; Identity здесь поддельный
import { expect, test } from 'bun:test';

import { SHARE_TOKEN } from '@cdd/schemas/validate';

import {
    activeRuntimeSessionResponse,
    notebookContentResponse,
    notebookListResponse,
    notebookResponse,
    sharingResponse,
} from '../src/go/responses.ts';
import { createMock, MockError } from './mock-handler.ts';

const USERS = [
    { id: 1, login: 'owner' },
    { id: 2, login: 'anna_k' },
    { id: 3, login: 'bob' },
];
let limited = false;
let searches = 0;

const setup = () => {
    const mock = createMock({
        async me(auth) {
            const user = USERS.find((u) => auth === `Bearer ${u.login}`);
            if (!user) throw new MockError(401, 'unauthorized');
            return user;
        },
        async find(_auth, login) {
            searches += 1;
            if (limited) throw new MockError(429, 'rate_limited');
            return USERS.find((u) => u.login.toLowerCase() === login.toLowerCase());
        },
    });
    const call = async (who: string, method: string, path: string, body?: unknown) => {
        const res = await mock(
            new Request(`http://127.0.0.1:8090/api/v1${path}`, {
                method,
                headers: who ? { Authorization: `Bearer ${who}` } : {},
                body: body === undefined ? undefined : JSON.stringify(body),
            }),
        );
        return { status: res.status, body: (await res.json()) as any };
    };
    const put = (readers: unknown, link: boolean, who = 'owner') =>
        call(who, 'PUT', '/notebooks/1/sharing', { readers, link });
    return { call, put };
};

test('private notebook is visible only to the first user', async () => {
    const { call } = setup();
    expect((await call('', 'GET', '/notebooks/1')).status).toBe(401);
    const list = await call('owner', 'GET', '/notebooks');
    expect(notebookListResponse(list.body).success && list.body.items.length).toBe(1);
    expect((await call('anna_k', 'GET', '/notebooks')).body.items).toEqual([]);
    for (const path of ['/notebooks/1', '/notebooks/1/content', '/notebooks/1/sharing'])
        expect(await call('anna_k', 'GET', path)).toMatchObject({
            status: 404,
            body: { code: 'not_found' },
        });
    const meta = await call('owner', 'GET', '/notebooks/1');
    expect(notebookResponse(meta.body).success).toBe(true);
    const content = await call('owner', 'GET', '/notebooks/1/content');
    expect(notebookContentResponse(content.body).success).toBe(true);
    const active = await call('owner', 'GET', '/runtime-sessions/active');
    expect(activeRuntimeSessionResponse(active.body).success).toBe(true);
    expect((await call('owner', 'GET', '/nothing')).status).toBe(404);
});

test('sharing replaces readers atomically and maps roles to access', async () => {
    const { call, put } = setup();
    await call('owner', 'GET', '/notebooks');
    const saved = await put(
        [
            { login: 'ANNA_K', role: 'viewer' },
            { login: 'anna_k', role: 'commenter' },
            { login: 'OWNER', role: 'viewer' },
        ],
        false,
    );
    expect(sharingResponse(saved.body).success).toBe(true);
    expect(saved.body).toEqual({
        readers: [{ id: 2, login: 'anna_k', role: 'commenter' }],
        link_token: null,
    });

    expect(await put([{ login: 'ghost', role: 'viewer' }], true)).toMatchObject({
        status: 400,
        body: { code: 'unknown_login' },
    });
    expect((await call('owner', 'GET', '/notebooks/1/sharing')).body).toEqual(saved.body);
    expect((await put([{ login: 'bob', role: 'owner' }], false)).body.code).toBe(
        'validation_error',
    );
    limited = true;
    expect(await put([{ login: 'bob', role: 'viewer' }], false)).toMatchObject({
        status: 429,
        body: { code: 'rate_limited' },
    });
    limited = false;
    expect((await put([], false, 'anna_k')).status).toBe(404);

    expect((await call('anna_k', 'GET', '/notebooks/1')).body.access).toEqual({
        is_owner: false,
        can_edit: false,
        can_manage_sharing: false,
        can_comment: true,
        can_clone: true,
    });
    await put([{ login: 'anna_k', role: 'viewer' }], false);
    expect((await call('anna_k', 'GET', '/notebooks/1')).body.access).toMatchObject({
        can_comment: false,
        can_clone: true,
    });
});

test('public link is independent of readers and dies when removed', async () => {
    const { call, put } = setup();
    await call('owner', 'GET', '/notebooks');
    const first = (await put([], true)).body.link_token as string;
    expect(first.length).toBeGreaterThanOrEqual(SHARE_TOKEN.min);
    expect(SHARE_TOKEN.pattern.test(first)).toBe(true);
    expect((await put([], true)).body.link_token).toBe(first);

    const meta = await call('bob', 'GET', `/shared/${first}`);
    expect(notebookResponse(meta.body).success).toBe(true);
    expect(Object.values(meta.body.access)).toEqual([false, false, false, false, false]);
    expect((await call('bob', 'GET', `/shared/${first}/content`)).status).toBe(200);
    expect((await call('bob', 'GET', '/notebooks/1')).status).toBe(404);
    expect((await call('owner', 'GET', '/notebooks/1/sharing')).body.readers).toEqual([]);
    expect((await call('owner', 'GET', `/shared/${first}`)).body.access.is_owner).toBe(true);
    expect((await call('', 'GET', `/shared/${first}`)).status).toBe(401);

    await put([], false);
    expect((await call('bob', 'GET', `/shared/${first}`)).status).toBe(404);
    const second = (await put([], true)).body.link_token;
    expect(second).not.toBe(first);
    expect((await call('bob', 'GET', `/shared/${first}/content`)).status).toBe(404);
});

test('known readers are not searched again', async () => {
    const { call, put } = setup();
    await call('owner', 'GET', '/notebooks/1');
    const readers = [{ login: 'anna_k', role: 'viewer' }];
    await put(readers, false);
    searches = 0;
    await put(readers, true);
    await put([...readers, { login: 'bob', role: 'commenter' }], true);
    expect(searches).toBe(1);
});

test('a malformed token is a validation error, an unknown one is not found', async () => {
    const { call } = setup();
    await call('owner', 'GET', '/notebooks/1');
    for (const part of ['', '/content']) {
        expect(await call('bob', 'GET', `/shared/short${part}`)).toMatchObject({
            status: 400,
            body: { code: 'validation_error' },
        });
        expect((await call('bob', 'GET', `/shared/${'z'.repeat(22)}${part}`)).status).toBe(404);
    }
});
