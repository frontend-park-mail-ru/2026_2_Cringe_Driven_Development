import { DOWNLOAD_PATH, downloadFile } from './download.ts';
import { errorBody, ApiError } from './errors.ts';
import { upstreamMetrics } from './go/metrics.ts';
import { serveRoute, type Route } from './http.ts';
import { HTML_HEADERS } from './html.ts';
import { logged, type Server } from './log.ts';
import { pageOf } from './pages.ts';
import { routes } from './router/index.ts';

/** Что приложению нужно от запуска: шаблон, публичные файлы и обработчики, которые есть. */
export type AppDeps = {
    template: string;
    publicFiles: Map<string, Bun.BunFile>;
    html?: (req: Request) => Promise<Response>;
};

/** Обработчик HTTP-запросов BFF. */
export type App = (req: Request, server: Server) => Promise<Response>;

type RouteTable = Record<string, Partial<Record<'GET' | 'POST', App>>>;

/** Поисковым роботам не обходить API; клиентские страницы и ассеты не закрыты */
const ROBOTS_TXT = 'User-agent: *\nDisallow: /api/\n';

/** Неизвестный путь API или неверный метод известного: JSON 404, в Go и HTML не уходит */
const apiNotFound = (): Response =>
    Response.json(errorBody(new ApiError(404, 'Нет такого метода API')), { status: 404 });

const notFound = (): Response =>
    new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });

/**
 * Приложение BFF. HEAD обслуживается обработчиком GET. На неизвестных `/api` и `/api/*`
 * ответ JSON 404. На GET/HEAD с
 * `Accept: text/html` — HTML (`/onlineconf` и `/onlineconf/*` — админка OnlineConf после проверки
 * роли, на неизвестный адрес — со статусом 404), остальное — 404.
 * @returns обработчик запросов
 */
export function createApp(deps: AppDeps): App {
    const table: RouteTable = Object.create(null);
    table['/health'] = {
        GET: async () =>
            new Response('ok', {
                headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
            }),
    };
    table['/metrics'] = { GET: async () => upstreamMetrics() };
    table['/robots.txt'] = {
        GET: logged(
            () =>
                new Response(ROBOTS_TXT, {
                    headers: { 'Content-Type': 'text/plain; charset=UTF-8' },
                }),
        ),
    };
    for (const r of routes as readonly Route[]) {
        (table[r.path] ??= {})[r.method] = logged((req, server) => {
            if (r.idleTimeout) server.timeout(req, r.idleTimeout);
            return serveRoute(r, req);
        });
    }

    for (const [name, file] of deps.publicFiles) {
        /** Заголовки явно: у HEAD нет тела, и тип и размер BunFile без них теряются */
        const headers = { 'Content-Type': file.type, 'Content-Length': String(file.size) };
        table[`/${name}`] = { GET: logged(() => new Response(file, { headers })) };
    }

    const fallback = logged((req) => {
        const path = new URL(req.url).pathname;
        if (path === '/api' || path.startsWith('/api/')) return apiNotFound();
        const page = req.method === 'GET' || req.method === 'HEAD';
        if (!page || !req.headers.get('Accept')?.includes('text/html')) return notFound();
        if (deps.html) return deps.html(req);
        return new Response(deps.template, {
            status: pageOf(path) ? 200 : 404,
            headers: HTML_HEADERS,
        });
    });

    const download = logged(downloadFile);
    const pattern = new URLPattern({ pathname: DOWNLOAD_PATH });

    return async (req, server) => {
        const { pathname } = new URL(req.url);
        const method = req.method === 'HEAD' ? 'GET' : req.method;
        const route = method === 'GET' || method === 'POST' ? table[pathname]?.[method] : undefined;
        if (route) return route(req, server);
        if (pathname === '/health') return notFound();
        if (pattern.test({ pathname })) return download(req, server);
        return fallback(req, server);
    };
}
