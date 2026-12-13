import { clsx } from '@cdd-team/clsx';
import { useEffect, useRef } from '@cdd-team/react';
import { Icon } from '@components/Icon/Icon';
import { IconButton } from '@components/IconButton/IconButton';
import { domProps } from '@utils/dom-props';
import styles from './SearchBar.module.css';

/** Свойства {@link SearchBar}. */
interface SearchBarProps {
    /** Id панели: для `aria-controls` кнопки, которая её открывает */
    id: string;
    /** Id поля: для перевода в него фокуса снаружи */
    inputId: string;
    /** Подпись и плейсхолдер поля */
    label: string;
    query: string;
    /** Номер активного вхождения с 1; 0 — активного нет */
    current: number;
    /** Сколько всего вхождений */
    total: number;
    onQuery: (query: string) => void;
    onNext: () => void;
    onPrev: () => void;
    onClose: () => void;
}

/**
 * Панель поиска (Components → SearchBar): поле со счётчиком и очисткой, переходы и
 * закрытие. Enter и Shift+Enter в поле — следующее и предыдущее совпадение, Esc в панели закрывает.
 */
export function SearchBar({
    id,
    inputId,
    label,
    query,
    current,
    total,
    onQuery,
    onNext,
    onPrev,
    onClose,
}: SearchBarProps) {
    /** Панель: Esc закрывает её из поля и с её кнопок, нажатие кнопки не уводит фокус из поля */
    const barRef = useRef<HTMLElement>(null);
    useEffect(() => {
        const bar = barRef.current;
        if (!bar) return;
        const handleKey = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing) return;
            event.preventDefault();
            onClose();
        };
        // кнопки панели не забирают фокус у поля: на таче клавиатура не мигает и не прячется
        const keepFocus = (event: MouseEvent) => {
            if ((event.target as Element).closest('button')) event.preventDefault();
        };
        bar.addEventListener('keydown', handleKey);
        bar.addEventListener('mousedown', keepFocus);
        return () => {
            bar.removeEventListener('keydown', handleKey);
            bar.removeEventListener('mousedown', keepFocus);
        };
    }, [onClose]);
    /** После нажатия кнопки панели ввод продолжается в поле */
    const focusInput = (): void => document.getElementById(inputId)?.focus();
    const status = !query ? '' : total > 0 ? `${current} из ${total}` : 'Ничего не найдено';
    return (
        <search
            ref={barRef}
            id={id}
            className={clsx(styles.bar, query && total === 0 && styles.nothing)}
        >
            <div key="field" className={styles.field}>
                <Icon key="icon" name="search" className={styles.icon} />
                <input
                    key="input"
                    id={inputId}
                    className={styles.input}
                    type="text"
                    value={query}
                    placeholder={label}
                    aria-label={label}
                    {...domProps({ autocomplete: 'off', spellcheck: false })}
                    onInput={(event) => onQuery((event.target as HTMLInputElement).value)}
                    onKeyDown={(event) => {
                        // Enter подтверждает ввод IME; Safari отдаёт его с isComposing: false и
                        // keyCode 229. keyCode устарел, но другого признака у такого Enter нет
                        if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229)
                            return;
                        event.preventDefault();
                        if (event.shiftKey) onPrev();
                        else onNext();
                    }}
                />
                <span key="status" className={styles.count} aria-live="polite">
                    {status}
                </span>
                {query && (
                    <button
                        key="clear"
                        className={styles.clear}
                        type="button"
                        aria-label="Очистить запрос"
                        onClick={() => {
                            onQuery('');
                            focusInput();
                        }}
                    >
                        <Icon name="close" size={12} />
                    </button>
                )}
            </div>
            <IconButton
                key="prev"
                className={styles.nav}
                icon="up"
                label="Предыдущее совпадение"
                disabled={total === 0}
                onClick={() => {
                    onPrev();
                    focusInput();
                }}
            />
            <IconButton
                key="next"
                className={styles.nav}
                icon="down"
                label="Следующее совпадение"
                disabled={total === 0}
                onClick={() => {
                    onNext();
                    focusInput();
                }}
            />
            <IconButton key="close" icon="close" label="Закрыть поиск" onClick={onClose} />
        </search>
    );
}
