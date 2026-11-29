import { useCallback, useEffect, useRef, useState } from '@cdd-team/react';
import type { WorkspaceEntry, WorkspaceEvent } from '@cdd/schemas/types';
import { MAX_FILE_BYTES } from '@cdd/schemas/validate';
import { showSnackbar } from '@stores/snackbar';
import { IconButton } from '@components/IconButton/IconButton';
import { Button } from '@components/Button/Button';
import { Input } from '@components/Input/Input';
import { Modal } from '@components/Modal/Modal';
import {
    confirmTransfer,
    fileErrorCode,
    fileErrorMessage,
    fileErrorText,
    isUnconfirmed,
    uploadWorkspaceFile,
    type WorkspaceFiles,
} from './api';
import { FilesIcon } from './FilesIcon';
import styles from './Files.module.css';

type Upload = {
    id: string;
    operationId: string;
    file: File;
    dir: string;
    name: string;
    state: 'queued' | 'active' | 'failed' | 'conflict';
    offset: number;
    error?: string;
};

type Download = {
    id: string;
    dir: string;
    name: string;
    offset: number;
    size: number;
    error?: string;
};

const DOWNLOAD_FAILED = 'Не удалось скачать файл.';
const UPLOAD_FAILED = 'Не удалось загрузить файл.';

/**
 * Очередь загрузок и состояние скачиваний текущего окружения.
 * @param sessionId окружение
 * @param files маршруты окружения
 * @param lifetime сигнал остановки файловых операций
 */
export function useTransfers(sessionId: string, files: WorkspaceFiles, lifetime: AbortSignal) {
    const [uploads, setUploads] = useState<Upload[]>([]);
    const [downloads, setDownloads] = useState<Download[]>([]);
    const [notice, setNotice] = useState('');
    const [oversized, setOversized] = useState<File | null>(null);
    const running = useRef(new Map<string, AbortController>());
    const startingDownloads = useRef(new Set<string>());
    const activeDownloadIds = useRef(new Set<string>());
    const downloadAttempts = useRef(new Map<string, string>());
    const pending = uploads.some(({ state }) => state === 'queued' || state === 'active');

    useEffect(() => {
        if (running.current.size || lifetime.aborted) return;
        const upload = uploads.find(({ state }) => state === 'queued');
        if (!upload) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, lifetime]);
        running.current.set(upload.id, controller);
        const patch = (change: Partial<Upload>) =>
            setUploads((current) =>
                current.map((row) => (row.id === upload.id ? { ...row, ...change } : row)),
            );
        patch({ state: 'active', offset: 0 });
        const path = upload.dir ? `${upload.dir}/${upload.name}` : upload.name;
        void uploadWorkspaceFile(
            files,
            upload.file,
            path,
            signal,
            (offset) => patch({ offset }),
            upload.operationId,
            () => patch({ operationId: crypto.randomUUID() }),
            lifetime,
        )
            .then(() => {
                running.current.delete(upload.id);
                setUploads((current) => current.filter(({ id }) => id !== upload.id));
            })
            .catch((cause: unknown) => {
                running.current.delete(upload.id);
                if (lifetime.aborted) return;
                if (controller.signal.aborted) {
                    setUploads((current) => current.filter(({ id }) => id !== upload.id));
                    return;
                }
                const conflict = fileErrorCode(cause) === 'already_exists';
                const message = fileErrorText(cause, UPLOAD_FAILED);
                patch({ state: conflict ? 'conflict' : 'failed', error: message });
                showSnackbar(message);
            });
    }, [files, lifetime, uploads]);

    useEffect(() => {
        if (!pending) return;
        const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener('beforeunload', beforeUnload);
        return () => window.removeEventListener('beforeunload', beforeUnload);
    }, [pending]);

    useEffect(() => {
        const active = downloads.filter(({ error }) => !error);
        if (!active.length || lifetime.aborted) return;
        let checking = false;
        const check = async () => {
            if (checking || lifetime.aborted) return;
            checking = true;
            await Promise.all(
                active.map(async ({ id }) => {
                    try {
                        const dto = await files.transfer(id, lifetime);
                        if (lifetime.aborted) return;
                        if (dto.state === 'completed' || dto.state === 'cancelled') {
                            activeDownloadIds.current.delete(id);
                            setDownloads((current) =>
                                current.filter((row) => row.id !== id || row.error),
                            );
                            return;
                        }
                        setDownloads((current) => {
                            return current.map((row) =>
                                row.id === id && !row.error
                                    ? {
                                          ...row,
                                          offset: dto.offset,
                                          error:
                                              dto.state === 'active' ? undefined : DOWNLOAD_FAILED,
                                      }
                                    : row,
                            );
                        });
                    } catch (cause) {
                        if (lifetime.aborted || isUnconfirmed(cause)) return;
                        setDownloads((current) =>
                            current.map((row) =>
                                row.id === id && !row.error
                                    ? { ...row, error: fileErrorText(cause, DOWNLOAD_FAILED) }
                                    : row,
                            ),
                        );
                    }
                }),
            );
            checking = false;
        };
        const timer = window.setInterval(() => void check(), 1800);
        return () => window.clearInterval(timer);
    }, [downloads, files, lifetime]);

    const add = (dir: string, selected: File[]) => {
        if (lifetime.aborted) return;
        const rows: Upload[] = selected.map((file) => ({
            id: crypto.randomUUID(),
            operationId: crypto.randomUUID(),
            file,
            dir,
            name: file.name.normalize('NFC'),
            state: 'queued',
            offset: 0,
        }));
        const allowed = rows.filter(({ file }) => file.size <= MAX_FILE_BYTES);
        setOversized(rows.find(({ file }) => file.size > MAX_FILE_BYTES)?.file ?? null);
        setNotice('');
        setUploads((current) => [...current, ...allowed]);
    };
    const cancelUpload = (id: string) => {
        const controller = running.current.get(id);
        if (controller) {
            controller.abort();
            return;
        }
        setUploads((current) => current.filter((row) => row.id !== id));
    };
    const retryUpload = (id: string, name?: string) => {
        setUploads((current) =>
            current.map((row) =>
                row.id === id
                    ? {
                          ...row,
                          name: name ?? row.name,
                          operationId:
                              name && name !== row.name ? crypto.randomUUID() : row.operationId,
                          state: 'queued',
                          offset: 0,
                          error: undefined,
                      }
                    : row,
            ),
        );
    };
    const download = async (entry: WorkspaceEntry) => {
        if (lifetime.aborted || startingDownloads.current.has(entry.path)) return;
        startingDownloads.current.add(entry.path);
        const operationId = downloadAttempts.current.get(entry.path) ?? crypto.randomUUID();
        downloadAttempts.current.set(entry.path, operationId);
        setNotice('');
        try {
            const dto = await files.beginDownload(entry.path, operationId, lifetime);
            downloadAttempts.current.delete(entry.path);
            lifetime.throwIfAborted();
            if (dto.state !== 'active') throw new Error(DOWNLOAD_FAILED);
            activeDownloadIds.current.add(dto.transfer_id);
            setDownloads((current) => [
                ...current,
                {
                    id: dto.transfer_id,
                    dir: entry.path.split('/').slice(0, -1).join('/'),
                    name: entry.name,
                    size: dto.size_bytes,
                    offset: dto.offset,
                },
            ]);
            const link = document.createElement('a');
            link.href = `/api/runtime-sessions/${sessionId}/files/downloads/${dto.transfer_id}`;
            link.download = entry.name;
            document.body.append(link);
            link.click();
            link.remove();
        } catch (cause) {
            if (!isUnconfirmed(cause)) downloadAttempts.current.delete(entry.path);
            if (!lifetime.aborted) setNotice(fileErrorText(cause, DOWNLOAD_FAILED));
        } finally {
            startingDownloads.current.delete(entry.path);
        }
    };
    const reportTransferError = useCallback(
        (event: WorkspaceEvent) => {
            const id = event.transfer_id;
            if (!id || !activeDownloadIds.current.has(id)) return;
            setDownloads((current) =>
                current.map((row) =>
                    row.id === id
                        ? { ...row, error: fileErrorMessage(event.code, DOWNLOAD_FAILED) }
                        : row,
                ),
            );
            if (event.code === 'file_changed') {
                activeDownloadIds.current.delete(id);
                void confirmTransfer(() => files.cancel(id), lifetime).catch((cause: unknown) => {
                    if (
                        lifetime.aborted ||
                        ['not_found', 'workspace_closed'].includes(fileErrorCode(cause) ?? '')
                    )
                        return;
                    setNotice(fileErrorText(cause, 'Не удалось освободить скачивание.'));
                });
            }
        },
        [files, lifetime],
    );
    const dismissDownload = (id: string) => {
        activeDownloadIds.current.delete(id);
        setDownloads((current) => current.filter((row) => row.id !== id));
    };
    const cancelDownload = async (id: string) => {
        try {
            await files.cancel(id);
            dismissDownload(id);
        } catch (cause) {
            if (!lifetime.aborted) {
                setNotice(fileErrorText(cause, 'Не удалось отменить скачивание.'));
            }
        }
    };

    return {
        uploads,
        downloads,
        pending,
        notice,
        oversized,
        add,
        cancelUpload,
        retryUpload,
        download,
        cancelDownload,
        dismissDownload,
        reportTransferError,
    };
}

/** Снимок и операции передач файлов. */
export type Transfers = ReturnType<typeof useTransfers>;

function progress(offset: number, size: number): number {
    return size === 0 ? 0 : Math.min(99, Math.floor((offset / size) * 100));
}

function RenameUpload({
    upload,
    onClose,
    onRename,
}: {
    upload: Upload;
    onClose: () => void;
    onRename: (name: string) => void;
}) {
    const dot = upload.name.lastIndexOf('.');
    const suggested =
        dot > 0
            ? `${upload.name.slice(0, dot)} (1)${upload.name.slice(dot)}`
            : `${upload.name} (1)`;
    const [name, setName] = useState(suggested);
    const next = name.trim().normalize('NFC');
    const valid =
        next &&
        next !== '.' &&
        next !== '..' &&
        next !== upload.name &&
        !next.includes('/') &&
        !next.includes('\0') &&
        new TextEncoder().encode(next).length <= 255;
    return (
        <Modal
            title="Файл с таким именем уже существует"
            description="Введите другое имя, чтобы сохранить оба файла."
            initialFocusId="files-conflict-name"
            onClose={onClose}
        >
            <form
                onSubmit={(event) => {
                    event.preventDefault();
                    if (valid) onRename(next);
                }}
            >
                <Input
                    key="name"
                    id="files-conflict-name"
                    label="Имя файла"
                    value={name}
                    name="filename"
                    autocomplete="off"
                    onValueChange={setName}
                />
                <Button key="submit" type="submit" disabled={!valid}>
                    Загрузить
                </Button>
            </form>
        </Modal>
    );
}

function TransferRow({
    name,
    value,
    status,
    error,
    action,
    onCancel,
}: {
    name: string;
    value?: number;
    status?: string;
    error?: string;
    action?: { title: string; run: () => void };
    onCancel: () => void;
}) {
    return (
        <li className={styles.transfer}>
            <div key="row" className={styles.entry}>
                <FilesIcon key="icon" name="file" />
                <span key="name" className={styles.name} title={name}>
                    {name}
                </span>
                {status && (
                    <span key="status" className={error ? styles.error : styles.size} title={error}>
                        {status}
                    </span>
                )}
                {value !== undefined && (
                    <span key="percent" className={styles.size}>
                        {value} %
                    </span>
                )}
                <div key="controls" className={styles.entryActions}>
                    <IconButton
                        icon={<FilesIcon name="close" />}
                        label={error ? `Убрать ${name}` : `Отменить передачу ${name}`}
                        onClick={onCancel}
                        className={styles.rowButton}
                    />
                </div>
            </div>
            {value !== undefined && (
                <progress
                    key="bar"
                    aria-label={`Передача: ${name}`}
                    max={100}
                    value={value}
                    className={styles.track}
                />
            )}
            {action && (
                <Button key="action" variant="secondary" onClick={action.run}>
                    {action.title}
                </Button>
            )}
        </li>
    );
}

/** Строки передач в текущей папке. Операции со скрытыми папками видны в корне. */
export function TransferRows({
    transfers,
    directory,
    expanded,
    onDialogChange,
    footerRetry,
}: {
    transfers: Transfers;
    directory: string;
    expanded: string[];
    onDialogChange: (open: boolean) => void;
    footerRetry?: string;
}) {
    const [renaming, setRenaming] = useState<string | null>(null);
    const conflict = transfers.uploads.find(({ id }) => id === renaming);
    const belongsHere = ({ dir }: { dir: string }) =>
        dir === directory || (directory === '' && !expanded.includes(dir));
    const setDialog = (id: string | null) => {
        setRenaming(id);
        onDialogChange(id !== null);
    };
    return (
        <>
            {transfers.uploads.filter(belongsHere).map((row) => (
                <TransferRow
                    key={row.id}
                    name={row.name}
                    value={row.state === 'active' ? progress(row.offset, row.file.size) : undefined}
                    status={
                        row.error ? 'Не загружен' : row.state === 'queued' ? 'В очереди' : undefined
                    }
                    error={row.error}
                    action={
                        row.state === 'conflict'
                            ? { title: 'Выбрать имя', run: () => setDialog(row.id) }
                            : row.state === 'failed' && row.id !== footerRetry
                              ? { title: 'Повторить', run: () => transfers.retryUpload(row.id) }
                              : undefined
                    }
                    onCancel={() => transfers.cancelUpload(row.id)}
                />
            ))}
            {transfers.downloads.filter(belongsHere).map((row) => (
                <TransferRow
                    key={row.id}
                    name={row.name}
                    value={row.error ? undefined : progress(row.offset, row.size)}
                    status={row.error}
                    error={row.error}
                    onCancel={() => {
                        if (row.error) transfers.dismissDownload(row.id);
                        else void transfers.cancelDownload(row.id);
                    }}
                />
            ))}
            {conflict && (
                <RenameUpload
                    key="conflict"
                    upload={conflict}
                    onClose={() => setDialog(null)}
                    onRename={(name) => {
                        transfers.retryUpload(conflict.id, name);
                        setDialog(null);
                    }}
                />
            )}
        </>
    );
}
