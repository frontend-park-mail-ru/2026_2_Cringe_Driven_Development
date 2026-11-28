import { expect, test } from 'bun:test';

import { onlineConfReader } from '@cdd/schemas/onlineconf';
import { sessionGuard, switchSession } from './bff';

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
