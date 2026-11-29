import { api, BffError, isBffError } from '@api/bff';
import type { WorkspaceTransfer } from '@cdd/schemas/types';
import { CHUNK_BYTES } from '@cdd/schemas/validate';

const ERRORS = new Map([
    ['already_exists', 'Файл с таким именем уже существует.'],
    ['conflict', 'Файл изменился. Обновите список и повторите действие.'],
    ['file_changed', 'Файл изменился. Повторите скачивание.'],
    ['file_too_large', 'Файл слишком большой. Допустимый размер — до 3 ГиБ.'],
    ['invalid_path', 'Недопустимое имя или путь к файлу.'],
    ['not_empty', 'В каталоге остались файлы.'],
    ['not_found', 'Файл или каталог больше недоступен.'],
    ['permission_denied', 'Нет прав на эту операцию.'],
    ['quota_exceeded', 'В окружении недостаточно свободного места.'],
    [
        'rate_limited',
        'Слишком много файловых операций. Дождитесь окончания передачи и повторите попытку.',
    ],
    ['runtime_not_ready', 'Окружение готовится. Попробуйте снова после запуска.'],
    ['workspace_closed', 'Окружение завершено.'],
    ['operation_outcome_unknown', 'Результат операции неизвестен. Проверьте список файлов.'],
]);

/**
 * Код ошибки файлового API.
 * @param error ошибка запроса
 */
export const fileErrorCode = (error: unknown): string | undefined =>
    isBffError(error) ? error.appCode : undefined;

/**
 * Сообщение для операций с файлами.
 * @param error ошибка операции
 * @param fallback сообщение для неклассифицированной ошибки
 */
export const fileErrorText = (error: unknown, fallback: string): string =>
    ERRORS.get(fileErrorCode(error) ?? '') ?? fallback;

/**
 * Файловые маршруты для одного окружения и подписчика.
 * @param sessionId окружение
 */
export function workspaceFiles(sessionId: string) {
    const socket = { sessionId, socketId: crypto.randomUUID() };
    return {
        list: (path: string, signal: AbortSignal, cursor?: string) =>
            api('POST', '/api/runtime/files/list', {
                contentType: 'application/json',
                body: { ...socket, path, cursor },
                init: { signal },
            }),
        subscribe: (paths: string[], signal: AbortSignal) =>
            api('POST', '/api/runtime/files/subscribe', {
                contentType: 'application/json',
                body: { ...socket, paths },
                init: { signal },
            }),
        unsubscribe: (paths: string[]) =>
            api('POST', '/api/runtime/files/unsubscribe', {
                contentType: 'application/json',
                body: { ...socket, paths },
            }),
        events: (after: number, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/events', {
                contentType: 'application/json',
                body: { ...socket, after },
                init: { signal },
            }),
        close: () =>
            api('POST', '/api/runtime/files/close', {
                contentType: 'application/json',
                body: socket,
            }),
        delete: (path: string, version: string, recursive: boolean, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/delete', {
                contentType: 'application/json',
                body: { ...socket, path, version, recursive, operationId: crypto.randomUUID() },
                init: { signal },
            }),
        beginDownload: (path: string, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/download-begin', {
                contentType: 'application/json',
                body: { ...socket, path, operationId: crypto.randomUUID() },
                init: { signal },
            }),
        beginUpload: (path: string, size: number, operationId: string, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/upload-begin', {
                contentType: 'application/json',
                body: { ...socket, path, size, operationId },
                init: { signal },
            }),
        chunk: (transferId: string, offset: number, chunk: File, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/chunk', {
                contentType: 'multipart/form-data',
                body: { sessionId, transferId, offset: String(offset), chunk },
                init: { signal },
            }),
        commit: (transferId: string, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/upload-commit', {
                contentType: 'application/json',
                body: { ...socket, transferId },
                init: { signal },
            }),
        transfer: (transferId: string, signal: AbortSignal) =>
            api('POST', '/api/runtime/files/transfer', {
                contentType: 'application/json',
                body: { ...socket, transferId },
                init: { signal },
            }),
        cancel: (transferId: string) =>
            api('POST', '/api/runtime/files/cancel', {
                contentType: 'application/json',
                body: { ...socket, transferId },
            }),
    };
}

/** Файловые операции открытого окружения. */
export type WorkspaceFiles = ReturnType<typeof workspaceFiles>;

async function retryTransport<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
    try {
        return await call();
    } catch (error) {
        signal.throwIfAborted();
        const retryable =
            error instanceof BffError &&
            (error.kind === 'network' || (error.status !== undefined && error.status >= 500));
        if (!retryable) throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, 350));
        signal.throwIfAborted();
        return await call();
    }
}

/**
 * Загружает 1 МиБ за запрос и сообщает подтверждённое смещение.
 * @param files маршруты окружения
 * @param file выбранный файл
 * @param path путь назначения
 * @param signal отмена передачи
 * @param onProgress подтверждённые байты
 */
export async function uploadWorkspaceFile(
    files: Pick<WorkspaceFiles, 'beginUpload' | 'chunk' | 'commit' | 'cancel'>,
    file: File,
    path: string,
    signal: AbortSignal,
    onProgress: (offset: number) => void,
): Promise<void> {
    const operationId = crypto.randomUUID();
    const upload = await retryTransport(
        () => files.beginUpload(path, file.size, operationId, signal),
        signal,
    );
    const id = upload.transfer_id;
    try {
        signal.throwIfAborted();
        let offset = upload.offset;
        if (upload.state !== 'active' || offset < 0 || offset > file.size) {
            throw new Error('Не удалось начать передачу файла');
        }
        while (offset < file.size) {
            const end = Math.min(offset + CHUNK_BYTES, file.size);
            const chunk = new File([file.slice(offset, end)], 'chunk.bin');
            const ack = await retryTransport(() => files.chunk(id, offset, chunk, signal), signal);
            if (ack.state !== 'active' || ack.offset !== end) {
                throw new Error('Окружение подтвердило неверное смещение');
            }
            signal.throwIfAborted();
            offset = end;
            onProgress(offset);
        }
        signal.throwIfAborted();
        const committed = await retryTransport(() => files.commit(id, signal), signal);
        if (committed.state !== 'completed') throw new Error('Передача не завершена');
    } catch (error) {
        const outcome: WorkspaceTransfer | undefined = await files
            .cancel(id)
            .catch(() => undefined);
        if (outcome?.state !== 'completed') throw error;
    }
}

/**
 * Формат объёма файла или квоты.
 * @param bytes количество байт
 */
export function formatFileSize(bytes: number): string {
    const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    const index = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
    const value = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(
        bytes / 1024 ** index,
    );
    return `${value} ${units[index]}`;
}
