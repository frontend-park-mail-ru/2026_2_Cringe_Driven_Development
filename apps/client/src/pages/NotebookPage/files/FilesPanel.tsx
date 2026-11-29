import {
    useCallback,
    createPortal,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from '@cdd-team/react';
import { clsx } from '@cdd-team/clsx';
import { onSessionClosing } from '@api/bff';
import type { WorkspaceEntry, WorkspaceQuota } from '@cdd/schemas/types';
import { MAX_FILE_BYTES } from '@cdd/schemas/validate';
import { Button } from '@components/Button/Button';
import { IconButton } from '@components/IconButton/IconButton';
import { Modal } from '@components/Modal/Modal';
import { startRuntime, useRuntimeStore } from '@stores/runtime';
import { useNarrow } from '@utils/media';
import { fileErrorCode, fileErrorText, formatFileSize, workspaceFiles } from './api';
import { useCatalog, type FilesCatalog } from './catalog';
import { FilesIcon } from './FilesIcon';
import { TransferRows, useTransfers, type Transfers } from './Transfers';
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
                        Файлы окружения
                    </h2>
                    <IconButton
                        key="close"
                        icon={<FilesIcon name="close" />}
                        className={styles.close}
                        label="Закрыть панель файлов"
                        onClick={onClose}
                    />
                </header>
                <p key="hint" className={styles.hint}>
                    Файлы лежат рядом с кодом ячеек: data/x.csv. Они исчезнут при завершении
                    окружения, в том числе по неактивности. Перезапуск ядра сохраняет файлы.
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
            <div key="text" className={styles.quotaText}>
                <span key="used">
                    Занято {formatFileSize(quota.used_bytes)} из{' '}
                    {formatFileSize(quota.capacity_bytes)}
                </span>
                <span key="free">Свободно {formatFileSize(quota.available_bytes)}</span>
            </div>
            <progress
                key="bar"
                className={styles.track}
                max={1}
                value={Math.min(1, ratio)}
                aria-label="Использованное место"
            />
        </div>
    );
}

function Dropzone({
    dragging = false,
    oversized,
    onChoose,
}: {
    dragging?: boolean;
    oversized?: File | null;
    onChoose?: () => void;
}) {
    const limit = `До ${Math.round(MAX_FILE_BYTES / 1024 ** 3)} ГиБ на файл`;
    if (oversized && !dragging) {
        return (
            <div className={clsx(styles.drop, styles.rejected)}>
                <FilesIcon key="icon" name="alert" />
                <div key="error" role="alert">
                    <strong key="title">Файл слишком большой</strong>
                    <p key="size">
                        {oversized.name} — {formatFileSize(oversized.size)}. {limit}.
                    </p>
                </div>
                <button
                    key="choose"
                    type="button"
                    className={styles.link}
                    disabled={!onChoose}
                    onClick={onChoose}
                >
                    Выбрать другой файл
                </button>
            </div>
        );
    }
    return (
        <button
            className={clsx(styles.drop, dragging && styles.dragging)}
            type="button"
            disabled={!onChoose}
            onClick={onChoose}
        >
            <FilesIcon key="icon" name="upload" />
            <span key="label" className={styles.dropTitle}>
                {dragging ? 'Отпустите, чтобы загрузить файлы' : 'Перетащите файлы'}
                {!dragging && <span key="second">или выберите на компьютере</span>}
            </span>
            <span key="limit" className={styles.dropCaption}>
                {limit}
            </span>
        </button>
    );
}

const filePlural = new Intl.PluralRules('ru');
const countLabel = {
    one: 'файл',
    few: 'файла',
    many: 'файлов',
    other: 'файлов',
    zero: 'файлов',
    two: 'файла',
};

const excludeBranch = (paths: string[], directory: string): string[] =>
    paths.filter((path) => path !== directory && !path.startsWith(`${directory}/`));

const skeletonWidths = [120, 180, 140, 100, 150, 220];

function CatalogSkeleton() {
    return (
        <output className={styles.loading} aria-label="Загружаем список файлов">
            {skeletonWidths.map((size, index) => (
                <span
                    key={size}
                    className={styles.skeleton}
                    style={{ '--bone': `${size}px` }}
                    data-indented={index === 1 || index === 2 || index === 3 ? 'true' : undefined}
                >
                    <span key="icon" />
                    <span key="name" />
                    <span key="size" />
                </span>
            ))}
        </output>
    );
}

type TreeProps = {
    catalog: FilesCatalog;
    transfers: Transfers;
    paths: string[];
    toggle: (entry: WorkspaceEntry) => void;
    erase: (entry: WorkspaceEntry) => void;
    drop: (event: DragEvent, directory: string) => void;
    onDialogChange: (open: boolean) => void;
    footerRetry?: string;
    deleting: boolean;
};

function FileTree({ tree, directory }: { tree: TreeProps; directory: string }) {
    const { catalog, paths, transfers } = tree;
    const page = catalog.pages.get(directory);
    const error = catalog.errors.get(directory);
    return (
        <ul
            className={styles.entries}
            aria-label={directory ? `Содержимое ${directory}` : 'Файлы и папки'}
        >
            {error && (
                <li key="error" className={styles.branchMessage}>
                    <p key="message" role="alert">
                        {error}
                    </p>
                    <Button key="retry" variant="secondary" onClick={catalog.refresh}>
                        Повторить
                    </Button>
                </li>
            )}
            {!error && !page && (
                <li key="loading">
                    <CatalogSkeleton />
                </li>
            )}
            {!error &&
                page?.items.map((entry) => {
                    const folder = entry.type === 'directory';
                    const expandable = entry.actions.includes('list');
                    const expanded = paths.includes(entry.path);
                    const child = catalog.pages.get(entry.path);
                    const detail =
                        typeof entry.size_bytes === 'number'
                            ? formatFileSize(entry.size_bytes)
                            : child && !child.next_cursor
                              ? child.items.length
                                  ? `${child.items.length} ${countLabel[filePlural.select(child.items.length)]}`
                                  : 'пусто'
                              : '';
                    return (
                        <li key={`entry-${entry.path}`}>
                            <div key="entry" className={styles.entry}>
                                {expandable ? (
                                    <button
                                        key="label"
                                        type="button"
                                        aria-expanded={expanded}
                                        className={styles.directory}
                                        title={entry.name}
                                        onClick={() => tree.toggle(entry)}
                                        onDrop={(event: DragEvent) => tree.drop(event, entry.path)}
                                    >
                                        <FilesIcon
                                            key="chevron"
                                            name={expanded ? 'chevronOpen' : 'chevronClosed'}
                                        />
                                        <FilesIcon key="icon" name="folder" />
                                        <span key="name" className={styles.name}>
                                            {entry.name}
                                        </span>
                                    </button>
                                ) : (
                                    <span key="label" className={styles.fileLabel}>
                                        <FilesIcon key="icon" name={folder ? 'folder' : 'file'} />
                                        <span key="name" className={styles.name} title={entry.name}>
                                            {entry.name}
                                        </span>
                                    </span>
                                )}
                                {detail && (
                                    <span key="detail" className={styles.size}>
                                        {detail}
                                    </span>
                                )}
                                <div key="actions" className={styles.entryActions}>
                                    {entry.actions.includes('download') && (
                                        <IconButton
                                            key="download"
                                            className={styles.rowButton}
                                            icon="download"
                                            label={`Скачать ${entry.name}`}
                                            onClick={() => void transfers.download(entry)}
                                        />
                                    )}
                                    {entry.actions.includes('delete') && (
                                        <IconButton
                                            key="delete"
                                            className={styles.rowButton}
                                            icon={<FilesIcon name="trash" />}
                                            label={`Удалить ${entry.name}`}
                                            disabled={transfers.pending || tree.deleting}
                                            onClick={() => tree.erase(entry)}
                                        />
                                    )}
                                </div>
                            </div>
                            {expandable && expanded && (
                                <FileTree key="children" tree={tree} directory={entry.path} />
                            )}
                        </li>
                    );
                })}
            {!error && page?.next_cursor && (
                <li key="more" className={styles.branchMessage}>
                    <Button
                        variant="secondary"
                        loading={catalog.updating.has(directory)}
                        onClick={() => void catalog.loadMore(directory)}
                    >
                        Показать ещё
                    </Button>
                </li>
            )}
            <TransferRows
                key="transfers"
                transfers={transfers}
                directory={directory}
                expanded={paths}
                onDialogChange={tree.onDialogChange}
                footerRetry={tree.footerRetry}
            />
        </ul>
    );
}

function WorkspacePanel({ sessionId, open, onClose }: PanelProps & { sessionId: string }) {
    const files = useMemo(() => workspaceFiles(sessionId), [sessionId]);
    const lifetime = useMemo(() => new AbortController(), []);
    const [paths, setPaths] = useState(['']);
    const [dragging, setDragging] = useState(false);
    const [actionError, setActionError] = useState('');
    const [confirmation, setConfirmation] = useState<WorkspaceEntry | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [renameDialog, setRenameDialog] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const transfers = useTransfers(sessionId, files, lifetime.signal);
    const removeDirectory = useCallback(
        (path: string) =>
            setPaths((current) =>
                current.includes(path) ? excludeBranch(current, path) : current,
            ),
        [],
    );
    const catalog = useCatalog(
        files,
        paths,
        open,
        lifetime.signal,
        transfers.reportTransferError,
        removeDirectory,
    );
    const root = catalog.pages.get('');
    const rootError = catalog.errors.get('');
    const canUpload = Boolean(root && !rootError && !transfers.pending);
    const populated = Boolean(
        root?.items.length || transfers.uploads.length || transfers.downloads.length,
    );

    const failedUploads = transfers.uploads.filter(({ state }) => state === 'failed');
    const footerRetry =
        !transfers.pending && failedUploads.length === 1 ? failedUploads[0] : undefined;

    useEffect(() => {
        const disconnect = onSessionClosing(() => lifetime.abort());
        return () => {
            disconnect();
            lifetime.abort();
        };
    }, [lifetime]);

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

    const toggle = (entry: WorkspaceEntry) => {
        if (!paths.includes(entry.path) && paths.length >= 64) {
            setActionError('Закройте одну из открытых папок.');
            return;
        }
        setActionError('');
        setPaths((current) =>
            current.includes(entry.path)
                ? current.filter(
                      (path) => path !== entry.path && !path.startsWith(`${entry.path}/`),
                  )
                : [...current, entry.path],
        );
    };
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
            if (entry.type === 'directory' && paths.includes(entry.path)) {
                setPaths((current) => excludeBranch(current, entry.path));
            }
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
        if (dir && !paths.includes(dir) && paths.length < 64) setPaths([...paths, dir]);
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
                onDrop={(event: DragEvent) => drop(event, '')}
            >
                {root && !rootError && <Quota key="quota" quota={root.quota} />}
                {(populated || !root || rootError) && (
                    <FileTree
                        key="tree"
                        tree={{
                            catalog,
                            transfers,
                            paths,
                            toggle,
                            erase: (entry) => void erase(entry),
                            drop,
                            onDialogChange: setRenameDialog,
                            deleting,
                            footerRetry:
                                !dragging && !transfers.oversized ? footerRetry?.id : undefined,
                        }}
                        directory=""
                    />
                )}
                {root && !rootError && (
                    <>
                        {!populated || dragging || transfers.oversized ? (
                            <Dropzone
                                key="drop"
                                dragging={dragging}
                                oversized={transfers.oversized}
                                onChoose={canUpload ? () => input.current?.click() : undefined}
                            />
                        ) : footerRetry ? (
                            <Button
                                key="retry-upload"
                                variant="secondary"
                                onClick={() => transfers.retryUpload(footerRetry.id)}
                            >
                                Повторить
                            </Button>
                        ) : (
                            <Button
                                key="pick"
                                variant="secondary"
                                disabled={!canUpload}
                                onClick={() => input.current?.click()}
                            >
                                Добавить файлы
                            </Button>
                        )}
                        <input
                            key="file"
                            ref={input}
                            type="file"
                            multiple
                            className={styles.hiddenInput}
                            onChange={(event) => {
                                const field = event.target as HTMLInputElement;
                                setActionError('');
                                if (canUpload && field.files?.length)
                                    transfers.add('', [...field.files]);
                                field.value = '';
                            }}
                        />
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
                <Dropzone key="unavailable" />
                <p key="message" className={styles.hint}>
                    {message}
                </p>
                {canStart && (
                    <Button key="start" onClick={() => void startRuntime()}>
                        Запустить окружение
                    </Button>
                )}
            </div>
        </Panel>
    );
}
