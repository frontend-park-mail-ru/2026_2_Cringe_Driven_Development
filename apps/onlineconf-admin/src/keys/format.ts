import type { Output } from '@api/bff';

/** Области ключей OnlineConf. */
export const scopes = ['frontend', 'bff', 'identity', 'workspace'] as const;

/** Строка списка ключей OnlineConf. */
export type ConfItem = Output<'/api/onlineconf/keys/list'>['items'][number];

/** Компактное значение конфига или состояние флага с процентом раскатки. */
export function valuePreview(item: ConfItem): string {
    if (item.type === 'flag') {
        return `${item.enabled ? 'Вкл' : 'Выкл'} · ${item.rollout_percent}%`;
    }
    return JSON.stringify(item.value);
}

/** Формат значения конфига в редакторе: обычный текст хранится JSON-строкой. */
export type ValueFormat = 'json' | 'text';

/** Варианты поля «Формат значения». */
export const valueFormats: { value: ValueFormat; label: string }[] = [
    { value: 'json', label: 'JSON' },
    { value: 'text', label: 'Обычный текст' },
];

/** Формат, в котором показать сохранённое значение: строка — как текст. */
export const formatOf = (value: unknown): ValueFormat =>
    typeof value === 'string' ? 'text' : 'json';

/** Текст редактора для значения в выбранном формате. */
export const editorText = (value: unknown, format: ValueFormat): string =>
    format === 'text' && typeof value === 'string' ? value : JSON.stringify(value, null, 2);
