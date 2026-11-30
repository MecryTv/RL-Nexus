import type { JSX } from "react";
import { Icon } from "../components/Icon";
import type { IPlayed, IRankView, ISessionStats } from "../../shared/cards";
import { TIER_DIVISIONS } from "../../shared/ranks";
import { crest } from "./crests";
import { fit, signed } from "./text";
import { useCount } from "./useCount";
import styles from "./cards.module.scss";

/** Teile, aus denen die Karten bestehen. */

export function Crest({ tier }: { readonly tier: number }): JSX.Element {
    return <img className={styles.crest} src={crest(tier)} alt="" />;
}

export function RankName({ view, size, width, font }: { readonly view: IRankView; readonly size: number; readonly width: number; readonly font?: "display" | "label" }): JSX.Element {
    return (
        <div className={font === "label" ? styles.name : styles.rank} style={{ fontSize: fit(view.name, size, width, font) }}>
            {view.name}
        </div>
    );
}

export function Pips({ view }: { readonly view: IRankView }): JSX.Element | null {
    const { division } = view;

    if (division === null) return null;

    return (
        <div className={styles.pips}>
            {TIER_DIVISIONS.map((name, index) => (
                <i key={name} className={index <= division ? styles.on : undefined} />
            ))}
        </div>
    );
}

export function Mmr({ view }: { readonly view: IRankView }): JSX.Element | null {
    const shown = useCount(view.mmr);
    if (shown === null) return null;

    return <div className={`${styles.num} ${styles.mmr}`}>{shown}</div>;
}

export function Today({ stats }: { readonly stats: ISessionStats }): JSX.Element | null {
    if (stats.today === null) return null;

    return <span className={`${styles.num} ${stats.today > 0 ? styles.win : stats.today < 0 ? styles.loss : ""}`}>{signed(stats.today)}</span>;
}

/** Ab zwei in Folge. */
export function Streak({ stats }: { readonly stats: ISessionStats }): JSX.Element | null {
    if (Math.abs(stats.streak) < 2) return null;

    return (
        <span className={`${styles.num} ${stats.streak > 0 ? styles.fire : styles.loss}`}>
            {stats.streak > 0 && <Icon name="flame" size="1em" />}
            {Math.abs(stats.streak)}x
        </span>
    );
}

export function Score({ stats }: { readonly stats: ISessionStats }): JSX.Element {
    return (
        <span className={styles.num}>
            <span className={styles.win}>{stats.wins}</span>
            <span className={styles.dim}> : </span>
            <span className={styles.loss}>{stats.losses}</span>
        </span>
    );
}

/** Die letzten Spiele als Balken, nach oben gewonnen, nach unten verloren. */
export function Games({ games, width, height, count, vertical = false }: { readonly games: readonly IPlayed[]; readonly width: number; readonly height: number; readonly count: number; readonly vertical?: boolean }): JSX.Element {
    const thick = (vertical ? height : width) / count - 4;
    const middle = (vertical ? width : height) / 2;

    return (
        <svg width={width} height={height} style={{ display: "block", margin: "auto", overflow: "visible" }} aria-hidden="true">
            {vertical ? <rect x={middle - 1} width={2} height={height} fill="rgb(255 255 255 / 35%)" /> : <rect y={middle - 1} width={width} height={2} fill="rgb(255 255 255 / 35%)" />}
            {games.slice(-count).map((game, index) => {
                const long = Math.max(3, Math.min(middle - 3, (Math.abs(game.delta) / 11) * middle));
                const won = game.delta > 0;
                const fill = game.outcome === null ? "var(--dm)" : won ? "var(--win)" : "var(--loss)";
                const along = index * (thick + 4);
                const away = middle - 2 - long;

                return vertical ? <rect key={game.at} x={won ? middle + 2 : away} y={along} width={long} height={thick} fill={fill} /> : <rect key={game.at} x={along} y={won ? away : middle + 2} width={thick} height={long} fill={fill} />;
            })}
        </svg>
    );
}
