import { expect, test } from 'bun:test';

import { onlineConfReader } from '@cdd/schemas/onlineconf';
import { setPreloadedSettings } from '@stores/preloaded';
import { initSession, useSessionStore } from '@stores/session';
import { sessionGuard, switchSession } from './bff';
import { readOnlineConf } from './onlineconf';

test('OnlineConf reader rejects values after the session changes', async () => {
    const previous = onlineConfReader(
        { flags: { 'frontend.new_flag': true }, configs: { 'frontend.new_config': null } },
        sessionGuard(),
    );
    expect(previous.getFlag('frontend.new_flag')).toBe(true);

    await switchSession(() => Promise.resolve());

    expect(() => previous.getFlag('frontend.new_flag')).toThrow(
        expect.objectContaining({ kind: 'session_changed' }),
    );
    expect(() => previous.getConfig('frontend.new_config', Array.isArray)).toThrow(
        expect.objectContaining({ kind: 'session_changed' }),
    );
    const current = onlineConfReader(
        { flags: { 'frontend.new_flag': false }, configs: {} },
        sessionGuard(),
    );
    expect(current.getFlag('frontend.new_flag')).toBe(false);
});

test('readOnlineConf rejects both notebook settings after switching accounts', async () => {
    const previous = useSessionStore.getState().user;
    const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'location');
    const pathname = '/notebooks/1';
    const user = { id: 1, login: 'first', avatar_url: null, has_2fa: false };
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { pathname } });

    try {
        initSession(user);
        setPreloadedSettings(
            { flags: {}, configs: {}, notebook_max_cells: 12, notebook_run_all: false },
            user,
            pathname,
        );
        const snapshot = await readOnlineConf();
        expect(snapshot.notebook_max_cells).toBe(12);
        expect(snapshot.notebook_run_all).toBe(false);

        await switchSession(async () => initSession({ ...user, id: 2, login: 'second' }));

        expect(() => snapshot.notebook_max_cells).toThrow(
            expect.objectContaining({ kind: 'session_changed' }),
        );
        expect(() => snapshot.notebook_run_all).toThrow(
            expect.objectContaining({ kind: 'session_changed' }),
        );
    } finally {
        setPreloadedSettings(undefined, null, pathname);
        initSession(previous);
        if (locationDescriptor) Object.defineProperty(globalThis, 'location', locationDescriptor);
        else Reflect.deleteProperty(globalThis, 'location');
    }
});
