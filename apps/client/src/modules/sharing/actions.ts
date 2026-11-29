import type { NotebookSharing } from '@cdd/schemas/types';
import { api } from '@api/bff';
import { sharingInput, type Change } from './state';

/** Настройки доступа блокнота. */
export function loadSharing(notebookId: number): Promise<NotebookSharing> {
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
    return api('POST', '/api/sharing/update', {
        contentType: 'application/json',
        body: { notebookId, ...sharingInput(sharing, change) },
    });
}
