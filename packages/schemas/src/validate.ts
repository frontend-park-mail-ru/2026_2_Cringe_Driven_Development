// Ручные проверки входов BFF и строительные блоки проверок ответов Go: ограничения, strip/strict
// и пути ошибок. Пределы — из контракта Go (spec/identity и spec/workspace).

import type { RuntimeSession } from './types.ts';

/** Проблема входа: путь до поля и сообщение. */
export type Issue = { path: (string | number)[]; message: string };

/** Итог проверки входа. */
type Validation<T> = { success: true; data: T } | { success: false; issues: Issue[] };

/** Проверка входа целиком: `T` получает обработчик, `Wire` (только тип) передаёт клиент. */
export interface Validator<T, Wire = T> {
    (input: unknown): Validation<T>;
    readonly wire?: Wire;
}

/** Метка «значение не прошло проверку»: отличима от любого значения входа, включая `undefined`. */
const INVALID: unique symbol = Symbol('invalid');

/** Путь до поля: ключи объектов и индексы массивов. */
type Path = (string | number)[];

/** Проверка значения: итог или {@link INVALID}, проблемы дописываются в `issues`. */
export interface Check<T, Wire = T> {
    (value: unknown, path: Path, issues: Issue[]): T | typeof INVALID;
    readonly wire?: Wire;
}

/** Поля объекта: имя — проверка значения. */
type Shape = Record<string, Check<unknown, unknown>>;

/** Тип значения после проверки. */
type Out<C> = C extends Check<infer T, unknown> ? T : never;

/** Тип значения, как его передаёт клиент. */
type WireOf<C> = C extends Check<unknown, infer W> ? W : never;

/** Пересечение типов одним объектом — для читаемых подсказок. */
type Flat<T> = { [K in keyof T]: T[K] } & {};
/** Объект, в котором поле, допускающее `undefined`, необязательно. */
type OptionalUndefined<T> = Flat<
    { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
        [K in keyof T as undefined extends T[K] ? K : never]?: T[K];
    }
>;

/** Объект после проверки полей. */
type OutObject<S extends Shape> = OptionalUndefined<{ [K in keyof S]: Out<S[K]> }>;

/** Объект, как его передаёт клиент. */
type WireObject<S extends Shape> = OptionalUndefined<{ [K in keyof S]: WireOf<S[K]> }>;

/**
 * Записывает проблему и помечает значение невалидным.
 * @param issues накопитель проблем
 * @param path путь до поля
 * @param message сообщение без значения входа
 * @returns {@link INVALID}
 */
const fail = (issues: Issue[], path: Path, message: string): typeof INVALID => {
    issues.push({ path, message });
    return INVALID;
};

/**
 * Обычный объект: не `null` и не массив.
 * @param value проверяемое значение
 */
const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Включительные пределы числа, длины или количества. */
type Bounds = { min?: number; max?: number };

/**
 * Сообщение о выходе за пределы.
 * @param n проверяемое число
 * @param bounds пределы
 * @returns сообщение или `undefined`, если число в пределах
 */
const outOfBounds = (n: number, { min, max }: Bounds): string | undefined =>
    min !== undefined && n < min
        ? `Не меньше ${min}`
        : max !== undefined && n > max
          ? `Не больше ${max}`
          : undefined;

/**
 * Строка с длиной в UTF-16 единицах, как `z.string().min().max()`, и шаблоном.
 * @param rule пределы длины и шаблон
 */
export const string =
    (rule: Bounds & { pattern?: RegExp } = {}): Check<string> =>
    (value, path, issues) => {
        if (typeof value !== 'string') return fail(issues, path, 'Ожидалась строка');
        if (rule.min !== undefined && value.length < rule.min) {
            return fail(issues, path, `Не короче ${rule.min} символов`);
        }
        if (rule.max !== undefined && value.length > rule.max) {
            return fail(issues, path, `Не длиннее ${rule.max} символов`);
        }
        if (rule.pattern && !rule.pattern.test(value)) {
            return fail(issues, path, 'Недопустимые символы');
        }
        return value;
    };

/**
 * Фабрика числовых проверок: тип и пределы.
 * @param valid допустимо ли число
 * @param message сообщение для значения не того вида
 */
const numeric =
    (valid: (n: number) => boolean, message: string) =>
    (bounds: Bounds = {}): Check<number> =>
    (value, path, issues) => {
        if (typeof value !== 'number' || !valid(value)) return fail(issues, path, message);
        const out = outOfBounds(value, bounds);
        return out ? fail(issues, path, out) : value;
    };

/** Целое в пределах безопасных целых JS, как `z.int()`. */
export const int = numeric(Number.isSafeInteger, 'Ожидалось целое число');

/** Конечное число, как `z.number()`: NaN и Infinity недопустимы. */
export const number = numeric(Number.isFinite, 'Ожидалось число');

/**
 * Одно из перечисленных строковых значений.
 * @param values допустимые значения
 */
export const oneOf =
    <const V extends readonly string[]>(values: V): Check<V[number]> =>
    (value, path, issues) =>
        values.find((v) => v === value) ?? fail(issues, path, `Одно из: ${values.join(', ')}`);

/** UUID по RFC 9562, как `z.uuid()`. */
const UUID =
    /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

/** UUID по RFC 9562. */
export const uuid = string({ pattern: UUID });

/**
 * Значение, равное `expected`, как `z.literal()`.
 * @param expected единственное допустимое значение
 */
export const literal =
    <const V extends string | number | boolean>(expected: V): Check<V> =>
    (value, path, issues) =>
        value === expected ? expected : fail(issues, path, `Ожидалось ${String(expected)}`);

/**
 * Открытый объект: любые ключи и значения сохраняются как есть (выводы nbformat, payload событий).
 * @param value проверяемое значение
 * @param path путь до поля
 * @param issues накопитель проблем
 */
export const record: Check<Record<string, unknown>> = (value, path, issues) =>
    isRecord(value) ? value : fail(issues, path, 'Ожидался объект');

/** Дата и время ISO 8601 со смещением или `Z`, как `z.iso.datetime({ offset: true })`. */
const DATETIME =
    /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/** Дата и время ISO 8601 со смещением. */
export const datetime = string({ pattern: DATETIME });

/**
 * Абсолютный URL, который разбирает `URL`.
 * @param value проверяемое значение
 * @param path путь до поля
 * @param issues накопитель проблем
 */
export const url: Check<string> = (value, path, issues) =>
    typeof value === 'string' && URL.canParse(value) ? value : fail(issues, path, 'Ожидался URL');

/**
 * Ровно один подходящий вариант, как `oneOf` OpenAPI: ни одного или несколько — ошибка.
 * @param checks проверки вариантов
 */
export const exactlyOne =
    <C extends Check<unknown, unknown>[]>(...checks: C): Check<Out<C[number]>, WireOf<C[number]>> =>
    (value, path, issues) => {
        const matches = checks.map((check) => check(value, path, [])).filter((r) => r !== INVALID);
        if (matches.length === 1) return matches[0] as Out<C[number]>;
        return fail(
            issues,
            path,
            matches.length ? 'Подходит несколько вариантов' : 'Не подходит ни один вариант',
        );
    };

/**
 * Необязательное значение: `undefined` проходит как есть.
 * @param check проверка заданного значения
 */
export const optional =
    <T, W>(check: Check<T, W>): Check<T | undefined, W | undefined> =>
    (value, path, issues) =>
        value === undefined ? undefined : check(value, path, issues);

/**
 * Значение или `null`.
 * @param check проверка значения, кроме `null`
 */
export const nullable =
    <T, W>(check: Check<T, W>): Check<T | null, W | null> =>
    (value, path, issues) =>
        value === null ? null : check(value, path, issues);

/**
 * Логическое значение.
 * @param value проверяемое значение
 * @param path путь до поля
 * @param issues накопитель проблем
 */
export const boolean: Check<boolean> = (value, path, issues) =>
    typeof value === 'boolean' ? value : fail(issues, path, 'Ожидалось true или false');

/**
 * Значение с умолчанием: вместо `undefined` — `fallback`; клиент поле может не передавать.
 * @param check проверка заданного значения
 * @param fallback значение по умолчанию
 */
const withDefault =
    <T, W>(check: Check<T, W>, fallback: T): Check<T, W | undefined> =>
    (value, path, issues) =>
        value === undefined ? fallback : check(value, path, issues);

/**
 * Массив с пределами длины; путь проблемы элемента — с его индексом.
 * @param item проверка элемента
 * @param bounds пределы количества элементов
 */
export const array =
    <T, W>(item: Check<T, W>, bounds: Bounds = {}): Check<T[], W[]> =>
    (value, path, issues) => {
        if (!Array.isArray(value)) return fail(issues, path, 'Ожидался массив');
        const message = outOfBounds(value.length, bounds);
        if (message) return fail(issues, path, `Элементов: ${message.toLowerCase()}`);
        const out: T[] = [];
        let ok = true;
        value.forEach((v: unknown, i) => {
            const r = item(v, [...path, i], issues);
            if (r === INVALID) ok = false;
            else out.push(r);
        });
        return ok ? out : INVALID;
    };

/**
 * Словарь: любые ключи, каждое значение проходит одну проверку; путь проблемы — с ключом.
 * @param item проверка значения
 */
export const recordOf =
    <T, W>(item: Check<T, W>): Check<Record<string, T>, Record<string, W>> =>
    (value, path, issues) => {
        if (!isRecord(value)) return fail(issues, path, 'Ожидался объект');
        const out: Record<string, T> = {};
        let ok = true;
        for (const [key, v] of Object.entries(value)) {
            const r = item(v, [...path, key], issues);
            if (r === INVALID) ok = false;
            else out[key] = r;
        }
        return ok ? out : INVALID;
    };

/**
 * Объект по полям. `strip` отбрасывает лишние поля, `strict` считает их ошибкой объекта:
 * опечатка в имени поля не должна молча теряться.
 * @param shape проверки полей
 * @param mode что делать с лишними полями
 */
export const object = <S extends Shape>(
    shape: S,
    mode: 'strip' | 'strict' = 'strip',
): Check<OutObject<S>, WireObject<S>> => {
    const fields = Object.entries(shape);
    return (value, path, issues) => {
        if (!isRecord(value)) return fail(issues, path, 'Ожидался объект');
        const out: Record<string, unknown> = {};
        let ok = true;
        for (const [key, check] of fields) {
            const r = check(value[key], [...path, key], issues);
            if (r === INVALID) ok = false;
            else if (r !== undefined) out[key] = r;
        }
        if (mode === 'strict') {
            const extra = Object.keys(value).filter((key) => !Object.hasOwn(shape, key));
            if (extra.length > 0) {
                fail(issues, path, `Лишние поля: ${extra.join(', ')}`);
                ok = false;
            }
        }
        // каждое поле shape проверено выше: объект собран по OutObject<S>
        return ok ? (out as OutObject<S>) : INVALID;
    };
};

/**
 * Query: значения — строки из `URLSearchParams`, повтор ключа — массив строк. Повтор известного
 * параметра — ошибка: неоднозначное значение не выбирается молча. Лишние параметры отбрасываются.
 * @param shape проверки параметров
 */
const query = <S extends Shape>(shape: S): Check<OutObject<S>, WireObject<S>> => {
    const inner = object(shape);
    return (value, path, issues) => {
        if (isRecord(value)) {
            for (const key of Object.keys(shape)) {
                if (Array.isArray(value[key])) {
                    return fail(issues, [...path, key], 'Параметр передан несколько раз');
                }
            }
        }
        return inner(value, path, issues);
    };
};

/**
 * Целое из строки query целиком: без частичного разбора, `1e2`, `0x10` и пробелов.
 * @param bounds пределы значения
 */
const intParam = (bounds: Bounds = {}): Check<number> => {
    const check = int(bounds);
    return (value, path, issues) => {
        return typeof value === 'string' && /^-?\d+$/.test(value)
            ? check(Number(value), path, issues)
            : fail(issues, path, 'Ожидалось целое число');
    };
};

/**
 * Проверка входа целиком из проверки значения: успех — только без единой проблемы.
 * @param check проверка корня входа
 */
export const validator =
    <T, W>(check: Check<T, W>): Validator<T, W> =>
    (input) => {
        const issues: Issue[] = [];
        const data = check(input, [], issues);
        return data === INVALID || issues.length > 0
            ? { success: false, issues }
            : { success: true, data };
    };

/** Логин по контракту Go: 3–32 символа a–z, A–Z, 0–9 и `_`; одно правило для регистрации, входа и профиля. */
export const LOGIN = { min: 3, max: 32, pattern: /^[a-zA-Z0-9_]+$/ } as const;
/** Пароль по контракту Go: 8–72 печатных ASCII-символа без пробелов, без trim и нормализации. */
export const PASSWORD = { min: 8, max: 72, pattern: /^[!-~]+$/ } as const;
const login = string(LOGIN);
const password = string(PASSWORD);

/** Логин отдельно — для проверки формы до отправки той же функцией, что и в BFF. */
export const loginValue = validator(login);

/** Пароль отдельно — для проверки формы до отправки той же функцией, что и в BFF. */
export const passwordValue = validator(password);
/** ID блокнота: положительное целое. */
const notebookId = int({ min: 1 });
/** Название блокнота: 1–128 символов. */
const notebookName = string({ min: 1, max: 128 });
/** ID ячейки: 1–64 символа a–z, A–Z, 0–9, `_` и `-`. */
const cellId = string({ min: 1, max: 64, pattern: /^[a-zA-Z0-9_-]+$/ });
/** SHA-256 source ячейки: 64 строчные hex-цифры. */
const sourceHash = string({ min: 64, max: 64, pattern: /^[0-9a-f]{64}$/ });
/** Таймаут команды: 1–86400 секунд, по умолчанию 300. */
const timeoutSeconds = withDefault(number({ min: 1, max: 86400 }), 300);
/** ID runtime-сессии: UUID. */
const sessionId = uuid;
/** ID исполнения: 1–128 символов. */
const executionId = string({ min: 1, max: 128 });
/** Блокнот и его `hash` — без HTTP-кавычек, их ставит BFF в `If-Match`. */
const target = { notebookId, hash: string({ min: 1, pattern: /^[^"\r\n]+$/ }) };

/** Регистрация: логин и пароль. */
export const registerInput = validator(object({ login, password }));

/** Вход: логин, пароль и при включённой 2FA — код; его формат проверяет Go. */
export const loginInput = validator(object({ login, password, user_code: optional(string()) }));

/** Новый логин в профиле. */
export const updateLoginInput = validator(object({ login }));

/** Смена пароля: текущий и новый. */
export const changePasswordInput = validator(
    object({ current_password: password, new_password: password }),
);

/** Подтверждение 2FA: ровно шесть цифр. */
export const confirmTwoFactorInput = validator(
    object({ user_code: string({ min: 6, max: 6, pattern: /^[0-9]{6}$/ }) }),
);

/** Отключение 2FA по паролю. */
export const disableTwoFactorInput = validator(object({ password }));

/** Query страницы списка блокнотов. */
export const listNotebooksInput = validator(
    query({
        limit: optional(intParam({ min: 1, max: 100 })),
        cursor: optional(string({ min: 1 })),
    }),
);

/** Query блокнота по ID. */
export const getNotebookInput = validator(query({ id: intParam({ min: 1 }) }));

/** Создание блокнота. */
export const createNotebookInput = validator(object({ name: notebookName }));

/** Переименование блокнота. */
export const renameNotebookInput = validator(
    object({ id: notebookId, name: notebookName }, 'strict'),
);

/** Удаление блокнота. */
export const deleteNotebookInput = validator(object({ id: notebookId }));

/** Новая ячейка: без `index` — в конец. */
export const createCellInput = validator(
    object(
        {
            ...target,
            kind: oneOf(['code', 'markdown']),
            source: string(),
            index: optional(int({ min: 0, max: 1000 })),
        },
        'strict',
    ),
);

/** Новое содержимое ячейки. */
export const updateCellInput = validator(object({ ...target, cellId, source: string() }, 'strict'));

/** Перенос ячейки на итоговую позицию. */
export const moveCellInput = validator(
    object({ ...target, cellId, index: int({ min: 0, max: 999 }) }, 'strict'),
);

/** Удаление ячейки. */
export const deleteCellInput = validator(object({ ...target, cellId }, 'strict'));

/** ID комментария: положительное целое. */
const commentId = int({ min: 1 });

/**
 * Текст комментария по контракту Go: после обрезки пробелов 1–5000 code points. Уходит как есть.
 * @param value проверяемое значение
 * @param path путь до поля
 * @param issues накопитель проблем
 */
/** Лимит текста комментария в Go: кодовые точки после обрезки крайних пробелов. */
export const COMMENT_MAX_LENGTH = 5000;

const commentText: Check<string> = (value, path, issues) => {
    if (typeof value !== 'string') return fail(issues, path, 'Ожидалась строка');
    const length = [...value.trim()].length;
    if (length < 1) return fail(issues, path, 'Пустой комментарий');
    if (length > COMMENT_MAX_LENGTH) {
        return fail(issues, path, `Не длиннее ${COMMENT_MAX_LENGTH} символов`);
    }
    return value;
};

/** Текст комментария отдельно — для формы до отправки той же функцией, что и в BFF. */
export const commentTextValue = validator(commentText);

/** Query ленты комментариев ячейки. */
export const listCommentsInput = validator(
    query({
        notebookId: intParam({ min: 1 }),
        cellId,
        cursor: optional(string({ min: 1, max: 2048 })),
    }),
);

/** Новый комментарий к ячейке. */
export const createCommentInput = validator(
    object({ notebookId, cellId, text: commentText }, 'strict'),
);

/** Новый текст своего комментария. */
export const updateCommentInput = validator(
    object({ notebookId, cellId, commentId, text: commentText }, 'strict'),
);

/** Удаление комментария. */
export const deleteCommentInput = validator(object({ notebookId, cellId, commentId }, 'strict'));

/** Токен публичной ссылки по контракту Go; он даёт доступ, поэтому в логи не пишется. */
export const SHARE_TOKEN = { min: 22, max: 64, pattern: /^[A-Za-z0-9_-]+$/ } as const;

/** Query настроек доступа блокнота. */
export const getSharingInput = validator(query({ notebookId: intParam({ min: 1 }) }));

/** Доступ одного пользователя: роль или `null` — забрать. */
export const updateSharingInput = validator(
    object({ notebookId, login, role: nullable(oneOf(['viewer', 'commenter'])) }, 'strict'),
);

/** Создание и удаление публичной ссылки. */
export const publicLinkInput = validator(object({ notebookId }, 'strict'));

/** Query блокнота по публичной ссылке. */
export const getSharedInput = validator(query({ token: string(SHARE_TOKEN) }));

/** Запуск окружения блокнота. */
export const startRuntimeInput = validator(
    object({ notebookId, requestId: string({ min: 1, max: 128 }) }, 'strict'),
);

/** Исполнение одной ячейки. */
export const executeInput = validator(
    object(
        {
            sessionId,
            execution_id: executionId,
            cell_id: string({ min: 1 }),
            source_hash: sourceHash,
            timeout_seconds: timeoutSeconds,
        },
        'strict',
    ),
);

/** Пакетный запуск всех code-ячеек. */
export const executeAllInput = validator(
    object(
        {
            sessionId,
            request_id: string({ min: 1, max: 128 }),
            cells: array(object({ cell_id: cellId, source_hash: sourceHash }), {
                min: 1,
                max: 1000,
            }),
            timeout_seconds: timeoutSeconds,
        },
        'strict',
    ),
);

/** Команда окружению по ID сессии. */
export const runtimeSessionInput = validator(object({ sessionId }, 'strict'));

/** Сколько исполнений клиент может отслеживать в одном запросе `runtime/updates`. */
export const MAX_TRACKED = 100;

/** Шаг наблюдения за окружением: курсор событий и отслеживаемые исполнения. */
export const runtimeUpdatesInput = validator(
    object(
        {
            sessionId,
            after: withDefault(int({ min: 0 }), 0),
            executionIds: withDefault(array(executionId, { max: MAX_TRACKED }), []),
        },
        'strict',
    ),
);

/** Предел файла аватара по контракту Go: 5 МиБ; один для браузера и BFF. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Файл с размером в пределах, байт.
 * @param bounds пределы размера
 */
const file =
    (bounds: Bounds): Check<File> =>
    (value, path, issues) => {
        if (!(value instanceof File)) return fail(issues, path, 'Ожидался файл');
        const message = outOfBounds(value.size, bounds);
        return message ? fail(issues, path, `Размер файла: ${message.toLowerCase()}`) : value;
    };

/**
 * Multipart аватара: единственное поле `avatar` с непустым файлом до 5 МиБ. В Go уходит только
 * файл, поэтому весь запрос укладывается в предел Go 6 МиБ.
 */
export const avatarInput = validator(
    object({ avatar: file({ min: 1, max: AVATAR_MAX_BYTES }) }, 'strict'),
);

/** Максимальный размер файла импорта IPYNB по контракту Workspace. */
export const NOTEBOOK_IMPORT_FILE_BYTES = 128 * 1024 * 1024;

/** Максимум для файла, названия и служебных частей multipart при импорте IPYNB. */
export const NOTEBOOK_IMPORT_BODY_BYTES = 129 * 1024 * 1024;

/** Multipart импорта. Избыточный размер файла отдельно возвращает 413. */
export const importNotebookInput = validator(
    object({ name: string({ pattern: /^[\s\S]{1,128}$/u }), file: file({ min: 1 }) }, 'strict'),
);

/** Предел размера файла окружения: 3 ГиБ. */
export const MAX_FILE_BYTES = 3_221_225_472;
/** Размер части загрузки: 1 МиБ. */
export const CHUNK_BYTES = 1_048_576;

/** Путь внутри `/workspace`; корень — пустая строка. Компоненты проверяет агент. */
const workspacePath = string({ max: 4095 });
/** Подписчик файлов: вкладка браузера. */
const socket = { sessionId, socketId: uuid };
/** Операция, которую можно безопасно повторить с тем же ID после потери ответа. */
const operation = { ...socket, operationId: uuid, path: string({ min: 1, max: 4095 }) };

/** Подписчик файлов без других полей: закрытие. */
export const filesSocketInput = validator(object(socket));

/** Страница каталога. */
export const filesListInput = validator(
    object({ ...socket, path: workspacePath, cursor: optional(string({ max: 36_000 })) }),
);

/** Каталоги подписки. */
export const filesPathsInput = validator(
    object({ ...socket, paths: array(workspacePath, { max: 64 }) }),
);

/** События после номера. */
export const filesEventsInput = validator(object({ ...socket, after: int({ min: 0 }) }));

/** Удаление записи той версии, которую видел пользователь. */
export const filesDeleteInput = validator(
    object({ ...operation, version: string({ min: 1, max: 64 }), recursive: boolean }),
);

/** Начало загрузки файла до 3 ГиБ. */
export const filesUploadInput = validator(
    object({ ...operation, size: int({ min: 0, max: MAX_FILE_BYTES }) }),
);

/** Начало скачивания. */
export const filesDownloadInput = validator(object(operation));

/** Передача: завершение, состояние, отмена. */
export const filesTransferInput = validator(object({ ...socket, transferId: uuid }));

const chunkOffset = intParam({ min: 0, max: MAX_FILE_BYTES - 1 });
/** Смещение в multipart передаётся строкой, как все поля формы. */
const formOffset: Check<number, string> = (value, path, issues) => chunkOffset(value, path, issues);

/** Multipart части загрузки. */
export const filesChunkInput = validator(
    object(
        {
            sessionId,
            transferId: uuid,
            offset: formOffset,
            chunk: file({ min: 1, max: CHUNK_BYTES }),
        },
        'strict',
    ),
);

/**
 * Runtime-сессия блокнота, как её отдаёт BFF (`activeRuntimeSession` в ошибке
 * `409 active_session_exists`): все поля `RuntimeSession` по контракту Go, лишние отбрасываются.
 * Тип `Validator<RuntimeSession>` заставляет компилятор сверить проверку с DTO.
 */
export const runtimeSessionValue: Validator<RuntimeSession> = validator(
    object({
        id: sessionId,
        notebook_id: notebookId,
        language: oneOf(['python']),
        state: oneOf([
            'PROVISIONING',
            'STARTING',
            'READY',
            'RECONNECTING',
            'STOPPING',
            'STOPPED',
            'FAILED',
        ]),
        stage: oneOf([
            'queued',
            'creating_vps',
            'configuring_agent',
            'verifying_agent',
            'ready',
            'reconnecting',
            'stopping',
            'deleting_environment',
            'cleanup_pending',
            'stopped',
            'failed',
        ]),
        reason: nullable(string()),
        generation: nullable(string({ pattern: UUID })),
        created_at: string(),
        last_activity_at: string(),
        public_seq: int({ min: 0 }),
        journal_incomplete: boolean,
        cleanup_error: nullable(string()),
    }),
);

const ONLINECONF_SCOPES = ['frontend', 'bff', 'identity', 'workspace'] as const;
const onlineConfScope = oneOf(ONLINECONF_SCOPES);
const onlineConfType = oneOf(['config', 'flag']);
/** Полное имя ключа OnlineConf: начинается со scope и точки. */
const onlineConfName = string({ max: 256, pattern: /^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/ });

/** Словарь решений флагов OnlineConf по произвольному полному имени. */
export const onlineConfFlags: Check<Record<string, boolean>> = (value, path, issues) => {
    const entries = record(value, path, issues);
    if (entries === INVALID) return INVALID;
    const flags: [string, boolean][] = [];
    for (const [name, enabled] of Object.entries(entries)) {
        const decision = boolean(enabled, [...path, name], issues);
        if (decision === INVALID) return INVALID;
        flags.push([name, decision]);
    }
    return Object.fromEntries(flags);
};

/** ID пользователей флага: до 1000 положительных целых. */
const userIds = array(int({ min: 1 }), { max: 1000 });
/** Пользователь Identity в ответах OnlineConf. */
export const onlineConfUser = object({ id: int({ min: 1 }), login: string() });

/**
 * Любое JSON-значение, включая `false`, `0` и `null`; отсутствие поля — ошибка.
 * @param value проверяемое значение
 * @param path путь до поля
 * @param issues накопитель проблем
 */
const json: Check<{} | null> = (value, path, issues) =>
    value === undefined ? fail(issues, path, 'Обязательное поле') : (value as {} | null);

/**
 * Вариант по `type`: проблемы — в полях своего типа, а не «не подходит ни один вариант».
 * @param config проверка конфига
 * @param flag проверка флага
 */
const byType =
    <C, F, WC, WF>(config: Check<C, WC>, flag: Check<F, WF>): Check<C | F, WC | WF> =>
    (value, path, issues) => {
        const type = isRecord(value) ? value.type : undefined;
        if (type === 'config') return config(value, path, issues);
        if (type === 'flag') return flag(value, path, issues);
        return fail(issues, [...path, 'type'], 'Одно из: config, flag');
    };

/**
 * Поле `name` начинается со `scope` и точки, как требует OnlineConf.
 * @param check проверка полей ключа
 */
const scopedName =
    <T extends { name: string; scope: string }, W>(check: Check<T, W>): Check<T, W> =>
    (value, path, issues) => {
        const key = check(value, path, issues);
        if (key === INVALID || key.name.startsWith(`${key.scope}.`)) return key;
        return fail(issues, [...path, 'name'], 'Имя начинается со scope и точки');
    };

/**
 * Флаг: списки включения и исключения не пересекаются.
 * @param check проверка полей флага
 */
const disjointUsers =
    <T extends { include_user_ids: number[]; exclude_user_ids: number[] }, W>(
        check: Check<T, W>,
    ): Check<T, W> =>
    (value, path, issues) => {
        const flag = check(value, path, issues);
        if (flag === INVALID) return flag;
        const include = new Set(flag.include_user_ids);
        return flag.exclude_user_ids.some((id) => include.has(id))
            ? fail(issues, [...path, 'exclude_user_ids'], 'Пересекается с include_user_ids')
            : flag;
    };

const itemBase = { name: onlineConfName, scope: onlineConfScope, updated_at: datetime };
const configItem = { ...itemBase, type: literal('config'), value: json };
const flagItem = {
    ...itemBase,
    type: literal('flag'),
    enabled: boolean,
    rollout_percent: int({ min: 0, max: 100 }),
};
const cardMeta = {
    description: string(),
    created_at: datetime,
    created_by: onlineConfUser,
    updated_by: onlineConfUser,
};

/** Ответ OnlineConf: список ключей и общие счётчики. */
export const onlineConfList = object({
    items: array(byType(object(configItem), object(flagItem))),
    total_count: int({ min: 0 }),
    scope_count: int({ min: 0 }),
    scopes: array(onlineConfScope),
});

/** Ответ OnlineConf: карточка ключа. */
export const onlineConfCard = byType(
    object({ ...configItem, ...cardMeta, format: literal('json') }),
    object({
        ...flagItem,
        ...cardMeta,
        include_users: array(onlineConfUser),
        exclude_users: array(onlineConfUser),
        rollout_policy: object({
            stages: array(int({ min: 0, max: 100 })),
            next_percent: nullable(int({ min: 0, max: 100 })),
            next_allowed_at: nullable(datetime),
        }),
    }),
);

/** Ответ OnlineConf: решение по сохранённому флагу для пользователя. */
export const onlineConfEvaluation = object({
    enabled: boolean,
    reason: oneOf(['disabled', 'excluded', 'included', 'rollout']),
});

/** Query списка ключей: подстрока имени и необязательные фильтры. */
export const listOnlineConfKeysInput = validator(
    query({
        search: optional(string({ max: 256 })),
        scope: optional(onlineConfScope),
        type: optional(onlineConfType),
    }),
);

/** Query карточки ключа по полному имени. */
export const getOnlineConfKeyInput = validator(query({ name: onlineConfName }));

/** Query проверки сохранённого флага для пользователя Identity. */
export const evaluateOnlineConfKeyInput = validator(
    query({ name: onlineConfName, user_id: intParam({ min: 1 }) }),
);

/** Удаление ключа по полному имени. */
export const deleteOnlineConfKeyInput = validator(object({ name: onlineConfName }, 'strict'));

const createBase = {
    name: onlineConfName,
    scope: onlineConfScope,
    description: optional(string()),
};

/** Создание ключа: имя начинается со scope и точки, конфиг — в формате JSON. */
export const createOnlineConfKeyInput = validator(
    byType(
        scopedName(
            object(
                {
                    ...createBase,
                    type: literal('config'),
                    format: literal('json'),
                    value: optional(json),
                },
                'strict',
            ),
        ),
        scopedName(object({ ...createBase, type: literal('flag') }, 'strict')),
    ),
);

/**
 * Полная замена ключа: `type` выбирает набор полей и не меняет тип ключа. При любой проблеме
 * ничего не сохраняется.
 */
export const updateOnlineConfKeyInput = validator(
    byType(
        object(
            { name: onlineConfName, type: literal('config'), description: string(), value: json },
            'strict',
        ),
        disjointUsers(
            object(
                {
                    name: onlineConfName,
                    type: literal('flag'),
                    description: string(),
                    enabled: boolean,
                    rollout_percent: int({ min: 0, max: 100 }),
                    include_user_ids: userIds,
                    exclude_user_ids: userIds,
                },
                'strict',
            ),
        ),
    ),
);

/** Query поиска пользователя: ровно один из `id` и `login`. */
export const resolveOnlineConfUserInput = validator(
    exactlyOne(query({ id: intParam({ min: 1 }) }), query({ login: string({ min: 1, max: 32 }) })),
);
