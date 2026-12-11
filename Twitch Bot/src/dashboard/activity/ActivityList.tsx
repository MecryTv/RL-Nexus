import type { JSX } from "react";
import type { IActivity } from "../../../shared/api";
import { signed } from "../../cards/text";
import { Icon, type IconName } from "../../components/Icon";
import { formatTime } from "../../format";
import styles from "./ActivityList.module.scss";

const ICONS: Readonly<Record<IActivity["kind"], IconName>> = { win: "check", loss: "close", games: "activity", up: "up", down: "down", command: "command", timer: "timer", overlay: "overlay", system: "system" };

/** Eine Zeile je Ereignis. */
export function ActivityList({ entries, empty = "Hier ist noch nichts passiert." }: { readonly entries: readonly IActivity[]; readonly empty?: string }): JSX.Element {
    if (entries.length === 0) return <p className={styles.empty}>{empty}</p>;

    return (
        <ul className={styles.list}>
            {entries.map((entry, index) => (
                <li key={`${entry.at}-${entry.title}-${index}`}>
                    <span className={`${styles.icon} ${styles[entry.kind]}`}>
                        <Icon name={ICONS[entry.kind]} size={18} />
                    </span>
                    <div>
                        <b>{entry.title}</b>
                        {entry.sub && <small>{entry.sub}</small>}
                    </div>
                    <div className={styles.right}>
                        {entry.delta !== null && <b className={entry.delta > 0 ? styles.plus : entry.delta < 0 ? styles.minus : undefined}>{signed(entry.delta)}</b>}
                        <time dateTime={new Date(entry.at).toISOString()}>{formatTime(entry.at)}</time>
                    </div>
                </li>
            ))}
        </ul>
    );
}
