import { expect, test } from 'bun:test';

import { inviteError, sharingInput } from './state.ts';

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

test('every change sends the whole state', () => {
    const anna = { login: 'anna_k', role: 'commenter' as const };
    expect(sharingInput(sharing, { invite: 'bob' })).toEqual({
        readers: [anna, { login: 'bob', role: 'viewer' }],
        link: true,
    });
    expect(sharingInput(sharing, { login: 'anna_k', role: 'viewer' })).toEqual({
        readers: [{ ...anna, role: 'viewer' }],
        link: true,
    });
    expect(sharingInput(sharing, { login: 'anna_k', role: null })).toEqual({
        readers: [],
        link: true,
    });
    expect(sharingInput(sharing, { link: false })).toEqual({ readers: [anna], link: false });
    expect(sharingInput({ readers: [], link_token: null }, { link: true })).toEqual({
        readers: [],
        link: true,
    });
});
