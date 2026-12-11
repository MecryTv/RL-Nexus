import { useEffect, useState, type JSX } from "react";
import { PlayingCard } from "../cards/PlayingCard";
import { useOverlay } from "./useOverlay";
import styles from "./OverlayApp.module.scss";

const fitting = (): number => Math.min(window.innerWidth / 1920, window.innerHeight / 1080);

/** Die Bühne in OBS. Durchsichtig, 1920 × 1080, auf die Quelle skaliert. */
export function OverlayApp({ token }: { readonly token: string }): JSX.Element {
    const { state, rank, game, done } = useOverlay(token);
    const [scale, setScale] = useState(fitting);

    useEffect(() => {
        const resize = (): void => setScale(fitting());

        window.addEventListener("resize", resize);

        return () => window.removeEventListener("resize", resize);
    }, []);

    return (
        <div className={styles.stage} style={{ transform: `scale(${scale})` }}>
            {state && <PlayingCard state={state} rank={rank} game={game} onDone={done} />}
        </div>
    );
}
