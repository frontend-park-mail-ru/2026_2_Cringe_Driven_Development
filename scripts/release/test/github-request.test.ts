import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { api, graphql } from '../github.ts';

const token = 'token-SECRET-MARKER';
const secret = 'https://assets.example/?sig=URL-SECRET-MARKER';
const requestId = 'FE63:10B:AFE:BC1:67400000';
const fetchBefore = globalThis.fetch;
const repoBefore = process.env.GITHUB_REPOSITORY;
const tokenBefore = process.env.GITHUB_TOKEN;
const epoch = Date.parse('2026-01-01T00:00:00Z');

let now: number;
let delaysMs: number[];
let signals: (AbortSignal | null | undefined)[];
let logs: string[];
let clock: ReturnType<typeof spyOn<typeof Date, 'now'>>;
let sleep: ReturnType<typeof spyOn<typeof Bun, 'sleep'>>;
let warn: ReturnType<typeof spyOn<typeof console, 'warn'>>;

beforeEach(() => {
    process.env.GITHUB_REPOSITORY = 'example/repo';
    process.env.GITHUB_TOKEN = token;
    now = epoch;
    delaysMs = [];
    signals = [];
    logs = [];
    clock = spyOn(Date, 'now').mockImplementation(() => now);
    sleep = spyOn(Bun, 'sleep').mockImplementation(async (ms) => {
        delaysMs.push(Number(ms));
        now += Number(ms);
    });
    warn = spyOn(console, 'warn').mockImplementation((...args) => logs.push(args.join(' ')));
});

afterEach(() => {
    globalThis.fetch = fetchBefore;
    if (repoBefore === undefined) delete process.env.GITHUB_REPOSITORY;
    else process.env.GITHUB_REPOSITORY = repoBefore;
    if (tokenBefore === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = tokenBefore;
    clock.mockRestore();
    sleep.mockRestore();
    warn.mockRestore();
});

function responses(...items: (() => Response)[]) {
    globalThis.fetch = (async (_url, init) => {
        signals.push(init?.signal);
        const next = items.shift();
        if (!next) throw new Error('Лишняя отправка запроса');
        return next();
    }) as typeof fetch;
}

const ok = () => Response.json({ value: 42 });
const restError =
    (status: number, headers?: Record<string, string>, message = secret) =>
    () =>
        Response.json(
            { message },
            { status, headers: { 'x-github-request-id': requestId, ...headers } },
        );
const query = () => graphql<{ value: number }>('query ReleaseProject { value }', { secret }, token);
const graphOk = () => Response.json({ data: { value: 42 } });
const graphRate = () =>
    Response.json(
        { errors: [{ type: 'RATE_LIMITED', message: secret }] },
        { headers: { 'retry-after': '0', 'x-github-request-id': requestId } },
    );
const get = () => api<{ value: number }>('/pulls/323?cursor=' + secret);

test.each([
    {
        name: 'временный HTTP-сбой',
        failures: [restError(500), restError(504)],
        delays: [1000, 2000],
    },
    { name: '429', failures: [restError(429, { 'retry-after': '5' })], delays: [5000] },
    {
        name: 'более поздний reset на границе бюджета',
        failures: [
            restError(403, {
                'retry-after': '10',
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': '1767225690',
            }),
        ],
        delays: [90000],
    },
    {
        name: 'secondary limit',
        failures: [restError(403, {}, 'You have exceeded a secondary rate limit. ' + secret)],
        delays: [60000],
    },
    {
        name: 'обрыв при чтении тела',
        failures: [
            () =>
                new Response(
                    new ReadableStream({
                        start(controller) {
                            controller.error(new TypeError(secret));
                        },
                    }),
                    { headers: { 'x-github-request-id': requestId } },
                ),
        ],
        delays: [1000],
    },
    {
        name: 'таймаут отправки',
        failures: [
            () => {
                throw new DOMException(secret, 'TimeoutError');
            },
        ],
        delays: [1000],
    },
])('REST восстанавливается после $name', async ({ failures, delays }) => {
    responses(...failures, ok);
    expect(await get()).toEqual({ value: 42 });
    expect(signals).toHaveLength(failures.length + 1);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
    expect(new Set(signals).size).toBe(signals.length);
    expect(delaysMs).toEqual([...delays]);
    expect(logs.at(-1)).toContain('decision=recovered');
    expect(logs[0]).toContain('operation=GET-pulls');
    expect(logs[0]).toContain('pr=323');
    expect(logs.join('\n')).not.toContain('SECRET-MARKER');
});

test.each([
    {
        name: 'reset на 91-й секунде',
        failures: [
            restError(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1767225691' }),
        ],
        delays: [],
        reason: 'category=rate-limit',
        extra: 'retryAt=2026-01-01T00:01:31.000Z',
    },
    {
        name: 'вторая пауза без срока',
        failures: [restError(429), restError(429)],
        delays: [60000],
        reason: 'category=rate-limit',
        extra: 'retryAt=2026-01-01T00:03:00.000Z',
    },
    {
        name: 'обычный 403 с некорректным Retry-After',
        failures: [restError(403, { 'retry-after': '0oops', 'x-ratelimit-reset': '1767225691' })],
        delays: [],
        reason: 'category=http',
        extra: 'stage=response',
    },
    {
        name: 'невалидный JSON',
        failures: [() => new Response(secret, { headers: { 'x-github-request-id': requestId } })],
        delays: [],
        reason: 'category=invalid-json',
        extra: 'stage=body',
    },
])('REST завершает запрос при $name', async ({ failures, delays, reason, extra }) => {
    responses(...failures);
    let failure: unknown;
    await get().catch((error: unknown) => {
        failure = error;
    });
    expect(signals).toHaveLength(failures.length);
    expect(delaysMs).toEqual([...delays]);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain(reason);
    expect(String(failure)).toContain(extra);
    expect(String(failure)).toContain('requestId=' + requestId);
    expect(logs.at(-1)).toContain('decision=stop');
    expect([String(failure), ...logs].join('\n')).not.toContain('SECRET-MARKER');
});

test('GraphQL query восстанавливается после RATE_LIMITED при HTTP 200', async () => {
    responses(graphRate, graphOk);
    expect(await query()).toEqual({ value: 42 });
    expect(signals).toHaveLength(2);
    expect(delaysMs).toEqual([0]);
    expect(logs[0]).toContain('operation=ReleaseProject');
    expect(logs[0]).toContain('status=200');
    expect(logs[0]).toContain('delayMs=0');
});

test.each([
    {
        name: 'REST POST',
        invoke: () => api('/releases', { method: 'POST' }),
        response: restError(503),
        category: 'http',
    },
    {
        name: 'GraphQL mutation',
        invoke: () => graphql('mutation UpdateReleaseStatus { value }', { secret }, token),
        response: graphRate,
        category: 'rate-limit',
    },
    {
        name: 'GraphQL с отказом в доступе',
        invoke: query,
        response: () =>
            Response.json({
                errors: [{ type: 'RATE_LIMITED' }, { type: 'FORBIDDEN', message: secret }],
            }),
        category: 'graphql',
    },
    {
        name: 'GraphQL неизвестного вида',
        invoke: () => graphql('{ value }', { secret }, token),
        response: graphRate,
        category: 'rate-limit',
    },
])('$name отправляет запрос один раз', async ({ invoke, response, category }) => {
    responses(response);
    await expect(invoke()).rejects.toThrow('category=' + category);
    expect(signals).toHaveLength(1);
    expect(delaysMs).toEqual([]);
    expect(logs.join('\n')).not.toContain('SECRET-MARKER');
});

test('обычный успех не оставляет диагностики', async () => {
    responses(ok);
    expect(await get()).toEqual({ value: 42 });
    expect(logs).toEqual([]);
});

test('три обрыва не ведут к четвёртой отправке; новая попытка получает 20 секунд', async () => {
    const timeout = spyOn(AbortSignal, 'timeout');
    try {
        const cut = () => {
            throw new TypeError(secret);
        };
        responses(cut, cut, cut);
        await expect(get()).rejects.toThrow('category=network');
        expect(signals).toHaveLength(3);
        expect(timeout.mock.calls).toEqual([[20000], [20000], [20000]]);
        expect(delaysMs).toEqual([1000, 2000]);
        expect(logs.at(-1)).toContain('attempt=3 decision=stop');
    } finally {
        timeout.mockRestore();
    }
});

test('время запроса не вычитается из бюджета, Retry-After может быть HTTP-датой', async () => {
    responses(() => {
        now += 19000;
        return restError(403, { 'retry-after': 'Thu, 01 Jan 2026 00:01:49 GMT' })();
    }, ok);
    expect(await get()).toEqual({ value: 42 });
    expect(delaysMs).toEqual([90000]);
    expect(signals).toHaveLength(2);
});

test('Retry-After не расходует первую резервную паузу для лимита без срока', async () => {
    responses(restError(429, { 'retry-after': '5' }), restError(429), ok);
    expect(await get()).toEqual({ value: 42 });
    expect(delaysMs).toEqual([5000, 60000]);
    expect(signals).toHaveLength(3);
});

test.each([
    { env: 'GITHUB_API_URL', invoke: get, operation: 'GET-pulls' },
    { env: 'GITHUB_GRAPHQL_URL', invoke: query, operation: 'ReleaseProject' },
])('ошибка конфигурации $env не раскрывает URL', async ({ env, invoke, operation }) => {
    const previous = process.env[env];
    process.env[env] = 'https://user:CONFIG-SECRET-MARKER@[bad-host';
    responses();
    try {
        const error = await invoke().catch((failure: unknown) => failure);
        expect(Bun.inspect(error)).not.toContain('CONFIG-SECRET-MARKER');
        expect(String(error)).toContain('operation=' + operation);
        expect(String(error)).toContain('category=invalid-endpoint');
        expect(logs[0]).toContain('decision=stop');
        expect(logs.join('\n')).not.toContain('CONFIG-SECRET-MARKER');
        expect(signals).toHaveLength(0);
        expect(delaysMs).toEqual([]);
    } finally {
        if (previous === undefined) delete process.env[env];
        else process.env[env] = previous;
    }
});
