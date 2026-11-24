// Только для тестов: cookie действующей сессии.
import { SESSION_COOKIE } from '../session/cookies.ts';
import { sealSession } from '../session/crypto.ts';
import { createSession, type Session } from '../session/session.ts';

/** Значение заголовка `Cookie` с действующей сессией. */
export async function cookie(): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const value = await sealSession({
        access: 'access-token',
        refresh: 'refresh-token',
        accessExp: exp,
        refreshExp: exp,
    });
    return `${SESSION_COOKIE}=${value}`;
}

/** Действующая сессия запроса. */
export const session = async (): Promise<Session> =>
    createSession(new Request('http://bff/', { headers: { Cookie: await cookie() } }));
