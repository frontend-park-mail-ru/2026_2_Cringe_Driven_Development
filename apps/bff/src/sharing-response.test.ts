import { expect, test } from 'bun:test';

import { createdLinkResponse, publicLinkResponse, readersResponse } from './go/responses.ts';

const settings = (login: string) => ({ readers: [{ id: 1, login, role: 'viewer' }] });
const token = 'a'.repeat(22);

test('reader login follows the Workspace contract', () => {
    expect(readersResponse(settings('anna_k')).success).toBe(true);
    for (const login of ['', 'ab', 'a b c', 'a'.repeat(33)])
        expect(readersResponse(settings(login)).success).toBe(false);
});

test('a link may be absent when read but not after it is created', () => {
    expect(publicLinkResponse({ link_token: null }).success).toBe(true);
    expect(publicLinkResponse({ link_token: token }).success).toBe(true);
    expect(createdLinkResponse({ link_token: token }).success).toBe(true);
    for (const bad of [{ link_token: null }, { link_token: 'short' }, {}])
        expect(createdLinkResponse(bad).success).toBe(false);
    expect(publicLinkResponse({}).success).toBe(false);
});
