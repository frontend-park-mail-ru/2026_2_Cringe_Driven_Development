// Мок Workspace для разработки интерфейса шеринга (frontend#260): права и коды — по spec/workspace,
// ручки sharing и public-link — по backend#184, пока их нет в спеке. Состояние — в памяти процесса.
// В сборку и образ BFF не попадает.

import type {
    Cell,
    Notebook,
    NotebookAccess,
    NotebookContent,
    NotebookReader,
    NotebookSharing,
} from '@cdd/schemas/types';
import { getSharedInput, MAX_READERS, updateSharingInput } from '@cdd/schemas/validate';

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

/** Ответ без тела */
const NO_CONTENT = Symbol('204');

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

    /** Меняет доступ одного пользователя; остальные читатели и ссылка не затрагиваются. */
    const patchReader = async (auth: string, body: unknown) => {
        const input = updateSharingInput(
            typeof body === 'object' && body !== null && !('notebookId' in body)
                ? { ...body, notebookId: NOTEBOOK.id }
                : undefined,
        );
        if (!input.success) throw new MockError(400, 'validation_error');
        const { login, role } = input.data;
        const wanted = login.toLowerCase();
        // поиск Identity исключает самого спрашивающего: владелец сравнивается отдельно
        if (wanted !== owner!.login.toLowerCase()) {
            if (!role) {
                sharing.readers = sharing.readers.filter((r) => r.login.toLowerCase() !== wanted);
            } else {
                const user = found.get(wanted) ?? (await identity.find(auth, login));
                if (!user) throw new MockError(400, 'unknown_login');
                found.set(wanted, user);
                // список читается после поиска: за это время его мог изменить другой запрос
                const reader: NotebookReader = { id: user.id, login: user.login, role };
                const known = sharing.readers.some((r) => r.id === user.id);
                if (!known && sharing.readers.length >= MAX_READERS)
                    throw new MockError(400, 'validation_error');
                sharing.readers = known
                    ? sharing.readers.map((r) => (r.id === user.id ? reader : r))
                    : [...sharing.readers, reader];
            }
        }
        return { readers: sharing.readers };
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

        const own =
            /^(GET|PUT|PATCH|DELETE) \/notebooks\/1(\/content|\/sharing|\/public-link)?$/.exec(
                route,
            );
        const access = accessOf(user);
        if (!own || !access) throw notFound();
        const [, method, part] = own;
        if (part === '/sharing' || part === '/public-link') {
            if (!access.can_manage_sharing) throw notFound();
            if (part === '/sharing') {
                if (method === 'GET') return { readers: sharing.readers };
                if (method === 'PATCH')
                    return patchReader(auth, await req.json().catch(() => undefined));
            } else {
                if (method === 'GET') return { link_token: sharing.link_token };
                if (method === 'PUT') {
                    sharing.link_token ??= Buffer.from(
                        crypto.getRandomValues(new Uint8Array(24)),
                    ).toString('base64url');
                    return { link_token: sharing.link_token };
                }
                if (method === 'DELETE') {
                    sharing.link_token = null;
                    return NO_CONTENT;
                }
            }
            throw notFound();
        }
        if (method !== 'GET') throw notFound();
        return part ? CONTENT : { ...notebook(access), comments_count: 0 };
    };

    return async (req) => {
        const headers = { 'Cache-Control': 'no-store' };
        try {
            const body = await handle(req);
            if (body === NO_CONTENT) return new Response(null, { status: 204, headers });
            return Response.json(body, { headers });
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
