import type { JSX } from "react";
import type { ITeamChannelChoice } from "../../shared/teamChannels";
import { find, nameOf, type RowState } from "./states";
import styles from "./teamChannels.module.scss";

const DOT_TEXT: Record<RowState | "open", string> = { ok: "ok", missing: "Kanal fehlt", rights: "Rechte fehlen", none: "nichts zugeordnet", open: "offen" };

/** Zustandspunkt; der Text steht auch für Screenreader dran, die Farbe allein sagt nichts. */
export function Dot({ state, label }: { readonly state: RowState | "open"; readonly label?: string }): JSX.Element {
    const text = label ?? DOT_TEXT[state];

    return <span className={`${styles.dot} ${styles[state]}`} role="img" aria-label={text} title={text} />;
}

export function Pick({ id, value, list, channels, none, state, onChange }: {
    readonly id: string;
    readonly value: string;
    readonly list: readonly ITeamChannelChoice[];
    readonly channels: readonly ITeamChannelChoice[];
    readonly none: string;
    readonly state: RowState;
    readonly onChange: (id: string) => void;
}): JSX.Element {
    const gone = value !== "" && !find(channels, value);

    return (
        <select id={id} className={`${styles.select} ${state === "missing" ? styles.bad : state === "rights" ? styles.warn : ""}`} value={value} onChange={(event) => onChange(event.target.value)}>
            <option value="">{none}</option>
            {gone && <option value={value}>fehlt ({value})</option>}
            {list.map((channel) => (
                <option key={channel.id} value={channel.id}>
                    {channel.name}
                </option>
            ))}
        </select>
    );
}

export function Chips({ id, title, type, channels, picked, max, onChange }: {
    readonly id: string;
    readonly title: string;
    readonly type: "text" | "voice";
    readonly channels: readonly ITeamChannelChoice[];
    readonly picked: readonly string[];
    /** Höchstens so viele Kanäle dieser Art (je Liste, nicht zusammen). */
    readonly max: number;
    readonly onChange: (ids: string[]) => void;
}): JSX.Element {
    const free = channels.filter((channel) => channel.type === type && !picked.includes(channel.id));
    const prefix = type === "text" ? "#" : "🔊";

    return (
        <div className={styles.chips}>
            {picked.map((channelId) => {
                const gone = !find(channels, channelId);

                return (
                    <span key={channelId} className={`${styles.tag} ${gone ? styles.tagBad : ""}`}>
                        {prefix} {nameOf(channels, channelId)}
                        {gone && " · fehlt"}
                        <button type="button" aria-label={`${title} ${nameOf(channels, channelId)} entfernen`} onClick={() => onChange(picked.filter((entry) => entry !== channelId))}>
                            ×
                        </button>
                    </span>
                );
            })}
            <select id={id} className={styles.add} aria-label={`${title}: hinzufügen`} value="" disabled={picked.length >= max || free.length === 0} onChange={(event) => event.target.value && onChange([...picked, event.target.value])}>
                <option value="">+ hinzufügen</option>
                {free.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                        {channel.name}
                    </option>
                ))}
            </select>
        </div>
    );
}
