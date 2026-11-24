import { createClient, type Transport } from '@cdd-team/http-client';
import type { GoPaths } from '@cdd/schemas/types';

import { env } from '../env.ts';
import { GoError } from './errors.ts';

/** Таймаут вызова Go: до конца чтения тела ответа. */
const GO_TIMEOUT_MS = 5000;

/**
 * Запрос к Go: дописывает адрес Go (`GO_API_URL`) к пути операции, ставит `X-BFF-Key` (если задан
 * `BFF_KEY`) и таймаут вместе с сигналом вызывающего кода. Ответ не разбирает и HTTP-статусы не
 * толкует. `Authorization` и `X-Request-ID` передаёт вызывающий код.
 * @param path путь операции с query, например `/notebooks/1/content`
 * @param init запрос
 * @param timeoutMs таймаут до конца чтения тела; `null` — без таймаута
 * @returns ответ Go как есть
 */
export const goFetch = (
    path: string,
    init: RequestInit,
    timeoutMs: number | null,
): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (env.BFF_KEY) headers.set('X-BFF-Key', env.BFF_KEY);
    const signals = [
        ...(init.signal ? [init.signal] : []),
        ...(timeoutMs === null ? [] : [AbortSignal.timeout(timeoutMs)]),
    ];
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    return fetch(`${env.GO_API_URL}${path}`, { ...init, headers, signal });
};

/** Транспорт общего клиента к Go: {@link goFetch} с обычным таймаутом. */
const bearerFetch: Transport = (path, init) => goFetch(path, init, GO_TIMEOUT_MS);

const client = createClient<GoPaths>({ transport: bearerFetch });

/**
 * Ошибка вызова Go для вызывающего кода: таймаут - `GoError('timeout')`, внешняя отмена (`AbortError`)
 * — как есть, прочие сбои отправки и чтения тела - `GoError('network')`.
 * @param err исключение транспорта или чтения ответа
 * @returns ошибка, которую нужно бросить
 */
export const toGoError = (err: unknown): unknown => {
    const name = err instanceof Error ? err.name : '';
    if (name === 'AbortError') return err;
    if (name === 'TimeoutError') {
        return new GoError('timeout', 'Go не ответил вовремя');
    }
    return new GoError('network', 'Go недоступен');
};

/**
 * Вызов операции Go общим клиентом: таймаут и сетевой сбой, в том числе при чтении тела, —
 * `GoError` вида `timeout` и `network`. HTTP-ошибки возвращаются результатом: их толкует `unwrap`.
 */
export const go: typeof client.request = (...args) =>
    client.request(...args).catch((err: unknown) => {
        throw toGoError(err);
    });

/**
 * `init` вызова Go без сессии: только `X-Request-ID`.
 * @param requestId `X-Request-ID` для Go
 * @returns `init` для `go`
 */
export const withRequestId = (requestId?: string): RequestInit => ({
    headers: requestId ? { 'X-Request-ID': requestId } : {},
});
