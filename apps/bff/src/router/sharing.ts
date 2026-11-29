import { getSharedInput, getSharingInput, updateSharingInput } from '@cdd/schemas/validate';

import { route } from '../http.ts';
import { loadSharedNotebook } from '../notebook.ts';

/**
 * Доступ к блокноту: настройки владельца и открытие по публичной ссылке. Права проверяет Go;
 * `noStore` — чтобы после отзыва доступа ответ не пришёл из кэша.
 */
export const sharing = [
    route({
        method: 'GET',
        path: '/api/sharing/get',
        access: 'authed',
        noStore: true,
        input: { from: 'query', validate: getSharingInput },
        handle: ({ go }, { notebookId }) => go.getSharing(notebookId),
    }),
    /** Настройки заменяются целиком; `400 unknown_login` ничего не меняет. */
    route({
        method: 'POST',
        path: '/api/sharing/update',
        access: 'authed',
        noStore: true,
        input: { from: 'json', validate: updateSharingInput },
        handle: ({ go }, { notebookId, readers, link }) =>
            go.putSharing(notebookId, { readers, link }),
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
