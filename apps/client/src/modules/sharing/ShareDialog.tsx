import { useEffect, useRef, useState } from '@cdd-team/react';
import type { NotebookSharing } from '@cdd/schemas/types';
import { isBffError } from '@api/bff';
import { Avatar } from '@components/Avatar/Avatar';
import { Button } from '@components/Button/Button';
import { Input } from '@components/Input/Input';
import { Modal } from '@components/Modal/Modal';
import { useSessionStore } from '@stores/session';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import { showToast } from '@stores/toast';
import { loadSharing, saveSharing } from './actions';
import { RoleMenu } from './RoleMenu';
import { inviteError, type Change } from './state';
import styles from './ShareDialog.module.css';

const LOGIN_ID = 'share-login';
const RETRY_ID = 'share-retry';
/** Пока настройки грузятся, фокус держит заглушка: он не остаётся за окном */
const LOADING_ID = 'share-loading';
/** «Повторить» у ошибки записи */
const FAILURE_ID = 'share-failure-retry';

type Load = 'loading' | 'error' | NotebookSharing;

/** Ошибка записи в окне: что не удалось и что повторить */
type Failure = { text: string; change: Change };

/** Тост успеха; смена роли и отзыв видны по списку */
const successText = (change: Change): string | undefined => {
    if ('invite' in change) return 'Доступ выдан';
    if ('link' in change && !change.link) return 'Ссылка удалена';
    return undefined;
};

const failureText = (change: Change): string => {
    if ('invite' in change) return 'Не удалось выдать доступ';
    if ('link' in change)
        return change.link ? 'Не удалось создать ссылку' : 'Не удалось удалить ссылку';
    return 'Не удалось изменить доступ';
};

/** Свойства {@link ShareDialog}. */
interface ShareDialogProps {
    notebookId: number;
    onClose: () => void;
}

/**
 * «Поделиться блокнотом»: приглашение по логину, роли читателей и публичная ссылка. Список
 * меняется только по ответу сервера; одновременно идёт один запрос, и до ответа окно не
 * закрывается — иначе об отказе никто не узнает.
 */
export function ShareDialog({ notebookId, onClose }: ShareDialogProps) {
    const ownLogin = useSessionStore((state) => state.user?.login ?? '');
    const [load, setLoad] = useState<Load>('loading');
    const [attempt, setAttempt] = useState(0);
    const [login, setLogin] = useState('');
    const [fieldError, setFieldError] = useState<string | undefined>(undefined);
    const [pending, setPending] = useState<Change | undefined>(undefined);
    const [failure, setFailure] = useState<Failure | undefined>(undefined);
    /** Что в поле сейчас: ответ «не найден» относится только к отправленному логину */
    const loginRef = useRef('');
    /** Рендер асинхронный: обработчикам нужны настройки и признак запроса без ожидания коммита */
    const sharingRef = useRef<NotebookSharing | undefined>(undefined);
    const busyRef = useRef(false);
    const aliveRef = useRef(true);
    /** Снекбар копирования: закрытие диалога его снимает */
    const snackbarRef = useRef<number | undefined>(undefined);

    /** Откуда начато действие: на время запроса элемент выключается и теряет фокус */
    const returnFocusRef = useRef<Element | null>(null);

    const dropSnackbar = () => {
        if (snackbarRef.current !== undefined) hideSnackbar(snackbarRef.current);
    };

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
            dropSnackbar();
        };
    }, []);

    /** Блокнот удалён или доступ к настройкам отобран: диалогу показывать нечего */
    const gone = (error: unknown): boolean => {
        if (!isBffError(error) || error.code !== 'NOT_FOUND') return false;
        showSnackbar('Блокнот недоступен');
        onClose();
        return true;
    };

    /** `onClose` у страницы новый на каждую отрисовку: загрузка от него не зависит */
    const goneRef = useRef(gone);
    useEffect(() => {
        goneRef.current = gone;
    });

    useEffect(() => {
        let current = true;
        setLoad('loading');
        void loadSharing(notebookId).then(
            (sharing) => {
                if (!current) return;
                sharingRef.current = sharing;
                setLoad(sharing);
            },
            (error: unknown) => {
                if (current && !goneRef.current(error)) setLoad('error');
            },
        );
        return () => {
            current = false;
        };
    }, [notebookId, attempt]);

    useEffect(() => {
        const from = returnFocusRef.current;
        if (pending || !from) return;
        returnFocusRef.current = null;
        const retry = document.getElementById(FAILURE_ID);
        if (retry) {
            retry.focus();
            return;
        }
        if (document.activeElement !== document.body) return;
        // элемент мог исчезнуть вместе со строкой читателя или остаться выключенным
        const usable =
            from instanceof HTMLElement && from.isConnected && !from.matches(':disabled');
        const fallback = document.getElementById(LOGIN_ID) ?? document.getElementById(RETRY_ID);
        (usable ? from : fallback)?.focus();
    }, [pending]);

    const apply = async (change: Change): Promise<void> => {
        const sharing = sharingRef.current;
        if (!sharing || busyRef.current) return;
        // «Повторить» мог устареть: пока висел снекбар, доступ выдали или список изменился
        if ('invite' in change) {
            // без списка не видно, есть ли уже доступ: приглашение сбросило бы роль
            if (!sharing.readers) return;
            const invalid = inviteError(sharing.readers, ownLogin, change.invite);
            if (invalid) {
                setFieldError(invalid);
                return;
            }
        }
        busyRef.current = true;
        returnFocusRef.current = document.activeElement;
        dropSnackbar();
        setFailure(undefined);
        setFieldError(undefined);
        setPending(change);
        try {
            const part = await saveSharing(notebookId, change);
            if (!aliveRef.current) return;
            const next = { ...sharing, ...part };
            sharingRef.current = next;
            setLoad(next);
            if ('invite' in change && loginRef.current.trim() === change.invite) {
                loginRef.current = '';
                setLogin('');
            }
            const text = successText(change);
            if (text) showToast(text);
        } catch (error) {
            if (!aliveRef.current || gone(error)) return;
            if (isBffError(error) && error.appCode === 'unknown_login' && 'invite' in change) {
                if (loginRef.current.trim() === change.invite) {
                    setFieldError('Пользователь не найден');
                }
                return;
            }
            // внутри окна, а не снекбаром: фокус модалки до снекбара не доходит
            setFailure({ text: failureText(change), change });
        } finally {
            busyRef.current = false;
            if (aliveRef.current) setPending(undefined);
        }
    };

    const invite = (value: string) => {
        // вставленный логин часто приходит с пробелами по краям
        const wanted = value.trim();
        if (wanted) void apply({ invite: wanted });
    };

    const copy = async (url: string) => {
        dropSnackbar();
        try {
            await navigator.clipboard.writeText(url);
            if (aliveRef.current) showToast('Ссылка скопирована');
        } catch {
            if (aliveRef.current)
                snackbarRef.current = showSnackbar('Не удалось скопировать ссылку');
        }
    };

    const sharing = typeof load === 'string' ? undefined : load;
    const readers = sharing?.readers;
    const busy = pending !== undefined;
    const linkUrl = sharing?.link_token ? `${location.origin}/p/${sharing.link_token}` : undefined;

    return (
        <Modal
            title="Поделиться блокнотом"
            initialFocusId={readers ? LOGIN_ID : load === 'loading' ? LOADING_ID : RETRY_ID}
            className={styles.dialog}
            locked={busy}
            onClose={onClose}
        >
            {load === 'loading' && (
                <div
                    key="loading"
                    id={LOADING_ID}
                    tabIndex={-1}
                    className={styles.skeleton}
                    aria-busy="true"
                >
                    <span key="a" className={styles.bar} />
                    <span key="b" className={styles.bar} />
                    <span key="c" className={styles.bar} />
                </div>
            )}
            {load === 'error' && (
                <div key="error" className={styles.section}>
                    <p key="text" className={styles.text} role="alert">
                        Не удалось загрузить настройки доступа
                    </p>
                    <Button
                        key="retry"
                        id={RETRY_ID}
                        variant="secondary"
                        className={styles.start}
                        onClick={() => setAttempt((current) => current + 1)}
                    >
                        Повторить
                    </Button>
                </div>
            )}
            {sharing && (
                <div key="content" className={styles.content}>
                    {failure && (
                        <div key="failure" className={styles.section} role="alert">
                            <p key="text" className={styles.failure}>
                                {failure.text}
                            </p>
                            <Button
                                key="retry"
                                id={FAILURE_ID}
                                variant="secondary"
                                className={styles.start}
                                onClick={() => void apply(failure.change)}
                            >
                                Повторить
                            </Button>
                        </div>
                    )}
                    {readers && (
                        <Input
                            key="invite"
                            id={LOGIN_ID}
                            label="Пригласить по логину"
                            name="login"
                            value={login}
                            placeholder="Логин пользователя"
                            autocomplete="off"
                            reserveMessage={false}
                            error={fieldError}
                            onValueChange={(value) => {
                                loginRef.current = value;
                                setLogin(value);
                                setFieldError(undefined);
                            }}
                            onEnter={invite}
                            aside={
                                <Button
                                    variant={login ? 'primary' : 'secondary'}
                                    className={styles.inviteButton}
                                    disabled={!login || (busy && !(pending && 'invite' in pending))}
                                    loading={pending && 'invite' in pending}
                                    onClick={() => {
                                        // значение из поля: state мог ещё не перерисоваться
                                        const field = document.getElementById(LOGIN_ID);
                                        invite((field as HTMLInputElement | null)?.value ?? login);
                                    }}
                                >
                                    Пригласить
                                </Button>
                            }
                        />
                    )}
                    <div key="access" className={styles.section}>
                        <h3 key="title" className={styles.text}>
                            Есть доступ
                        </h3>
                        {readers ? (
                            <ul key="people" className={styles.people}>
                                <li key="owner" className={styles.person}>
                                    <Avatar key="avatar" login={ownLogin} />
                                    <span key="login" className={styles.login}>
                                        {ownLogin}
                                    </span>
                                    <span key="role" className={styles.text}>
                                        Владелец
                                    </span>
                                </li>
                                {readers.map((reader) => (
                                    <li key={`reader-${reader.login}`} className={styles.person}>
                                        <Avatar key="avatar" login={reader.login} />
                                        <span key="login" className={styles.login}>
                                            {reader.login}
                                        </span>
                                        <RoleMenu
                                            key="role"
                                            login={reader.login}
                                            role={reader.role}
                                            disabled={busy}
                                            onChange={(role) =>
                                                void apply({ login: reader.login, role })
                                            }
                                        />
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <div key="unavailable" className={styles.section}>
                                <p key="text" className={styles.text} role="alert">
                                    Не удалось загрузить список читателей
                                </p>
                                <Button
                                    key="retry"
                                    id={RETRY_ID}
                                    variant="secondary"
                                    className={styles.start}
                                    disabled={busy}
                                    onClick={() => setAttempt((current) => current + 1)}
                                >
                                    Повторить
                                </Button>
                            </div>
                        )}
                    </div>
                    <div key="link" className={styles.link}>
                        <h3 key="title" className={styles.subtitle}>
                            Публичная ссылка
                        </h3>
                        <p key="hint" className={styles.text}>
                            {linkUrl
                                ? 'Любой, у кого есть ссылка, после входа откроет блокнот только для чтения. В «Есть доступ» он не попадает.'
                                : 'Создайте ссылку: любой, кто откроет её после входа, увидит блокнот только для чтения.'}
                        </p>
                        {linkUrl ? (
                            <div key="row" className={styles.linkRow}>
                                <span key="url" className={styles.url}>
                                    {linkUrl.replace(/^https?:\/\//, '')}
                                </span>
                                <Button key="copy" icon="copy" onClick={() => void copy(linkUrl)}>
                                    Копировать
                                </Button>
                            </div>
                        ) : (
                            <Button
                                key="create"
                                variant="secondary"
                                icon="link"
                                className={styles.start}
                                disabled={busy && !(pending && 'link' in pending)}
                                loading={pending && 'link' in pending}
                                onClick={() => void apply({ link: true })}
                            >
                                Создать ссылку
                            </Button>
                        )}
                        {linkUrl && (
                            <Button
                                key="remove"
                                variant="secondary"
                                className={styles.start}
                                disabled={busy && !(pending && 'link' in pending)}
                                loading={pending && 'link' in pending}
                                onClick={() => void apply({ link: false })}
                            >
                                Удалить ссылку
                            </Button>
                        )}
                    </div>
                </div>
            )}
        </Modal>
    );
}
