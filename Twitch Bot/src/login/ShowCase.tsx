import { useEffect, useState, type JSX } from "react";
import { EMPTY_STATS, type CardId, type IOverlayState, type IRankView, type ISessionStats } from "../../shared/cards";
import { family, tierName } from "../../shared/ranks";
import { Card } from "../cards/Card";
import { useMedia } from "../components/useMedia";
import { useWidth } from "../components/useWidth";
import styles from "./ShowCase.module.scss";

/** Links auf der Anmeldeseite: das Spiel als stumme Schleife, darüber wechseln Beispielkarten. */

const SWITCH_MS = 4600;

const STATS: ISessionStats = { wins: 7, losses: 4, streak: 3, today: 27, games: [] };

const EXAMPLES: readonly (readonly [card: CardId, tier: number, division: number, mmr: number])[] = [
    ["band", 17, 3, 1315],
    ["ring", 19, 0, 1452],
    ["frame", 15, 1, 1012],
    ["band", 18, 2, 1388],
];

function example([card, tier, division, mmr]: (typeof EXAMPLES)[number]): IOverlayState {
    const view: IRankView = { tier, name: tierName(tier), division, mmr, placement: null, family: family(tier) };

    return { visible: true, card, own: null, shown: "2v2", fixed: false, ranks: { "1v1": null, "2v2": view, "3v3": null }, peaks: { "1v1": null, "2v2": null, "3v3": null }, session: { "1v1": EMPTY_STATS, "2v2": STATS, "3v3": EMPTY_STATS }, fx: { up: false, down: false } };
}

const STATES = EXAMPLES.map(example);

export function ShowCase(): JSX.Element {
    const wide = useMedia("(width >= 981px)");
    const motion = useMedia("(prefers-reduced-motion: no-preference)");
    const [video, setVideo] = useState(true);
    const [poster, setPoster] = useState(true);
    const [active, setActive] = useState(0);
    const [ref, width] = useWidth<HTMLDivElement>();

    useEffect(() => {
        if (!wide || !motion) return;

        const timer = window.setInterval(() => {
            if (document.visibilityState === "visible") setActive((value) => (value + 1) % STATES.length);
        }, SWITCH_MS);

        return () => window.clearInterval(timer);
    }, [wide, motion]);

    const last = (active + STATES.length - 1) % STATES.length;

    return (
        <div ref={ref} className={styles.stage} aria-hidden="true">
            <div className={styles.scene}>
                {/* Das Standbild liegt immer darunter, bis das Video läuft. Fehlen die Dateien, bleibt der Verlauf. */}
                {poster && <img src="/login/poster.webp" alt="" onError={() => setPoster(false)} />}
                {wide && motion && video && <video src="/login/loop.mp4" autoPlay muted loop playsInline preload="auto" onError={() => setVideo(false)} />}
            </div>

            {wide && (
                <>
                    <svg className={styles.edge} viewBox="0 0 110 1000" preserveAspectRatio="none">
                        <path d="M110 0L0 1000" stroke="#ff1e2d" strokeWidth="3" vectorEffect="non-scaling-stroke" />
                    </svg>
                    <div className={styles.chat}>
                        <div>
                            <b className={styles.viewer}>zuschauer_1</b>: !rank
                        </div>
                        <div>
                            <b className={styles.bot}>Ballcam</b>: MecryTv 2v2: Champion II Div IV, 1315 MMR
                        </div>
                    </div>
                    {width > 0 && (
                        <div className={styles.cards} style={{ transform: `scale(${Math.min(0.92, width / 1180)})` }}>
                            {STATES.map((state, index) => (
                                <div key={`${state.card}-${index}`} className={[styles.card, state.card === "band" ? styles.flush : "", index === active ? styles.active : index === last ? styles.left : ""].join(" ")}>
                                    <Card state={state} still={!motion} />
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
