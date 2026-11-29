import { type OnlineConfReader, onlineConfReader } from '@cdd/schemas/onlineconf';
import type { OnlineConfNotebookSettings } from '@cdd/schemas/types';
import { takePreloadedSettings } from '@stores/preloaded';
import { useSessionStore } from '@stores/session';
import { api, BffError, sessionGuard } from './bff';

/**
 * Клиентские ключи и ограничения блокнота для текущей сессии. При исходном открытии страницы
 * снимок берётся из первого HTML один раз и только для той же сессии и адреса. Дальше каждое
 * чтение обращается к `GET /api/onlineconf/me`.
 * @param signal отмена запроса
 * @returns чтение ключей снимка и ограничения блокнота
 * @throws {BffError} настройки недоступны, запрос не удался или сменилась сессия
 */
export async function readOnlineConf(
    signal?: AbortSignal,
): Promise<OnlineConfReader & OnlineConfNotebookSettings> {
    const assertCurrent = sessionGuard();
    assertCurrent();
    const preloaded = takePreloadedSettings(useSessionStore.getState().user, location.pathname);
    const values = preloaded
        ? preloaded.value
        : await api('GET', '/api/onlineconf/me', { init: { signal } });
    assertCurrent();
    if (!values) {
        throw new BffError('http', 'Настройки OnlineConf недоступны', {
            status: 502,
            code: 'BAD_GATEWAY',
        });
    }
    return {
        ...onlineConfReader(values, assertCurrent),
        get notebook_max_cells() {
            assertCurrent();
            return values.notebook_max_cells;
        },
        get notebook_run_all() {
            assertCurrent();
            return values.notebook_run_all;
        },
    };
}
