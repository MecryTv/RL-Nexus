import type { JSX } from "react";
import { Icon } from "../../components/Icon";
import { Panel } from "../../components/Panel";
import { useToast } from "../../components/Toast";
import { useMe } from "../me";
import { OwnPlaceholders } from "./OwnPlaceholders";
import { filterGroups, type IPlaceholders } from "./own";
import { NeedsChip } from "./PlaceholderPicker";
import styles from "./PlaceholdersTab.module.scss";

/** Alle Platzhalter mit Beispiel zum Kopieren, daneben die eigenen. */
export function PlaceholdersTab({
    placeholders,
    counter,
    query,
    onQuery,
}: {
    readonly placeholders: IPlaceholders;
    /** Wie der Befehl für Zähler heißt, undefined ohne. */
    readonly counter: string | undefined;
    readonly query: string;
    readonly onQuery: (text: string) => void;
}): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const groups = filterGroups(placeholders.groups, query);

    const copy = (token: string): void => {
        navigator.clipboard.writeText(token).then(
            () => toast(`${token} kopiert`),
            () => toast("Kopieren hat nicht geklappt. Erlaube der Seite die Zwischenablage.", "error"),
        );
    };

    return (
        <div className={styles.layout}>
            <OwnPlaceholders placeholders={placeholders} counter={counter} />
            <Panel className={styles.panel}>
                <input
                    type="search"
                    className={styles.search}
                    value={query}
                    placeholder="Platzhalter suchen"
                    aria-label="Platzhalter suchen"
                    autoComplete="off"
                    onChange={(event) => onQuery(event.target.value)}
                />
                {groups.map((group) => (
                    <section key={group.name} className={styles.group}>
                        <h3>{group.name}</h3>
                        {group.hint && <p>{group.hint}</p>}
                        <ul>
                            {group.items.map((item) => (
                                <li key={item.key}>
                                    <code>{`{${item.key}}`}</code>
                                    <span className={styles.label}>
                                        {item.label} <NeedsChip needs={item.needs} epic={me?.epic !== null} />
                                    </span>
                                    <span className={styles.sample}>{item.sample}</span>
                                    <button type="button" aria-label={`{${item.key}} kopieren`} onClick={() => copy(`{${item.key}}`)}>
                                        <Icon name="copy" size={18} />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </section>
                ))}
                {groups.length === 0 && <p className={styles.none}>Kein Platzhalter gefunden.</p>}
            </Panel>
        </div>
    );
}
