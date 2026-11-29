import { expect, test } from 'bun:test';

import type { NotebookPageData } from '@api/bff';
import { closeNotebook, editSource, openNotebook, useNotebookStore } from './index';

const page = (canEdit: boolean): NotebookPageData => ({
    notebook: {
        id: 7,
        name: 'n',
        created_at: '',
        updated_at: '',
        hash: 'h',
        cells: [{ id: 'c', kind: 'markdown', source: 'old' }],
        cell_comments_count: {},
        access: {
            is_owner: canEdit,
            can_edit: canEdit,
            can_manage_sharing: canEdit,
            can_comment: canEdit,
            can_clone: true,
        },
    },
    active_session: null,
    runtime_queue: null,
});

test('unsaved text of an editor is not restored for a reader of the same tab', () => {
    openNotebook(page(true));
    editSource('c', 'private draft', true);
    // другой аккаунт в той же вкладке открывает тот же блокнот на чтение
    openNotebook(page(false));
    expect(useNotebookStore.getState().drafts).toEqual({});
    expect(useNotebookStore.getState().status).toBe('idle');

    // редактору его текст возвращается
    openNotebook(page(true));
    expect(useNotebookStore.getState().drafts).toEqual({ c: 'private draft' });
    closeNotebook();
});
