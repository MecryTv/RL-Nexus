import { useState, type JSX } from "react";
import { Chip } from "../../components/Chip";
import { filterGroups, type IPlaceholders } from "./own";
import styles from "./PlaceholderPicker.module.scss";

/** Platzhalter nach Gruppen zum Anklicken. */
export function PlaceholderPicker({ placeholders, onPick }: { readonly placeholders: IPlaceholders; readonly onPick: (token: string) => void }): JSX.Element {
    const [query, setQuery] = useState("");
    const groups = filterGroups(placeholders.groups, query);

    return (
        <div className={styles.picker}>
            <input type="search" value={query} placeholder="Platzhalter einfügen" aria-label="Platzhalter suchen" autoComplete="off" onChange={(event) => setQuery(event.target.value)} />
            <div className={styles.groups}>
                {groups.map((group) => (
                    <section key={group.name}>
                        <h4>{group.name}</h4>
                        <div className={styles.tokens}>
                            {group.items.map((item) => (
                                <button
                                    key={item.key}
                                    type="button"
                                    title={`${item.label}, zum Beispiel ${item.sample}`}
                                    aria-label={`{${item.key}} einfügen, ${item.label}`}
                                    onClick={() => onPick(`{${item.key}}`)}
                                >
                                    {`{${item.key}}`}
                                </button>
                            ))}
                        </div>
                    </section>
                ))}
                {groups.length === 0 && <p>Kein Platzhalter gefunden.</p>}
            </div>
        </div>
    );
}

/** Was fehlt, damit ein Wert kommt. */
export function NeedsChip({ needs, epic = true }: { readonly needs: "mod" | "epic" | null | undefined; readonly epic?: boolean }): JSX.Element | null {
    if (needs === "mod") return <Chip title="Der Bot muss in deinem Kanal Moderator sein">Bot als Mod</Chip>;

    return needs === "epic" && !epic ? (
        <Chip tone="warn" title="Verbinde dein Epic-Konto in den Einstellungen">
            Epic fehlt
        </Chip>
    ) : null;
}
