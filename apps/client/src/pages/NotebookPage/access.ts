import type { NotebookAccess } from '@cdd/schemas/types';

/** Как показать блокнот пользователю. */
export type NotebookViewMode = {
    /** Ни правки, ни запуска, ни запросов окружения */
    readOnly: boolean;
    /** Метка прав в шапке; у владельца нет */
    badge?: string;
    /** Комментарии: писать, только читать или не показывать */
    comments: 'write' | 'read' | 'none';
    /** Открыто по ссылке, а блокнот доступен и по своему адресу */
    redirect: boolean;
};

/**
 * Режим страницы по правам из ответа сервера.
 * @param access права на блокнот
 * @param viaLink открыт по публичной ссылке
 * @returns что показать
 */
export function notebookView(access: NotebookAccess, viaLink: boolean): NotebookViewMode {
    if (access.is_owner) return { readOnly: false, comments: 'write', redirect: viaLink };
    // читатель получил доступ по логину: комментарии работают только на адресе блокнота
    const redirect = viaLink && access.can_clone;
    if (access.can_comment)
        return {
            readOnly: true,
            badge: 'Доступ: комментирование',
            comments: 'write',
            redirect,
        };
    if (access.can_clone)
        return { readOnly: true, badge: 'Доступ: просмотр', comments: 'read', redirect };
    return { readOnly: true, badge: 'Только чтение', comments: 'none', redirect };
}
