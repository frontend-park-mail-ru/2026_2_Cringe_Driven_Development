import { expect, test } from 'bun:test';

import { getSharedInput, getSharingInput, updateSharingInput } from '@cdd/schemas/validate';

const ok = { notebookId: 1, readers: [{ login: 'anna_k', role: 'viewer' }], link: false };

test('sharing inputs follow the contract limits', () => {
    expect(updateSharingInput(ok).success).toBe(true);
    expect(getSharingInput({ notebookId: '1' }).success).toBe(true);
    for (const bad of [
        { ...ok, readers: [{ login: 'anna_k', role: 'owner' }] },
        { ...ok, readers: [{ login: 'a b', role: 'viewer' }] },
        { ...ok, readers: Array(101).fill(ok.readers[0]) },
        { ...ok, extra: 1 },
        { notebookId: 1, readers: [] },
    ])
        expect(updateSharingInput(bad).success).toBe(false);
});

test('share token is 22–64 url-safe characters', () => {
    expect(getSharedInput({ token: 'a'.repeat(22) }).success).toBe(true);
    expect(getSharedInput({ token: `${'A_-9'.repeat(16)}` }).success).toBe(true);
    for (const token of ['a'.repeat(21), 'a'.repeat(65), `${'a'.repeat(22)}/`])
        expect(getSharedInput({ token }).success).toBe(false);
});
