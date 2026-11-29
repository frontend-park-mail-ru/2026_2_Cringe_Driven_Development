import { expect, test } from 'bun:test';

import { commentsLabel } from '@utils/plural';
import { changeCount, initComments, setCount, totalComments, useCommentsStore } from './comments';

const total = (ids: string[]) =>
    totalComments(
        useCommentsStore.getState().counts,
        ids.map((id) => ({ id })),
    );

test('total follows sends, deletes and a fully loaded thread', () => {
    initComments({ a: 2, b: 2 });
    expect(total(['a', 'b'])).toBe(4);
    changeCount('a', 1);
    expect(total(['a', 'b'])).toBe(5);
    changeCount('a', -1);
    expect(total(['a', 'b'])).toBe(4);
    setCount('b', 3);
    expect(total(['a', 'b'])).toBe(5);
    setCount('b', 0);
    expect(total(['a', 'b'])).toBe(2);
});

test('a removed cell and an empty notebook', () => {
    initComments({ a: 2, gone: 3 });
    expect(total(['a', 'c'])).toBe(2);
    initComments({});
    expect(total(['a'])).toBe(0);
});

test('the number stays with its word', () => {
    expect([0, 1, 4, 5, 11, 21].map(commentsLabel)).toEqual([
        '0 комментариев',
        '1 комментарий',
        '4 комментария',
        '5 комментариев',
        '11 комментариев',
        '21 комментарий',
    ]);
});
