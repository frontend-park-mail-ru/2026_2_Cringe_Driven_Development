import type { Go } from './go/api.ts';
import type {
    Notebook,
    NotebookAccess,
    NotebookContent,
    RuntimeQueueSnapshot,
    RuntimeSession,
} from '@cdd/schemas/types';

/**
 * Данные страницы блокнота: результат `notebooks.get` и поле `notebookPage` bootstrap.
 * `active_session` — активная сессия пользователя в любом блокноте; `runtime_queue` — очередь,
 * только если эта сессия открытого блокнота.
 */
export type NotebookPage = {
    notebook: {
        id: number;
        name: string;
        created_at: string;
        updated_at: string;
        hash: string;
        cells: NotebookContent['cells'];
        /** Число комментариев по id ячейки: маркеры у ячеек */
        cell_comments_count: Record<string, number>;
        /** Права посетителя: по ним клиент выбирает редактор или чтение */
        access: NotebookAccess;
    };
    active_session: RuntimeSession | null;
    runtime_queue: RuntimeQueueSnapshot | null;
};

/** Метаданные и согласованное содержимое — в блокнот страницы. */
const toNotebook = (meta: Notebook, content: NotebookContent): NotebookPage['notebook'] => ({
    id: meta.id,
    name: meta.name,
    created_at: meta.created_at,
    updated_at: meta.updated_at,
    hash: content.hash,
    cells: content.cells,
    cell_comments_count: meta.cell_comments_count,
    access: meta.access,
});

/**
 * Блокнот по публичной ссылке: только документ, без окружения.
 * @param go вызовы Go от имени сессии
 * @param token токен ссылки
 */
export async function loadSharedNotebook(go: Go, token: string): Promise<NotebookPage> {
    const [meta, content] = await Promise.all([
        go.getSharedNotebook(token),
        go.getSharedNotebookContent(token),
    ]);
    return { notebook: toNotebook(meta, content), active_session: null, runtime_queue: null };
}

/**
 * Общий загрузчик блокнота для HTML и `notebooks.get`: метаданные — из `GET /notebooks/{id}`,
 * согласованные `hash` и ячейки — из одного ответа `GET /notebooks/{id}/content`, эти два чтения
 * параллельно. Окружение — только владельцу, после метаданных: активная сессия из
 * `GET /runtime-sessions/active`, очередь — только для сессии этого блокнота. Читателю оба поля
 * `null`, и сбой окружения не мешает открыть документ. Сбой любого нужного чтения — ошибка, а не
 * пустые данные.
 * @param go вызовы Go от имени сессии
 */

export async function loadNotebook(go: Go, id: number): Promise<NotebookPage> {
    const metaRead = go.getNotebook(id);
    const active = metaRead.then((meta) =>
        meta.access.is_owner ? go.getActiveRuntimeSession() : null,
    );
    const queue = active.then((session) =>
        session?.notebook_id === id ? go.getRuntimeQueue(session.id) : null,
    );
    const [meta, content, activeSession, runtimeQueue] = await Promise.all([
        metaRead,
        go.getNotebookContent(id),
        active,
        queue,
    ]);
    return {
        notebook: toNotebook(meta, content),
        active_session: activeSession,
        runtime_queue: runtimeQueue,
    };
}
