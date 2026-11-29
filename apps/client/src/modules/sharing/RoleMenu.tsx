import { useEffect, useLayoutEffect, useRef, useState } from '@cdd-team/react';
import { clsx } from '@cdd-team/clsx';
import type { ShareRole } from '@cdd/schemas/types';
import { Icon, type IconName } from '@components/Icon/Icon';
import styles from './RoleMenu.module.css';

const ROLE_TEXT: Record<ShareRole, string> = { viewer: 'Просмотр', commenter: 'Комментирование' };

const ITEMS: { role: ShareRole | null; icon: IconName; label: string }[] = [
    { role: 'viewer', icon: 'user', label: ROLE_TEXT.viewer },
    { role: 'commenter', icon: 'user', label: ROLE_TEXT.commenter },
    { role: null, icon: 'logout', label: 'Забрать доступ' },
];

/** Свойства {@link RoleMenu}. */
interface RoleMenuProps {
    /** Чей доступ: попадает в доступное имя кнопки */
    login: string;
    role: ShareRole;
    disabled: boolean;
    /** Выбрана другая роль; null — забрать доступ */
    onChange: (role: ShareRole | null) => void;
}

/**
 * Роль читателя и меню её смены. Стрелки переводят фокус по пунктам, Escape закрывает только
 * меню: событие не доходит до диалога.
 */
export function RoleMenu({ login, role, disabled, onChange }: RoleMenuProps) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const items = () => [
        ...(ref.current?.querySelectorAll<HTMLElement>(
            '[role="menuitemradio"], [role="menuitem"]',
        ) ?? []),
    ];
    const close = (refocus: boolean) => {
        setOpen(false);
        if (refocus) ref.current?.querySelector<HTMLElement>('button')?.focus();
    };

    useLayoutEffect(() => {
        if (!open) return;
        const list = items();
        list.find((item) => item.getAttribute('aria-checked') === 'true')?.focus();
        // меню последней строки не помещается в окно: диалог прокручивается до него
        list.at(-1)?.scrollIntoView({ block: 'nearest' });
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const outside = (event: MouseEvent) => {
            if (!ref.current?.contains(event.target as Node)) close(false);
        };
        document.addEventListener('mousedown', outside);
        return () => document.removeEventListener('mousedown', outside);
    }, [open]);

    const handleKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close(true);
            return;
        }
        // фокус на кнопку до обработки Tab браузером: следующий элемент — после неё
        if (event.key === 'Tab') return close(true);
        const list = items();
        const index = list.indexOf(document.activeElement as HTMLElement);
        const next =
            event.key === 'ArrowDown'
                ? (index + 1) % list.length
                : event.key === 'ArrowUp'
                  ? (index - 1 + list.length) % list.length
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? list.length - 1
                      : -1;
        if (next < 0) return;
        event.preventDefault();
        list[next]?.focus();
    };

    return (
        <div ref={ref} className={styles.wrap}>
            <button
                key="toggle"
                type="button"
                className={styles.toggle}
                disabled={disabled}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`Доступ ${login}: ${ROLE_TEXT[role]}`}
                onClick={() => setOpen((current) => !current)}
            >
                <span key="role">{ROLE_TEXT[role]}</span>
                <Icon key="chevron" name="down" size={14} />
            </button>
            {open && !disabled && (
                <div
                    key="menu"
                    className={styles.menu}
                    role="menu"
                    tabIndex={-1}
                    aria-label={`Доступ ${login}`}
                    onKeyDown={handleKey}
                >
                    {ITEMS.map((item) => (
                        <button
                            key={item.label}
                            type="button"
                            role={item.role ? 'menuitemradio' : 'menuitem'}
                            aria-checked={item.role ? item.role === role : undefined}
                            className={clsx(styles.item, !item.role && styles.danger)}
                            onClick={() => {
                                close(true);
                                if (item.role !== role) onChange(item.role);
                            }}
                        >
                            <Icon key="icon" name={item.icon} />
                            <span key="label">{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
