import type { JSX } from "react";
import { Switch } from "../components/Switch";
import { botText, useBot } from "./bot";
import { useMe } from "./me";
import styles from "./BotSwitch.module.scss";

/** Unten in der Seitenleiste. */
export function BotSwitch({ slim }: { readonly slim: boolean }): JSX.Element {
    const { me } = useMe();
    const bot = useBot();

    return (
        <div className={slim ? `${styles.box} ${styles.slim}` : styles.box} title={slim && me ? `Bot im Chat: ${botText(me.setup)}` : undefined}>
            <div className={styles.row}>
                <span>Bot im Chat</span>
                <Switch bare label="Bot im Chat" checked={me?.setup.botOn ?? false} disabled={me === null || bot.busy} onChange={bot.change} />
            </div>
            <small>{me ? botText(me.setup) : "…"}</small>
        </div>
    );
}
