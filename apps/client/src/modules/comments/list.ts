import type { Output } from '@api/bff';

/** Комментарий к ячейке, как его отдаёт BFF. */
export type Comment = Output<'/api/comments/create'>;

/**
 * Лента из страницы Go: Go отдаёт новые первыми, в треде старые сверху.
 * @param items сообщения страницы
 * @returns сообщения от старых к новым
 */
export function fromPage(items: readonly Comment[]): Comment[] {
    return items.toReversed();
}

/**
 * Более ранняя страница над лентой; уже показанные сообщения не дублируются.
 * @param list текущая лента
 * @param items следующая страница Go
 * @returns лента с ранними сообщениями сверху
 */
export function prependOlder(list: readonly Comment[], items: readonly Comment[]): Comment[] {
    const shown = new Set(list.map((item) => item.id));
    return [...fromPage(items.filter((item) => !shown.has(item.id))), ...list];
}

/**
 * Своё новое сообщение — в конец ленты; уже пришедшее опросом не дублируется.
 * @param list текущая лента
 * @param comment созданное сообщение
 * @returns лента с сообщением
 */
export function append(list: readonly Comment[], comment: Comment): Comment[] {
    return [...remove(list, comment.id), comment];
}

/** Порядок ленты: по дате, при равной — по id. */
const isBefore = (a: Comment, b: Comment): boolean =>
    (Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id) < 0;

/**
 * Свежая первая страница в ленту: новые, изменённые и удалённые в её пределах. Загруженные более
 * ранние сообщения остаются. Без общих сообщений между ними мог быть пропуск, поэтому лента
 * начинается заново со свежей страницы.
 * @param list текущая лента
 * @param cursor её продолжение к более ранним
 * @param page первая страница Go
 * @returns лента и продолжение
 */
export function mergeLatest(
    list: readonly Comment[],
    cursor: string | null,
    page: { items: readonly Comment[]; next_cursor: string | null },
): { items: Comment[]; cursor: string | null } {
    const fresh = fromPage(page.items);
    const whole = { items: fresh, cursor: page.next_cursor };
    const ids = new Set(fresh.map((item) => item.id));
    const oldest = fresh[0];
    if (page.next_cursor === null || !oldest || !list.some((item) => ids.has(item.id)))
        return whole;
    const older = list.filter((item) => !ids.has(item.id) && isBefore(item, oldest));
    return older.length > 0 ? { items: [...older, ...fresh], cursor } : whole;
}

/**
 * Учтено ли своё действие в точном числе: опрос мог принести его раньше ответа на запрос, а полная
 * лента уже задала по нему счётчик.
 * @param feed лента треда и её продолжение
 * @param id своё сообщение
 * @param delta +1 — отправлено, −1 — удалено
 * @returns true — счётчик менять не нужно
 */
export function alreadyCounted(
    feed: { items: readonly Comment[]; cursor: string | null },
    id: number,
    delta: 1 | -1,
): boolean {
    return feed.cursor === null && feed.items.some((item) => item.id === id) === (delta === 1);
}

/**
 * Сообщение после правки вместо прежнего.
 * @param list текущая лента
 * @param comment ответ Go на правку
 * @returns лента с новым текстом
 */
export function replace(list: readonly Comment[], comment: Comment): Comment[] {
    return list.map((item) => (item.id === comment.id ? comment : item));
}

/**
 * Лента без удалённого сообщения.
 * @param list текущая лента
 * @param id удалённое сообщение
 * @returns лента без него
 */
export function remove(list: readonly Comment[], id: number): Comment[] {
    return list.filter((item) => item.id !== id);
}
