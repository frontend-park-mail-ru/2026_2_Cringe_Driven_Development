import type { Validator } from '@cdd/schemas/validate';

import { env } from '../env.ts';
import type { Session } from '../session/session.ts';
import { GoError } from './errors.ts';
import { createGoFetch, GO_TIMEOUT_MS } from './fetch.ts';
import { observeUpstream } from './metrics.ts';
import { toGoError } from './request.ts';
import { workspaceCheckResponse } from './responses.ts';

/** Таймаут файловой команды: Go ждёт заголовков агента до 30 с. */
const COMMAND_TIMEOUT_MS = 35_000;
const fetchWorkspace = observeUpstream(
    'workspace',
    createGoFetch(env.WORKSPACE_API_URL, env.BFF_KEY, env.workspaceTls),
);

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

/** Код ошибки файлов: `{ code }` от Go, `{ error: { code } }` или `{ detail }` от агента. */
const errorCode = (body: unknown): string | undefined => {
    if (!isObject(body)) return undefined;
    const code = isObject(body.error) ? body.error.code : (body.code ?? body.detail);
    return typeof code === 'string' ? code : undefined;
};

/**
 * Отказ файлового маршрута Go.
 * @param status статус ответа
 * @param body разобранное тело или `undefined`, если это не JSON
 */
export const filesError = (status: number, body: unknown): GoError =>
    new GoError('http', `Go ответил ${status}`, { status, code: errorCode(body) });

/** Статус отказа, который агент вернул внутри ответа 200: как у тех же кодов вне конверта. */
const STATUS = new Map([
    ['workspace_closed', 410],
    ['runtime_not_ready', 503],
    ['rate_limited', 429],
]);

/**
 * Запрос к файлам runtime-сессии в Go от имени пользователя. Тело ответа не читает.
 * @param session сессия запроса
 * @param sessionId runtime-сессия
 * @param tail путь после `/workspace/` с query
 * @param init метод, тело, заголовки и сигнал отмены
 * @param timeoutMs таймаут до конца тела; `null` — без таймаута
 * @returns ответ Go как есть
 */
export const filesFetch = (
    session: Session,
    sessionId: string,
    tail: string,
    init: RequestInit,
    timeoutMs: number | null,
): Promise<Response> =>
    session.call((auth) => {
        const headers = new Headers(init.headers);
        for (const [key, value] of new Headers(auth.headers)) headers.set(key, value);
        return fetchWorkspace(
            `/runtime-sessions/${sessionId}/workspace/${tail}`,
            { ...init, headers },
            timeoutMs,
        ).catch((err: unknown) => {
            throw toGoError(err);
        });
    });

/**
 * JSON-ответ файлового маршрута Go: не 200 — отказ с кодом, 200 не по контракту — `unexpected`.
 * @param res ответ Go
 * @param validate проверка тела
 */
export async function filesJson<T>(res: Response, validate: Validator<T>): Promise<T> {
    const text = await res.text().catch((err: unknown) => {
        throw toGoError(err);
    });
    let body: unknown;
    try {
        body = JSON.parse(text);
    } catch {
        body = undefined;
    }
    if (res.status !== 200) throw filesError(res.status, body);
    const parsed = validate(body);
    if (!parsed.success) throw new GoError('unexpected', 'Файлы: ответ Go не по контракту');
    return parsed.data;
}

/** Конверт ответа команды: результат проверяет вызывающий код. */
const envelope: Validator<Record<string, unknown>> = (input) =>
    isObject(input)
        ? { success: true, data: input }
        : { success: false, issues: [{ path: [], message: 'Ожидался объект' }] };

/**
 * Файловая команда: конверт протокола собирает BFF, отказ внутри ответа 200 становится ошибкой.
 * @param session сессия запроса
 * @param sessionId runtime-сессия
 * @param socketId подписчик: вкладка браузера
 * @param command тип и поля команды
 * @param validate проверка результата
 * @returns результат команды
 */
export async function filesCommand<T>(
    session: Session,
    sessionId: string,
    socketId: string,
    command: { type: string } & Record<string, unknown>,
    validate: Validator<T>,
): Promise<T> {
    const check = await filesFetch(session, sessionId, 'check', { method: 'GET' }, GO_TIMEOUT_MS);
    const { workspace_generation, ready } = await filesJson(check, workspaceCheckResponse);
    if (!ready) throw filesError(503, { code: 'runtime_not_ready' });

    const res = await filesFetch(
        session,
        sessionId,
        'command',
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Workspace-Socket': socketId },
            body: JSON.stringify({
                ...command,
                protocol_version: 1,
                request_id: crypto.randomUUID(),
                session_id: sessionId,
                workspace_generation,
            }),
        },
        COMMAND_TIMEOUT_MS,
    );
    const body = await filesJson(res, envelope);
    if (body.error !== undefined) {
        throw filesError(STATUS.get(errorCode(body) ?? '') ?? 409, body);
    }
    const parsed = validate(body.result);
    if (!parsed.success) throw new GoError('unexpected', 'Файлы: результат не по контракту');
    return parsed.data;
}
