// Права и коды мока Workspace по контракту; Identity здесь поддельный
import { expect, test } from 'bun:test';

import { SHARE_TOKEN } from '@cdd/schemas/validate';

import {
    activeRuntimeSessionResponse,
    notebookContentResponse,
    notebookListResponse,
    createdLinkResponse,
    notebookResponse,
    publicLinkResponse,
    readersResponse,
} from '../src/go/responses.ts';
import { createMock, MockError, type MockUser } from './mock-handler.ts';

const USERS = [
    { id: 1, login: 'owner' },
    { id: 2, login: 'anna_k' },
    { id: 3, login: 'bob' },
];
/** Токен принадлежит аккаунту и не меняется вместе с логином */
const TOKENS: Record<number, string> = { 1: 'owner', 2: 'anna_k', 3: 'bob' };
let limited = false;

const setup = () => {
    const mock = createMock({
        async me(auth) {
            const user = USERS.find((u) => auth === `Bearer ${TOKENS[u.id]}`);
            if (!user) throw new MockError(401, 'unauthorized');
            return user;
        },
        async find(_auth, login) {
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
        const text = await res.text();
        return { status: res.status, body: (text ? JSON.parse(text) : undefined) as any };
    };
    const patch = (login: string, role: unknown, who = 'owner') =>
        call(who, 'PATCH', '/notebooks/1/sharing', { login, role });
    const link = (method: 'GET' | 'PUT' | 'DELETE', who = 'owner') =>
        call(who, method, '/notebooks/1/public-link');
    const readers = async () => (await call('owner', 'GET', '/notebooks/1/sharing')).body;
    return { call, patch, link, readers };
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

test('a patch changes only the named reader and maps roles to access', async () => {
    const { call, patch, readers } = setup();
    await call('owner', 'GET', '/notebooks');
    await patch('bob', 'viewer');
    expect(await patch('ANNA_K', 'commenter')).toEqual({ status: 204, body: undefined });
    const saved = { body: await readers() };
    expect(readersResponse(saved.body).success).toBe(true);
    expect(saved.body).toEqual({
        readers: [
            { login: 'bob', role: 'viewer' },
            { login: 'anna_k', role: 'commenter' },
        ],
    });
    expect((await patch('OWNER', 'viewer')).status).toBe(204);

    for (const role of ['viewer', null])
        expect(await patch('ghost', role)).toMatchObject({
            status: 400,
            body: { code: 'unknown_login' },
        });
    expect((await patch('bob', 'owner')).body.code).toBe('validation_error');
    expect(await readers()).toEqual(saved.body);
    expect((await patch('bob', null, 'anna_k')).status).toBe(404);

    expect((await call('anna_k', 'GET', '/notebooks/1')).body.access).toEqual({
        is_owner: false,
        can_edit: false,
        can_manage_sharing: false,
        can_comment: true,
        can_clone: true,
    });
    await patch('anna_k', 'viewer');
    expect((await call('anna_k', 'GET', '/notebooks/1')).body.access).toMatchObject({
        can_comment: false,
        can_clone: true,
    });
    await patch('Anna_K', null);
    expect(await readers()).toEqual({ readers: [{ login: 'bob', role: 'viewer' }] });
    // повторный отзыв ничего не ломает
    expect((await patch('anna_k', null)).status).toBe(204);
    expect((await call('anna_k', 'GET', '/notebooks/1')).status).toBe(404);
});

test('identity limit leaves readers unchanged', async () => {
    const { call, patch, readers } = setup();
    await call('owner', 'GET', '/notebooks');
    limited = true;
    expect(await patch('bob', 'viewer')).toMatchObject({
        status: 429,
        body: { code: 'rate_limited' },
    });
    limited = false;
    expect(await readers()).toEqual({ readers: [] });
});

test('public link is independent of readers and dies when removed', async () => {
    const { call, patch, link, readers } = setup();
    await call('owner', 'GET', '/notebooks');
    expect((await link('GET')).body).toEqual({ link_token: null });
    await patch('bob', 'viewer');
    expect((await link('GET')).body).toEqual({ link_token: null });

    const created = await link('PUT');
    expect(createdLinkResponse(created.body).success).toBe(true);
    const first = created.body.link_token as string;
    expect(first.length).toBeGreaterThanOrEqual(SHARE_TOKEN.min);
    expect(SHARE_TOKEN.pattern.test(first)).toBe(true);
    expect((await link('PUT')).body.link_token).toBe(first);
    for (const role of ['commenter', null]) {
        await patch('bob', role);
        expect(publicLinkResponse((await link('GET')).body).success).toBe(true);
        expect((await link('GET')).body.link_token).toBe(first);
    }

    const meta = await call('bob', 'GET', `/shared/${first}`);
    expect(notebookResponse(meta.body).success).toBe(true);
    expect(Object.values(meta.body.access)).toEqual([false, false, false, false, false]);
    expect((await call('bob', 'GET', `/shared/${first}/content`)).status).toBe(200);
    expect((await call('bob', 'GET', '/notebooks/1')).status).toBe(404);
    expect(await readers()).toEqual({ readers: [] });
    expect((await call('owner', 'GET', `/shared/${first}`)).body.access.is_owner).toBe(true);
    expect((await call('', 'GET', `/shared/${first}`)).status).toBe(401);
    for (const method of ['GET', 'PUT', 'DELETE'] as const)
        expect((await link(method, 'bob')).status).toBe(404);

    expect((await link('DELETE')).status).toBe(204);
    expect((await link('DELETE')).status).toBe(204);
    expect((await call('bob', 'GET', `/shared/${first}`)).status).toBe(404);
    const second = (await link('PUT')).body.link_token;
    expect(second).not.toBe(first);
    expect((await call('bob', 'GET', `/shared/${first}/content`)).status).toBe(404);
});

test('a second tab does not bring revoked access back', async () => {
    const { call, patch, link, readers } = setup();
    await call('owner', 'GET', '/notebooks');
    await patch('anna_k', 'commenter');
    // первая вкладка отзывает, вторая со старым списком создаёт ссылку и зовёт другого
    await patch('anna_k', null);
    const token = (await link('PUT')).body.link_token as string;
    await patch('bob', 'viewer');
    expect((await readers()).readers.map((r: { login: string }) => r.login)).toEqual(['bob']);
    expect((await call('anna_k', 'GET', `/shared/${token}`)).body.access.can_comment).toBe(false);
});

test('simultaneous changes are all kept', async () => {
    const { call, patch, link, readers } = setup();
    await call('owner', 'GET', '/notebooks');
    await patch('anna_k', 'commenter');
    await Promise.all([link('PUT'), patch('bob', 'viewer'), patch('anna_k', null)]);
    expect((await readers()).readers.map((r: { login: string }) => r.login)).toEqual(['bob']);
    expect((await link('GET')).body.link_token).not.toBeNull();
});

test('a login goes to whoever holds it now', async () => {
    const { call, patch } = setup();
    await call('owner', 'GET', '/notebooks/1');
    await patch('bob', 'viewer');
    await patch('bob', null);
    // прежний владелец логина переименовался, логин занял другой аккаунт
    const [, anna, bob] = USERS as [MockUser, MockUser, MockUser];
    bob.login = 'robert';
    anna.login = 'bob';
    await patch('bob', 'viewer');
    const asAnna = await call('anna_k', 'GET', '/notebooks/1');
    const asBob = await call('bob', 'GET', '/notebooks/1');
    anna.login = 'anna_k';
    bob.login = 'bob';
    expect([asAnna.status, asBob.status]).toEqual([200, 404]);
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
