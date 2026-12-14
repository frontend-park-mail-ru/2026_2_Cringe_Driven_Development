import { useLayoutEffect, useRef, useState, type ReactNode } from '@cdd-team/react';
import type { Cell as CellData } from '@api/bff';
import type { Completion } from '@modules/python/complete';
import { Icon } from '@components/Icon/Icon';
import { IconButton } from '@components/IconButton/IconButton';
import { Markdown } from '@modules/markdown/Markdown';
import { Python } from '@modules/python/Python';
import { NO_MARKS, type SourceMark } from '@modules/search/marks';
import { Marked } from '@modules/search/Marked';
import { clsx } from '@cdd-team/clsx';
import {
    backspace,
    indentLines,
    newline,
    outdentLines,
    pythonBefore,
    type TextEdit,
} from './indentation';
import { isEditing } from './editing';
import { suggestionId, Suggestions } from './Suggestions';
import styles from './Cell.module.css';

/** Высота редактора по содержимому: своей вертикальной прокрутки нет, прокручивается страница. */
function fitHeight(element: HTMLElement): void {
    /**
     * Пока высота 'auto', родитель держит прежнюю высоту: иначе страница укоротится, браузер
     * обрежет прокрутку, и экран прыгнет на каждый ввод
     */
    const parent = element.parentElement;
    if (parent) parent.style.minHeight = `${parent.offsetHeight}px`;
    element.style.height = 'auto';
    /** Полоса горизонтальной прокрутки кода не должна закрывать последнюю строку */
    const scrollbar = element.offsetHeight - element.clientHeight;
    element.style.height = `${element.scrollHeight + scrollbar}px`;
    if (parent) parent.style.minHeight = '';
}

/**
 * Подсветка под прозрачным текстом редактора сдвигается вместе с его горизонтальной прокруткой:
 * сдвиг — переменная общей обёртки (.codeEditor), её читает .highlight.
 */
function syncHighlight(editor: HTMLTextAreaElement): void {
    editor.parentElement?.style.setProperty('--scroll-x', `${editor.scrollLeft}px`);
}

/** `execCommand` в lib.dom помечен устаревшим, но замены с историей отмены нет: тип без пометки. */
interface Editing {
    execCommand(command: string, showUI?: boolean, value?: string): boolean;
}

/**
 * Поля, где нажат Esc: следующий Tab или Shift+Tab переводит фокус, как обычно, — к кнопкам ячейки
 * или запуску.
 */
const tabReleased = new WeakSet<HTMLTextAreaElement>();

/** Правка через `execCommand`: попадает в историю отмены и приходит обычным событием input. */
function applyEdit(editor: HTMLTextAreaElement, edit: TextEdit): void {
    editor.setSelectionRange(edit.from, edit.to);
    const editing: Editing = document;
    const done = edit.text
        ? editing.execCommand('insertText', false, edit.text)
        : editing.execCommand('delete');
    if (!done) {
        editor.setRangeText(edit.text, edit.from, edit.to);
        editor.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
    editor.setSelectionRange(edit.selectionStart, edit.selectionEnd);
}

/**
 * Правка по клавише отступа; undefined — клавиша не наша. В Markdown Enter углубляет отступ после
 * `:` только внутри блока ```python.
 */
function indentEdit(
    event: KeyboardEvent,
    editor: HTMLTextAreaElement,
    isCode: boolean,
): TextEdit | null | undefined {
    const { value, selectionStart: start, selectionEnd: end } = editor;
    if (event.key === 'Tab')
        return event.shiftKey ? outdentLines(value, start, end) : indentLines(value, start, end);
    if (event.shiftKey) return undefined;
    if (event.key === 'Enter')
        return newline(value, start, end, pythonBefore(value, start, !isCode));
    if (event.key === 'Backspace') return backspace(value, start, end) ?? undefined;
    return undefined;
}

/** Сейчас вставляется выбранная подсказка: этот ввод не должен снова открыть список */
let accepting = false;

/** Открытый список подсказок и текст с курсором, для которых он посчитан */
interface Suggesting {
    completion: Completion;
    /** Текст поля на момент подсчёта */
    text: string;
    /** Курсор на момент подсчёта */
    caret: number;
    /** Номер выбранного варианта */
    active: number;
}

/** Клавиши, которые двигают курсор без ввода текста: список закрывается */
const CARET_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

const editorOf = (id: string): HTMLTextAreaElement | null => {
    const element = document.getElementById(cellEditorId(id));
    return element instanceof HTMLTextAreaElement ? element : null;
};

/** Режим Markdown-ячейки */
interface Mode {
    value: 'view' | 'edit';
    /** Перевести фокус в новый режим после отрисовки */
    refocus: boolean;
}

/** Свойства {@link Cell}. */
interface CellProps {
    cell: CellData;
    /** Текст в редакторе: черновик или подтверждённый source */
    text: string;
    /** В ячейке фокус ввода */
    selected: boolean;
    /** Исходник больше лимита: не сохраняется */
    tooLarge: boolean;
    canMoveUp: boolean;
    canMoveDown: boolean;
    /** Структурные действия недоступны: идёт операция или не разрешён конфликт */
    locked: boolean;
    /** Ячейка только что создана: Markdown сразу открывается для ввода */
    startEditing?: boolean;
    /** Только просмотр, без редактирования и структурных действий */
    readOnly?: boolean;
    onInput: (text: string, composing: boolean) => void;
    /** Вставка из буфера обмена: страница может заменить её помещающейся частью */
    onPaste: (event: ClipboardEvent) => void;
    /** Выход из редактора или конец IME — сохранить сразу */
    onCommit: () => void;
    onFocus: () => void;
    /** Фокус ушёл из ячейки: клик вне ячеек, Tab или Escape */
    onLeave: () => void;
    onMoveUp: () => void;
    onMoveDown: () => void;
    onDelete: () => void;
    /** Левая колонка кодовой ячейки: запуск и счётчик */
    gutter?: ReactNode;
    /** Под редактором: вывод и ошибки */
    below?: ReactNode;
    /** Исполнение кодовой ячейки: выполняется сейчас или завершилось ошибкой — своя рамка */
    run?: 'running' | 'failed';
    /** Совпадения поиска по блокноту в исходнике ячейки */
    marks?: readonly SourceMark[];
    /** Кнопка комментариев в панели ячейки; при только просмотре панель только с ней */
    onComment?: () => void;
    /** Тред комментариев ячейки открыт: панель видна, кнопка нажата */
    commentsOpen?: boolean;
    /** Панель при просмотре появляется у выбранной ячейки, а не видна всегда, как на таче */
    hoverActions?: boolean;
    /** Подсказки по тексту поля и месту курсора; не задано — подсказок нет */
    suggest?: (text: string, caret: number) => Completion | null;
}

/**
 * Ячейка блокнота (Components → Cell): редактор исходника и кнопки перемещения и удаления.
 * Исходник — обычный текст в textarea: растёт по содержимому, длинная строка кода прокручивается
 * внутри редактора, Markdown переносится. Код подсвечен: под прозрачным текстом textarea лежит
 * {@link Python} с тем же исходником, на тач-устройствах он же — без поля ввода. Markdown-ячейка
 * вне редактирования показывает просмотр: двойной клик или Enter открывают исходник, Shift+Enter,
 * Esc и уход фокуса возвращают просмотр.
 */
export function Cell({
    cell,
    text,
    selected,
    tooLarge,
    canMoveUp,
    canMoveDown,
    locked,
    startEditing = false,
    readOnly = false,
    onInput,
    onPaste,
    onCommit,
    onFocus,
    onLeave,
    onMoveUp,
    onMoveDown,
    onDelete,
    gutter,
    below,
    run,
    marks = NO_MARKS,
    onComment,
    commentsOpen = false,
    hoverActions = false,
    suggest,
}: CellProps) {
    const isCode = cell.kind === 'code';
    const isRaw = cell.kind === 'raw';
    const placeholder = isCode ? '# Код на Python' : 'Заголовок или описание — Markdown';
    const [mode, setMode] = useState<Mode>({
        value: startEditing ? 'edit' : 'view',
        refocus: startEditing,
    });
    /** Больше лимита исходник не прячется за просмотром */
    const editing = isEditing(cell.kind, { readOnly, edit: mode.value === 'edit', tooLarge });
    const hintId = `${cellEditorId(cell.id)}-hint`;
    const listId = `${cellEditorId(cell.id)}-suggestions`;
    const layerId = `${cellEditorId(cell.id)}-highlight`;
    const [suggesting, setShown] = useState<Suggesting | null>(null);
    /**
     * Список без ожидания перерисовки: если быстро нажать Esc и Tab, Tab должен уже знать, что
     * список закрыт
     */
    const latestRef = useRef<Suggesting | null>(null);
    const setSuggesting = (next: Suggesting | null) => {
        latestRef.current = next;
        setShown(next);
    };
    const canSuggest = isCode && editing && suggest !== undefined;

    // текст поменялся не от ввода в этом поле или подсказки стали недоступны: список закрыть
    useLayoutEffect(() => {
        const open = latestRef.current;
        if (open && (!canSuggest || text !== open.text)) setSuggesting(null);
    }, [canSuggest, text, suggesting]);

    /** Вставить вариант вместо слова у курсора. Если текст или курсор успели измениться — только закрыть список */
    const accept = (editor: HTMLTextAreaElement, index: number) => {
        const open = latestRef.current;
        setSuggesting(null);
        if (!open) return;
        const { completion, text: before, caret } = open;
        const { selectionStart, selectionEnd } = editor;
        if (editor.value !== before || selectionStart !== caret || selectionEnd !== caret) return;
        const name = completion.items[index]!;
        const end = completion.from + name.length;
        accepting = true;
        try {
            applyEdit(editor, {
                from: completion.from,
                to: completion.to,
                text: name,
                selectionStart: end,
                selectionEnd: end,
            });
        } finally {
            accepting = false;
        }
    };

    /** После ввода: набор букв открывает или обновляет список, стирание только обновляет открытый */
    const updateSuggestions = (editor: HTMLTextAreaElement, event: InputEvent) => {
        const { value, selectionStart, selectionEnd } = editor;
        const typing =
            event.inputType === 'insertText' ||
            (latestRef.current !== null && event.inputType.startsWith('delete'));
        if (
            accepting ||
            !canSuggest ||
            event.isComposing ||
            !typing ||
            selectionStart !== selectionEnd
        ) {
            setSuggesting(null);
            return;
        }
        const completion = suggest(value, selectionStart);
        setSuggesting(completion && { completion, text: value, caret: selectionStart, active: 0 });
    };

    useLayoutEffect(() => {
        if (startEditing) setMode({ value: 'edit', refocus: true });
    }, [startEditing]);

    // Устройство стало тачем посреди ввода: черновик сохраняет страница, ячейка — в просмотр
    useLayoutEffect(() => {
        if (readOnly) setMode({ value: 'view', refocus: false });
    }, [readOnly]);

    useLayoutEffect(() => {
        if (!mode.refocus) return;
        const element = document.getElementById(cellEditorId(cell.id));
        if (!element) return;
        element.focus();
        if (element instanceof HTMLTextAreaElement)
            element.setSelectionRange(element.value.length, element.value.length);
    }, [mode, cell.id]);

    // наблюдатель ширины — один на редактор, не на каждый ввод
    useLayoutEffect(() => {
        const element = editorOf(cell.id);
        if (!element) return;
        // проверка орфографии подчёркивала бы код; атрибута в типах JSX нет
        element.spellcheck = false;
        /** Высоту при вводе меняет сам fitHeight: пересчёт нужен только при смене ширины */
        let width = element.clientWidth;
        const observer = new ResizeObserver(() => {
            if (element.clientWidth === width) return;
            width = element.clientWidth;
            fitHeight(element);
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, [cell.id, editing]);

    useLayoutEffect(() => {
        const element = editorOf(cell.id);
        if (!element) return;
        fitHeight(element);
        if (isCode) syncHighlight(element);
    }, [text, cell.id, editing, isCode]);

    const edit = () => {
        if (!readOnly && !isRaw) setMode({ value: 'edit', refocus: true });
    };

    const editor = (
        <textarea
            key="editor"
            id={cellEditorId(cell.id)}
            className={styles.editor}
            value={text}
            placeholder={placeholder}
            rows={1}
            wrap={isCode ? 'off' : 'soft'}
            aria-label={isCode ? 'Код ячейки' : 'Текст ячейки'}
            aria-describedby={hintId}
            aria-invalid={tooLarge}
            aria-autocomplete={canSuggest ? 'list' : undefined}
            aria-controls={suggesting ? listId : undefined}
            aria-activedescendant={suggesting ? suggestionId(listId, suggesting.active) : undefined}
            onFocus={() => {
                // исходник больше лимита виден и без режима: фокус в нём — редактирование
                if (!isCode && mode.value !== 'edit') setMode({ value: 'edit', refocus: false });
                onFocus();
            }}
            onBlur={(event) => {
                setSuggesting(null);
                tabReleased.delete(event.target as HTMLTextAreaElement);
                onCommit();
            }}
            onMouseDown={(event) => {
                setSuggesting(null);
                tabReleased.delete(event.target as HTMLTextAreaElement);
            }}
            onPaste={onPaste}
            onScroll={(event) => {
                if (isCode) syncHighlight(event.target as HTMLTextAreaElement);
            }}
            onInput={(event) => {
                const target = event.target as HTMLTextAreaElement;
                onInput(target.value, (event as InputEvent).isComposing);
                updateSuggestions(target, event as InputEvent);
            }}
            onCompositionEnd={(event) => {
                onInput((event.target as HTMLTextAreaElement).value, false);
                onCommit();
            }}
            onKeyDown={(event) => {
                const target = event.target as HTMLTextAreaElement;
                if (event.isComposing) return;
                // нажатие самого Shift перед Shift+Tab не сбрасывает отпущенный Tab
                if (event.key === 'Shift') return;
                const open = latestRef.current;
                if (open && !event.ctrlKey && !event.altKey && !event.metaKey) {
                    const last = open.completion.items.length - 1;
                    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
                    if (step) {
                        event.preventDefault();
                        const active = Math.max(0, Math.min(last, open.active + step));
                        setSuggesting({ ...open, active });
                        return;
                    }
                    // Esc закрывает только список; выйти из поля — ещё раз Esc, потом Tab
                    if (event.key === 'Escape') {
                        event.preventDefault();
                        setSuggesting(null);
                        return;
                    }
                    if ((event.key === 'Tab' || event.key === 'Enter') && !event.shiftKey) {
                        event.preventDefault();
                        accept(target, open.active);
                        return;
                    }
                }
                if (CARET_KEYS.has(event.key)) setSuggesting(null);
                if (tabReleased.delete(target) && event.key === 'Tab') return;
                // Esc отпускает Tab и в Markdown: исходник больше лимита не уходит в просмотр
                if (event.key === 'Escape') tabReleased.add(target);
                if (isCode && event.key === 'Escape') return;
                if (
                    !isCode &&
                    (event.key === 'Escape' || (event.key === 'Enter' && event.shiftKey))
                ) {
                    event.preventDefault();
                    onCommit();
                    if (!tooLarge) setMode({ value: 'view', refocus: true });
                    return;
                }
                if (event.ctrlKey || event.altKey || event.metaKey) return;
                const change = indentEdit(event, target, isCode);
                if (change === undefined) return;
                // Tab остаётся в поле, даже если снимать нечего; выйти из поля — Esc, затем Tab
                event.preventDefault();
                if (change) applyEdit(target, change);
            }}
        />
    );

    return (
        // Нажатие мышью на ячейку вне кнопок и ссылок переводит фокус в редактор или просмотр;
        // с клавиатуры они и так достижимы по Tab
        // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
        <div
            className={clsx(
                styles.cell,
                isCode && styles.code,
                run && styles[run],
                selected && styles.selected,
                commentsOpen && styles.commentsOpen,
                tooLarge && styles.tooLarge,
            )}
            onMouseDown={(event) => {
                if (readOnly) return;
                /** В просмотре и выводе мышь выделяет текст: фокус в редактор не переводится */
                const own = `button:enabled, textarea, a, .${styles.preview}, .${styles.below}`;
                if ((event.target as Element).closest(own)) return;
                event.preventDefault();
                document.getElementById(cellEditorId(cell.id))?.focus();
            }}
            onBlurCapture={(event) => {
                const next = event.relatedTarget as Node | null;
                // удалённая ячейка: куда перейти, решает страница
                if (!(event.target as Node).isConnected) return;
                if (next && (event.currentTarget as Node).contains(next)) return;
                /** Уход в другое окно или в модалку — не конец ввода: исходник ждёт фокуса */
                const away = !document.hasFocus() || (next as Element | null)?.closest('dialog');
                if (mode.value === 'edit' && !tooLarge && !away)
                    setMode({ value: 'view', refocus: false });
                onLeave();
            }}
        >
            <div key="gutter" className={styles.gutter}>
                {isCode ? gutter : <span className={styles.kind}>{isRaw ? 'raw' : 'Aa'}</span>}
            </div>
            <div key="body" className={styles.body}>
                {isRaw ? (
                    // raw — буквальный текст: без подсветки, Markdown и редактирования
                    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
                    <pre
                        key="raw"
                        id={cellEditorId(cell.id)}
                        className={clsx(styles.static, styles.raw)}
                        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                        tabIndex={0}
                        aria-label="Raw-ячейка, только чтение"
                        onFocus={onFocus}
                    >
                        {text}
                    </pre>
                ) : readOnly && isCode ? (
                    // фокус выбирает ячейку: её рамка показывает, какой блок прокручивать клавишами
                    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
                    <pre
                        key="static"
                        id={cellEditorId(cell.id)}
                        className={styles.static}
                        // прокручивается по горизонтали — с клавиатуры тоже
                        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                        tabIndex={0}
                        aria-label="Код ячейки"
                        onFocus={onFocus}
                    >
                        {text ? (
                            <Python key="code" source={text} marks={marks} />
                        ) : (
                            <span key="empty" className={styles.empty}>
                                {/* читателю писать нечего: подсказка редактора не нужна */}
                                {readOnly ? null : placeholder}
                            </span>
                        )}
                    </pre>
                ) : editing && isCode ? (
                    // Текст textarea прозрачный: виден подсвеченный исходник под ней
                    <div key="code" className={styles.codeEditor}>
                        <pre
                            key="highlight"
                            id={layerId}
                            className={styles.highlight}
                            aria-hidden="true"
                        >
                            <Python key="code" source={text} marks={marks} />
                        </pre>
                        {editor}
                        {suggesting && (
                            <Suggestions
                                key="suggestions"
                                id={listId}
                                layerId={layerId}
                                from={suggesting.completion.from}
                                items={suggesting.completion.items}
                                active={suggesting.active}
                                onPick={(index) => {
                                    const element = editorOf(cell.id);
                                    if (element) accept(element, index);
                                }}
                                onLost={() => setSuggesting(null)}
                            />
                        )}
                    </div>
                ) : editing ? (
                    // Как у кода: текст рисует слой под прозрачной textarea — с совпадениями поиска
                    <div key="text" className={styles.textEditor}>
                        <pre key="highlight" className={styles.textHighlight} aria-hidden="true">
                            <Marked key="text" text={text} marks={marks} />
                        </pre>
                        {editor}
                    </div>
                ) : (
                    <div
                        key="preview"
                        id={cellEditorId(cell.id)}
                        // совпадения поиска — в исходнике: на время поиска он виден вместо
                        // просмотра
                        className={clsx(styles.preview, marks.length > 0 && styles.reveal)}
                        tabIndex={0}
                        // поле только для чтения: содержимое читается, Enter открывает исходник.
                        // textarea не годится — в ней нет отформатированного Markdown
                        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                        role="textbox"
                        aria-readonly="true"
                        aria-multiline="true"
                        aria-label="Текст ячейки"
                        aria-describedby={readOnly ? undefined : hintId}
                        onFocus={onFocus}
                        onDoubleClick={edit}
                        // на таче двойное касание — масштаб, Enter нет: правка — одним касанием.
                        // Прокрутка шлёт pointercancel, а не pointerup; касание ссылки её открывает
                        onPointerUp={(event) => {
                            if (event.pointerType !== 'touch' && event.pointerType !== 'pen')
                                return;
                            if ((event.target as Element).closest('a')) return;
                            edit();
                        }}
                        onKeyDown={(event) => {
                            // Enter на ссылке внутри просмотра открывает ссылку
                            if (event.target !== event.currentTarget) return;
                            if (event.key !== 'Enter' || event.shiftKey) return;
                            if (event.ctrlKey || event.altKey || event.metaKey) return;
                            event.preventDefault();
                            edit();
                        }}
                    >
                        {text && marks.length > 0 ? (
                            <Marked key="source" text={text} marks={marks} />
                        ) : text ? (
                            <Markdown key="markdown" source={text} />
                        ) : (
                            <span key="empty" className={styles.empty}>
                                {/* читателю писать нечего: подсказка редактора не нужна */}
                                {readOnly ? null : placeholder}
                            </span>
                        )}
                    </div>
                )}
                {!readOnly && !isRaw && (
                    <span key="hint" id={hintId} className={styles.hint}>
                        {isCode
                            ? 'Tab — отступ, Shift+Tab — убрать отступ, Esc и затем Tab — выйти из поля'
                            : tooLarge
                              ? 'Tab — отступ, Esc и затем Tab — выйти из поля'
                              : editing
                                ? 'Tab — отступ, Shift+Enter или Esc — показать результат'
                                : 'Enter или двойной клик — редактировать'}
                    </span>
                )}
                {tooLarge && (
                    <p key="error" className={styles.error} role="alert">
                        <Icon key="icon" name="alert" />
                        Превышен размер ячейки — максимум 64 КиБ
                    </p>
                )}
                {below && (
                    <div key="below" className={styles.below}>
                        {below}
                    </div>
                )}
            </div>
            {(!readOnly || onComment) && (
                <div
                    key="actions"
                    className={clsx(styles.actions, readOnly && !hoverActions && styles.touch)}
                >
                    {onComment && (
                        // по атрибуту тред узнаёт свою кнопку: нажатие на неё — не клик вне треда
                        <span key="comment" className={styles.toggle} data-comment-toggle={cell.id}>
                            <IconButton
                                icon="comment"
                                label={commentsOpen ? 'Скрыть комментарии' : 'Комментарии к ячейке'}
                                className={clsx(styles.action, commentsOpen && styles.pressed)}
                                onClick={onComment}
                            />
                        </span>
                    )}
                    {!readOnly && (
                        <>
                            <IconButton
                                key="up"
                                icon="up"
                                label="Переместить ячейку выше"
                                className={styles.action}
                                disabled={locked || !canMoveUp}
                                onClick={onMoveUp}
                            />
                            <IconButton
                                key="down"
                                icon="down"
                                label="Переместить ячейку ниже"
                                className={styles.action}
                                disabled={locked || !canMoveDown}
                                onClick={onMoveDown}
                            />
                            <IconButton
                                key="delete"
                                icon="trash"
                                label="Удалить ячейку"
                                className={clsx(styles.action, styles.delete)}
                                disabled={locked}
                                onClick={onDelete}
                            />
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

/**
 * Id редактора ячейки или её просмотра: в него страница переводит фокус после создания.
 * @param id id ячейки внутри блокнота
 * @returns id textarea или просмотра Markdown
 */
export function cellEditorId(id: string): string {
    return `cell-editor-${id}`;
}

/** Ячейка-скелетон, пока блокнот загружается. */
export function CellSkeleton() {
    return (
        <div className={clsx(styles.cell, styles.skeleton)} aria-hidden="true">
            <span key="line-1" className={styles.bar} style={{ width: '420px' }} />
            <span key="line-2" className={styles.bar} style={{ width: '280px' }} />
        </div>
    );
}
