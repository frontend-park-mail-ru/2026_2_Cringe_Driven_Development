import { expect, test } from 'bun:test';

import { notebookListResponse, notebookResponse } from './responses.ts';

const notebook = {
    id: 1,
    name: 'n',
    cells: [],
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
    comments_count: 0,
    cell_comments_count: {},
    access: {
        is_owner: false,
        can_edit: false,
        can_manage_sharing: false,
        can_comment: true,
        can_clone: true,
    },
};

test('notebook access carries can_comment and requires it', () => {
    const parsed = notebookResponse(notebook);
    expect(parsed.success && parsed.data.access).toEqual(notebook.access);
    const { can_comment: _, ...old } = notebook.access;
    expect(notebookResponse({ ...notebook, access: old }).success).toBe(false);
});

const summary = {
    id: 1,
    name: 'n',
    updated_at: '2026-11-29T00:00:00Z',
    cells_count: 1,
    preview_code: '',
    has_active_session: false,
    comments_count: 4,
};
const listOf = (item: object) => ({
    items: [item],
    next_cursor: null,
    matched_count: 1,
    total_count: 1,
});

test('notebooks carry the total comment count and require it', () => {
    const one = notebookResponse({ ...notebook, comments_count: 4 });
    expect(one.success && one.data.comments_count).toBe(4);
    const list = notebookListResponse(listOf(summary));
    expect(list.success && list.data.items[0]!.comments_count).toBe(4);
    const { comments_count: _a, ...oldNotebook } = notebook;
    expect(notebookResponse(oldNotebook).success).toBe(false);
    const { comments_count: _b, ...oldSummary } = summary;
    expect(notebookListResponse(listOf(oldSummary)).success).toBe(false);
    expect(notebookListResponse(listOf({ ...summary, comments_count: -1 })).success).toBe(false);
});
