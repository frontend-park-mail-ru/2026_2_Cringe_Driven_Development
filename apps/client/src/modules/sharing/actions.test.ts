import { afterEach, expect, test } from 'bun:test';

import type { NotebookSharing } from '@cdd/schemas/types';
import { loadSharing, saveSharing, StaleSharing } from './actions';

const original = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = original;
});

const alice = { id: 2, login: 'alice', role: 'viewer' as const };
const settings = (readers: NotebookSharing['readers'] = []): NotebookSharing => ({
    readers,
    link_token: null,
});

/** BFF с настройками на сервере; `hold` задерживает ответ на запись */
const server = (current: NotebookSharing, hold?: Promise<unknown>) => {
    const sent: string[] = [];
    globalThis.fetch = ((path: string) => {
        const route = path.split('?')[0]!;
        sent.push(route);
        if (route === '/api/sharing/get') return Promise.resolve(Response.json(current));
        return Promise.resolve(hold).then(() => Response.json(settings()));
    }) as typeof fetch;
    return sent;
};

test('settings are not read while a change is still being saved', async () => {
    const saving = Promise.withResolvers<void>();
    const sent = server(settings(), saving.promise);

    const saved = saveSharing(1, settings(), { link: true });
    // диалог закрыли и сразу открыли снова
    const loaded = loadSharing(1);
    await Bun.sleep(10);
    expect(sent).toEqual(['/api/sharing/get', '/api/sharing/update']);

    saving.resolve();
    await saved;
    await loaded;
    expect(sent).toEqual(['/api/sharing/get', '/api/sharing/update', '/api/sharing/get']);
});

test('a stale dialog does not bring revoked access back', async () => {
    // в другой вкладке доступ у alice уже забрали
    const sent = server(settings());
    const error = await saveSharing(1, settings([alice]), { link: true }).catch(
        (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(StaleSharing);
    expect((error as InstanceType<typeof StaleSharing>).current).toEqual(settings());
    expect(sent).toEqual(['/api/sharing/get']);
});

test('reader order alone does not make settings stale', async () => {
    const bob = { id: 3, login: 'bob', role: 'commenter' as const };
    const sent = server(settings([bob, alice]));
    await saveSharing(1, settings([alice, bob]), { link: true });
    expect(sent).toEqual(['/api/sharing/get', '/api/sharing/update']);
});
