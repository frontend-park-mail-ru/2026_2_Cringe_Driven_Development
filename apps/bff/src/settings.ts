import { type OnlineConfReader, onlineConfReader } from '@cdd/schemas/onlineconf';
import type { OnlineConfMe, OnlineConfValues } from '@cdd/schemas/types';

import type { Go } from './go/api.ts';
import { GoError } from './go/errors.ts';

type FrontendSettingsGo = Pick<Go, 'getOnlineConfMe' | 'getOnlineConfFrontend'>;

/**
 * Отбирает оба словаря по полному имени. Этот фильтр действует и для ответов OnlineConf,
 * в которых уже запрошено представление одного скоупа.
 * @param values исходные решения и конфиги
 * @param scope допустимый скоуп
 */
function scopeOnlineConf(values: OnlineConfValues, scope: 'frontend' | 'bff'): OnlineConfValues {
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
    go: Pick<Go, 'getOnlineConfScope'>,
): Promise<OnlineConfReader> {
    return onlineConfReader(scopeOnlineConf(await go.getOnlineConfScope(), 'bff'));
}

/**
 * Общая проекция для bootstrap и API клиента. Браузер получает только `frontend.*` и
 * вычисленные ограничения блокнота.
 * @param go клиент Go сессии
 */
export async function readFrontendOnlineConf(go: FrontendSettingsGo): Promise<OnlineConfMe> {
    const { notebook_max_cells, notebook_run_all } = await go.getOnlineConfMe();
    // Вызовы одной сессии не делят refresh, поэтому представления читаются последовательно.
    const frontend = await go.getOnlineConfFrontend();
    return { ...scopeOnlineConf(frontend, 'frontend'), notebook_max_cells, notebook_run_all };
}

/**
 * Настройки OnlineConf для bootstrap: сбой OnlineConf (ответ с ошибкой, в том числе просроченный
 * снимок, сеть, ответ не по протоколу) — `null`, «настройки недоступны», а не ошибка страницы.
 * Конец сессии и прочие ошибки пробрасываются, как у остальных вызовов HTML.
 * @param go клиент Go сессии
 * @returns настройки или `null`
 */
export const loadSettings = (go: FrontendSettingsGo): Promise<OnlineConfMe | null> =>
    readFrontendOnlineConf(go).catch((err: unknown) => {
        if (err instanceof GoError) return null;
        throw err;
    });
