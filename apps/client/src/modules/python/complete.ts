import type { Cell } from '@api/bff';
import { BUILTINS } from './builtins';
import { KEYWORDS, tokenizePython } from './tokenize';

/** Что подсказать у курсора и какой кусок текста заменить выбранным именем. */
export interface Completion {
    /** Где начинается слово под курсором */
    from: number;
    /** Где кончается слово. Курсор может стоять в его середине: заменяется всё слово */
    to: number;
    /** Буквы слова слева от курсора: по ним ищутся варианты */
    prefix: string;
    /** Варианты по алфавиту, хотя бы один */
    items: readonly string[];
}

/** Символ, который может стоять внутри имени Python: буква любого алфавита, цифра или `_` */
const NAME_CHAR = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]/u;
/** Символ, с которого может начинаться имя: буква или `_`, но не цифра */
const NAME_START = /[\p{L}\p{Nl}_]/u;
/** Имя целиком: по нему находятся все имена в куске кода */
const NAMES = /[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*/gu;

/** Имена, которые подсказываются всегда: ключевые слова и встроенные функции */
const STATIC_NAMES: readonly string[] = [...KEYWORDS, ...BUILTINS];

/**
 * Уже найденные имена по тексту ячейки. При вводе меняется одна ячейка, остальные заново не
 * разбираются. Хранятся только тексты последнего вызова, чтобы старые версии не копились в памяти.
 */
let cache = new Map<string, readonly string[]>();

/** Имена из кода ячейки. Строки и комментарии пропускаются, ключевые слова тоже: они в STATIC_NAMES */
function namesOf(source: string): readonly string[] {
    const names: string[] = [];
    for (const token of tokenizePython(source))
        if (token.type === 'text' || token.type === 'function')
            names.push(...(token.text.match(NAMES) ?? []));
    return names;
}

/** Что стоит в позиции `at`: строка, комментарий, обычный код и т. д. */
function tokenTypeAt(source: string, at: number): string | undefined {
    let end = 0;
    for (const token of tokenizePython(source)) {
        end += token.text.length;
        if (at < end) return token.type;
    }
    return undefined;
}

/**
 * Что подсказать в позиции курсора. Имена берутся из всех кодовых ячеек без учёта областей
 * видимости: может предложиться имя, которое в этом месте кода недоступно.
 * @param sources тексты всех кодовых ячеек блокнота
 * @param current номер ячейки с курсором в `sources`
 * @param caret сколько символов текста стоит перед курсором
 * @returns null, если подсказывать нечего: перед курсором не имя, курсор в строке, комментарии или
 * после точки, либо нет вариантов
 */
export function complete(
    sources: readonly string[],
    current: number,
    caret: number,
): Completion | null {
    const source = sources[current]!;
    let from = caret;
    while (from > 0 && NAME_CHAR.test(source[from - 1]!)) from--;
    if (from === caret || !NAME_START.test(source[from]!)) return null;
    if (source[from - 1] === '.') return null;
    let to = caret;
    while (to < source.length && NAME_CHAR.test(source[to]!)) to++;
    const type = tokenTypeAt(source, from);
    if (type === 'string' || type === 'comment') return null;

    const prefix = source.slice(from, caret);
    const next = new Map<string, readonly string[]>();
    const names = new Set(STATIC_NAMES);
    sources.forEach((text, index) => {
        // недописанное слово у курсора — не имя: иначе оно попадёт в свои же подсказки
        const own = index === current ? text.slice(0, from) + text.slice(to) : text;
        const found = next.get(own) ?? cache.get(own) ?? namesOf(own);
        next.set(own, found);
        for (const name of found) names.add(name);
    });
    cache = next;

    const items = [...names]
        .filter((name) => name !== prefix && name.startsWith(prefix))
        .toSorted();
    return items.length > 0 ? { from, to, prefix, items } : null;
}

/**
 * Тексты кодовых ячеек по порядку: несохранённая правка, если есть, иначе сохранённый текст.
 * @param cells ячейки открытого блокнота
 * @param drafts несохранённые правки по id ячейки
 * @returns тексты для {@link complete}
 */
export function codeSources(cells: readonly Cell[], drafts: Record<string, string>): string[] {
    return cells
        .filter((cell) => cell.kind === 'code')
        .map((cell) => drafts[cell.id] ?? cell.source);
}
