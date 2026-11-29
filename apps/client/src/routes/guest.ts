import { PAGES, sharedPath } from '@cdd/bff/pages';
import { createRoute, redirect } from '@cdd-team/router';
import { AuthPage } from '@pages/AuthPage/AuthPage';
import { useSessionStore } from '@stores/session';
import { rootRoute } from './root';

/**
 * Обёртка страниц для гостя: вошедшего перенаправляет на публичную ссылку из `next` или на
 * главную. Вход и регистрация — одна страница, поэтому при переходе между ними она не
 * пересоздаётся.
 */
export const guestRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_guest',
    validateSearch: (search): { next?: string } => {
        const next = sharedPath(search.next);
        return next ? { next } : {};
    },
    beforeLoad: ({ search }) => {
        // путь проверен sharedPath; типы роутера знают только шаблоны маршрутов
        if (useSessionStore.getState().status === 'authed')
            throw redirect({ to: (search.next ?? '/') as '/' });
    },
    component: AuthPage,
});

/** Вход: `/login`. */
export const loginRoute = createRoute({
    getParentRoute: () => guestRoute,
    path: PAGES.login,
});

/** Регистрация: `/register`. */
export const registerRoute = createRoute({
    getParentRoute: () => guestRoute,
    path: PAGES.register,
});
