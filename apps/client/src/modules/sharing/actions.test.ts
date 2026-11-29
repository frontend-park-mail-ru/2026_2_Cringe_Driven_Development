import { afterEach, expect, test } from 'bun:test';

import { loadSharing, saveSharing } from './actions';
import type { Change } from './state';

const original = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = original;
});

const token = 'a'.repeat(22);

/** BFF, записывающий запросы; `hold` задерживает ответ на запись */
const server = (hold?: Promise<unknown>) => {
    const sent: unknown[] = [];
    globalThis.fetch = ((path: string, init?: RequestInit) => {
        const route = path.split('?')[0]!;
        if (route === '/api/sharing/get') {
            sent.push([route]);
            return Promise.resolve(Response.json({ readers: [], link_token: null }));
        }
        sent.push([route, JSON.parse(String(init?.body))]);
        const data = route.startsWith('/api/sharing/link/')
            ? { link_token: route.endsWith('create') ? token : null }
            : { readers: [] };
        return Promise.resolve(hold).then(() => Response.json(data));
    }) as typeof fetch;
    return sent;
};

test('every change sends only itself and returns only its part', async () => {
    const cases: [Change, string, object, object][] = [
        [{ invite: 'bob' }, 'update', { login: 'bob', role: 'viewer' }, { readers: [] }],
        [
            { login: 'bob', role: 'commenter' },
            'update',
            { login: 'bob', role: 'commenter' },
            { readers: [] },
        ],
        [{ login: 'bob', role: null }, 'update', { login: 'bob', role: null }, { readers: [] }],
        [{ link: true }, 'link/create', {}, { link_token: token }],
        [{ link: false }, 'link/delete', {}, { link_token: null }],
    ];
    for (const [change, route, body, result] of cases) {
        const sent = server();
        expect(await saveSharing(1, change)).toEqual(result);
        expect(sent).toEqual([[`/api/sharing/${route}`, { notebookId: 1, ...body }]]);
    }
});

test('settings are not read while a change is still being saved', async () => {
    const saving = Promise.withResolvers<void>();
    const sent = server(saving.promise);

    const saved = saveSharing(1, { link: true });
    // диалог закрыли и сразу открыли снова
    const loaded = loadSharing(1);
    await Bun.sleep(10);
    expect(sent).toHaveLength(1);

    saving.resolve();
    await saved;
    await loaded;
    expect(sent.at(-1)).toEqual(['/api/sharing/get']);
});
