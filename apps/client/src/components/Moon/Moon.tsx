import { useMemo, useState } from '@cdd-team/react';
import { clsx } from '@cdd-team/clsx';
import styles from './Moon.module.css';

const SRC = `${import.meta.env.VITE_STATIC_URL}/img/moon-full.png`;

/** Картинка уже в памяти браузера (предзагрузка или прошлый показ) — показать сразу, без проявления. */
const isCached = () => Object.assign(new Image(), { src: SRC }).complete;

/** Свойства {@link Moon}. */
interface MoonProps {
    className?: string;
}

/** Луна 600×600 (Components → Moon). Декоративная, скринридер её не читает. */
export function Moon({ className }: MoonProps) {
    const cached = useMemo(isCached, []);
    const [loaded, setLoaded] = useState(false);
    return (
        <div
            className={clsx(styles.moon, (cached || loaded) && styles.loaded, className)}
            aria-hidden="true"
        >
            {/* Картинка 680×680: диск 600×600 и по 40 px свечения вокруг */}
            <img
                className={styles.image}
                src={SRC}
                alt=""
                width={680}
                height={680}
                onLoad={() => setLoaded(true)}
            />
        </div>
    );
}
