import { expect, test } from 'bun:test';

import { sharingResponse } from './go/responses.ts';

const settings = (login: string) => ({
    readers: [{ id: 1, login, role: 'viewer' }],
    link_token: null,
});

test('reader login follows the Workspace contract', () => {
    expect(sharingResponse(settings('anna_k')).success).toBe(true);
    for (const login of ['', 'ab', 'a b c', 'a'.repeat(33)])
        expect(sharingResponse(settings(login)).success).toBe(false);
});
