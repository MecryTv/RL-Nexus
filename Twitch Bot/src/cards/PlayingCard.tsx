import { useEffect, useLayoutEffect, useRef, type JSX } from "react";
import { CARDS, type IOverlayEvent, type IOverlayState } from "../../shared/cards";
import { Card } from "./Card";
import { RankFx } from "./fx/RankFx";
import { playCover, playGame } from "./fx/timeline";
import cards from "./cards.module.scss";
import styles from "./PlayingCard.module.scss";

/** Was auf der Bühne zu sehen ist: die Karte an ihrem Platz und was gerade abläuft. In OBS und in der Vorschau. */
export function PlayingCard({
    state,
    rank,
    game,
    still = false,
    onDone,
}: {
    readonly state: IOverlayState;
    /** Aufstieg oder Abstieg, der gerade läuft. */
    readonly rank: IOverlayEvent | null;
    /** Der letzte Sieg oder die letzte Niederlage. */
    readonly game: IOverlayEvent | null;
    readonly still?: boolean;
    readonly onDone: () => void;
}): JSX.Element {
    const place = useRef<HTMLDivElement>(null);
    const card = useRef<HTMLDivElement>(null);
    const shown = useRef(state.shown);
    const { left, top } = CARDS[state.card];

    useEffect(() => {
        shown.current = state.shown;
    }, [state]);

    // Sieg oder Niederlage nur, wenn die Karte diese Playlist auch zeigt.
    useEffect(() => {
        if (game && game.playlist === shown.current && card.current) playGame(card.current, { mmr: `.${cards.mmr}, .${cards.on} .${cards.num}`, crest: `.${cards.on} .${cards.crest}, .${cards.crest}` }, game.kind === "win");
    }, [game]);

    // Unter der Animation ist die Karte weg. Folgt gleich die nächste, beginnt das von vorn.
    useLayoutEffect(() => {
        if (!rank || !place.current) return;

        const cover = playCover(place.current, still);

        return () => cover.cancel();
    }, [rank, still]);

    return (
        <>
            <div ref={place} className={state.visible ? styles.card : `${styles.card} ${styles.gone}`} style={{ left, top }}>
                <div ref={card}>
                    <Card state={state} still={still} />
                </div>
            </div>
            {rank && (
                <div className={state.visible ? undefined : styles.hidden}>
                    <RankFx key={rank.at} event={rank} still={still} onDone={onDone} />
                </div>
            )}
        </>
    );
}
