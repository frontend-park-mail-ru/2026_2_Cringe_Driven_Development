import { expect, test } from 'bun:test';

import { notebookResponse } from './responses.ts';

const notebook = {
    id: 1,
    name: 'n',
    cells: [],
    created_at: '2026-11-29T00:00:00Z',
    updated_at: '2026-11-29T00:00:00Z',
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
