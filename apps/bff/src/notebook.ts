import type { Go } from './go/api.ts';
import type {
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

/**
 * Общий загрузчик блокнота для HTML и `notebooks.get`: метаданные — из `GET /notebooks/{id}`,
 * согласованные `hash` и ячейки — из одного ответа `GET /notebooks/{id}/content`, активная
 * сессия — из `GET /runtime-sessions/active`; три чтения параллельно. Очередь читается после
 * `/active` и только для сессии этого блокнота. Сбой любого чтения — ошибка, а не пустые данные.
 * @param go вызовы Go от имени сессии
 */

export async function loadNotebook(go: Go, id: number): Promise<NotebookPage> {
    const active = go.getActiveRuntimeSession();
    const queue = active.then((session) =>
        session?.notebook_id === id ? go.getRuntimeQueue(session.id) : null,
    );
    const [meta, content, activeSession, runtimeQueue] = await Promise.all([
        go.getNotebook(id),
        go.getNotebookContent(id),
        active,
        queue,
    ]);
    return {
        notebook: {
            id: meta.id,
            name: meta.name,
            created_at: meta.created_at,
            updated_at: meta.updated_at,
            hash: content.hash,
            cells: content.cells,
            cell_comments_count: meta.cell_comments_count,
            access: meta.access,
        },
        active_session: activeSession,
        runtime_queue: runtimeQueue,
    };
}
