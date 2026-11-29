import { expect, test } from 'bun:test';

import { loadGoTls } from './tls.ts';

// TLS настоящего Identity задан общими переменными, а мок Workspace слушает http на loopback
const files = { GO_API_TLS_CA_FILE: 'ca', GO_API_TLS_CERT_FILE: 'c', GO_API_TLS_KEY_FILE: 'k' };

test('plain http next to TLS files is allowed only for local loopback outside production', () => {
    const load =
        (url: string, env: NodeJS.ProcessEnv = files) =>
        () =>
            loadGoTls(new URL(url), env, 'WORKSPACE_API_URL');
    expect(load('http://127.0.0.1:8090/api/v1')()).toBeUndefined();
    expect(load('http://10.0.0.1/api/v1')).toThrow('WORKSPACE_API_URL');
    expect(load('http://127.0.0.1:8090/api/v1', { ...files, NODE_ENV: 'production' })).toThrow(
        'WORKSPACE_API_URL',
    );
});
