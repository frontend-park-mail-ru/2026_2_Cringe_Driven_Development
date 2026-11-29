import { isSha, ReleaseError } from './env.ts';

/** Идентификаторы проверяемого объекта, доступные до запроса. */
export interface GitHubTarget {
    pr?: number;
    issue?: number;
    sha?: string;
    asset?: string;
}

/** Семантика отправки и безопасное имя для диагностики. */
export interface GitHubOperation extends GitHubTarget {
    kind: 'read' | 'write' | 'unknown';
    operation: string;
    timeoutMs?: number;
}

/** Время и ожидание для общего бюджета повторов. */
export interface RetryClock {
    now(): number;
    sleep(ms: number): Promise<void>;
}

interface Failure {
    stage: 'request' | 'response' | 'body';
    category:
        | 'timeout'
        | 'network'
        | 'http'
        | 'rate-limit'
        | 'invalid-json'
        | 'graphql'
        | 'invalid-endpoint'
        | 'invalid-response'
        | 'integrity-size'
        | 'integrity-digest';
    status?: number;
    requestId?: string;
    retryAfterMs?: number;
    retryAt?: number;
}

/** Причина сбоя без текста ответа и исходного исключения транспорта. */
export class GitHubRequestError extends ReleaseError {
    constructor(readonly details: Failure) {
        super(failureFields(details));
    }
}

/** Итог запроса с сообщением из разрешённых полей диагностики. */
export class GitHubOperationError extends ReleaseError {}

const MAX_DATE = 8.64e15;
const clockDefault: RetryClock = {
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
};

function operationFields(context: GitHubOperation): string {
    const { operation, pr, issue, sha, asset } = context;
    return [
        'operation=' + (/^[A-Za-z_][A-Za-z0-9_-]{0,79}$/.test(operation) ? operation : 'GitHub'),
        pr && Number.isSafeInteger(pr) && pr > 0 ? 'pr=' + pr : '',
        issue && Number.isSafeInteger(issue) && issue > 0 ? 'issue=' + issue : '',
        sha && isSha(sha) ? 'sha=' + sha : '',
        asset && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(asset) ? 'asset=' + asset : '',
    ]
        .filter(Boolean)
        .join(' ');
}

function failureFields({ stage, category, status, requestId }: Failure): string {
    return [
        'stage=' + stage,
        'category=' + category,
        status && Number.isInteger(status) && status >= 100 && status <= 599
            ? 'status=' + status
            : '',
        requestId &&
        /^[A-Fa-f0-9]+(?::[A-Fa-f0-9]+){1,5}$/.test(requestId) &&
        requestId.length <= 80
            ? 'requestId=' + requestId
            : '',
    ]
        .filter(Boolean)
        .join(' ');
}

function retryDelay(details: Failure, now: number, attempt: number, fallbackDelay: number) {
    if (details.category === 'rate-limit') {
        const { retryAfterMs, retryAt } = details;
        if (retryAfterMs === undefined && retryAt === undefined) return fallbackDelay;
        return Math.max(0, retryAfterMs ?? 0, (retryAt ?? now) - now);
    }
    if (
        details.category === 'network' ||
        details.category === 'timeout' ||
        (details.category === 'http' && [500, 502, 503, 504].includes(details.status ?? 0))
    )
        return attempt === 1 ? 1_000 : 2_000;
    return undefined;
}

/** Повторы чтения с единым бюджетом пауз и новым таймаутом каждой отправки. */
export async function runGitHubRequest<T>(
    context: GitHubOperation,
    send: (signal: AbortSignal) => Promise<T>,
    clock: RetryClock = clockDefault,
): Promise<T> {
    const operation = operationFields(context);
    const maxAttempts = context.kind === 'read' ? 3 : 1;
    let budget = 90_000;
    let fallbackDelay = 60_000;
    for (let attempt = 1; ; attempt++) {
        try {
            const result = await send(AbortSignal.timeout(context.timeoutMs ?? 20_000));
            if (attempt > 1)
                console.warn(`GitHub ${operation} attempt=${attempt} decision=recovered`);
            return result;
        } catch (error) {
            const details: Failure =
                error instanceof GitHubRequestError
                    ? error.details
                    : { stage: 'request', category: 'invalid-response' };
            const now = clock.now();
            const delay = retryDelay(details, now, attempt, fallbackDelay);
            const retry = attempt < maxAttempts && delay !== undefined && delay <= budget;
            const timing =
                delay !== undefined && (retry || details.category === 'rate-limit')
                    ? ` delayMs=${delay} retryAt=${new Date(Math.min(MAX_DATE, now + delay)).toISOString()}`
                    : '';
            const message = `GitHub ${operation} ${failureFields(details)} attempt=${attempt} decision=${retry ? 'retry' : 'stop'}${timing}`;
            console.warn(message);
            if (!retry) throw new GitHubOperationError(message);
            if (
                details.category === 'rate-limit' &&
                details.retryAfterMs === undefined &&
                details.retryAt === undefined
            )
                fallbackDelay = 120_000;
            budget -= delay;
            await clock.sleep(delay);
        }
    }
}

function httpDetails(res: Response) {
    return { status: res.status, requestId: res.headers.get('x-github-request-id') ?? undefined };
}

function limitTiming(res: Response) {
    const retryAfter = res.headers.get('retry-after') ?? '';
    const retryAfterMs = /^\d+$/.test(retryAfter)
        ? Math.min(MAX_DATE, Number(retryAfter) * 1000)
        : undefined;
    const retryDate =
        /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(
            retryAfter,
        )
            ? Date.parse(retryAfter)
            : NaN;
    const exhausted = res.headers.get('x-ratelimit-remaining') === '0';
    const reset = res.headers.get('x-ratelimit-reset') ?? '';
    const resetAt =
        exhausted && /^\d+$/.test(reset) ? Math.min(MAX_DATE, Number(reset) * 1000) : -Infinity;
    const retryAt = Math.max(resetAt, Number.isFinite(retryDate) ? retryDate : -Infinity);
    return { exhausted, retryAfterMs, retryAt: Number.isFinite(retryAt) ? retryAt : undefined };
}

function rateLimit(
    res: Response,
    timing: ReturnType<typeof limitTiming>,
    stage: 'response' | 'body',
) {
    return new GitHubRequestError({
        ...httpDetails(res),
        stage,
        category: 'rate-limit',
        retryAfterMs: timing.retryAfterMs,
        retryAt: timing.retryAt,
    });
}

/** Выполняет операцию сети или чтения тела в границах текущего таймаута. */
export async function gitHubTransfer<T>(
    action: () => Promise<T>,
    signal: AbortSignal,
    res?: Response,
): Promise<T> {
    try {
        return await action();
    } catch (error) {
        throw new GitHubRequestError({
            ...(res && httpDetails(res)),
            stage: res ? 'body' : 'request',
            category:
                signal.aborted || (error instanceof Error && error.name === 'TimeoutError')
                    ? 'timeout'
                    : 'network',
        });
    }
}

/** Проверяет HTTP-статус и распознаёт признаки лимита без вывода тела. */
export async function checkGitHubHttp(res: Response, signal: AbortSignal): Promise<void> {
    if (res.ok) return;
    if (res.status === 429 || res.status === 403) {
        const timing = limitTiming(res);
        if (
            res.status === 429 ||
            timing.exhausted ||
            timing.retryAfterMs !== undefined ||
            timing.retryAt !== undefined
        )
            throw rateLimit(res, timing, 'response');
        const body: unknown = await readGitHubJson(res, signal).catch((error: unknown) => {
            if (error instanceof GitHubRequestError && error.details.category === 'invalid-json')
                return undefined;
            throw error;
        });
        if (
            body &&
            typeof body === 'object' &&
            'message' in body &&
            typeof body.message === 'string' &&
            /^You have exceeded a secondary rate limit\b/i.test(body.message)
        )
            throw rateLimit(res, timing, 'response');
    }
    throw new GitHubRequestError({ ...httpDetails(res), stage: 'response', category: 'http' });
}

/** Разбирает JSON отдельно от загрузки тела: ошибка синтаксиса постоянна. */
export async function readGitHubJson(res: Response, signal: AbortSignal): Promise<unknown> {
    const body = await gitHubTransfer(() => res.text(), signal, res);
    try {
        return JSON.parse(body);
    } catch {
        throw new GitHubRequestError({
            ...httpDetails(res),
            stage: 'body',
            category: 'invalid-json',
        });
    }
}

/** Проверяет оболочку GraphQL и распознаёт ответ, целиком состоящий из ошибок лимита. */
export function readGitHubGraphql<T>(result: unknown, res: Response): T {
    if (result && typeof result === 'object') {
        if ('errors' in result && Array.isArray(result.errors) && result.errors.length) {
            if (
                result.errors.every((error: unknown) => {
                    if (!error || typeof error !== 'object') return false;
                    const type = 'type' in error ? error.type : undefined;
                    const extensions = 'extensions' in error ? error.extensions : undefined;
                    const code =
                        extensions && typeof extensions === 'object' && 'code' in extensions
                            ? extensions.code
                            : undefined;
                    return (
                        (type === 'RATE_LIMITED' && code === undefined) ||
                        (code === 'RATE_LIMITED' && (type === undefined || type === 'RATE_LIMITED'))
                    );
                })
            )
                throw rateLimit(res, limitTiming(res), 'body');
        } else if (
            (!('errors' in result) || Array.isArray(result.errors)) &&
            'data' in result &&
            result.data &&
            typeof result.data === 'object' &&
            !Array.isArray(result.data)
        ) {
            return result.data as T;
        }
    }
    throw new GitHubRequestError({ ...httpDetails(res), stage: 'body', category: 'graphql' });
}
