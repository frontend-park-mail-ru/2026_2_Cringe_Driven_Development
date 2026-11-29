import type { NotebookSharing } from '@cdd/schemas/types';
import { api } from '@api/bff';
import type { Change } from './state';

/** Последнее отправленное изменение настроек */
let saving: Promise<unknown> = Promise.resolve();

/** Настройки доступа блокнота. */
export async function loadSharing(notebookId: number): Promise<NotebookSharing> {
    // диалог открыли заново во время запроса: до его конца сервер может отдать прежние настройки
    await saving.catch(() => {});
    return api('GET', '/api/sharing/get', { params: { query: { notebookId } } });
}

/** Запрос одного изменения: доступ одного пользователя или только ссылка. */
function send(notebookId: number, change: Change): Promise<Partial<NotebookSharing>> {
    const json = 'application/json';
    if ('link' in change) {
        return api('POST', change.link ? '/api/sharing/link/create' : '/api/sharing/link/delete', {
            contentType: json,
            body: { notebookId },
        });
    }
    const { login, role } =
        'invite' in change ? { login: change.invite, role: 'viewer' as const } : change;
    return api('POST', '/api/sharing/update', {
        contentType: json,
        body: { notebookId, login, role },
    });
}

/**
 * Применяет одно изменение. Отправляется только оно, поэтому устаревший список в другой вкладке
 * не возвращает отозванный доступ.
 * @param notebookId блокнот
 * @param change что изменить
 * @returns изменённая часть настроек из ответа сервера: читатели или ссылка
 */
export function saveSharing(notebookId: number, change: Change): Promise<Partial<NotebookSharing>> {
    const request = send(notebookId, change);
    saving = request;
    return request;
}
