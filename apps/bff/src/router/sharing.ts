import {
    getSharedInput,
    getSharingInput,
    publicLinkInput,
    updateSharingInput,
} from '@cdd/schemas/validate';

import type { Go } from '../go/api.ts';
import { GoError } from '../go/errors.ts';
import { route } from '../http.ts';
import { loadSharedNotebook } from '../notebook.ts';

/**
 * Читатели или `null`: их логины Workspace берёт из Identity, и такой сбой не должен ни прятать
 * ссылку, ни выдавать уже сделанную запись за неудачу.
 */
async function readersOrNull(go: Go, id: number) {
    try {
        return (await go.getReaders(id)).readers;
    } catch (error) {
        const unavailable =
            error instanceof GoError &&
            (error.kind === 'network' || error.kind === 'timeout' || (error.status ?? 0) >= 500);
        if (unavailable) return null;
        throw error;
    }
}

/**
 * Доступ к блокноту: настройки владельца и открытие по публичной ссылке. Права проверяет Go;
 * `noStore` — чтобы после отзыва доступа ответ не пришёл из кэша. Каждая запись — одна запись в Go
 * только о выбранном читателе или о ссылке: из снимка диалога ничего не отправляется.
 */
export const sharing = [
    route({
        method: 'GET',
        path: '/api/sharing/get',
        access: 'authed',
        noStore: true,
        input: { from: 'query', validate: getSharingInput },
        handle: async ({ go }, { notebookId }) => {
            const [readers, { link_token }] = await Promise.all([
                readersOrNull(go, notebookId),
                go.getPublicLink(notebookId),
            ]);
            return { readers, link_token };
        },
    }),
    /** Роль одного пользователя; `400 unknown_login` ничего не меняет. */
    route({
        method: 'POST',
        path: '/api/sharing/update',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: updateSharingInput },
        handle: async ({ go }, { notebookId, login, role }) => {
            await go.updateReader(notebookId, { login, role });
            return { readers: await readersOrNull(go, notebookId) };
        },
    }),
    route({
        method: 'POST',
        path: '/api/sharing/link/create',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: publicLinkInput },
        handle: ({ go }, { notebookId }) => go.createPublicLink(notebookId),
    }),
    route({
        method: 'POST',
        path: '/api/sharing/link/delete',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: publicLinkInput },
        handle: async ({ go }, { notebookId }) => {
            await go.deletePublicLink(notebookId);
            return { link_token: null };
        },
    }),
    route({
        method: 'GET',
        path: '/api/shared/get',
        access: 'authed',
        noStore: true,
        input: { from: 'query', validate: getSharedInput },
        handle: ({ go }, { token }) => loadSharedNotebook(go, token),
    }),
] as const;
