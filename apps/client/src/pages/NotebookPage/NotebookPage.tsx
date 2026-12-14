import { useCallback, useEffect, useLayoutEffect, useRef, useState } from '@cdd-team/react';

import { isBffError, api, type Cell as CellData, type NotebookPageData } from '@api/bff';
import LogoMark from '@assets/logo-mark.svg?react';
import { Cell, CellSkeleton, cellEditorId } from '@components/Cell/Cell';
import { Badge } from '@components/Badge/Badge';
import { Button } from '@components/Button/Button';
import { Chip } from '@components/Chip/Chip';
import { Header } from '@components/Header/Header';
import { IconButton } from '@components/IconButton/IconButton';
import { ProfileLink } from '@components/ProfileLink/ProfileLink';
import { ScrollTop } from '@components/ScrollTop/ScrollTop';
import { SearchBar } from '@components/SearchBar/SearchBar';
import { SaveStatus } from '@components/SaveStatus/SaveStatus';
import { Space } from '@components/Space/Space';
import { StateBlock } from '@components/StateBlock/StateBlock';
import { clsx } from '@cdd-team/clsx';
import { useNavigate, useParams } from '@cdd-team/router';
import { DeleteNotebookDialog } from '@modules/notebookDelete/DeleteNotebookDialog';
import { ShareDialog } from '@modules/sharing/ShareDialog';
import {
    addCell,
    leaveNotebook,
    commitSource,
    deleteCell,
    editSource,
    moveCell,
    openNotebook,
    pastedPart,
    retry,
    structureLocked,
    useNotebookStore,
    type Orphan,
} from '@stores/notebook';
import type { CreatableKind } from '@stores/notebook/snapshot';
import { peekPreloadedNotebook, takePreloadedNotebook } from '@stores/preloaded';
import {
    closeThread,
    initComments,
    toggleThread,
    totalComments,
    useCommentsStore,
} from '@stores/comments';
import { Marker } from '@modules/comments/Marker';
import { Thread } from '@modules/comments/Thread';
import { codeSources, complete } from '@modules/python/complete';
import {
    closeRuntime,
    openRuntime,
    retryCommand,
    stopExecutions,
    useRuntimeStore,
    type RuntimeError,
} from '@stores/runtime';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import { showToast } from '@stores/toast';
import { commentsLabel, plural } from '@utils/plural';
import { useForcedColors, useNarrow, useTouchDevice } from '@utils/media';
import { notebookView } from './access';
import { FILES_BUTTON_ID, FilesPanel } from './files/FilesPanel';
import { NotebookMenu, RenameDialog, TerminateDialog } from './Actions';
import { useNotebookExport } from './useNotebookExport';
import { ConflictBanner, ConflictDialog, OrphanDraft } from './Conflict';
import { Outputs, type NbOutput } from './Output';
import {
    ExecutionCount,
    ReadActions,
    RunGutter,
    RunState,
    RuntimeActions,
    RuntimeBanner,
    useElapsed,
} from './Runtime';
import {
    SEARCH_BUTTON_ID,
    SEARCH_INPUT_ID,
    SEARCH_PANEL_ID,
    scrollToCurrent,
    useNotebookSearch,
} from './search';
import { useSettings } from './settings';
import {
    cellRun,
    runtimeButtons,
    runtimeStatus,
    saveStatus,
    settingsGate,
    type CellRun,
} from './status';
import styles from './NotebookPage.module.css';

/** Сколько скелетонов показывать, пока блокнот загружается */
const SKELETON_COUNT = 4;

/** Откуда открывается блокнот: по своему адресу или по публичной ссылке. */
type Source = { id: number } | { token: string };

/**
 * Загружает блокнот.
 * @returns данные блокнота; 'missing' — блокнота нет, он чужой или ссылка не работает;
 * undefined — загрузить не удалось
 */
async function loadNotebook(source: Source): Promise<NotebookPageData | 'missing' | undefined> {
    if ('id' in source && !Number.isInteger(source.id)) return 'missing';
    try {
        return 'id' in source
            ? await api('GET', '/api/notebooks/get', { params: { query: { id: source.id } } })
            : await api('GET', '/api/shared/get', { params: { query: source } });
    } catch (error) {
        const code = isBffError(error) ? error.code : undefined;
        return code === 'NOT_FOUND' || code === 'BAD_REQUEST' ? 'missing' : undefined;
    }
}

/** Id чипа «+ Код» в шапке: он есть всегда, в том числе в пустом блокноте */
const ADD_CODE_ID = 'add-code';

/** Тексты снекбара по ошибкам сохранения блокнота */
const ERRORS = {
    save: 'Не удалось сохранить изменения',
    too_many_cells: 'Достигнут лимит ячеек — больше добавить нельзя',
    settings_unavailable: 'Настройки недоступны, ячейка не добавлена',
    notebook_gone: 'Блокнот недоступен: возможно, его удалили',
};

/** Тексты снекбара по ошибкам команд окружения */
const RUNTIME_ERRORS: Record<RuntimeError, string> = {
    network: 'Не удалось отправить команду окружению',
    queue_full: 'Очередь исполнения переполнена — повторите позже',
    unavailable: 'Окружение сейчас недоступно',
    conflict: 'Код ячейки изменился — проверьте его и запустите снова',
    too_large: 'Превышен размер ячейки — максимум 64 КиБ',
    failed: 'Не удалось выполнить команду окружения',
    stopFailed: 'Не удалось остановить выполнение',
    interruptFailed: 'Не удалось остановить выполнение',
    run_all_disabled: 'Запуск всех ячеек отключён',
    settings_unavailable: 'Настройки недоступны, запуск не выполнен',
};

/** Сколько миллисекунд подсвечена ячейка после перехода «К выполняемой ячейке» */
const HIGHLIGHT_MS = 1500;

/**
 * Прокручивает к выполняющейся ячейке: она встаёт под прилипшей шапкой и коротко подсвечивается.
 * @param cellId ячейка, которая выполняется на момент нажатия
 */
const jumpToCell = (cellId: string): void => {
    const row = document.getElementById(cellEditorId(cellId))?.closest('li');
    if (!row) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    row.dataset.highlight = '';
    setTimeout(() => delete row.dataset.highlight, HIGHLIGHT_MS);
};

/** Сколько миллисекунд видно уведомление об обрезанной вставке */
const PASTE_NOTICE_MS = 4000;

/** Поиск открывает Cmd+F на Mac и Ctrl+F на остальных системах */
const IS_MAC = navigator.userAgent.includes('Mac');

/** Запас в пикселях между прилипшей шапкой и совпадением, к которому прокрутили */
const SEARCH_GAP = 16;

/**
 * Обрезает вставку по лимиту ячейки: больший исходник не сохранить. Помещающаяся часть
 * вставляется как обычный ввод — с отменой по Ctrl+Z.
 */
const handlePaste = (event: ClipboardEvent): void => {
    const editor = event.target as HTMLTextAreaElement;
    const pasted = event.clipboardData?.getData('text/plain') ?? '';
    const part = pastedPart(editor.value, editor.selectionStart, editor.selectionEnd, pasted);
    if (part === pasted) return;
    event.preventDefault();
    if (part) document.execCommand('insertText', false, part);
    // уведомление без действия: прячется само
    showSnackbar(
        'Вставлена только часть текста: в ячейке максимум 64 КиБ',
        undefined,
        PASTE_NOTICE_MS,
    );
};

/** Свойства {@link AddCellChips}. */
interface AddCellChipsProps {
    /** Id чипа «+ Код»: задаётся только чипам в шапке */
    codeId?: string;
    disabled: boolean;
    /** Добавить ячейку выбранного вида */
    onAdd: (kind: CreatableKind) => void;
}

/** Чипы «+ Код» и «+ Текст» для добавления ячейки. */
function AddCellChips({ codeId, disabled, onAdd }: AddCellChipsProps) {
    return (
        <>
            <Chip key="code" id={codeId} disabled={disabled} onClick={() => onAdd('code')}>
                Код
            </Chip>
            <Chip key="markdown" disabled={disabled} onClick={() => onAdd('markdown')}>
                Текст
            </Chip>
        </>
    );
}

type CellProps = Parameters<typeof Cell>[0];

/** Ячейка; у кодовой с исполнением — запуск и счётчик слева, состояние и выводы под кодом */
function CodeOrText({
    run,
    ...props
}: Omit<CellProps, 'gutter' | 'below' | 'run'> & { run?: CellRun }) {
    const { cell } = props;
    if (cell.kind !== 'code') return <Cell {...props} />;
    if (!run) {
        if (!props.readOnly) return <Cell {...props} />;
        // чтение: запуска нет, но сохранённый результат виден
        return (
            <Cell
                {...props}
                gutter={<ExecutionCount value={cell.execution_count} />}
                below={
                    <Outputs
                        outputs={cell.outputs as NbOutput[]}
                        truncated={cell.output_truncated}
                    />
                }
            />
        );
    }
    return (
        <Cell
            {...props}
            run={
                run.indicator === 'running'
                    ? 'running'
                    : run.result === 'failed'
                      ? 'failed'
                      : undefined
            }
            gutter={<RunGutter cellId={cell.id} executionCount={cell.execution_count} run={run} />}
            below={
                <>
                    <RunState key="state" run={run} />
                    {run.outputs && (
                        <Outputs
                            key="outputs"
                            outputs={cell.outputs as NbOutput[]}
                            truncated={cell.output_truncated}
                        />
                    )}
                </>
            }
        />
    );
}

/** Фокус в редактор ячейки; без ячейки — на чип «+ Код» в шапке */
const focusCell = (id: string | undefined): void => {
    const target = id ? document.getElementById(cellEditorId(id)) : null;
    if (target) {
        target.focus();
        target.closest('li')?.scrollIntoView({ block: 'nearest' });
        return;
    }
    document.getElementById(ADD_CODE_ID)?.focus();
};

/** Ничего: у ячеек в режиме чтения нет действий. */
const ignore = (): void => {};

/** Страница блокнота: `/notebooks/$notebookId`. */
export function NotebookPage() {
    const id = Number(useParams({ from: '/_auth/notebooks/$notebookId' }).notebookId);
    return <NotebookView source={{ id }} />;
}

/** Блокнот по публичной ссылке: `/p/$token`. */
export function SharedNotebookPage() {
    const { token } = useParams({ from: '/_auth/p/$token' });
    return <NotebookView source={{ token }} />;
}

/**
 * Блокнот: шапка со статусом сохранения и ячейки. Владелец редактирует и запускает; всё
 * сохранение — в `@stores/notebook`, страница показывает его состояние и передаёт действия.
 * Остальные читают: без правки и окружения ({@link notebookView}).
 */
function NotebookView({ source }: { source: Source }) {
    const navigate = useNavigate();
    const sourceId = 'id' in source ? source.id : undefined;
    const token = 'token' in source ? source.token : undefined;
    const viaLink = token !== undefined;
    /** Свой блокнот при прямом открытии BFF уже положил в bootstrap: первый показ без запроса */
    const preloaded = sourceId === undefined ? undefined : peekPreloadedNotebook(sourceId);
    const [load, setLoad] = useState<'loading' | 'error' | 'missing' | 'ready'>(
        preloaded ? 'ready' : 'loading',
    );
    /** Что известно о загруженном блокноте помимо стора: id и права */
    const [loaded, setLoaded] = useState(
        preloaded && { id: preloaded.notebook.id, access: preloaded.notebook.access },
    );
    const id = sourceId ?? loaded?.id ?? Number.NaN;
    const view = loaded && notebookView(loaded.access, viaLink);
    /** По ссылке своё не открывается: режим чтения и до ответа сервера */
    const readOnly = view?.readOnly ?? viaLink;
    const notebookExport = useNotebookExport(id, readOnly);
    const canShare = loaded?.access.can_manage_sharing === true;
    /** Открыт с правом правки: при уходе есть что досылать */
    const editableRef = useRef(false);
    const [attempt, setAttempt] = useState(0);
    const [selected, setSelected] = useState<string | undefined>(undefined);
    const narrow = useNarrow();
    const [filesNotebook, setFilesNotebook] = useState<number | null>(null);
    const filesOpen = filesNotebook === id;
    const closeFiles = () => {
        setFilesNotebook(null);
        const opener = narrow
            ? document.querySelector<HTMLElement>('#notebook-actions button')
            : document.getElementById(FILES_BUTTON_ID);
        opener?.focus();
    };
    /** Открытый диалог удаления: открывается сразу по сессии из стора, сервер уточняет её в фоне */
    const [deleting, setDeleting] = useState(false);
    /** Открытый диалог меню «Действия с блокнотом» */
    const [dialog, setDialog] = useState<'share' | 'rename' | 'terminate' | null>(null);
    /** Куда перевести фокус после отрисовки: новая ячейка или соседняя после удаления */
    const [focusTarget, setFocusTarget] = useState<{ id: string | undefined } | null>(null);
    /** Созданная в этой сессии ячейка: Markdown в ней сразу открывается для ввода */
    const [fresh, setFresh] = useState<string | undefined>(undefined);
    const touch = useTouchDevice();
    const forcedColors = useForcedColors();
    const notebook = useNotebookStore();
    const runtime = useRuntimeStore();
    const openCellId = useCommentsStore((state) => state.openCellId);
    const commentCounts = useCommentsStore((state) => state.counts);

    // до первой отрисовки: блокнот из bootstrap открывается в сторе без мигания скелетона
    useLayoutEffect(() => {
        let alive = true;
        const open = (page: NotebookPageData) => {
            const { id: openedId, access, cell_comments_count } = page.notebook;
            const mode = notebookView(access, token !== undefined);
            // свой или выданный по логину блокнот — на его адресе, до открытия сторов
            if (mode.redirect) {
                void navigate({
                    to: '/notebooks/$notebookId',
                    params: { notebookId: openedId },
                    replace: true,
                });
                return;
            }
            openNotebook(page);
            initComments(cell_comments_count);
            editableRef.current = !mode.readOnly;
            if (!mode.readOnly) openRuntime(page);
            setLoaded({ id: openedId, access });
            setLoad('ready');
        };
        const first = sourceId === undefined ? undefined : takePreloadedNotebook(sourceId);
        if (first) {
            open(first);
            return () => {
                alive = false;
            };
        }
        setLoaded(undefined);
        setLoad('loading');
        void loadNotebook(token === undefined ? { id: sourceId! } : { token }).then((page) => {
            if (!alive) return;
            if (page === 'missing') {
                // отсутствующий и чужой блокнот (одинаковый NOT_FOUND) — как прямое открытие:
                // на главную; неработающей ссылке это объясняет страница
                if (token === undefined) void navigate({ to: '/', replace: true });
                else setLoad('missing');
                return;
            }
            if (page) {
                open(page);
                return;
            }
            setLoad('error');
            showSnackbar('Не удалось загрузить блокнот', {
                label: 'Повторить',
                onClick: () => setAttempt((current) => current + 1),
            });
        });
        return () => {
            alive = false;
            hideSnackbar();
        };
    }, [sourceId, token, attempt, navigate]);

    // уход со страницы: несохранённое отправляется сразу, очередь дорабатывает в фоне
    // окружение при уходе не останавливается: прекращается только опрос этой страницы
    useEffect(
        () => () => {
            if (editableRef.current) leaveNotebook();
            editableRef.current = false;
            closeRuntime();
        },
        [sourceId, token],
    );

    /** Есть несохранённое: браузер предупредит перед уходом и перезагрузкой */
    const unsaved = !readOnly && notebook.status !== 'idle' && notebook.status !== 'saved';
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => event.preventDefault();
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [unsaved]);

    // failure растёт при каждой ошибке: после неудачного «Повторить» снекбар появляется снова
    useEffect(() => {
        if (!notebook.error) return;
        const shown =
            notebook.error === 'save'
                ? showSnackbar(ERRORS.save, { label: 'Повторить', onClick: () => void retry() })
                : showSnackbar(ERRORS[notebook.error]);
        return () => hideSnackbar(shown);
    }, [notebook.error, notebook.failure]);

    useEffect(() => {
        if (!runtime.error) return;
        const shown =
            runtime.error === 'network'
                ? showSnackbar(RUNTIME_ERRORS.network, {
                      label: 'Повторить',
                      onClick: () => void retryCommand(),
                  })
                : runtime.error === 'stopFailed'
                  ? showSnackbar(RUNTIME_ERRORS.stopFailed, {
                        label: 'Повторить',
                        onClick: () => void stopExecutions(),
                    })
                  : showSnackbar(RUNTIME_ERRORS[runtime.error]);
        return () => hideSnackbar(shown);
    }, [runtime.error, runtime.failure]);

    // готовность окружения — отдельным уведомлением, не статусом сохранения
    useEffect(() => {
        if (runtime.ready > 0) showToast('Окружение готово');
    }, [runtime.ready]);

    // До отрисовки: иначе мелькнёт кадр, где ячейка уже есть, а фокус и выделение — ещё на прежней
    useLayoutEffect(() => {
        if (!focusTarget) return;
        focusCell(focusTarget.id);
        setFocusTarget(null);
    }, [focusTarget]);

    const ready = load === 'ready' && notebook.confirmed !== null;
    const cells = ready ? notebook.confirmed!.cells : [];
    const locked = structureLocked(notebook);

    // ячейка с открытым тредом удалена, блокнот сменился или страница закрыта — тред закрывается
    const threadCellGone = openCellId !== null && !cells.some((cell) => cell.id === openCellId);
    useEffect(() => {
        if (threadCellGone) closeThread();
    }, [threadCellGone]);
    useEffect(() => closeThread, [id]);
    // лимит ячеек и запуск нужны только редактору
    const gate = settingsGate(useSettings(view && !view.readOnly ? id : undefined), cells.length);
    const addDisabled = locked || !gate.canAdd;
    const isEmpty = ready && cells.length === 0 && notebook.orphans.length === 0;
    const broken = load === 'error' || load === 'missing';
    const execution = ready && !readOnly ? runtimeStatus(runtime) : undefined;
    const buttons = runtimeButtons(runtime, false);
    /** Время в статусе шапки — текущей ячейки: «Выполняется · 12 с» */
    const runningSince = runtime.queue.find((item) => item.state === 'RUNNING')?.execution_id;
    const elapsed = useElapsed(
        buttons.running && runningSince ? runtime.startedAt[runningSince] : undefined,
    );
    /** Ход и проблемы сохранения — рядом со статусом выполнения: «Сохранено» его не перекрывает */
    const status = ready && !readOnly ? saveStatus(notebook.status, runtime) : undefined;
    const hasCode = cells.some((cell) => cell.kind === 'code');
    /**
     * В системных цветах поиска нет: слой подсветки скрыт, совпадения не видно и к ним не прокрутить
     */
    const searchEnabled = ready && !forcedColors;
    const search = useNotebookSearch(cells, notebook.drafts, searchEnabled);
    /**
     * Подсказки для ячейки `cellId`. Имена берутся из всех кодовых ячеек: у этой — текст прямо из
     * поля (страница ещё не знает последний символ), у остальных — несохранённые правки или
     * сохранённый текст
     */
    const suggestIn = (cellId: string, text: string, caret: number) => {
        const code = cells.filter((cell) => cell.kind === 'code');
        const index = code.findIndex((cell) => cell.id === cellId);
        return complete(codeSources(code, notebook.drafts).with(index, text), index, caret);
    };
    /** Счётчик запросов фокуса в поле поиска: фокус переводится после отрисовки панели */
    const [searchFocus, setSearchFocus] = useState(0);
    /** Временное поле, которое держит экранную клавиатуру, пока панель поиска не отрисована */
    const keyboardProxyRef = useRef<HTMLInputElement | null>(null);
    useLayoutEffect(() => {
        if (searchFocus === 0) return;
        const input = document.getElementById(SEARCH_INPUT_ID);
        if (input instanceof HTMLInputElement) {
            input.focus();
            input.select();
        }
        keyboardProxyRef.current?.remove();
        keyboardProxyRef.current = null;
    }, [searchFocus]);
    const { show: showSearch } = search;
    const openSearch = useCallback(() => {
        // iOS открывает клавиатуру только при фокусе внутри касания, а панель рисуется позже,
        // отдельной задачей: до её отрисовки фокус держит невидимое поле
        if (touch && !document.getElementById(SEARCH_INPUT_ID) && !keyboardProxyRef.current) {
            const proxy = document.createElement('input');
            proxy.tabIndex = -1;
            proxy.setAttribute('aria-hidden', 'true');
            proxy.className = styles.keyboardProxy!;
            document.body.append(proxy);
            proxy.focus();
            keyboardProxyRef.current = proxy;
        }
        showSearch();
        setSearchFocus((count) => count + 1);
    }, [touch, showSearch]);
    useEffect(() => {
        if (!searchEnabled) return;
        const handleKey = (event: KeyboardEvent) => {
            /** Cmd на Mac, Ctrl на остальных: на Mac Ctrl+F — курсор вперёд */
            const modifier = IS_MAC ? event.metaKey : event.ctrlKey;
            // по коду клавиши: в русской раскладке key — «а»
            if (!modifier || event.code !== 'KeyF' || event.altKey || event.shiftKey) return;
            // открытая модалка держит фокус: поле поиска за ней не открываем
            if (document.querySelector('[aria-modal="true"]')) return;
            event.preventDefault();
            openSearch();
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [searchEnabled, openSearch]);
    // К активному вхождению — только после перехода или нового запроса, не после правки ячеек
    useLayoutEffect(() => {
        if (search.jump > 0) scrollToCurrent();
    }, [search.jump]);
    const pageRef = useRef<HTMLDivElement>(null);
    // прокрутка к совпадению и ячейке не прячет их под прилипшей шапкой: её высота меняется с
    // панелью поиска и с переносом статуса на телефоне
    useLayoutEffect(() => {
        const page = pageRef.current;
        const header = page?.querySelector('header');
        if (!page || !header) return;
        const observer = new ResizeObserver(() => {
            const top = parseFloat(getComputedStyle(header).top) || 0;
            page.style.setProperty(
                '--search-margin',
                `${top + header.offsetHeight + SEARCH_GAP}px`,
            );
        });
        observer.observe(header);
        return () => {
            observer.disconnect();
            page.style.removeProperty('--search-margin');
        };
    }, []);
    // экранная клавиатура уменьшает только видимую область, не страницу: без поправки прокрутка
    // к совпадению оставляет его под клавиатурой
    useLayoutEffect(() => {
        const page = pageRef.current;
        const viewport = window.visualViewport;
        if (!page || !viewport) return;
        const update = () => {
            // clientHeight без горизонтальной полосы прокрутки: на десктопе отступ остаётся 0
            const inset =
                document.documentElement.clientHeight - viewport.height - viewport.offsetTop;
            page.style.setProperty('--keyboard-inset', `${Math.max(0, inset)}px`);
        };
        update();
        viewport.addEventListener('resize', update);
        viewport.addEventListener('scroll', update);
        return () => {
            viewport.removeEventListener('resize', update);
            viewport.removeEventListener('scroll', update);
            page.style.removeProperty('--keyboard-inset');
        };
    }, []);
    const closeSearch = () => {
        // кнопка «Поиск» остаётся в шапке: фокус на неё до того, как исчезнет поле
        document.getElementById(SEARCH_BUTTON_ID)?.focus();
        search.close();
    };
    const title =
        load === 'loading'
            ? 'Загрузка блокнота…'
            : load === 'error'
              ? 'Не удалось загрузить блокнот'
              : load === 'missing'
                ? 'Блокнот недоступен'
                : (notebook.meta?.name ?? '');

    /** Новая ячейка появляется после ответа сервера — тогда в неё переходит фокус */
    const handleAdd = (kind: CreatableKind, index?: number) => {
        void addCell(kind, index).then((created) => {
            if (!created) return;
            setSelected(created);
            setFresh(created);
            setFocusTarget({ id: created });
        });
    };
    /** Пока идёт запрос, кнопки неактивны и фокус с нажатой уходит на body: вернуть его в ячейку */
    const handleMove = (cellId: string, direction: -1 | 1) => {
        void moveCell(cellId, direction).then(() => {
            if (document.activeElement === document.body) setFocusTarget({ id: cellId });
        });
    };
    const handleDelete = (cellId: string) => {
        const index = cells.findIndex((cell) => cell.id === cellId);
        void deleteCell(cellId).then((deleted) => {
            if (!deleted) return;
            const next = useNotebookStore.getState().confirmed?.cells ?? [];
            const target = (next[index] ?? next[index - 1])?.id;
            if (target) setSelected(target);
            setFocusTarget({ id: target });
        });
    };

    /** Ячейки и черновики удалённых на сервере ячеек — на их прежних местах */
    const rows: ({ at: number } & ({ cell: CellData; index: number } | { orphan: Orphan }))[] = [
        ...cells.map((cell, index) => ({ at: index, cell, index })),
        ...notebook.orphans.map((orphan) => ({ at: orphan.index - 0.5, orphan })),
    ].toSorted((a, b) => a.at - b.at);

    return (
        <div ref={pageRef} className={styles.page}>
            <Space key="space" />
            <div key="content" className={styles.content}>
                <Header
                    key="header"
                    panel={
                        search.open && (
                            <SearchBar
                                key="search"
                                id={SEARCH_PANEL_ID}
                                inputId={SEARCH_INPUT_ID}
                                label="Поиск по блокноту"
                                query={search.query}
                                current={search.current}
                                total={search.total}
                                onQuery={search.setQuery}
                                onNext={search.next}
                                onPrev={search.prev}
                                onClose={closeSearch}
                            />
                        )
                    }
                    toolbar={
                        !broken &&
                        (readOnly ? (
                            searchEnabled && (
                                <ReadActions search={{ open: search.open, onOpen: openSearch }} />
                            )
                        ) : (
                            <>
                                <div key="chips" className={styles.toolChips}>
                                    <AddCellChips
                                        codeId={ADD_CODE_ID}
                                        disabled={!ready || addDisabled}
                                        onAdd={handleAdd}
                                    />
                                </div>
                                {ready && (
                                    <RuntimeActions
                                        key="runtime"
                                        hasCode={hasCode}
                                        runAll={gate.runAll}
                                        onJump={jumpToCell}
                                        files={
                                            narrow
                                                ? undefined
                                                : {
                                                      open: filesOpen,
                                                      toggle: () =>
                                                          filesOpen
                                                              ? closeFiles()
                                                              : setFilesNotebook(id),
                                                  }
                                        }
                                        search={
                                            searchEnabled
                                                ? { open: search.open, onOpen: openSearch }
                                                : undefined
                                        }
                                    />
                                )}
                            </>
                        ))
                    }
                >
                    <IconButton
                        key="back"
                        icon="back"
                        label="К списку блокнотов"
                        onClick={() => navigate({ to: '/' })}
                    />
                    <LogoMark
                        key="mark"
                        className={styles.mark}
                        width={24}
                        height={24}
                        aria-hidden="true"
                    />
                    <div key="heading" className={styles.heading}>
                        <h1 key="title" className={styles.title} title={title}>
                            {title}
                        </h1>
                        {ready && (
                            <p key="meta" className={styles.meta}>
                                <span key="count">
                                    {`${plural(cells.length, 'ячейка', 'ячейки', 'ячеек')} · ${commentsLabel(totalComments(commentCounts, cells))}`}
                                </span>
                                {/* на узком экране бейдж в ряду шапки сжал бы название */}
                                {view?.badge && narrow && <Badge key="badge">{view.badge}</Badge>}
                                {execution && (
                                    <SaveStatus
                                        key="run"
                                        tone={execution.tone}
                                        text={
                                            elapsed !== undefined &&
                                            execution.text === 'Выполняется'
                                                ? `${execution.text} · ${elapsed} с`
                                                : execution.text
                                        }
                                    />
                                )}
                                {status && (
                                    <SaveStatus
                                        key="status"
                                        tone={status.tone}
                                        text={status.text}
                                    />
                                )}
                            </p>
                        )}
                    </div>
                    {view?.badge && !narrow && <Badge key="badge">{view.badge}</Badge>}
                    {ready && canShare && !narrow && (
                        <Button
                            key="share"
                            variant="secondary"
                            icon="share"
                            onClick={() => setDialog('share')}
                        >
                            Поделиться
                        </Button>
                    )}
                    {ready && !viaLink && (
                        <NotebookMenu
                            key="menu"
                            notebookExport={{
                                ...notebookExport,
                                running: buttons.running !== undefined,
                            }}
                            terminate={buttons.terminate}
                            onShare={canShare && narrow ? () => setDialog('share') : undefined}
                            onFiles={!readOnly && narrow ? () => setFilesNotebook(id) : undefined}
                            onRename={readOnly ? undefined : () => setDialog('rename')}
                            onTerminate={readOnly ? undefined : () => setDialog('terminate')}
                            onDelete={readOnly ? undefined : () => setDeleting(true)}
                        />
                    )}
                    <ProfileLink key="profile" />
                </Header>
                {load === 'loading' && (
                    <ul
                        key="skeletons"
                        className={clsx(styles.cells, styles.column)}
                        aria-hidden="true"
                    >
                        {Array.from({ length: SKELETON_COUNT }, (_, index) => (
                            <li key={`skeleton-${index}`}>
                                <CellSkeleton />
                            </li>
                        ))}
                    </ul>
                )}
                {load === 'missing' && (
                    <StateBlock
                        key="missing"
                        title="Ссылка не работает"
                        description="Блокнот удалён или владелец отключил публичную ссылку."
                    >
                        <Button onClick={() => navigate({ to: '/' })}>К моим блокнотам</Button>
                    </StateBlock>
                )}
                {ready && !readOnly && <RuntimeBanner key="runtime" className={styles.column} />}
                {ready && !readOnly && <ConflictBanner key="conflict" className={styles.column} />}
                {ready && !readOnly && gate.reason && (
                    <p
                        key="limits"
                        className={clsx(styles.limits, styles.column)}
                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                        role="status"
                    >
                        {gate.reason}
                    </p>
                )}
                {ready && !isEmpty && (
                    <div key="body" className={clsx(styles.body, styles.column)}>
                        <ul key="cells" className={styles.cells}>
                            {rows.map((row) =>
                                'orphan' in row ? (
                                    <li key={`orphan-${row.orphan.cellId}`}>
                                        <OrphanDraft orphan={row.orphan} />
                                    </li>
                                ) : (
                                    <li
                                        key={row.cell.id}
                                        data-comments={openCellId === row.cell.id ? '' : undefined}
                                    >
                                        <CodeOrText
                                            key="cell"
                                            cell={row.cell}
                                            run={
                                                !readOnly && row.cell.kind === 'code'
                                                    ? cellRun(runtime, {
                                                          id: row.cell.id,
                                                          executionCount: row.cell.execution_count,
                                                          outputs: row.cell.outputs,
                                                      })
                                                    : undefined
                                            }
                                            text={notebook.drafts[row.cell.id] ?? row.cell.source}
                                            marks={search.marksOf(row.cell.id)}
                                            selected={selected === row.cell.id}
                                            tooLarge={notebook.tooLarge[row.cell.id] === true}
                                            canMoveUp={row.index > 0}
                                            canMoveDown={row.index < cells.length - 1}
                                            locked={locked}
                                            readOnly={readOnly}
                                            hoverActions={!touch}
                                            suggest={
                                                readOnly || row.cell.kind !== 'code'
                                                    ? undefined
                                                    : (text, caret) =>
                                                          suggestIn(row.cell.id, text, caret)
                                            }
                                            startEditing={fresh === row.cell.id}
                                            onInput={(text, composing) =>
                                                editSource(row.cell.id, text, composing)
                                            }
                                            onPaste={handlePaste}
                                            onCommit={
                                                readOnly ? ignore : () => commitSource(row.cell.id)
                                            }
                                            onFocus={() => setSelected(row.cell.id)}
                                            onLeave={() =>
                                                setSelected((current) =>
                                                    current === row.cell.id ? undefined : current,
                                                )
                                            }
                                            onMoveUp={() => handleMove(row.cell.id, -1)}
                                            onMoveDown={() => handleMove(row.cell.id, 1)}
                                            onDelete={() => handleDelete(row.cell.id)}
                                            onComment={
                                                view?.comments === 'write'
                                                    ? () => toggleThread(row.cell.id)
                                                    : undefined
                                            }
                                            commentsOpen={openCellId === row.cell.id}
                                        />
                                        {view?.comments !== 'none' && (
                                            <Marker
                                                key="marker"
                                                cellId={row.cell.id}
                                                className={styles.marker}
                                            />
                                        )}
                                        {view?.comments !== 'none' &&
                                            openCellId === row.cell.id && (
                                                <Thread
                                                    key="thread"
                                                    notebookId={id}
                                                    cellId={row.cell.id}
                                                    canComment={view?.comments === 'write'}
                                                    className={styles.thread}
                                                />
                                            )}
                                        {!readOnly && row.index < cells.length - 1 && (
                                            <div key="insert" className={styles.insert}>
                                                <AddCellChips
                                                    disabled={addDisabled}
                                                    onAdd={(kind) => handleAdd(kind, row.index + 1)}
                                                />
                                            </div>
                                        )}
                                    </li>
                                ),
                            )}
                        </ul>
                        {!readOnly && (
                            <div key="add" className={styles.add}>
                                <AddCellChips disabled={addDisabled} onAdd={handleAdd} />
                            </div>
                        )}
                    </div>
                )}
                {isEmpty && readOnly && (
                    <StateBlock
                        key="empty-read"
                        title="В блокноте пусто"
                        description="Здесь пока нет ячеек."
                    />
                )}
                {isEmpty && !readOnly && (
                    <StateBlock
                        key="empty"
                        title="В блокноте пусто"
                        description="Добавьте первую ячейку с кодом или текстом."
                        actionsClassName={styles.chips}
                    >
                        <AddCellChips disabled={addDisabled} onAdd={handleAdd} />
                    </StateBlock>
                )}
            </div>
            {/* конфликт остаётся в сторе и откроется, когда закроется диалог удаления */}
            {ready && !readOnly && !deleting && !dialog && <ConflictDialog key="dialog" />}
            {dialog === 'share' && (
                <ShareDialog key="share" notebookId={id} onClose={() => setDialog(null)} />
            )}
            {dialog === 'rename' && notebook.meta && (
                <RenameDialog
                    key="rename"
                    notebook={{ id, name: notebook.meta.name }}
                    onClose={() => setDialog(null)}
                />
            )}
            {dialog === 'terminate' && (
                <TerminateDialog key="terminate" onClose={() => setDialog(null)} />
            )}
            {deleting && notebook.meta && (
                <DeleteNotebookDialog
                    key="delete"
                    notebook={{ id, name: notebook.meta.name }}
                    known={runtime.session}
                    place="editor"
                    onClose={() => setDeleting(false)}
                    onGone={() => navigate({ to: '/' })}
                />
            )}
            {ready && !readOnly && (
                <FilesPanel key={`files-${id}`} open={filesOpen} onClose={closeFiles} />
            )}
            <ScrollTop key="scroll-top" />
        </div>
    );
}
