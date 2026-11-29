import type { NotebookSharing, ShareRole } from '@cdd/schemas/types';
import { loginValue, MAX_READERS } from '@cdd/schemas/validate';

/** Одно действие в диалоге: пригласить, сменить или забрать роль, создать или удалить ссылку. */
export type Change =
    | { invite: string }
    | { login: string; role: ShareRole | null }
    | { link: boolean };

/**
 * Что не так с приглашением ещё до запроса. Логины сравниваются без учёта регистра: Go схлопнул бы
 * повторное приглашение сбросило бы читателю роль на просмотр.
 * @param sharing текущие настройки
 * @param ownLogin логин владельца
 * @param login кого приглашают
 * @returns текст под полем; undefined — можно отправлять
 */
export function inviteError(
    sharing: NotebookSharing,
    ownLogin: string,
    login: string,
): string | undefined {
    if (!loginValue(login).success) return 'Пользователь не найден';
    const wanted = login.toLowerCase();
    if (wanted === ownLogin.toLowerCase()) return 'Это ваш блокнот';
    if (sharing.readers.some((reader) => reader.login.toLowerCase() === wanted))
        return 'Доступ уже выдан';
    if (sharing.readers.length >= MAX_READERS) return `Не больше ${MAX_READERS} пользователей`;
    return undefined;
}
