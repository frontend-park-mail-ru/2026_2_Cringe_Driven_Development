import { useEffect, useMemo, useRef, useState } from '@cdd-team/react';
import { api, type Output } from '@api/bff';
import { Button } from '@components/Button/Button';
import { Select } from '@components/Input/Select';
import { Textarea } from '@components/Input/Textarea';
import { DeleteKey } from './DeleteKey';
import { errorText } from './errorText';
import { editorText, formatOf, valueFormats, type ValueFormat } from './format';
import { checkJson } from './json';
import { setUnsaved } from '../leaveGuard';
import styles from './KeyPage.module.css';

type Config = Extract<Output<'/api/onlineconf/keys/get'>, { type: 'config' }>;

/** Сохраняет значение и описание конфига, обновляя форму из ответа сервера. */
export function ConfigForm({ card, onSaved }: { card: Config; onSaved: (card: Config) => void }) {
    const savedFormat = formatOf(card.value);
    const savedText = useMemo(() => editorText(card.value, savedFormat), [card.value, savedFormat]);
    const [format, setFormat] = useState<ValueFormat>(savedFormat);
    const [text, setText] = useState(savedText);
    const [description, setDescription] = useState(card.description);
    const [error, setError] = useState<string | undefined>(undefined);
    const [loading, setLoading] = useState(false);
    const form = useRef<HTMLFormElement | null>(null);
    const sendingRef = useRef(false);
    const json = useMemo(
        () => (format === 'text' ? { ok: true as const, value: text } : checkJson(text)),
        [format, text],
    );
    const dirty = format !== savedFormat || text !== savedText || description !== card.description;

    useEffect(() => {
        setUnsaved(dirty);
        return () => setUnsaved(false);
    }, [dirty]);

    const submit = async (event: Event) => {
        event.preventDefault();
        if (sendingRef.current || !dirty || !json.ok) return;
        sendingRef.current = true;
        setLoading(true);
        setError(undefined);
        try {
            const updated = await api('POST', '/api/onlineconf/keys/update', {
                contentType: 'application/json',
                body: { name: card.name, type: 'config', description, value: json.value },
            });
            if (!form.current?.isConnected) return;
            if (updated.type !== 'config' || updated.name !== card.name) {
                setError('Сервер вернул данные другого ключа. Обновите страницу.');
                return;
            }
            const next = formatOf(updated.value);
            setFormat(next);
            setText(editorText(updated.value, next));
            setDescription(updated.description);
            onSaved(updated);
        } catch (cause) {
            if (form.current?.isConnected) {
                setError(errorText(cause, 'Не удалось сохранить конфиг. Попробуйте ещё раз.'));
            }
        } finally {
            sendingRef.current = false;
            if (form.current?.isConnected) setLoading(false);
        }
    };

    const status = !json.ok
        ? 'Исправьте ошибку, чтобы сохранить'
        : dirty
          ? 'Есть несохранённые изменения'
          : 'Нет несохранённых изменений';

    return (
        <form
            ref={form}
            className={styles.editor}
            noValidate
            onSubmit={(event) => void submit(event)}
        >
            <Select
                key="format"
                id="config-format"
                label="Формат значения"
                name="format"
                value={format}
                options={valueFormats}
                disabled={loading}
                onValueChange={(value) => {
                    const next = valueFormats.find((item) => item.value === value)?.value;
                    if (!next || next === format) return;
                    // текст — строкой JSON, строка JSON — текстом; прочее остаётся как набрано
                    if (next === 'json') setText(JSON.stringify(text));
                    else if (json.ok && typeof json.value === 'string') setText(json.value);
                    setFormat(next);
                }}
            />
            <div key="json" className={styles.json}>
                <Textarea
                    id="config-value"
                    label={format === 'text' ? 'Значение · текст' : 'Значение · JSON'}
                    name="value"
                    value={text}
                    error={json.ok ? undefined : json.message}
                    disabled={loading}
                    onValueChange={setText}
                />
            </div>
            <Textarea
                key="description"
                id="config-description"
                label="Описание"
                name="description"
                value={description}
                disabled={loading}
                onValueChange={setDescription}
            />
            {error && (
                <p key="error" className={styles.error} role="alert">
                    {error}
                </p>
            )}
            <div key="actions" className={styles.actions}>
                <p key="status" className={styles.status} aria-live="polite">
                    {status}
                </p>
                <DeleteKey key="delete" name={card.name} disabled={loading} />
                {dirty && (
                    <Button
                        key="reset"
                        variant="secondary"
                        disabled={loading}
                        onClick={() => {
                            if (sendingRef.current) return;
                            setFormat(savedFormat);
                            setText(savedText);
                            setDescription(card.description);
                            setError(undefined);
                        }}
                    >
                        Сбросить
                    </Button>
                )}
                <Button
                    key="save"
                    type="submit"
                    disabled={loading || !dirty || !json.ok}
                    loading={loading}
                >
                    Сохранить
                </Button>
            </div>
        </form>
    );
}
