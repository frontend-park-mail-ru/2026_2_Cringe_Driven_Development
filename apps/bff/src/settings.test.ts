import { expect, test } from 'bun:test';

import { GoError } from './go/errors.ts';
import { onlineConfMeResponse } from './go/responses.ts';
import { loadSettings, readBffOnlineConf, readFrontendOnlineConf } from './settings.ts';

const response = {
    notebook_max_cells: 12,
    notebook_run_all: false,
    frontend: {
        flags: { 'frontend.new_flag': false, 'workspace.internal': true },
        configs: {
            'frontend.new_config': null,
            'frontend_extra.config': [],
            'bff.private_config': [],
        },
    },
    bff: {
        flags: { 'bff.new_flag': false, 'frontend.new_flag': true },
        configs: { 'bff.new_config': [1, 2], 'identity.internal': 'private' },
    },
    user_ids: [1, 2],
};

test('OnlineConf exposes only the client dictionary and effective notebook settings', async () => {
    const parsed = onlineConfMeResponse(response);
    if (!parsed.success) throw new Error('expected valid settings');
    const go = { getOnlineConfMe: async () => parsed.data };
    const client = {
        notebook_max_cells: 12,
        notebook_run_all: false,
        flags: { 'frontend.new_flag': false },
        configs: { 'frontend.new_config': null },
    };
    expect(await readFrontendOnlineConf(go)).toEqual(client);
    expect(await loadSettings(go)).toEqual(client);

    const server = await readBffOnlineConf(go);
    expect(server.getFlag('bff.new_flag')).toBe(false);
    expect(server.getFlag('frontend.new_flag')).toBeUndefined();
    expect(server.getConfig('bff.new_config', Array.isArray)).toEqual([1, 2]);
    expect(server.getConfig('identity.internal', Array.isArray)).toBeUndefined();
});

test('Invalid flags and unavailable settings do not produce an empty snapshot', async () => {
    const invalid = { ...response, bff: { ...response.bff, flags: { 'bff.bad': 'false' } } };
    expect(onlineConfMeResponse(invalid).success).toBe(false);

    const failure = new GoError('http', 'OnlineConf unavailable', { status: 503 });
    const go = { getOnlineConfMe: () => Promise.reject(failure) };
    expect(await loadSettings(go)).toBeNull();
    await expect(readFrontendOnlineConf(go)).rejects.toBe(failure);
    await expect(readBffOnlineConf(go)).rejects.toBe(failure);
});

test('Go response from the pinned contract keeps notebook settings available', async () => {
    const settings = { notebook_max_cells: 12, notebook_run_all: false };
    const parsed = onlineConfMeResponse(settings);
    if (!parsed.success) throw new Error('expected valid notebook settings');
    const go = { getOnlineConfMe: async () => parsed.data };
    const client = { ...settings, flags: {}, configs: {} };

    expect(await readFrontendOnlineConf(go)).toEqual(client);
    expect(await loadSettings(go)).toEqual(client);
    const server = await readBffOnlineConf(go);
    expect(server.getFlag('bff.new_flag')).toBeUndefined();
    expect(server.getConfig('bff.new_config', Array.isArray)).toBeUndefined();
});
