import {
    CHUNK_BYTES,
    filesChunkInput,
    filesDeleteInput,
    filesDownloadInput,
    filesEventsInput,
    filesListInput,
    filesPathsInput,
    filesSocketInput,
    filesTransferInput,
    filesUploadInput,
} from '@cdd/schemas/validate';

import { filesCommand, filesError, filesFetch, filesJson } from '../go/files.ts';
import {
    workspaceDirectoryResponse,
    workspaceDoneResponse,
    workspaceEventsResponse,
    workspaceTransferResponse,
} from '../go/responses.ts';
import { route } from '../http.ts';
import type { Session } from '../session/session.ts';

/** Дольше любого вызова ниже: Bun иначе закрывает молчащее соединение через 10 с. */
const IDLE_S = 60;
const EVENTS_TIMEOUT_MS = 30_000;
const CHUNK_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 5000;
/** Записей на странице каталога: предел агента. */
const PAGE = 500;

type OnTransfer = { sessionId: string; socketId: string; transferId: string };

const onTransfer = (session: Session, type: string, input: OnTransfer) =>
    filesCommand(
        session,
        input.sessionId,
        input.socketId,
        { type, transfer_id: input.transferId },
        workspaceTransferResponse,
    );

/** Файлы окружения: список, подписка, удаление, загрузка частями. Скачивание — `../download.ts`. */
export const files = [
    route({
        method: 'POST',
        path: '/api/runtime/files/list',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesListInput },
        handle: ({ session }, { sessionId, socketId, path, cursor }) =>
            filesCommand(
                session,
                sessionId,
                socketId,
                { type: 'list', path, limit: PAGE, cursor },
                workspaceDirectoryResponse,
            ),
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/subscribe',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesPathsInput },
        handle: ({ session }, { sessionId, socketId, paths }) =>
            filesCommand(
                session,
                sessionId,
                socketId,
                { type: 'subscribe', paths },
                workspaceEventsResponse,
            ),
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/unsubscribe',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesPathsInput },
        async handle({ session }, { sessionId, socketId, paths }) {
            const command = { type: 'unsubscribe', paths };
            await filesCommand(session, sessionId, socketId, command, workspaceDoneResponse);
        },
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/delete',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesDeleteInput },
        async handle({ session }, { sessionId, socketId, operationId, ...target }) {
            const command = { type: 'delete', operation_id: operationId, ...target };
            await filesCommand(session, sessionId, socketId, command, workspaceDoneResponse);
        },
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/upload-begin',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesUploadInput },
        handle: ({ session }, { sessionId, socketId, operationId, path, size }) =>
            filesCommand(
                session,
                sessionId,
                socketId,
                { type: 'upload_begin', operation_id: operationId, path, size_bytes: size },
                workspaceTransferResponse,
            ),
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/upload-commit',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesTransferInput },
        handle: ({ session }, input) => onTransfer(session, 'upload_commit', input),
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/download-begin',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesDownloadInput },
        handle: ({ session }, { sessionId, socketId, operationId, path }) =>
            filesCommand(
                session,
                sessionId,
                socketId,
                { type: 'download_begin', operation_id: operationId, path },
                workspaceTransferResponse,
            ),
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/transfer',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesTransferInput },
        handle: ({ session }, input) => onTransfer(session, 'transfer_status', input),
    }),
    route({
        method: 'POST',
        path: '/api/runtime/files/cancel',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesTransferInput },
        handle: ({ session }, input) => onTransfer(session, 'transfer_cancel', input),
    }),
    /** Ожидание событий: Go держит запрос до 15 с. POST, чтобы ID не попадали в URL. */
    route({
        method: 'POST',
        path: '/api/runtime/files/events',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: { from: 'json', validate: filesEventsInput },
        async handle({ session, signal }, { sessionId, socketId, after }) {
            const res = await filesFetch(
                session,
                sessionId,
                `events?after=${after}`,
                { method: 'GET', headers: { 'X-Workspace-Socket': socketId }, signal },
                EVENTS_TIMEOUT_MS,
            );
            return filesJson(res, workspaceEventsResponse);
        },
    }),
    /** Подписчик закрыт; завершённое окружение и забытый подписчик — тоже успех. */
    route({
        method: 'POST',
        path: '/api/runtime/files/close',
        access: 'authed',
        input: { from: 'json', validate: filesSocketInput },
        async handle({ session }, { sessionId, socketId }) {
            const res = await filesFetch(
                session,
                sessionId,
                'socket',
                { method: 'DELETE', headers: { 'X-Workspace-Socket': socketId } },
                CLOSE_TIMEOUT_MS,
            );
            if (![204, 404, 409, 410].includes(res.status)) throw filesError(res.status, undefined);
        },
    }),
    /** Часть загрузки: в памяти только она, в Go — теми же байтами. */
    route({
        method: 'POST',
        path: '/api/runtime/files/chunk',
        access: 'authed',
        idleTimeout: IDLE_S,
        input: {
            from: 'multipart',
            validate: filesChunkInput,
            multipartLimit: CHUNK_BYTES + 16 * 1024,
        },
        async handle({ session, signal }, { sessionId, transferId, offset, chunk }) {
            const body = await chunk.bytes();
            const res = await filesFetch(
                session,
                sessionId,
                `transfers/${transferId}/chunks?offset=${offset}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/octet-stream' },
                    body,
                    signal,
                },
                CHUNK_TIMEOUT_MS,
            );
            return filesJson(res, workspaceTransferResponse);
        },
    }),
] as const;
