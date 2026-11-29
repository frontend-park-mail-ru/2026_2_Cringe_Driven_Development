import type { NotebookSharing } from '@cdd/schemas/types';
import { api } from '@api/bff';
import { sharingInput, type Change } from './state';

/** Настройки на сервере уже не те, что в диалоге: изменение не отправлено */
export class StaleSharing extends Error {
    /** @param current настройки с сервера */
    constructor(readonly current: NotebookSharing) {
        super('stale sharing');
    }
}

/** Последнее отправленное изменение настроек */
let saving: Promise<unknown> = Promise.resolve();

const read = (notebookId: number) =>
    api('GET', '/api/sharing/get', { params: { query: { notebookId } } });

/** Отпечаток настроек: порядок читателей значения не имеет. */
const fingerprint = ({ readers, link_token }: NotebookSharing): string =>
    JSON.stringify([
        link_token,
        readers.map(({ id, login, role }) => `${id} ${login} ${role}`).toSorted(),
    ]);

/** Настройки доступа блокнота. */
export async function loadSharing(notebookId: number): Promise<NotebookSharing> {
    // диалог открыли заново во время запроса: до его конца сервер может отдать прежние настройки
    await saving.catch(() => {});
    return read(notebookId);
}

/**
 * Применяет одно изменение к настройкам. Запись заменяет их целиком, поэтому сначала настройки
 * перечитываются: из устаревшего диалога вернулся бы отозванный доступ.
 *
 * shortcut: запись другого окна между чтением и записью не замечается — когда в контракте
 * Workspace появится версия настроек, проверять её при сохранении.
 * @param notebookId блокнот
 * @param sharing настройки, которые видит пользователь
 * @param change что изменить
 * @returns новые настройки из ответа сервера
 * @throws {StaleSharing} на сервере другие настройки
 */
export function saveSharing(
    notebookId: number,
    sharing: NotebookSharing,
    change: Change,
): Promise<NotebookSharing> {
    const request = (async () => {
        const current = await read(notebookId);
        if (fingerprint(current) !== fingerprint(sharing)) throw new StaleSharing(current);
        return api('POST', '/api/sharing/update', {
            contentType: 'application/json',
            body: { notebookId, ...sharingInput(sharing, change) },
        });
    })();
    saving = request;
    return request;
}
