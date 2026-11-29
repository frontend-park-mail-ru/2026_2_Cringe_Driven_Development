import { afterEach, expect, test } from 'bun:test';

import { loadSharing, saveSharing } from './actions';

const original = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = original;
});

const settings = (link: string | null) => ({ readers: [], link_token: link });

test('settings are not read while a change is still being saved', async () => {
    const sent: string[] = [];
    const saving = Promise.withResolvers<Response>();
    globalThis.fetch = ((path: string) => {
        sent.push(path.split('?')[0]!);
        return path.startsWith('/api/sharing/update')
            ? saving.promise
            : Promise.resolve(Response.json(settings('a'.repeat(22))));
    }) as typeof fetch;

    const saved = saveSharing(1, settings(null), { link: true });
    // диалог закрыли и сразу открыли снова
    const loaded = loadSharing(1);
    await Bun.sleep(10);
    expect(sent).toEqual(['/api/sharing/update']);

    saving.resolve(Response.json(settings('a'.repeat(22))));
    await saved;
    await loaded;
    expect(sent).toEqual(['/api/sharing/update', '/api/sharing/get']);
});
