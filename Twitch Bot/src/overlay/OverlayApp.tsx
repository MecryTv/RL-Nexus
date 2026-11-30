import { useEffect, useRef, useState, type JSX } from "react";
import { CARDS } from "../../shared/cards";
import { Card } from "../cards/Card";
import { RankFx } from "../cards/fx/RankFx";
import { playGame } from "../cards/fx/timeline";
import { useOverlay } from "./useOverlay";
import cards from "../cards/cards.module.scss";
import styles from "./OverlayApp.module.scss";

const fitting = (): number => Math.min(window.innerWidth / 1920, window.innerHeight / 1080);

/** Die Bühne in OBS. Durchsichtig, 1920 × 1080, auf die Quelle skaliert. */
export function OverlayApp({ token }: { readonly token: string }): JSX.Element {
    const { state, rank, game, done } = useOverlay(token);
    const [scale, setScale] = useState(fitting);
    const card = useRef<HTMLDivElement>(null);
    const shown = useRef(state?.shown);

    useEffect(() => {
        shown.current = state?.shown;
    }, [state]);

    useEffect(() => {
        const resize = (): void => setScale(fitting());

        window.addEventListener("resize", resize);

        return () => window.removeEventListener("resize", resize);
    }, []);

    // Sieg oder Niederlage nur, wenn die Karte diese Playlist auch zeigt.
    useEffect(() => {
        if (game && game.playlist === shown.current && card.current) playGame(card.current, { mmr: `.${cards.mmr}, .${cards.on} .${cards.num}`, crest: `.${cards.on} .${cards.crest}, .${cards.crest}` }, game.kind === "win");
    }, [game]);

    return (
        <div className={styles.stage} style={{ transform: `scale(${scale})` }}>
            {state && (
                <div className={[styles.card, !state.visible && styles.gone, rank && styles.covered].filter(Boolean).join(" ")} style={{ left: CARDS[state.card].left, top: CARDS[state.card].top }}>
                    <div ref={card}>
                        <Card state={state} />
                    </div>
                </div>
            )}
            {rank && (
                <div className={state?.visible ? undefined : styles.hidden}>
                    <RankFx key={rank.at} event={rank} onDone={done} />
                </div>
            )}
        </div>
    );
}
