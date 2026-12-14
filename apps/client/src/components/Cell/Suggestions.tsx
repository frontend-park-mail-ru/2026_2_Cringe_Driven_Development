import { createPortal, useLayoutEffect, useRef } from '@cdd-team/react';
import styles from './Suggestions.module.css';

/** Зазор между строкой и списком, px */
const GAP = 4;
/** Отступ списка от краёв окна, px */
const EDGE = 8;

/**
 * Где на экране нарисован символ номер `index`. У textarea координаты букв не узнать, поэтому
 * меряется слой подсветки под ней: там тот же текст тем же шрифтом.
 */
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
 * Видно ли начало слова: оно в пределах окна и не спрятано под шапкой или за краем поля при
 * горизонтальной прокрутке. Проверяется, какой элемент лежит в этой точке сверху; сам список
 * пропускается.
 */
function inView(layer: Element, list: Element, rect: DOMRect): boolean {
    const x = rect.left + Math.min(1, rect.width / 2);
    const y = rect.top + rect.height / 2;
    if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
    const top = document.elementsFromPoint(x, y).find((element) => !list.contains(element));
    // слой подсветки мышь не принимает, сверху будет textarea: проверяется их общий родитель
    return top !== undefined && layer.parentElement?.contains(top) === true;
}

/** Свойства {@link Suggestions}. */
interface SuggestionsProps {
    /** Id списка: по нему редактор связан со списком для скринридера */
    id: string;
    /** Id слоя подсветки: в нём ищется место слова на экране */
    layerId: string;
    /** Где в тексте начинается слово: список ставится под ним */
    from: number;
    items: readonly string[];
    /** Номер выбранного варианта */
    active: number;
    /** Нажатие мышью на вариант */
    onPick: (index: number) => void;
    /** Слово ушло из вида при прокрутке или изменении окна: список надо закрыть */
    onLost: () => void;
}

/**
 * Id варианта в списке. Редактор указывает им выбранный вариант (`aria-activedescendant`), и
 * скринридер его читает.
 * @param listId id списка
 * @param index номер варианта
 */
export function suggestionId(listId: string, index: number): string {
    return `${listId}-${index}`;
}

/**
 * Выпадающий список подсказок под словом у курсора. Рисуется прямо в `body` поверх страницы,
 * поэтому края ячейки его не обрезают и страница не сдвигается. Двигается вместе со словом при
 * прокрутке и изменении окна, при нехватке места снизу встаёт над строкой, а когда слово уходит из
 * вида — закрывается. Фокус всё время остаётся в редакторе.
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
    /** Свежий onLost для обработчиков прокрутки: они подписываются один раз */
    const lostRef = useRef(onLost);
    useLayoutEffect(() => {
        lostRef.current = onLost;
    });

    useLayoutEffect(() => {
        let frame = 0;
        /** @param moved true — после прокрутки или изменения окна, false — сразу при открытии */
        const place = (moved: boolean) => {
            const element = list.current;
            const layer = document.getElementById(layerId);
            const rect = layer && charRect(layer, from);
            if (!element || !rect) return;
            if (!inView(layer, element, rect)) {
                element.style.visibility = 'hidden';
                // сразу после открытия поле может ещё не прокрутиться к курсору: проверить в следующем кадре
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
        // при прокрутке кода слой подсветки сдвигает обработчик textarea: мерить в следующем кадре, после него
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

    // прокрутить список так, чтобы выбранный вариант был виден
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
        // не <select>: он забрал бы фокус из редактора, а печатать нужно дальше
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <div ref={list} id={id} className={styles.list} role="listbox" aria-label="Подсказки">
            {items.map((name, index) => (
                // с клавиатуры выбирают из редактора: стрелки, Tab, Enter
                // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
                <div
                    key={name}
                    id={suggestionId(id, index)}
                    className={styles.option}
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                    role="option"
                    // нужен для роли option; фокус сюда не переходит
                    tabIndex={-1}
                    aria-selected={index === active}
                    onMouseDown={(event) => {
                        // фокус остаётся в редакторе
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
