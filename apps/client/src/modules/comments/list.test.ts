import { expect, test } from 'bun:test';

import { alreadyCounted, append, mergeLatest, type Comment } from './list';

/** Сообщение: чем больше id, тем новее */
const at = (id: number, text = `t${id}`): Comment => ({
    id,
    notebook_id: 1,
    cell_id: 'c',
    author: { id: 1, login: 'u', avatar_url: null },
    text,
    created_at: `2026-01-01T00:00:${String(id).padStart(2, '0')}Z`,
    updated_at: `2026-01-01T00:00:${String(id).padStart(2, '0')}Z`,
    can_edit: false,
    can_delete: false,
});
/** Первая страница Go: новые первыми */
const page = (ids: number[], next_cursor: string | null = null) => ({
    items: ids.map((id) => at(id)),
    next_cursor,
});
const ids = (result: { items: Comment[] }) => result.items.map((item) => item.id);

test('a complete first page replaces the list: new, edited and deleted messages', () => {
    const merged = mergeLatest([at(1), at(2)], null, {
        items: [at(3), at(1, 'edited')],
        next_cursor: null,
    });
    expect(ids(merged)).toEqual([1, 3]);
    expect(merged.items[0]!.text).toBe('edited');
    expect(merged.cursor).toBeNull();
});

test('loaded older messages and their cursor survive a poll', () => {
    const merged = mergeLatest([at(1), at(2), at(3), at(4)], 'before-1', page([5, 4, 3], 'new'));
    expect(ids(merged)).toEqual([1, 2, 3, 4, 5]);
    expect(merged.cursor).toBe('before-1');
});

test('a message deleted inside the fresh window disappears', () => {
    expect(ids(mergeLatest([at(3), at(4)], 'old', page([4, 2], 'new')))).toEqual([2, 4]);
});

test('without overlap the list restarts from the fresh page, so no gap is hidden', () => {
    const merged = mergeLatest([at(1), at(2)], null, page([9, 8], 'before-8'));
    expect(ids(merged)).toEqual([8, 9]);
    expect(merged.cursor).toBe('before-8');
});

test('own message already delivered by a poll is not duplicated', () => {
    expect(append([at(1), at(2)], at(2)).map((item) => item.id)).toEqual([1, 2]);
});

test('own send or delete already seen by a poll in a complete list is not counted twice', () => {
    const complete = { items: [at(1), at(2)], cursor: null };
    expect(alreadyCounted(complete, 2, 1)).toBe(true);
    expect(alreadyCounted(complete, 3, 1)).toBe(false);
    expect(alreadyCounted(complete, 3, -1)).toBe(true);
    expect(alreadyCounted(complete, 2, -1)).toBe(false);
    // неполная лента счётчик не задаёт: своё действие считается всегда
    const partial = { items: [at(2)], cursor: 'older' };
    expect(alreadyCounted(partial, 2, 1)).toBe(false);
    expect(alreadyCounted(partial, 3, -1)).toBe(false);
});
