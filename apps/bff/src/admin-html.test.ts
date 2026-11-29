// HTML админки OnlineConf (frontend#316): роль проверяется до выдачи HTML. Go — локальная заглушка.
import { afterAll, beforeAll, expect, test } from 'bun:test';

/** Ответ OnlineConf `GET /admin/access` по access-токену сессии */
const ACCESS: Record<string, () => Response> = {
    admin: () => new Response(null, { status: 204 }),
    user: () => Response.json({ code: 'forbidden', message: 'role required' }, { status: 403 }),
    s2s: () => Response.json({ code: 's2s_forbidden', message: 'key' }, { status: 403 }),
    down: () => Response.json({ code: 'unavailable', message: 'down' }, { status: 503 }),
    expired: () => Response.json({ code: 'unauthorized', message: 'session' }, { status: 401 }),
    // `users/me` отвечает, а проверка роли получает 401 и refresh не удаётся
    lost: () => Response.json({ code: 'unauthorized', message: 'session' }, { status: 401 }),
};
const accessCalls: string[] = [];
let runtimeCalls = 0;
let runtimeDown = false;
/** Записи настроек доступа, дошедшие до Workspace */
const writes: string[] = [];

const META = {
    id: 1,
    name: 'n',
    cells: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    access: {
        is_owner: false,
        can_edit: false,
        can_manage_sharing: false,
        can_comment: false,
        can_clone: false,
    },
    comments_count: 0,
    cell_comments_count: {},
};
const CONTENT = { hash: 'a'.repeat(64), cells: [] };
const SHARE = 'a'.repeat(22);
/** Пример ответа `GET sharing` из спеки */
const READERS = [
    { login: 'anna_k', role: 'viewer' },
    { login: 'orbit_tutor', role: 'commenter' },
];
let readersDown = false;
/** Ответы Workspace, зависящие от прав доступа */
const WORKSPACE: Record<string, unknown> = {
    '/workspace/notebooks/1': META,
    '/workspace/notebooks/1/content': CONTENT,
    '/workspace/notebooks/1/sharing': { readers: READERS },
    '/workspace/notebooks/1/public-link': { link_token: SHARE },
    [`/workspace/shared/${SHARE}`]: META,
    [`/workspace/shared/${SHARE}/content`]: CONTENT,
    '/workspace/runtime-sessions/active': { active_session: null },
};

const go = Bun.serve({
    port: 0,
    async fetch(req) {
        const { pathname } = new URL(req.url);
        const token = req.headers.get('Authorization')?.replace('Bearer ', '') ?? '';
        if (pathname === '/oc/admin/access') {
            accessCalls.push(token);
            return (ACCESS[token] ?? ACCESS.down!)();
        }
        if (pathname === '/identity/users/me') {
            if (token === 'expired') return new Response(null, { status: 401 });
            return Response.json({ id: 1, login: 'u', avatar_url: null, has_2fa: false });
        }
        if (pathname === '/identity/auth/refresh') return new Response(null, { status: 401 });
        if (pathname === '/workspace/runtime-sessions/active') {
            runtimeCalls += 1;
            if (runtimeDown) return new Response(null, { status: 503 });
        }
        if (/\/(sharing|public-link)$/.test(pathname) && req.method !== 'GET') {
            writes.push(`${req.method} ${pathname} ${await req.text()}`.trim());
            if (req.method !== 'PUT') return new Response(null, { status: 204 });
        }
        if (readersDown && pathname === '/workspace/notebooks/1/sharing')
            return new Response(null, { status: 503 });
        const workspace = WORKSPACE[pathname];
        if (workspace) return Response.json(workspace);
        return new Response(null, { status: 404 });
    },
});

process.env.SESSION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.APP_ORIGIN = 'https://app.test';
process.env.IDENTITY_API_URL = `http://127.0.0.1:${go.port}/identity`;
process.env.WORKSPACE_API_URL = `http://127.0.0.1:${go.port}/workspace`;
process.env.ONLINECONF_API_URL = `http://127.0.0.1:${go.port}/oc`;

const { createBff } = await import('./bff.ts');
const { sealSession } = await import('./session/crypto.ts');
const { SESSION_COOKIE } = await import('./session/cookies.ts');

const ADMIN_HTML = '<!doctype html><html><body><div id="onlineconf-admin"></div></body></html>';
const PRODUCT_HTML =
    '<!doctype html><html><body><script id="bootstrap" type="application/json"></script></body></html>';
// через Bun.serve: HEAD без тела отдаёт сервер, как на проде
const bff = Bun.serve({ port: 0, ...createBff(PRODUCT_HTML, new Map(), ADMIN_HTML) });
const ADMIN_PATHS = ['/onlineconf', '/onlineconf/', '/onlineconf/keys'];

const cookies: Record<string, string> = {};
beforeAll(async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const token of Object.keys(ACCESS)) {
        const value = await sealSession({
            access: token,
            refresh: 'r',
            accessExp: now + 3600,
            refreshExp: now + 7200,
        });
        cookies[token] = `${SESSION_COOKIE}=${value}`;
    }
});
afterAll(() => {
    void go.stop(true);
    void bff.stop(true);
});

const open = (path: string, session?: string, method = 'GET'): Promise<Response> =>
    fetch(`http://127.0.0.1:${bff.port}${path}`, {
        method,
        redirect: 'manual',
        headers: { Accept: 'text/html', ...(session ? { Cookie: cookies[session]! } : {}) },
    });

/** Статус, `Location` и признак удаления cookie сессии — то, что сравнивается с неизвестным адресом */
const shape = (res: Response) => ({
    status: res.status,
    location: res.headers.get('Location'),
    clears: res.headers.getSetCookie().some((c) => c.includes('Max-Age=0')),
});

test('гость и пользователь без роли получают тот же ответ, что на неизвестный адрес', async () => {
    for (const session of [undefined, 'user', 'expired']) {
        const unknown = shape(await open('/no-such-page', session));
        for (const path of ADMIN_PATHS) {
            const res = await open(path, session);
            expect(shape(res)).toEqual(unknown);
            const body = await res.text();
            expect(body).not.toContain('onlineconf');
            expect(res.headers.get('Location') ?? '').not.toContain('onlineconf');
        }
    }
    expect(shape(await open('/onlineconf/keys'))).toEqual({
        status: 302,
        location: '/login',
        clears: false,
    });
    // отказ по роли — на главную, сессия не завершается
    expect(shape(await open('/onlineconf/keys', 'user'))).toEqual({
        status: 302,
        location: '/',
        clears: false,
    });
    expect(shape(await open('/onlineconf/keys', 'expired'))).toMatchObject({
        location: '/login',
        clears: true,
    });
});

test('без сессии OnlineConf не вызывается', async () => {
    accessCalls.length = 0;
    for (const path of ADMIN_PATHS) await open(path);
    expect(accessCalls).toEqual([]);
});

test('администратор получает админку без кеширования, следующий гость — нет', async () => {
    for (const path of ADMIN_PATHS) {
        const res = await open(path, 'admin');
        expect(res.status).toBe(200);
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        expect(await res.text()).toBe(ADMIN_HTML);
        const guest = await open(path);
        expect(guest.status).toBe(302);
        expect(await guest.text()).toBe('');
    }
});

test('сбой проверки и отказ по ключу BFF — 503 без админки и без сброса сессии', async () => {
    for (const session of ['down', 's2s']) {
        const res = await open('/onlineconf/keys', session);
        expect(shape(res)).toEqual({ status: 503, location: null, clears: false });
        expect(await res.text()).not.toContain('onlineconf-admin');
    }
});

test('HEAD повторяет статус и заголовки GET без тела', async () => {
    for (const session of [undefined, 'user', 'admin', 'down']) {
        const get = await open('/onlineconf/keys', session);
        const head = await open('/onlineconf/keys', session, 'HEAD');
        expect(shape(head)).toEqual(shape(get));
        expect(head.headers.get('Cache-Control')).toBe(get.headers.get('Cache-Control'));
        expect(head.headers.get('Content-Type')).toBe(get.headers.get('Content-Type'));
        expect(await head.text()).toBe('');
    }
});

test('API OnlineConf остаётся JSON и не становится HTML-редиректом', async () => {
    const res = await open('/api/onlineconf/unknown');
    expect(res.status).toBe(404);
    expect(res.headers.get('Content-Type')).toContain('application/json');
});

test('users/me: isAdmin по роли OnlineConf, сбой проверки — false', async () => {
    for (const [session, isAdmin] of [
        ['admin', true],
        ['user', false],
        ['down', false],
    ] as const) {
        const res = await fetch(`http://127.0.0.1:${bff.port}/api/users/me`, {
            headers: { 'X-CSRF': '1', Cookie: cookies[session]! },
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ login: 'u', isAdmin });
    }
});

test('users/me: конец сессии при проверке роли — 401 и удаление cookie, а не isAdmin: false', async () => {
    const res = await fetch(`http://127.0.0.1:${bff.port}/api/users/me`, {
        headers: { 'X-CSRF': '1', Cookie: cookies.lost! },
    });
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie().some((c) => c.includes('Max-Age=0'))).toBe(true);
});

/** Куда HTML-обработчик перенаправляет гостя. */
const locationOf = async (path: string) =>
    (
        await fetch(new URL(path, bff.url), {
            headers: { Accept: 'text/html' },
            redirect: 'manual',
        })
    ).headers.get('Location');

test('guest on a share link returns to it after login; other addresses carry no next', async () => {
    const path = `/p/${'a'.repeat(22)}`;
    expect(await locationOf(path)).toBe(`/login?next=${encodeURIComponent(path)}`);
    // завершающий слэш — та же ссылка
    const share = `/p/${'a'.repeat(22)}`;
    expect(await locationOf(`${share}/`)).toBe(`/login?next=${encodeURIComponent(share)}`);
    expect(await locationOf('/p/short')).toBe('/login');
    expect(await locationOf('/notebooks/1')).toBe('/login');
});

const api = (path: string, body?: object) =>
    fetch(`http://127.0.0.1:${bff.port}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
            'X-CSRF': '1',
            Origin: 'https://app.test',
            'Content-Type': 'application/json',
            Cookie: cookies.user!,
        },
        body: body && JSON.stringify(body),
    });

test('ответы, зависящие от прав доступа, не кешируются', async () => {
    for (const res of [
        await api(`/api/shared/get?token=${SHARE}`),
        await api('/api/notebooks/get?id=1'),
        await api('/api/sharing/get?notebookId=1'),
        await api('/api/sharing/update', { notebookId: 1, login: 'anna_k', role: null }),
        await api('/api/sharing/link/create', { notebookId: 1 }),
        await api('/api/sharing/link/delete', { notebookId: 1 }),
    ]) {
        expect(res.status).toBe(200);
        expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
});

test('настройки доступа собираются из читателей и ссылки', async () => {
    const res = await api('/api/sharing/get?notebookId=1');
    expect(await res.json()).toEqual({ readers: READERS, link_token: SHARE });
});

test('без списка читателей ссылка остаётся доступной, а записанное изменение — успехом', async () => {
    readersDown = true;
    const settings = await api('/api/sharing/get?notebookId=1');
    const updated = await sent('/api/sharing/update', { login: 'anna_k', role: null });
    readersDown = false;
    expect(await settings.json()).toEqual({ readers: null, link_token: SHARE });
    expect(updated.body).toEqual({ readers: null });
});

/** Запросы записи, дошедшие до Workspace за один вызов BFF, и ответ BFF */
const sent = async (path: string, body: object) => {
    writes.length = 0;
    const res = await api(path, { notebookId: 1, ...body });
    return { writes: [...writes], body: await res.json() };
};

test('каждая запись доступа уходит в Workspace одним запросом только о себе', async () => {
    expect(await sent('/api/sharing/update', { login: 'anna_k', role: 'commenter' })).toEqual({
        writes: ['PATCH /workspace/notebooks/1/sharing {"login":"anna_k","role":"commenter"}'],
        body: { readers: READERS },
    });
    expect(await sent('/api/sharing/update', { login: 'anna_k', role: null })).toMatchObject({
        writes: ['PATCH /workspace/notebooks/1/sharing {"login":"anna_k","role":null}'],
    });
    expect(await sent('/api/sharing/link/create', {})).toEqual({
        writes: ['PUT /workspace/notebooks/1/public-link'],
        body: { link_token: SHARE },
    });
    expect(await sent('/api/sharing/link/delete', {})).toEqual({
        writes: ['DELETE /workspace/notebooks/1/public-link'],
        body: { link_token: null },
    });
});

test('отказ в доступе тоже не кешируется', async () => {
    for (const path of [
        '/api/notebooks/get?id=2',
        '/api/sharing/get?notebookId=2',
        `/api/shared/get?token=${'b'.repeat(22)}`,
    ]) {
        const res = await api(path);
        expect(res.status).toBe(404);
        expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
});

test('читатель открывает документ без окружения, даже если оно недоступно', async () => {
    runtimeDown = true;
    runtimeCalls = 0;
    const res = await api('/api/notebooks/get?id=1');
    runtimeDown = false;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ active_session: null, runtime_queue: null });
    expect(runtimeCalls).toBe(0);
});

test('владельцу окружение по-прежнему загружается', async () => {
    META.access.is_owner = true;
    runtimeCalls = 0;
    const res = await api('/api/notebooks/get?id=1');
    META.access.is_owner = false;
    expect(res.status).toBe(200);
    expect(runtimeCalls).toBe(1);
});
