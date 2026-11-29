import { expect, test } from 'bun:test';

import { inviteError } from './state.ts';

const sharing = {
    readers: [{ id: 2, login: 'anna_k', role: 'commenter' as const }],
    link_token: 'a'.repeat(22),
};

test('invite is checked before the request', () => {
    expect(inviteError(sharing, 'me', 'a b')).toBe('Пользователь не найден');
    expect(inviteError(sharing, 'my_login', 'MY_LOGIN')).toBe('Это ваш блокнот');
    expect(inviteError(sharing, 'me', 'Anna_K')).toBe('Доступ уже выдан');
    const full = {
        ...sharing,
        readers: Array.from({ length: 100 }, (_, i) => ({
            id: i,
            login: `u${i}00`,
            role: 'viewer' as const,
        })),
    };
    expect(inviteError(full, 'me', 'new_user')).toBe('Не больше 100 пользователей');
    expect(inviteError(sharing, 'me', 'new_user')).toBeUndefined();
});
