import type { NotebookReader, ShareRole } from '@cdd/schemas/types';
import { loginValue } from '@cdd/schemas/validate';

/** Одно действие в диалоге: пригласить, сменить или забрать роль, создать или удалить ссылку. */
export type Change =
    | { invite: string }
    | { login: string; role: ShareRole | null }
    | { link: boolean };

/**
 * Что не так с приглашением ещё до запроса. Логины сравниваются без учёта регистра: повторное
 * приглашение сбросило бы читателю роль на просмотр.
 * @param readers у кого уже есть доступ
 * @param ownLogin логин владельца
 * @param login кого приглашают
 * @returns текст под полем; undefined — можно отправлять
 */
export function inviteError(
    readers: readonly NotebookReader[],
    ownLogin: string,
    login: string,
): string | undefined {
    if (!loginValue(login).success) return 'Пользователь не найден';
    const wanted = login.toLowerCase();
    if (wanted === ownLogin.toLowerCase()) return 'Это ваш блокнот';
    if (readers.some((reader) => reader.login.toLowerCase() === wanted)) return 'Доступ уже выдан';
    return undefined;
}
