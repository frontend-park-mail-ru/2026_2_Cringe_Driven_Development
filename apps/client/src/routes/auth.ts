import { sharedPath } from '@cdd/bff/pages';
import { createRoute, redirect } from '@cdd-team/router';
import { useSessionStore } from '@stores/session';
import { rootRoute } from './root';

/** Обёртка страниц для вошедшего пользователя: гостя перенаправляет на вход. */
export const authRoute = createRoute({
    getParentRoute: () => rootRoute,
    id: '_auth',
    beforeLoad: ({ location }) => {
        if (useSessionStore.getState().status === 'authed') return;
        // с публичной ссылки после входа возвращаемся на неё
        const next = sharedPath(location.pathname);
        throw redirect({ to: '/login', search: next ? { next } : {} });
    },
});
