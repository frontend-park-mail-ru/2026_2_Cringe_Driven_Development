import {
    createPortal,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from '@cdd-team/react';
import { onSessionClosing } from '@api/bff';
import type { WorkspaceEntry, WorkspaceQuota } from '@cdd/schemas/types';
import { Button } from '@components/Button/Button';
import { Icon } from '@components/Icon/Icon';
import { IconButton } from '@components/IconButton/IconButton';
import { Modal } from '@components/Modal/Modal';
import { startRuntime, useRuntimeStore } from '@stores/runtime';
import { useNarrow } from '@utils/media';
import { fileErrorCode, fileErrorText, formatFileSize, workspaceFiles } from './api';
import { useCatalog } from './catalog';
import { TransferRows, useTransfers } from './Transfers';
import styles from './Files.module.css';

/** Панель файлов, на которую указывает кнопка шапки. */
export const FILES_PANEL_ID = 'notebook-files';

/** Кнопка файлов в панели инструментов. */
export const FILES_BUTTON_ID = 'notebook-files-button';

type PanelProps = {
    open: boolean;
    onClose: () => void;
};

function Panel({
    children,
    onClose,
    dialog = false,
}: {
    children: ReactNode;
    onClose: () => void;
    dialog?: boolean;
}) {
    const narrow = useNarrow();
    const ref = useRef<HTMLElement>(null);
    useEffect(() => {
        ref.current?.querySelector('button')?.focus();
    }, []);
    useEffect(() => {
        if (dialog) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.defaultPrevented) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            } else if (narrow && event.key === 'Tab') {
                const items = ref.current?.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), a[href], input:not(:disabled):not([type=file])',
                );
                if (!items?.length) return;
                const first = items[0];
                const last = items[items.length - 1];
                const active = document.activeElement;
                if (
                    !ref.current?.contains(active) ||
                    (event.shiftKey ? active === first : active === last)
                ) {
                    event.preventDefault();
                    (event.shiftKey ? last : first)?.focus();
                }
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [dialog, narrow, onClose]);

    return createPortal(
        <>
            {narrow && (
                <div key="shade" className={styles.shade} onClick={onClose} aria-hidden="true" />
            )}
            <section
                key="panel"
                ref={ref}
                id={FILES_PANEL_ID}
                className={styles.panel}
                aria-labelledby="notebook-files-heading"
                role={narrow ? 'dialog' : undefined}
                aria-modal={narrow ? true : undefined}
            >
                <header key="heading" className={styles.heading}>
                    <h2 key="title" id="notebook-files-heading">
                        Файлы
                    </h2>
                    <IconButton
                        key="close"
                        icon="close"
                        label="Закрыть панель файлов"
                        onClick={onClose}
                    />
                </header>
                <p key="hint" className={styles.hint}>
                    <Icon key="info" name="info" />
                    <span key="text">
                        Файлы временные. Они удаляются при завершении окружения, в том числе по
                        неактивности. Перезапуск ядра сохраняет файлы.
                    </span>
                </p>
                {children}
            </section>
        </>,
        document.body,
    );
}

function Quota({ quota }: { quota: WorkspaceQuota }) {
    const ratio = quota.capacity_bytes ? quota.used_bytes / quota.capacity_bytes : 0;
    const low = quota.available_bytes < quota.capacity_bytes / 10;
    return (
        <div className={low ? styles.lowQuota : styles.quota}>
            <span key="text">
                {formatFileSize(quota.used_bytes)} из {formatFileSize(quota.capacity_bytes)}
            </span>
            <progress
                key="bar"
                className={styles.track}
                max={1}
                value={Math.min(1, ratio)}
                aria-label="Использованное место"
            />
            {low && <span key="warning">Мало свободного места</span>}
        </div>
    );
}

function WorkspacePanel({ sessionId, open, onClose }: PanelProps & { sessionId: string }) {
    const files = useMemo(() => workspaceFiles(sessionId), [sessionId]);
    const lifetime = useMemo(() => new AbortController(), []);
    const [path, setPath] = useState('');
    const [dragging, setDragging] = useState(false);
    const [actionError, setActionError] = useState('');
    const [confirmation, setConfirmation] = useState<WorkspaceEntry | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [renameDialog, setRenameDialog] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const catalog = useCatalog(files, path, open, lifetime.signal);
    const transfers = useTransfers(sessionId, files, lifetime.signal);
    const canUpload = Boolean(catalog.page && !catalog.error && !transfers.pending);

    useEffect(() => {
        const disconnect = onSessionClosing(() => lifetime.abort());
        return () => {
            disconnect();
            lifetime.abort();
            void files.close().catch(() => undefined);
        };
    }, [files, lifetime]);

    useEffect(() => {
        if (!open) return;
        const preventDrop = (event: DragEvent) => {
            if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
        };
        window.addEventListener('dragover', preventDrop);
        window.addEventListener('drop', preventDrop);
        return () => {
            window.removeEventListener('dragover', preventDrop);
            window.removeEventListener('drop', preventDrop);
        };
    }, [open]);

    const navigate = (directory: string) => {
        setActionError('');
        setPath(directory);
    };
    const parent = path.split('/').slice(0, -1).join('/');
    const erase = async (entry: WorkspaceEntry, recursive = false) => {
        if (deleting || transfers.pending || lifetime.signal.aborted) return;
        setDeleting(true);
        setActionError('');
        try {
            if (entry.type === 'directory' && !recursive) {
                const children = await files.list(entry.path, lifetime.signal);
                if (children.items.length) {
                    setConfirmation(entry);
                    return;
                }
            }
            await files.delete(entry.path, entry.version, recursive, lifetime.signal);
            setConfirmation(null);
            catalog.refresh();
        } catch (cause) {
            if (lifetime.signal.aborted) return;
            if (!recursive && fileErrorCode(cause) === 'not_empty') {
                setActionError('В каталоге появились файлы. Обновите список перед удалением.');
            } else {
                setActionError(fileErrorText(cause, 'Не удалось удалить файл или каталог.'));
            }
            setConfirmation(null);
            catalog.refresh();
        } finally {
            setDeleting(false);
        }
    };
    const drop = (event: DragEvent, dir: string) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        if (!canUpload) return;
        const items = [...event.dataTransfer.items];
        const hasDirectory = items.some((item) => item.webkitGetAsEntry?.()?.isDirectory);
        if (hasDirectory) {
            setActionError('Перетащите файлы по одному или упакуйте папку в архив.');
            return;
        }
        setActionError('');
        transfers.add(dir, [...event.dataTransfer.files]);
    };

    if (!open) return null;
    return (
        <Panel onClose={onClose} dialog={Boolean(confirmation) || renameDialog}>
            <div
                key="body"
                className={styles.body}
                onDragOver={(event: DragEvent) => {
                    if (!canUpload || !event.dataTransfer?.types.includes('Files')) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                    setDragging(true);
                }}
                onDragLeave={(event: DragEvent) => {
                    const from = event.currentTarget as HTMLElement;
                    const to = event.relatedTarget;
                    if (!(to instanceof Node && from.contains(to))) setDragging(false);
                }}
                onDrop={(event: DragEvent) => drop(event, path)}
            >
                {catalog.page && <Quota key="quota" quota={catalog.page.quota} />}
                <div key="path" className={styles.path}>
                    {path && (
                        <Button
                            key="up"
                            variant="secondary"
                            icon="back"
                            onClick={() => navigate(parent)}
                        >
                            Назад
                        </Button>
                    )}
                    <span key="name" title={path ? `/workspace/${path}` : '/workspace'}>
                        {path ? `/workspace/${path}` : '/workspace'}
                    </span>
                </div>
                {catalog.error && (
                    <div key="error" className={styles.empty}>
                        <p key="message" role="alert">
                            {catalog.error}
                        </p>
                        <Button key="retry" variant="secondary" onClick={catalog.refresh}>
                            Повторить
                        </Button>
                    </div>
                )}
                {!catalog.page && !catalog.error && (
                    <output
                        key="loading"
                        className={styles.loading}
                        aria-label="Загружаем список файлов"
                    >
                        <span key="a" />
                        <span key="b" />
                        <span key="c" />
                    </output>
                )}
                {catalog.page && (
                    <>
                        <ul key="entries" className={styles.entries} aria-label="Файлы и папки">
                            {catalog.page.items.map((entry) => (
                                <li key={entry.path} className={styles.entry}>
                                    <Icon
                                        key="icon"
                                        name={entry.type === 'directory' ? 'folder' : 'file'}
                                    />
                                    {entry.actions.includes('list') ? (
                                        <button
                                            key="name"
                                            type="button"
                                            className={styles.directory}
                                            title={entry.name}
                                            onClick={() => navigate(entry.path)}
                                            onDrop={(event: DragEvent) => drop(event, entry.path)}
                                        >
                                            {entry.name}
                                        </button>
                                    ) : (
                                        <span key="name" className={styles.name} title={entry.name}>
                                            {entry.name}
                                        </span>
                                    )}
                                    {entry.size_bytes !== null && (
                                        <span key="size" className={styles.size}>
                                            {formatFileSize(entry.size_bytes)}
                                        </span>
                                    )}
                                    {entry.actions.includes('download') && (
                                        <IconButton
                                            key="download"
                                            icon="download"
                                            label={`Скачать ${entry.name}`}
                                            onClick={() => void transfers.download(entry)}
                                        />
                                    )}
                                    {entry.actions.includes('delete') && (
                                        <IconButton
                                            key="delete"
                                            icon="trash"
                                            label={`Удалить ${entry.name}`}
                                            disabled={transfers.pending || deleting}
                                            onClick={() => void erase(entry)}
                                        />
                                    )}
                                </li>
                            ))}
                        </ul>
                        {catalog.page.next_cursor && (
                            <Button
                                key="more"
                                variant="secondary"
                                loading={catalog.updating}
                                onClick={() => void catalog.loadMore()}
                            >
                                Показать ещё
                            </Button>
                        )}
                        <div key="drop" className={dragging ? styles.dragging : styles.drop}>
                            <p key="hint">
                                {dragging
                                    ? 'Отпустите, чтобы загрузить файлы'
                                    : catalog.page.items.length
                                      ? 'Перетащите сюда файлы'
                                      : 'Здесь пока пусто. Перетащите сюда файлы.'}
                            </p>
                            <Button
                                key="pick"
                                variant="secondary"
                                icon="plus"
                                disabled={!canUpload}
                                onClick={() => input.current?.click()}
                            >
                                Добавить файлы
                            </Button>
                            <input
                                key="file"
                                ref={input}
                                type="file"
                                multiple
                                className={styles.hiddenInput}
                                onChange={(event) => {
                                    const field = event.target as HTMLInputElement;
                                    setActionError('');
                                    if (canUpload && field.files)
                                        transfers.add(path, [...field.files]);
                                    field.value = '';
                                }}
                            />
                        </div>
                    </>
                )}
                {actionError && (
                    <p key="action-error" className={styles.error} role="alert">
                        {actionError}
                    </p>
                )}
                {transfers.notice && (
                    <p key="transfer-error" className={styles.error} role="alert">
                        {transfers.notice}
                    </p>
                )}
                <TransferRows
                    key="transfers"
                    transfers={transfers}
                    onDialogChange={setRenameDialog}
                />
            </div>
            {confirmation && (
                <Modal
                    key="confirm"
                    title="Удалить папку?"
                    description="Все вложенные файлы и папки будут удалены."
                    lead={confirmation.name}
                    initialFocusId="keep-workspace-folder"
                    locked={deleting}
                    onClose={() => setConfirmation(null)}
                >
                    <div className={styles.confirm}>
                        <Button
                            key="keep"
                            id="keep-workspace-folder"
                            variant="secondary"
                            onClick={() => setConfirmation(null)}
                        >
                            Отмена
                        </Button>
                        <Button
                            key="delete"
                            variant="danger"
                            loading={deleting}
                            onClick={() => void erase(confirmation, true)}
                        >
                            Удалить
                        </Button>
                    </div>
                </Modal>
            )}
        </Panel>
    );
}

/** Панель просмотра, загрузки, скачивания и удаления файлов работающего окружения. */
export function FilesPanel({ open, onClose }: PanelProps) {
    const runtime = useRuntimeStore();
    const own = runtime.session?.notebook_id === runtime.notebookId ? runtime.session : null;
    if (own?.state === 'READY' && runtime.busy !== 'stop') {
        return <WorkspacePanel key={own.id} sessionId={own.id} open={open} onClose={onClose} />;
    }
    if (!open) return null;
    const canStart =
        runtime.busy !== 'start' &&
        (!runtime.session || own?.state === 'STOPPED' || own?.state === 'FAILED');
    const message = canStart
        ? 'Окружение не запущено: загрузка недоступна.'
        : runtime.session && !own
          ? 'Окружение занято другим блокнотом.'
          : own?.state === 'STOPPING' || runtime.busy === 'stop'
            ? 'Окружение завершается.'
            : 'Окружение ещё не готово. Файлы пока недоступны.';
    return (
        <Panel onClose={onClose}>
            <div className={styles.body}>
                <div className={styles.empty}>
                    <Icon key="icon" name="folder" size={32} />
                    <p key="message">{message}</p>
                    {canStart && (
                        <Button key="start" onClick={() => void startRuntime()}>
                            Запустить окружение
                        </Button>
                    )}
                </div>
            </div>
        </Panel>
    );
}
