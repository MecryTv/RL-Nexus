import type { JSX } from "react";
import { CARDS, type IOverlayState } from "../../shared/cards";
import { bounds } from "../../shared/studio";
import { useWidth } from "../components/useWidth";
import { Card } from "./Card";
import styles from "./CardThumb.module.scss";

/** Eine Karte klein und ruhig, in einen Kasten eingepasst. */
export function CardThumb({ state, height, dim = false }: { readonly state: IOverlayState; readonly height: number; readonly dim?: boolean }): JSX.Element {
    const [ref, width] = useWidth<HTMLDivElement>();
    // Von einer eigenen Karte nur der Teil, auf dem etwas ist.
    const { x, y, w, h } = state.own ? bounds(state.own) : { x: 0, y: 0, ...CARDS[state.card] };
    const scale = Math.min((width - 24) / w, (height - 24) / h);

    return (
        <div ref={ref} className={dim ? `${styles.thumb} ${styles.dim}` : styles.thumb} style={{ height }} aria-hidden="true">
            {width > 0 && (
                <div className={styles.card} style={{ left: (width - w * scale) / 2, top: (height - h * scale) / 2, transform: `scale(${scale}) translate(${-x}px, ${-y}px)` }}>
                    <Card state={state} still />
                </div>
            )}
        </div>
    );
}
