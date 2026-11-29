import type { NotebookSharing } from '@cdd/schemas/types';
import { api } from '@api/bff';
import { sharingInput, type Change } from './state';

/** Последнее отправленное изменение настроек */
let saving: Promise<unknown> = Promise.resolve();

/** Настройки доступа блокнота. */
export async function loadSharing(notebookId: number): Promise<NotebookSharing> {
    // диалог открыли заново во время запроса: до его конца сервер может отдать прежние настройки
    await saving.catch(() => {});
    return api('GET', '/api/sharing/get', { params: { query: { notebookId } } });
}

/**
 * Применяет одно изменение к настройкам.
 * @param notebookId блокнот
 * @param sharing настройки из последнего ответа сервера
 * @param change что изменить
 * @returns новые настройки из ответа сервера
 */
export function saveSharing(
    notebookId: number,
    sharing: NotebookSharing,
    change: Change,
): Promise<NotebookSharing> {
    const request = api('POST', '/api/sharing/update', {
        contentType: 'application/json',
        body: { notebookId, ...sharingInput(sharing, change) },
    });
    saving = request;
    return request;
}
