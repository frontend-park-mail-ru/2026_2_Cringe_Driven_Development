import { clsx } from '@cdd-team/clsx';
import type { ReactNode } from '@cdd-team/react';
import { domProps } from '@utils/dom-props';
import { Icon, type IconName } from '@components/Icon/Icon';
import styles from './Input.module.css';

/** Свойства {@link Input}. */
interface InputProps {
    /** id поля: к нему привязаны подпись, сообщение об ошибке и фокус извне */
    id: string;
    /** Подпись над полем */
    label: string;
    /** Text — обычное поле, Password — с кнопкой показа пароля */
    type?: 'text' | 'password';
    /** Имя поля в форме */
    name: string;
    value: string;
    /** Подсказка внутри пустого поля */
    placeholder?: string;
    /** Подсказка под полем; ошибка показывается вместо неё */
    hint?: string;
    /** Текст ошибки: красная граница, иконка и сообщение под полем */
    error?: string;
    /** Ошибка без своего сообщения: красная граница, строка под полем пустая */
    invalid?: boolean;
    /** Состояние Disabled: поле полупрозрачное и не редактируется */
    disabled?: boolean;
    /** Справа в строке поля, например кнопка: подпись и сообщение остаются во всю ширину */
    aside?: ReactNode;
    /** Значение атрибута autocomplete */
    autocomplete: string;
    /** Только для Password: пароль показан открытым текстом */
    revealed?: boolean;
    /** Только для Password: нажатие на «глаз» */
    onToggleReveal?: () => void;
    /** Иконка справа в поле, например карандаш у редактируемого значения */
    icon?: IconName;
    /** Строка под полем есть, даже пустая (по умолчанию): форма не прыгает при валидации */
    reserveMessage?: boolean;
    /** Enter в поле: форму вокруг не отправляет. Значение — из самого поля, а не из отрисовки */
    onEnter?: (value: string) => void;
    /** Новое значение при каждом вводе */
    onValueChange: (value: string) => void;
    /** Поле потеряло фокус */
    onBlur?: () => void;
}

/** Поле ввода из макета (Components → Input). */
export function Input({
    id,
    label,
    type = 'text',
    name,
    value,
    placeholder,
    hint,
    error,
    invalid = false,
    disabled = false,
    autocomplete,
    revealed = false,
    onToggleReveal,
    icon,
    reserveMessage = true,
    onValueChange,
    onBlur,
    onEnter,
    aside,
}: InputProps) {
    const isPassword = type === 'password';
    const messageId = `${id}-message`;
    const isInvalid = Boolean(error) || invalid;
    const control = (
        <div key="control" className={styles.control}>
            <input
                key="input"
                id={id}
                className={styles.field}
                type={isPassword && !revealed ? 'password' : 'text'}
                name={name}
                value={value}
                placeholder={placeholder ?? ''}
                disabled={disabled}
                aria-invalid={isInvalid ? true : undefined}
                aria-describedby={error || (hint && !invalid) ? messageId : undefined}
                {...domProps({
                    autocomplete,
                    autocapitalize: 'none',
                    spellcheck: false,
                })}
                onInput={(event) => onValueChange((event.target as HTMLInputElement).value)}
                onBlur={() => onBlur?.()}
                onKeyDown={(event) => {
                    if (!onEnter || event.key !== 'Enter') return;
                    event.preventDefault();
                    // Safari отдаёт подтверждение IME с isComposing: false и keyCode 229
                    if (event.isComposing || event.keyCode === 229) return;
                    onEnter((event.target as HTMLInputElement).value);
                }}
            />
            {icon && <Icon key="icon" name={icon} className={styles.icon} />}
            {isPassword && (
                <button
                    key="reveal"
                    className={styles.reveal}
                    type="button"
                    disabled={disabled}
                    aria-controls={id}
                    aria-pressed={revealed ? 'true' : 'false'}
                    aria-label="Показать пароль"
                    onClick={() => onToggleReveal?.()}
                >
                    <Icon name={revealed ? 'eyeSlash' : 'eye'} size={18} />
                </button>
            )}
        </div>
    );

    return (
        <div className={clsx(styles.input, isInvalid && styles.error, disabled && styles.disabled)}>
            <label key="label" className={styles.label} htmlFor={id}>
                {label}
            </label>
            {aside ? (
                <div key="row" className={styles.row}>
                    {control}
                    {aside}
                </div>
            ) : (
                control
            )}
            {(reserveMessage || error || hint) && (
                <p key="message" id={messageId} className={styles.message}>
                    {error && <Icon key="icon" name="alert" />}
                    {error ? (
                        <span key="error" className={styles.messageText} role="alert">
                            {error}
                        </span>
                    ) : (
                        <span key="hint" className={styles.messageText}>
                            {invalid ? '' : (hint ?? '')}
                        </span>
                    )}
                </p>
            )}
        </div>
    );
}
