// Только для тестов: окружение BFF и «Go» внутри процесса теста. Импортируется первым — до env.ts.

/** Обработчик запросов, пришедших в «Go»; каждый тест ставит свой. */
export const upstream: { handle: (req: Request) => Response | Promise<Response> } = {
    handle: () => new Response(null, { status: 500 }),
};

const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: (req) => upstream.handle(req) });

/** Origin, который BFF считает своим. */
export const ORIGIN = 'https://test.local';

process.env.APP_ORIGIN = ORIGIN;
process.env.SESSION_KEY = Buffer.alloc(32, 7).toString('base64');
const url = `http://127.0.0.1:${server.port}/api/v1`;
process.env.IDENTITY_API_URL = url;
process.env.WORKSPACE_API_URL = url;
process.env.ONLINECONF_API_URL = url;
process.env.BFF_KEY = 'test-key';
