import { type OnlineConfReader, onlineConfReader } from '@cdd/schemas/onlineconf';
import type { OnlineConfMe, OnlineConfValues } from '@cdd/schemas/types';

import type { Go } from './go/api.ts';
import { GoError } from './go/errors.ts';

/**
 * Отбирает оба словаря по полному имени. Этот фильтр действует и для ответов OnlineConf,
 * в которых уже запрошено представление одного скоупа.
 * @param values исходные решения и конфиги
 * @param scope допустимый скоуп
 */
function scopeOnlineConf(
    values: OnlineConfValues | undefined,
    scope: 'frontend' | 'bff',
): OnlineConfValues {
    if (!values) return { flags: {}, configs: {} };
    const prefix = `${scope}.`;
    return {
        flags: Object.fromEntries(
            Object.entries(values.flags).filter(([name]) => name.startsWith(prefix)),
        ),
        configs: Object.fromEntries(
            Object.entries(values.configs).filter(([name]) => name.startsWith(prefix)),
        ),
    };
}

/**
 * Чтение серверных ключей OnlineConf для BFF от имени текущей сессии.
 * @param go клиент Go сессии
 */
export async function readBffOnlineConf(
    go: Pick<Go, 'getOnlineConfMe'>,
): Promise<OnlineConfReader> {
    const { bff } = await go.getOnlineConfMe();
    return onlineConfReader(scopeOnlineConf(bff, 'bff'));
}

/**
 * Общая проекция для bootstrap и API клиента. Браузер получает только `frontend.*` и
 * вычисленные ограничения блокнота.
 * @param go клиент Go сессии
 */
export async function readFrontendOnlineConf(
    go: Pick<Go, 'getOnlineConfMe'>,
): Promise<OnlineConfMe> {
    const { frontend, notebook_max_cells, notebook_run_all } = await go.getOnlineConfMe();
    return { ...scopeOnlineConf(frontend, 'frontend'), notebook_max_cells, notebook_run_all };
}

/**
 * Настройки OnlineConf для bootstrap: сбой OnlineConf (ответ с ошибкой, в том числе просроченный
 * снимок, сеть, ответ не по протоколу) — `null`, «настройки недоступны», а не ошибка страницы.
 * Конец сессии и прочие ошибки пробрасываются, как у остальных вызовов HTML.
 * @param go клиент Go сессии
 * @returns настройки или `null`
 */
export const loadSettings = (go: Pick<Go, 'getOnlineConfMe'>): Promise<OnlineConfMe | null> =>
    readFrontendOnlineConf(go).catch((err: unknown) => {
        if (err instanceof GoError) return null;
        throw err;
    });
