import { expect, test } from 'bun:test';

import { inviteError } from './state.ts';

const readers = [{ login: 'anna_k', role: 'commenter' as const }];

test('invite is checked before the request', () => {
    expect(inviteError(readers, 'me', 'a b')).toBe('Пользователь не найден');
    expect(inviteError(readers, 'my_login', 'MY_LOGIN')).toBe('Это ваш блокнот');
    expect(inviteError(readers, 'me', 'Anna_K')).toBe('Доступ уже выдан');
    const many = Array.from({ length: 100 }, (_, i) => ({
        login: `u${i}00`,
        role: 'viewer' as const,
    }));
    expect(inviteError(many, 'me', 'new_user')).toBeUndefined();
});
