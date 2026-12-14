import { createPortal, useLayoutEffect, useRef } from '@cdd-team/react';
import styles from './Suggestions.module.css';

/** Отступ списка от строки и от краёв окна, px */
const GAP = 4;
const EDGE = 8;

/** Прямоугольник символа `index` в слое подсветки: тот же текст и шрифт, что у textarea. */
function charRect(layer: Element, index: number): DOMRect | null {
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    let rest = index;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const length = node.textContent?.length ?? 0;
        if (rest < length) {
            const range = document.createRange();
            range.setStart(node, rest);
            range.setEnd(node, rest + 1);
            return range.getBoundingClientRect();
        }
        rest -= length;
    }
    return null;
}

/**
 * Начало слова видно: сверху в этой точке — редактор ячейки, а не шапка, край окна или код,
 * ушедший за край поля при горизонтальной прокрутке. Слой подсветки событий не ловит, сам список
 * не учитывается.
 */
function inView(layer: Element, list: Element, rect: DOMRect): boolean {
    const x = rect.left + Math.min(1, rect.width / 2);
    const y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
    const top = document.elementsFromPoint(x, y).find((element) => !list.contains(element));
    return top !== undefined && layer.parentElement?.contains(top) === true;
}

/** Свойства {@link Suggestions}. */
interface SuggestionsProps {
    /** Id списка: на него ссылается `aria-controls` редактора */
    id: string;
    /** Id слоя подсветки над редактором: по нему меряется место начала слова */
    layerId: string;
    /** Начало слова в исходнике: список встаёт под ним */
    from: number;
    items: readonly string[];
    active: number;
    onPick: (index: number) => void;
    /** Слово ушло из вида при прокрутке или изменении окна: список закрывается */
    onLost: () => void;
}

/**
 * Id варианта в списке подсказок: на активный ссылается `aria-activedescendant` редактора.
 * @param listId id списка
 * @param index номер варианта
 */
export function suggestionId(listId: string, index: number): string {
    return `${listId}-${index}`;
}

/**
 * Список подсказок у начала слова под курсором. Рисуется порталом в `body` с `position: fixed`:
 * контейнеры ячейки его не обрезают, страница не сдвигается. Следует за словом при прокрутке
 * страницы и кода и при изменении окна; без места снизу встаёт над строкой. Слово ушло под шапку
 * или за край — список закрывается, а не висит отдельно от него. Фокус остаётся в редакторе:
 * нажатие мышью не уводит его, вариант принимается сразу.
 */
export function Suggestions({
    id,
    layerId,
    from,
    items,
    active,
    onPick,
    onLost,
}: SuggestionsProps) {
    const list = useRef<HTMLDivElement>(null);
    const lostRef = useRef(onLost);
    useLayoutEffect(() => {
        lostRef.current = onLost;
    });

    useLayoutEffect(() => {
        let frame = 0;
        /** @param moved вызов после прокрутки или изменения окна, а не при открытии */
        const place = (moved: boolean) => {
            const element = list.current;
            const layer = document.getElementById(layerId);
            const rect = layer && charRect(layer, from);
            if (!element || !rect) return;
            if (!inView(layer, element, rect)) {
                element.style.visibility = 'hidden';
                // при открытии браузер мог ещё не докрутить к курсору: ещё одна проверка в кадре
                if (moved) lostRef.current();
                else later();
                return;
            }
            element.style.visibility = '';
            const { offsetWidth: width, offsetHeight: height } = element;
            const below = rect.bottom + GAP;
            const above = rect.top - GAP - height;
            const fits = below + height <= window.innerHeight - EDGE || above < EDGE;
            const top = Math.max(
                EDGE,
                Math.min(fits ? below : above, window.innerHeight - EDGE - height),
            );
            const left = Math.max(EDGE, Math.min(rect.left, window.innerWidth - EDGE - width));
            element.style.transform = `translate(${left}px, ${top}px)`;
        };
        // сдвиг подсветки за прокруткой кода ставит обработчик самой textarea: мерить после него
        const later = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => place(true));
        };
        place(false);
        window.addEventListener('scroll', later, { capture: true, passive: true });
        window.addEventListener('resize', later);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('scroll', later, { capture: true });
            window.removeEventListener('resize', later);
        };
    }, [layerId, from, items]);

    // выбранный вариант виден: прокручивается только сам список
    useLayoutEffect(() => {
        const element = list.current;
        const option = element?.children[active] as HTMLElement | undefined;
        if (!element || !option) return;
        const bottom = option.offsetTop + option.offsetHeight;
        if (option.offsetTop < element.scrollTop) element.scrollTo({ top: option.offsetTop });
        else if (bottom > element.scrollTop + element.clientHeight)
            element.scrollTo({ top: bottom - element.clientHeight });
    }, [active, items]);

    return createPortal(
        // <select> и <datalist> забрали бы фокус у редактора: список ARIA при фокусе в textarea
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <div ref={list} id={id} className={styles.list} role="listbox" aria-label="Подсказки">
            {items.map((name, index) => (
                // выбор с клавиатуры — из редактора стрелками, Tab и Enter
                // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                    key={name}
                    id={suggestionId(id, index)}
                    className={styles.option}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                    role="option"
                    // фокус не переходит: нажатие мышью отменено, редактор остаётся в фокусе
                    tabIndex={-1}
                    aria-selected={index === active}
                    onMouseDown={(event) => {
                        event.preventDefault();
                        onPick(index);
                    }}
                >
                    {name}
                </div>
            ))}
        </div>,
        document.body,
    );
}
