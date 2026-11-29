import { errorBody, ApiError, toApiError } from './errors.ts';
import { GoError } from './go/errors.ts';
import { filesFetch, filesJson } from './go/files.ts';
import { workspaceDoneResponse } from './go/responses.ts';
import { logApiError, type Server } from './log.ts';
import { createSession, type Session } from './session/session.ts';

/** Путь скачивания файла окружения. */
export const DOWNLOAD_PATH = '/api/runtime-sessions/:id/files/downloads/:transferId';

const route = new URLPattern({ pathname: DOWNLOAD_PATH });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Заголовки ответа Go, которые видит браузер. */
const PASSED = [
    'Content-Type',
    'Content-Disposition',
    'Content-Range',
    'Content-Length',
    'Accept-Ranges',
    'ETag',
    'X-Content-Type-Options',
];

/**
 * Скачивание файла окружения штатным загрузчиком браузера. `X-CSRF` он поставить не может: чужой
 * сайт отсекает `Sec-Fetch-Site`. Тело Go отдаётся потоком как есть: `Response` с `type: 'direct'`
 * читал бы файл без учёта скорости получателя.
 * @param req запрос браузера
 * @param server сервер, принявший запрос
 * @returns поток файла или JSON с ошибкой
 */
export async function downloadFile(
    req: Request,
    server: Pick<Server, 'timeout'>,
): Promise<Response> {
    const headers = new Headers({ 'Cache-Control': 'private, no-store' });
    let session: Session | undefined;
    try {
        const params = route.exec(req.url)?.pathname.groups;
        const { id, transferId } = params ?? {};
        if (
            req.method !== 'GET' ||
            !id ||
            !transferId ||
            !UUID.test(id) ||
            !UUID.test(transferId)
        ) {
            throw new ApiError(404, 'Нет такого метода API');
        }
        const site = req.headers.get('Sec-Fetch-Site');
        if (site !== null && site !== 'same-origin' && site !== 'none') {
            throw new ApiError(403, 'CSRF', { appCode: 'csrf_invalid' });
        }
        session = await createSession(req);
        headers.set('X-Request-ID', session.requestId);
        // простой и обрыв ограничивает Go: 60 с без движения
        server.timeout(req, 0);
        const asked = new Headers({ 'Accept-Encoding': 'identity' });
        for (const name of ['Range', 'If-Range']) {
            const value = req.headers.get(name);
            if (value) asked.set(name, value);
        }
        const res = await filesFetch(
            session,
            id,
            `transfers/${transferId}/download`,
            { method: 'GET', headers: asked, signal: req.signal },
            null,
        );
        session.setCookies(headers);
        if (![200, 206, 416].includes(res.status)) {
            await filesJson(res, workspaceDoneResponse);
            throw new GoError('unexpected', 'Скачивание: ответ Go не по контракту');
        }
        for (const name of PASSED) {
            const value = res.headers.get(name);
            if (value) headers.set(name, value);
        }
        return new Response(res.body, { status: res.status, headers });
    } catch (e) {
        const error = toApiError(e);
        logApiError(req, error);
        session?.setCookies(headers);
        headers.set('Content-Type', 'application/json');
        return new Response(JSON.stringify(errorBody(error)), { status: error.status, headers });
    }
}
