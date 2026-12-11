import { useLayoutEffect, useRef, type JSX } from "react";
import type { IOverlayEvent } from "../../../shared/cards";
import { crest } from "../crests";
import { fit } from "../text";
import { FX_MS, hold, playRank } from "./timeline";
import styles from "./RankFx.module.scss";

/** Aufstieg und Abstieg über die ganze Bühne, nach docs/entwurf/auf-und-abstieg.html. */
export function RankFx({ event, still = false, onDone }: { readonly event: IOverlayEvent; readonly still?: boolean; readonly onDone: () => void }): JSX.Element {
    const root = useRef<HTMLDivElement>(null);
    const up = event.kind === "up";
    const before = crest(event.from?.tier ?? 0);

    useLayoutEffect(() => {
        const element = root.current;
        if (!element) return;

        const animations = playRank(
            {
                band: element.querySelector(`.${styles.band}`)!,
                ray: element.querySelector(`.${styles.ray}`)!,
                left: element.querySelector(`.${styles.left}`)!,
                right: element.querySelector(`.${styles.right}`)!,
                next: element.querySelector(`.${styles.next}`)!,
                text: element.querySelector(`.${styles.text}`)!,
            },
            up,
        );
        if (still) animations.forEach(hold);
        const timer = window.setTimeout(onDone, FX_MS);

        return () => {
            window.clearTimeout(timer);
            for (const animation of animations) animation.cancel();
        };
    }, [event, onDone, still, up]);

    return (
        <div ref={root} className={up ? styles.fx : `${styles.fx} ${styles.down}`} data-family={event.to.family}>
            <div className={styles.band} />
            <div className={styles.ray} />
            <img className={`${styles.crest} ${styles.left}`} src={before} alt="" />
            <img className={`${styles.crest} ${styles.right}`} src={before} alt="" />
            <img className={`${styles.crest} ${styles.next}`} src={crest(event.to.tier)} alt="" />
            <div className={styles.text}>
                <em>{up ? "Aufstieg" : "Abstieg"}</em>
                <b style={{ fontSize: fit(event.to.name, 122, 960, "label") }}>{event.to.name}</b>
                <span>{event.to.mmr === null ? event.playlist : `${event.playlist}, ${event.to.mmr} MMR`}</span>
            </div>
        </div>
    );
}
