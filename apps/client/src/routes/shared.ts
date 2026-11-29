import { PAGES } from '@cdd/bff/pages';
import { createRoute } from '@cdd-team/router';
import { SharedNotebookPage } from '@pages/NotebookPage/NotebookPage';
import { authRoute } from './auth';

/** Блокнот по публичной ссылке: `/p/$token`. */
export const sharedRoute = createRoute({
    getParentRoute: () => authRoute,
    path: PAGES.shared,
    component: SharedNotebookPage,
});
