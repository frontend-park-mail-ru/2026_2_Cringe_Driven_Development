import { expect, test } from 'bun:test';

import { notebookView } from './access.ts';

const flags = (owner: boolean, comment: boolean, clone: boolean) => ({
    is_owner: owner,
    can_edit: owner,
    can_manage_sharing: owner,
    can_comment: comment,
    can_clone: clone,
});

test('notebook view by access', () => {
    expect(notebookView(flags(true, true, true), false)).toEqual({
        readOnly: false,
        comments: 'write',
        redirect: false,
    });
    expect(notebookView(flags(false, true, true), false)).toEqual({
        readOnly: true,
        badge: 'Доступ: комментирование',
        comments: 'write',
        redirect: false,
    });
    expect(notebookView(flags(false, false, true), false)).toEqual({
        readOnly: true,
        badge: 'Доступ: просмотр',
        comments: 'read',
        redirect: false,
    });
    expect(notebookView(flags(false, false, false), true)).toEqual({
        readOnly: true,
        badge: 'Только чтение',
        comments: 'none',
        redirect: false,
    });
    for (const access of [flags(true, true, true), flags(false, false, true)])
        expect(notebookView(access, true).redirect).toBe(true);
});
