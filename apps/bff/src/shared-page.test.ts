import { expect, test } from 'bun:test';

import { safePath } from './log.ts';
import { pageOf, shareReturnPath, sharedPath } from './pages.ts';

const path = `/p/${'a'.repeat(22)}`;

test('next accepts only a share path', () => {
    expect(sharedPath(path)).toBe(path);
    expect(pageOf(path)).toBe('shared');
    for (const bad of [
        undefined,
        1,
        '/',
        '//evil.com',
        `https://evil.com${path}`,
        `//evil.com${path}`,
        String.raw`/\evil.com`,
        `${path}/x`,
        `${path}?a=1`,
        `${path}\n`,
        '/p/short',
    ])
        expect(sharedPath(bad)).toBeUndefined();
});

test('a recognised share page returns to the canonical path', () => {
    for (const address of [path, `${path}/`, `/P/${'a'.repeat(22)}`])
        expect(shareReturnPath(address)).toBe(path);
    for (const address of ['/', '/p/short', `${path}/x`, `${path}%2Fx`])
        expect(shareReturnPath(address)).toBeUndefined();
});

test('token never reaches logs', () => {
    for (const secret of [path, `${path}/extra`, `/P/${'a'.repeat(22)}`, `//%70/${'a'.repeat(22)}`])
        expect(safePath(secret)).toBe('/p/:token');
    expect(safePath('/notebooks/1')).toBe('/notebooks/1');
    expect(safePath('/p')).toBe('/p');
});
