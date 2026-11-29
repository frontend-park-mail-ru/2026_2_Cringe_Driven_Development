// bun run dev:workspace-mock — мок Workspace на http://127.0.0.1:8090/api/v1 поверх настоящего
// Identity (docs/local-development.md#мок-workspace).

import { createGoFetch } from '../src/go/fetch.ts';
import { loadGoTls } from '../src/go/tls.ts';
import { createMock, MockError, type MockUser } from './mock-handler.ts';

const PORT = 8090;
const url = process.env.IDENTITY_API_URL?.replace(/\/$/, '');
if (!url) {
    console.error('workspace-mock: не задана IDENTITY_API_URL (корневой .env или окружение)');
    process.exit(1);
}
const identity = createGoFetch(
    url,
    process.env.BFF_KEY || undefined,
    loadGoTls(new URL(url), process.env, 'IDENTITY_API_URL'),
);

/** Чтение Identity от имени запроса; сбой не выдаётся за «пользователь не найден». */
async function read(path: string, auth: string): Promise<unknown> {
    let res: Response;
    try {
        res = await identity(path, { headers: { Authorization: auth } });
    } catch {
        throw new MockError(503, 'dependency_unavailable');
    }
    if (res.status === 401) throw new MockError(401, 'unauthorized');
    if (res.status === 429) throw new MockError(429, 'rate_limited');
    if (!res.ok) throw new MockError(503, 'dependency_unavailable');
    return res.json();
}

const handler = createMock({
    me: async (auth) => (await read('/users/me', auth)) as MockUser,
    async find(auth, login) {
        // по сортировке Identity точное совпадение идёт первым среди совпадений по префиксу
        const query = new URLSearchParams({ q: login, limit: '1' });
        const { items } = (await read(`/users/suggest?${query}`, auth)) as { items: MockUser[] };
        return items.find((user) => user.login.toLowerCase() === login.toLowerCase());
    },
});

Bun.serve({ hostname: '127.0.0.1', port: PORT, fetch: handler });
// dev:tunnel ждёт подтверждения именно от этого процесса: порт мог отвечать и чужому
process.send?.('ready');
console.log(
    `workspace-mock: http://127.0.0.1:${PORT}/api/v1 — укажите этот адрес в WORKSPACE_API_URL`,
);
