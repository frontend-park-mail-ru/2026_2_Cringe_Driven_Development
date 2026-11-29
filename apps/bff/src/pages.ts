// Модуль без зависимостей: его импортируют и BFF, и маршруты клиента (`@cdd/bff/pages`)

/**
 * Пути страниц клиента — `path` маршрутов в `apps/client/src/routes`. Обёртки `_auth` и `_guest`
 * сегмента не добавляют, поэтому путь маршрута — он же путь адреса. Новая страница добавляется
 * сюда: по этому списку BFF решает, куда вести прямой запрос HTML (`html.ts`).
 */
export const PAGES = {
    index: '/',
    login: 'login',
    register: 'register',
    notebook: 'notebooks/$notebookId',
    shared: 'p/$token',
    profile: 'profile',
    uiKit: 'ui-kit',
    embedPreview: 'embed/preview',
    notFound: '404',
} as const;

/** Страница клиента — ключ {@link PAGES}. */
export type Page = keyof typeof PAGES;

const segments = (path: string) => path.split('/').filter(Boolean);

/** Сегмент адреса, декодированный как в роутере клиента; некорректное кодирование — как есть. */
export function decodeSegment(segment: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

/**
 * Подходит ли адрес под путь страницы. Сопоставление как у роутера клиента: `$param` — любой
 * непустой сегмент, регистр статичных сегментов и завершающий слэш не учитываются.
 * @param page путь страницы из {@link PAGES}
 */
export function matchesPage(page: string, pathname: string): boolean {
    const pattern = segments(page);
    const path = segments(pathname).map(decodeSegment);
    return (
        pattern.length === path.length &&
        pattern.every(
            (segment, i) =>
                segment.startsWith('$') || segment.toLowerCase() === path[i]?.toLowerCase(),
        )
    );
}

/** Страница клиента по адресу; `undefined` — адрес неизвестен. */
export function pageOf(pathname: string): Page | undefined {
    return (Object.keys(PAGES) as Page[]).find((page) => matchesPage(PAGES[page], pathname));
}

/**
 * Адрес публичной ссылки, на который можно вернуть после входа: только целиком `/p/<токен>`,
 * поэтому увести на чужой сайт через `?next=` нельзя. Формат токена — из контракта Go.
 * @param value путь из адреса или параметр `next`
 */
export const sharedPath = (value: unknown): string | undefined =>
    typeof value === 'string' && /^\/p\/[A-Za-z0-9_-]{22,64}$/.test(value) ? value : undefined;

/**
 * Куда вернуться после входа с распознанной страницы публичной ссылки: канонический
 * `/p/<токен>` без завершающего слэша и с проверенным токеном.
 * @param pathname адрес открытой страницы
 */
export const shareReturnPath = (pathname: string): string | undefined =>
    pageOf(pathname) === 'shared'
        ? sharedPath(`/p/${decodeSegment(segments(pathname)[1] ?? '')}`)
        : undefined;

/** Адрес админки OnlineConf — отдельной SPA, её роутер работает с `basepath` `/onlineconf`. */
export const isAdminPage = (pathname: string): boolean =>
    pathname === '/onlineconf' || pathname.startsWith('/onlineconf/');
