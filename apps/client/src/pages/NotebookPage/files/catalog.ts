import { useCallback, useEffect, useMemo, useRef, useState } from '@cdd-team/react';
import { isBffError } from '@api/bff';
import type { WorkspaceDirectory, WorkspaceEvent } from '@cdd/schemas/types';
import { fileErrorCode, fileErrorText, type WorkspaceFiles } from './api';

const LIST_FAILED = 'Не удалось получить список файлов.';
const parent = (name?: string) => name?.split('/').slice(0, -1).join('/');
const inBranch = (path: string, branch: string) =>
    branch === '' || path === branch || path.startsWith(`${branch}/`);
const missingDirectory = (cause: unknown) =>
    ['not_found', 'directory_invalidated'].includes(fileErrorCode(cause) ?? '');

function affectsDirectory(event: WorkspaceEvent, path: string): boolean {
    return (
        event.type === 'resync_required' ||
        (event.type === 'directory_invalidated' && inBranch(path, event.path ?? '')) ||
        (event.type === 'removed' && event.path !== undefined && inBranch(path, event.path)) ||
        (event.type === 'renamed' &&
            event.old_path !== undefined &&
            inBranch(path, event.old_path)) ||
        event.directory === path ||
        parent(event.path) === path ||
        parent(event.old_path) === path ||
        parent(event.new_path) === path
    );
}

/**
 * Загружает корень и раскрытые папки, обновляет дерево по событиям окружения.
 * @param files маршруты окружения
 * @param paths относительные пути от корня, корень первым
 * @param active панель открыта
 * @param lifetime сигнал остановки файловых операций
 * @param reportTransferError обработчик ошибок скачивания
 * @param removeDirectory исключает исчезнувшую папку и её вложенные пути
 */
export function useCatalog(
    files: WorkspaceFiles,
    paths: string[],
    active: boolean,
    lifetime: AbortSignal,
    reportTransferError: (event: WorkspaceEvent) => void,
    removeDirectory: (path: string) => void,
) {
    const [pages, setPages] = useState(new Map<string, WorkspaceDirectory>());
    const [errors, setErrors] = useState(new Map<string, string>());
    const [updating, setUpdating] = useState(new Set<string>());
    const [attempt, setAttempt] = useState(0);
    const [watcher, setWatcher] = useState<AbortSignal | null>(null);
    const lastEvent = useRef<number | null>(null);
    const forgetDirectory = useCallback(
        (path: string) => {
            removeDirectory(path);
            setPages(
                (current) =>
                    new Map([...current].filter(([cachedPath]) => !inBranch(cachedPath, path))),
            );
        },
        [removeDirectory],
    );
    const enqueue = useMemo(() => {
        let pending = Promise.resolve();
        return (task: () => Promise<void>) => {
            pending = pending.then(task);
        };
    }, []);

    useEffect(() => {
        if (!active || lifetime.aborted) return;
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, lifetime]);
        setWatcher(signal);
        setErrors(new Map());
        setUpdating(new Set());

        const fail = (path: string, cause: unknown) => {
            if (path && missingDirectory(cause)) {
                forgetDirectory(path);
                return;
            }
            const tooMany = isBffError(cause) && cause.status === 429;
            const message = tooMany
                ? 'Файлы открыты в слишком многих вкладках.'
                : fileErrorText(cause, LIST_FAILED);
            setErrors((current) => new Map(current).set(path, message));
        };
        const list = async (path: string, preservePages = false) => {
            try {
                const next = await files.list(path, lifetime);
                signal.throwIfAborted();
                setPages((current) => {
                    const previous = current.get(path);
                    const sameFirstPage =
                        previous &&
                        next.items.every(
                            (entry, index) =>
                                entry.version === previous.items[index]?.version &&
                                entry.path === previous.items[index]?.path,
                        );
                    const keepLoaded =
                        preservePages &&
                        next.next_cursor &&
                        previous &&
                        previous.items.length > next.items.length &&
                        previous.seq === next.seq &&
                        sameFirstPage;
                    return new Map(current).set(
                        path,
                        keepLoaded ? { ...previous, quota: next.quota } : next,
                    );
                });
                setErrors((current) => {
                    if (!current.has(path)) return current;
                    const remaining = new Map(current);
                    remaining.delete(path);
                    return remaining;
                });
            } catch (cause) {
                signal.throwIfAborted();
                fail(path, cause);
            }
        };
        const watch = async () => {
            const { seq } = await files.subscribe([''], lifetime);
            lastEvent.current ??= seq;
            for (const path of paths.slice(1)) {
                signal.throwIfAborted();
                try {
                    await files.subscribe([path], lifetime);
                } catch (cause) {
                    signal.throwIfAborted();
                    fail(path, cause);
                }
            }
            return seq;
        };
        const run = async () => {
            try {
                if (signal.aborted) return;
                const subscribedAt = await watch();
                signal.throwIfAborted();
                let seq = lastEvent.current ?? subscribedAt;
                await Promise.all(paths.map((path) => list(path, true)));
                while (!signal.aborted) {
                    const started = Date.now();
                    let events;
                    try {
                        events = await files.events(seq, signal);
                    } catch (cause) {
                        signal.throwIfAborted();
                        if (fileErrorCode(cause) !== 'resync_required') throw cause;
                        seq = await watch();
                        lastEvent.current = seq;
                        await Promise.all(paths.map((path) => list(path)));
                        continue;
                    }
                    signal.throwIfAborted();
                    seq = events.seq;
                    lastEvent.current = seq;
                    for (const event of events.events) {
                        if (event.type === 'transfer_error') reportTransferError(event);
                    }
                    const quota = events.events.findLast((event) => event.quota)?.quota;
                    if (quota) {
                        setPages((current) => {
                            const root = current.get('');
                            return root ? new Map(current).set('', { ...root, quota }) : current;
                        });
                    }
                    if (events.events.some((event) => event.type === 'workspace_closed')) {
                        setPages(new Map());
                        setErrors(new Map([['', 'Окружение завершено.']]));
                        return;
                    }
                    const changed = paths.filter((path) =>
                        events.events.some((event) => affectsDirectory(event, path)),
                    );
                    await Promise.all(changed.map((path) => list(path)));
                    const delay = 500 - (Date.now() - started);
                    if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
                }
            } catch (cause) {
                if (!signal.aborted) fail('', cause);
            }
        };

        enqueue(run);
        return () => {
            controller.abort();
            enqueue(async () => {
                if (!lifetime.aborted) await files.unsubscribe(paths).catch(() => undefined);
            });
        };
    }, [files, paths, active, attempt, lifetime, enqueue, reportTransferError, forgetDirectory]);

    useEffect(() => {
        if (!active) return;
        return () => {
            enqueue(() => files.close().catch(() => undefined));
        };
    }, [files, active, enqueue]);

    const refresh = () => setAttempt((value) => value + 1);
    const loadMore = async (path: string) => {
        const page = pages.get(path);
        if (!watcher || watcher.aborted || updating.has(path) || !page?.next_cursor) return;
        setUpdating((current) => new Set(current).add(path));
        try {
            const next = await files.list(path, lifetime, page.next_cursor);
            if (!watcher.aborted) {
                setPages((current) =>
                    current.get(path) === page
                        ? new Map(current).set(path, {
                              ...next,
                              items: [...page.items, ...next.items],
                          })
                        : current,
                );
            }
        } catch (cause) {
            if (watcher.aborted) return;
            if (path && missingDirectory(cause)) {
                forgetDirectory(path);
            } else if (fileErrorCode(cause) === 'resync_required') refresh();
            else
                setErrors((current) =>
                    new Map(current).set(path, fileErrorText(cause, LIST_FAILED)),
                );
        } finally {
            if (!watcher.aborted) {
                setUpdating((current) => new Set([...current].filter((value) => value !== path)));
            }
        }
    };

    return { pages, errors, updating, refresh, loadMore };
}

/** Снимок дерева и операции чтения каталога. */
export type FilesCatalog = ReturnType<typeof useCatalog>;
