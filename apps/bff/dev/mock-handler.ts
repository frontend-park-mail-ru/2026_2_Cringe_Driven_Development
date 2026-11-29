// Мок Workspace для разработки интерфейса шеринга (frontend#260): права, коды и формы ответов — по
// spec/workspace. Состояние — в памяти процесса. В сборку и образ BFF не попадает.

import type {
    Cell,
    Notebook,
    NotebookAccess,
    NotebookContent,
    NotebookReader,
    NotebookSharing,
} from '@cdd/schemas/types';
import { getSharedInput, updateSharingInput } from '@cdd/schemas/validate';

/** Пользователь настоящего Identity. */
export type MockUser = { id: number; login: string };

/** Что мок спрашивает у Identity от имени запроса: `auth` — его заголовок `Authorization`. */
export type Identity = {
    me(auth: string): Promise<MockUser>;
    /** Пользователь с таким логином без учёта регистра, кроме самого спрашивающего. */
    find(auth: string, login: string): Promise<MockUser | undefined>;
};

/** Ответ с ошибкой по контракту. */
export class MockError extends Error {
    /**
     * @param status HTTP-статус
     * @param code машинный код из тела `Error`
     */
    constructor(
        readonly status: number,
        readonly code: string,
    ) {
        super(code);
    }
}

const CREATED = '2026-11-29T10:00:00Z';

const INTRO = {
    id: 'intro',
    kind: 'markdown' as const,
    source: '# Градиентный спуск\n\nДемо-блокнот мока.',
};
const LOSS = { id: 'loss', kind: 'code' as const, source: 'w = 0.248\nprint("w =", w)' };
const SOURCES: Cell[] = [INTRO, LOSS];

const CONTENT: NotebookContent = {
    hash: 'mock-1',
    cells: [
        INTRO,
        {
            ...LOSS,
            outputs: [{ output_type: 'stream', name: 'stdout', text: 'w = 0.248\n' }],
            execution_count: 1,
            output_truncated: false,
        },
    ],
};

const NOTEBOOK = { id: 1, name: 'Демо: градиентный спуск' };

const FULL: NotebookAccess = {
    is_owner: true,
    can_edit: true,
    can_manage_sharing: true,
    can_comment: true,
    can_clone: true,
};

const NONE: NotebookAccess = {
    is_owner: false,
    can_edit: false,
    can_manage_sharing: false,
    can_comment: false,
    can_clone: false,
};

const notFound = () => new MockError(404, 'not_found');

/** Метаданные демо-блокнота с правами посетителя. */
const notebook = (access: NotebookAccess): Notebook => ({
    ...NOTEBOOK,
    cells: SOURCES,
    created_at: CREATED,
    updated_at: CREATED,
    access,
    cell_comments_count: {},
});

/**
 * Обработчик мока с одним демо-блокнотом. Его владелец — первый аутентифицированный пользователь.
 * @param identity настоящий Identity или подделка в тесте
 */
export function createMock(identity: Identity): (req: Request) => Promise<Response> {
    let owner: MockUser | undefined;
    let sharing: NotebookSharing = { readers: [], link_token: null };
    /** Найденные в Identity: у его поиска лимит 60 запросов в минуту */
    const found = new Map<string, MockUser>();

    /** Права посетителя без учёта ссылки; `undefined` — блокнот ему не виден. */
    const accessOf = (user: MockUser): NotebookAccess | undefined => {
        if (user.id === owner?.id) return FULL;
        const reader = sharing.readers.find((r) => r.id === user.id);
        return reader && { ...NONE, can_comment: reader.role === 'commenter', can_clone: true };
    };

    /** Заменяет настройки целиком или не меняет ничего. */
    const replace = async (auth: string, body: unknown): Promise<NotebookSharing> => {
        const input = updateSharingInput(
            typeof body === 'object' && body !== null && !('notebookId' in body)
                ? { ...body, notebookId: NOTEBOOK.id }
                : undefined,
        );
        if (!input.success) throw new MockError(400, 'validation_error');
        const readers = new Map<number, NotebookReader>();
        for (const { login, role } of input.data.readers) {
            // поиск Identity исключает самого спрашивающего: владелец сравнивается отдельно
            if (login.toLowerCase() === owner!.login.toLowerCase()) continue;
            const user = found.get(login.toLowerCase()) ?? (await identity.find(auth, login));
            if (!user) throw new MockError(400, 'unknown_login');
            found.set(login.toLowerCase(), user);
            readers.set(user.id, { id: user.id, login: user.login, role });
        }
        const token =
            sharing.link_token ??
            Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');
        sharing = { readers: [...readers.values()], link_token: input.data.link ? token : null };
        return sharing;
    };

    const handle = async (req: Request): Promise<unknown> => {
        const auth = req.headers.get('Authorization');
        if (!auth) throw new MockError(401, 'unauthorized');
        const user = await identity.me(auth);
        owner ??= user;
        const path = new URL(req.url).pathname.replace(/^\/api\/v1/, '');
        const route = `${req.method} ${path}`;

        if (route === 'GET /runtime-sessions/active') return { active_session: null };
        if (route === 'GET /notebooks') {
            const items =
                user.id === owner.id
                    ? [
                          {
                              ...NOTEBOOK,
                              updated_at: CREATED,
                              cells_count: SOURCES.length,
                              preview_code: LOSS.source,
                              has_active_session: false,
                              comments_count: 0,
                          },
                      ]
                    : [];
            return {
                items,
                next_cursor: null,
                matched_count: items.length,
                total_count: items.length,
            };
        }

        const shared = /^GET \/shared\/([^/]+)(\/content)?$/.exec(route);
        if (shared) {
            if (!getSharedInput({ token: shared[1] }).success)
                throw new MockError(400, 'validation_error');
            if (shared[1] !== sharing.link_token) throw notFound();
            if (shared[2]) return CONTENT;
            return { ...notebook(accessOf(user) ?? NONE), comments_count: 0 };
        }

        const own = /^(GET|PUT) \/notebooks\/1(\/content|\/sharing)?$/.exec(route);
        const access = accessOf(user);
        if (!own || !access) throw notFound();
        const [, method, part] = own;
        if (part === '/sharing') {
            if (!access.can_manage_sharing) throw notFound();
            if (method === 'GET') return sharing;
            return replace(auth, await req.json().catch(() => undefined));
        }
        if (method !== 'GET') throw notFound();
        return part ? CONTENT : { ...notebook(access), comments_count: 0 };
    };

    return async (req) => {
        const headers = { 'Cache-Control': 'no-store' };
        try {
            return Response.json(await handle(req), { headers });
        } catch (error) {
            const known = error instanceof MockError ? error : new MockError(500, 'internal');
            if (known !== error) console.error(error);
            return Response.json(
                { code: known.code, message: known.code },
                { status: known.status, headers },
            );
        }
    };
}
