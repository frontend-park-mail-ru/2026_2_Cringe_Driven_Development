import { expect, test } from 'bun:test';

import {
    getSharedInput,
    getSharingInput,
    publicLinkInput,
    updateSharingInput,
} from '@cdd/schemas/validate';

const ok = { notebookId: 1, login: 'anna_k', role: 'viewer' };

test('sharing inputs name one reader or only the link', () => {
    expect(updateSharingInput(ok).success).toBe(true);
    expect(updateSharingInput({ ...ok, role: null }).success).toBe(true);
    expect(getSharingInput({ notebookId: '1' }).success).toBe(true);
    for (const bad of [
        { ...ok, role: 'owner' },
        { ...ok, login: 'a b' },
        { notebookId: 1, login: 'anna_k' },
        // прежний общий запрос: список читателей и состояние ссылки не принимаются
        { notebookId: 1, readers: [], link: true },
        { ...ok, link: true },
    ])
        expect(updateSharingInput(bad).success).toBe(false);
    expect(publicLinkInput({ notebookId: 1 }).success).toBe(true);
    for (const bad of [{}, { notebookId: 0 }, { notebookId: 1, link: false }])
        expect(publicLinkInput(bad).success).toBe(false);
});

test('share token is 22–64 url-safe characters', () => {
    expect(getSharedInput({ token: 'a'.repeat(22) }).success).toBe(true);
    expect(getSharedInput({ token: `${'A_-9'.repeat(16)}` }).success).toBe(true);
    for (const token of ['a'.repeat(21), 'a'.repeat(65), `${'a'.repeat(22)}/`])
        expect(getSharedInput({ token }).success).toBe(false);
});
