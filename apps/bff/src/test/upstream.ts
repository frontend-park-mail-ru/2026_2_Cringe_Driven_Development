// Единое окружение всех BFF-тестов. Импортируется первым, до env.ts.
import { once } from 'node:events';
import type { App } from '../app.ts';
import { createHttpServer } from '../server.ts';

/** Обработчик запросов, пришедших в «Go»; каждый тест ставит свой. */
export const upstream: { handle: (req: Request) => Response | Promise<Response> } = {
    handle: () => new Response(null, { status: 500 }),
};

const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: (req) => upstream.handle(req) });

/** Origin, который BFF считает своим. */
export const ORIGIN = 'https://test.local';

server.unref();

process.env.APP_ORIGIN = ORIGIN;
process.env.SESSION_KEY = Buffer.alloc(32, 7).toString('base64');
const url = `http://127.0.0.1:${server.port}/api/v1`;
process.env.IDENTITY_API_URL = url;
process.env.WORKSPACE_API_URL = url;
process.env.ONLINECONF_API_URL = url;
process.env.BFF_KEY = 'test-key';

/**
 * Поднимает HTTP-вход BFF для интеграционного теста.
 * @param app обработчик BFF
 */
export async function listenTestApp(app: App) {
    const server = createHttpServer(app, ORIGIN);
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('BFF не получил TCP-адрес');
    return {
        port: address.port,
        url: new URL(`http://127.0.0.1:${address.port}`),
        stop() {
            server.close();
            server.closeAllConnections();
        },
    };
}
