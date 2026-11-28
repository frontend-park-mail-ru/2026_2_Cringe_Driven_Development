import type { OnlineConfValues } from './types.ts';

/** Чтение ключей из одного снимка настроек. */
export interface OnlineConfReader {
    /** Решение флага или `undefined`, если ключа нет. */
    getFlag(name: string): boolean | undefined;
    /** Значение конфига или `undefined`, если ключа нет. Неверный тип — `TypeError`. */
    getConfig<T>(name: string, isT: (value: unknown) => value is T): T | undefined;
}

/**
 * Читает полные имена из словарей снимка, сохраняя `false`, `null` и прочие значения JSON.
 * @param values настройки пользователя
 * @param assertCurrent проверка, что снимок ещё относится к текущей сессии
 */
export function onlineConfReader(
    values: OnlineConfValues,
    assertCurrent?: () => void,
): OnlineConfReader {
    return {
        getFlag(name) {
            assertCurrent?.();
            return Object.hasOwn(values.flags, name) ? values.flags[name] : undefined;
        },
        getConfig(name, isT) {
            assertCurrent?.();
            if (!Object.hasOwn(values.configs, name)) return undefined;
            const value = values.configs[name];
            if (!isT(value)) throw new TypeError(`Неверный тип конфига OnlineConf «${name}»`);
            return value;
        },
    };
}
