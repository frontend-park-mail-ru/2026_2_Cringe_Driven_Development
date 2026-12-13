import type { Cell } from '@api/bff';
import { BUILTINS } from './builtins';
import { KEYWORDS, tokenizePython } from './tokenize';

/** Подсказка у курсора: что заменить и чем. */
export interface Completion {
    /** Начало текущего идентификатора */
    from: number;
    /** Конец идентификатора, включая часть справа от курсора */
    to: number;
    /** Часть идентификатора до курсора */
    prefix: string;
    /** Непустой список имён по алфавиту */
    items: readonly string[];
}

const NAME_CHAR = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]/u;
const NAME_START = /[\p{L}\p{Nl}_]/u;
const NAMES = /[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*/gu;

const STATIC_NAMES: readonly string[] = [...KEYWORDS, ...BUILTINS];

/** Имена исходников последнего вызова: имена удалённых ячеек и другого блокнота не копятся */
let cache = new Map<string, readonly string[]>();

/** Идентификаторы кода, без строк и комментариев: ключевые слова — отдельные токены */
function namesOf(source: string): readonly string[] {
    const names: string[] = [];
    for (const token of tokenizePython(source))
        if (token.type === 'text' || token.type === 'function')
            names.push(...(token.text.match(NAMES) ?? []));
    return names;
}

/** Тип токена, в котором лежит символ `at` */
function tokenTypeAt(source: string, at: number): string | undefined {
    let end = 0;
    for (const token of tokenizePython(source)) {
        end += token.text.length;
        if (at < end) return token.type;
    }
    return undefined;
}

/**
 * Подсказка для курсора в кодовой ячейке: идентификатор у курсора и имена, которые начинаются с его
 * части до курсора. Имена — ключевые слова, встроенные и идентификаторы ячеек; приблизительно, без
 * областей видимости.
 * @param sources исходники кодовых ячеек открытого блокнота
 * @param current индекс ячейки с курсором в `sources`
 * @param caret позиция курсора в её исходнике
 * @returns null — списка нет: пустая часть до курсора, нет вариантов, строка, комментарий или атрибут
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
        // слово у курсора — то, что набирается, а не имя из кода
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
 * Исходники кодовых ячеек по порядку: черновик, если есть, иначе подтверждённый source.
 * @param cells ячейки открытого блокнота
 * @param drafts черновики по id ячейки
 * @returns исходники для {@link complete}
 */
export function codeSources(cells: readonly Cell[], drafts: Record<string, string>): string[] {
    return cells
        .filter((cell) => cell.kind === 'code')
        .map((cell) => drafts[cell.id] ?? cell.source);
}
