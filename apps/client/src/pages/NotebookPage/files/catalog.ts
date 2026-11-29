import { useEffect, useMemo, useState } from '@cdd-team/react';
import { isBffError } from '@api/bff';
import type { WorkspaceDirectory, WorkspaceEvent, WorkspaceQuota } from '@cdd/schemas/types';
import { fileErrorCode, fileErrorText, type WorkspaceFiles } from './api';

const LIST_FAILED = 'Не удалось получить список файлов.';

const parent = (name?: string) => name?.split('/').slice(0, -1).join('/');

function affectsDirectory(event: WorkspaceEvent, path: string): boolean {
    return (
        event.type === 'resync_required' ||
        (event.type === 'directory_invalidated' && event.path === path) ||
        event.directory === path ||
        parent(event.path) === path ||
        parent(event.old_path) === path ||
        parent(event.new_path) === path
    );
}

/**
 * Загружает каталог и обновляет его по событиям окружения.
 * @param files маршруты окружения
 * @param path относительный путь каталога
 * @param active панель открыта
 * @param lifetime сигнал остановки файловых операций
 */
export function useCatalog(
    files: WorkspaceFiles,
    path: string,
    active: boolean,
    lifetime: AbortSignal,
) {
    const [page, setPage] = useState<WorkspaceDirectory | null>(null);
    const [error, setError] = useState('');
    const [updating, setUpdating] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [watcher, setWatcher] = useState<AbortSignal | null>(null);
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
        setError('');
        setUpdating(false);

        const setQuota = (quota: WorkspaceQuota) => {
            setPage((current) => (current?.path === path ? { ...current, quota } : current));
        };
        const list = async () => {
            const next = await files.list(path, signal);
            signal.throwIfAborted();
            setPage(next);
            setError('');
        };

        const run = async () => {
            try {
                if (signal.aborted) return;
                let { seq } = await files.subscribe([path], signal);
                await list();
                while (!signal.aborted) {
                    const started = Date.now();
                    let events;
                    try {
                        events = await files.events(seq, signal);
                    } catch (cause) {
                        signal.throwIfAborted();
                        if (fileErrorCode(cause) !== 'resync_required') throw cause;
                        ({ seq } = await files.subscribe([path], signal));
                        await list();
                        continue;
                    }
                    signal.throwIfAborted();
                    seq = events.seq;
                    const quota = events.events.findLast((event) => event.quota)?.quota;
                    if (quota) setQuota(quota);
                    if (events.events.some((event) => event.type === 'workspace_closed')) {
                        setPage(null);
                        setError('Окружение завершено.');
                        return;
                    }
                    if (events.events.some((event) => affectsDirectory(event, path))) {
                        await list();
                    }
                    const delay = 500 - (Date.now() - started);
                    if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
                }
            } catch (cause) {
                if (signal.aborted) return;
                setPage(null);
                const tooMany = isBffError(cause) && cause.status === 429;
                setError(
                    tooMany
                        ? 'Файлы открыты в слишком многих вкладках.'
                        : fileErrorText(cause, LIST_FAILED),
                );
            }
        };

        // Перестройка подписки не должна обогнать отписку от прошлого каталога.
        enqueue(run);
        return () => {
            controller.abort();
            enqueue(async () => {
                if (!lifetime.aborted) await files.unsubscribe([path]).catch(() => undefined);
            });
        };
    }, [files, path, active, attempt, lifetime, enqueue]);

    const refresh = () => setAttempt((value) => value + 1);
    const loadMore = async () => {
        const signal = watcher;
        if (!signal || signal.aborted || updating || page?.path !== path || !page.next_cursor)
            return;
        setUpdating(true);
        try {
            const next = await files.list(path, signal, page.next_cursor);
            if (!signal.aborted) {
                setPage((current) =>
                    current === page ? { ...next, items: [...page.items, ...next.items] } : current,
                );
            }
        } catch (cause) {
            if (signal.aborted) return;
            if (fileErrorCode(cause) === 'resync_required') refresh();
            else setError(fileErrorText(cause, LIST_FAILED));
        } finally {
            if (!signal.aborted) setUpdating(false);
        }
    };

    return { page: page?.path === path ? page : null, error, updating, refresh, loadMore };
}
