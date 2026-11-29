import { shareReturnPath } from '@cdd/bff/pages';
import { createRoot } from '@cdd-team/react';

import { onSessionLost } from './api/bff';
import { readBootstrap } from './bootstrap';
import { RouterProvider } from '@cdd-team/router';
import { router } from './router';
import { setPreloadedNotebook, setPreloadedSettings } from './stores/preloaded';
import { watchConnection } from '@stores/connection';
import { initSession, loseSession } from './stores/session';
import { showToast } from './stores/toast';
import './styles/tokens.css';
import './styles/global.css';

const container = document.getElementById('root');
if (!container) throw new Error('Не найден элемент #root');

/**
 * Bootstrap прочитан. Пользователь - из первого HTML: первый рендер уже знает, гость это или
 * вошедший. Сломанный bootstrap — ошибка запуска, гостем и запасным users.me она не прикрывается.
 */
let started = false;
try {
    const { user, notebookPage, onlineconf } = readBootstrap();
    initSession(user);
    setPreloadedNotebook(notebookPage);
    setPreloadedSettings(onlineconf, user, location.pathname);
    started = true;
} catch (error) {
    console.error(error);
    container.textContent = 'Не удалось запустить приложение. Обновите страницу.';
}

// BFF не смог продлить сессию: гость и вход, прежние данные с экрана уходят вместе с маршрутом
onSessionLost(() => {
    loseSession();
    showToast('Сессия закончилась — войдите снова', 'info');
    // с публичной ссылки после входа возвращаемся на неё
    const next = shareReturnPath(location.pathname);
    void router.navigate({ to: '/login', search: next ? { next } : {}, replace: true });
});

// в bun run dev SW не регистрируется, локально SW проверяют через bun run preview
if (!import.meta.env.DEV && 'serviceWorker' in navigator) {
    // неожидаемый промис
    void navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .catch((error: unknown) => console.error('Failed to register service worker:', error));
}
watchConnection();

if (started) createRoot(container).render(<RouterProvider router={router} />);
