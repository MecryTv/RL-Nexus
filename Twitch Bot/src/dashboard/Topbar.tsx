import type { JSX } from "react";
import { Icon } from "../components/Icon";
import { useNow } from "../components/useNow";
import { formatAgo } from "../format";
import { useMe } from "./me";
import styles from "./Topbar.module.scss";

/** Oben Suche und wie es gerade um Ränge, OBS, Epic und Twitch steht. */
export function Topbar({ mobile, slim, onMenu, onSlim, onSearch }: { readonly mobile: boolean; readonly slim: boolean; readonly onMenu: () => void; readonly onSlim: () => void; readonly onSearch: () => void }): JSX.Element {
    const { me } = useMe();
    const now = useNow();

    const status: readonly { readonly text: string; readonly state: "good" | "bad" | "off" }[] = me
        ? [
              me.ranksAt === null ? { text: "Keine Ränge", state: "bad" } : { text: `Ränge ${formatAgo(now - me.ranksAt)}`, state: "good" },
              me.setup.obs ? { text: "OBS verbunden", state: "good" } : { text: "OBS nicht verbunden", state: "off" },
              me.epic ? { text: "Epic", state: "good" } : { text: "Epic fehlt", state: "bad" },
              me.twitchOk ? { text: "Twitch", state: "good" } : { text: "Twitch antwortet nicht", state: "bad" },
          ]
        : [];

    return (
        <div className={styles.bar}>
            {mobile ? (
                <button type="button" className={styles.button} aria-label="Menü" onClick={onMenu}>
                    <Icon name="menu" />
                </button>
            ) : (
                <button type="button" className={styles.button} aria-label="Seitenleiste schmal" aria-pressed={slim} onClick={onSlim}>
                    <Icon name="sidebar" />
                </button>
            )}
            <button type="button" className={styles.search} onClick={onSearch}>
                <Icon name="search" size={19} />
                <span>Alles durchsuchen</span>
                <kbd>⇧ rechts</kbd>
            </button>
            <ul className={styles.status} aria-label="Zustand">
                {status.map((one) => (
                    <li key={one.text} className={styles[one.state]}>
                        {one.text}
                    </li>
                ))}
            </ul>
        </div>
    );
}
