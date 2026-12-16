import { useEffect, useLayoutEffect, useRef } from '@cdd-team/react';
import { clsx } from '@cdd-team/clsx';
import { COMMENT_MAX_LENGTH as MAX_LENGTH } from '@cdd/schemas/validate';
import styles from './Field.module.css';

/** Свойства {@link Field}. */
interface FieldProps {
    id: string;
    label: string;
    value: string;
    placeholder?: string;
    disabled?: boolean;
    /** Фокус в поле сразу после появления, курсор — в конце текста */
    focusOnMount?: boolean;
    onInput: (value: string) => void;
    /** Ctrl/Cmd+Enter — отправить */
    onSubmit: () => void;
    /** Esc внутри поля; без обработчика Esc всплывает дальше */
    onEscape?: () => void;
}

/**
 * Поле комментария: растёт по высоте и переносит текст (макет «Длинный комментарий»). Под полем —
 * счётчик длины, при превышении лимита — подсказка; черновик не обрезается.
 */
export function Field({
    id,
    label,
    value,
    placeholder,
    disabled,
    focusOnMount = false,
    onInput,
    onSubmit,
    onEscape,
}: FieldProps) {
    const ref = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        element.style.height = 'auto';
        element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
    }, [value]);
    useEffect(() => {
        const element = ref.current;
        if (!focusOnMount || !element) return;
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
    }, [focusOnMount]);
    const length = [...value.trim()].length;
    const over = length > MAX_LENGTH;
    const limitId = `${id}-limit`;
    return (
        <div className={styles.wrap}>
            <textarea
                key="field"
                ref={ref}
                id={id}
                className={styles.field}
                value={value}
                placeholder={placeholder}
                aria-label={label}
                rows={1}
                disabled={disabled}
                aria-invalid={over || undefined}
                aria-describedby={over ? limitId : undefined}
                onInput={(event) => onInput((event.target as HTMLTextAreaElement).value)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                        event.preventDefault();
                        onSubmit();
                    } else if (event.key === 'Escape' && onEscape) {
                        event.stopPropagation();
                        onEscape();
                    }
                }}
            />
            <div key="meta" className={clsx(styles.meta, over && styles.over)}>
                {/* live-регион есть всегда: появление подсказки объявляется; счётчик — вне его */}
                <span key="limit" id={limitId} aria-live="polite">
                    {over && `Сократите комментарий до ${MAX_LENGTH} символов`}
                </span>
                <span key="count" className={styles.count}>
                    {length}/{MAX_LENGTH}
                </span>
            </div>
        </div>
    );
}
