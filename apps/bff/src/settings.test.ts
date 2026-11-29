import { expect, test } from 'bun:test';

import { createOnlineConfKeyInput } from '@cdd/schemas/validate';
import { GoError, unwrap } from './go/errors.ts';
import { onlineConfMeResponse, onlineConfScopeResponse } from './go/responses.ts';
import { loadSettings, readBffOnlineConf, readFrontendOnlineConf } from './settings.ts';

const notebook = { notebook_max_cells: 12, notebook_run_all: false };
const frontend = {
    flags: { 'frontend.new_flag': false, 'workspace.internal': true },
    configs: { 'frontend.new_config': null, 'bff.private_config': 0 },
};
const bff = {
    flags: { 'bff.new_flag': false, 'frontend.new_flag': true },
    configs: { 'bff.new_config': 0, 'identity.internal': 'private' },
};

test('OnlineConf reads notebook settings, frontend keys and server keys separately', async () => {
    const requests: string[] = [];
    const go = {
        getOnlineConfMe: async () => {
            requests.push('me');
            return unwrap(
                { status: 200, data: { ...notebook, frontend: bff } },
                [200],
                onlineConfMeResponse,
            );
        },
        getOnlineConfFrontend: async () => {
            requests.push('frontend');
            return unwrap({ status: 200, data: frontend }, [200], onlineConfScopeResponse);
        },
        getOnlineConfScope: async () => {
            requests.push('scope');
            return unwrap({ status: 200, data: bff }, [200], onlineConfScopeResponse);
        },
    };
    const client = {
        ...notebook,
        flags: { 'frontend.new_flag': false },
        configs: { 'frontend.new_config': null },
    };

    expect(await readFrontendOnlineConf(go)).toEqual(client);
    expect(await loadSettings(go)).toEqual(client);
    expect(requests).toEqual(['me', 'frontend', 'me', 'frontend']);

    requests.length = 0;
    const server = await readBffOnlineConf(go);
    expect(requests).toEqual(['scope']);
    expect(server.getFlag('bff.new_flag')).toBe(false);
    expect(server.getFlag('frontend.new_flag')).toBeUndefined();
    expect(server.getConfig('bff.new_config', (value) => typeof value === 'number')).toBe(0);
    expect(
        server.getConfig('identity.internal', (value) => typeof value === 'string'),
    ).toBeUndefined();
});

test('Only a successfully read empty scope means the key is absent', async () => {
    const empty = { flags: {}, configs: {} };
    const read = async () => unwrap({ status: 200, data: empty }, [200], onlineConfScopeResponse);
    const go = { getOnlineConfMe: async () => notebook, getOnlineConfFrontend: read };
    expect(await loadSettings(go)).toEqual({ ...notebook, ...empty });
    const server = await readBffOnlineConf({ getOnlineConfScope: read });
    expect(server.getFlag('bff.missing')).toBeUndefined();
    expect(server.getConfig('bff.missing', (value) => typeof value === 'number')).toBeUndefined();
});

test('Malformed scopes and request errors cannot produce a successful empty snapshot', async () => {
    expect(onlineConfScopeResponse({ configs: {} }).success).toBe(false);
    expect(onlineConfScopeResponse({ flags: { 'bff.bad': 'false' }, configs: {} }).success).toBe(
        false,
    );
    for (const response of [
        { status: 200, data: { flags: {} } },
        { status: 503, data: {} },
    ]) {
        const read = async () => unwrap(response, [200], onlineConfScopeResponse);
        const go = { getOnlineConfMe: async () => notebook, getOnlineConfFrontend: read };
        expect(await loadSettings(go)).toBeNull();
        await expect(readFrontendOnlineConf(go)).rejects.toBeInstanceOf(GoError);
        await expect(readBffOnlineConf({ getOnlineConfScope: read })).rejects.toBeInstanceOf(
            GoError,
        );
    }
});

test('Config creation preserves initial JSON values and omits an unset value', () => {
    const config = {
        name: 'frontend.example',
        scope: 'frontend',
        type: 'config',
        format: 'json',
    } as const;
    expect(createOnlineConfKeyInput(config)).toEqual({ success: true, data: config });
    for (const value of ['', false, 0, null, 'строка\n"в кавычках"']) {
        const input = { ...config, value };
        expect(createOnlineConfKeyInput(input)).toEqual({ success: true, data: input });
    }
    const flag = { name: 'frontend.flag', scope: 'frontend', type: 'flag' } as const;
    expect(createOnlineConfKeyInput(flag)).toEqual({ success: true, data: flag });
    expect(createOnlineConfKeyInput({ ...flag, value: '' }).success).toBe(false);
});
