import type { JSX } from "react";
import type { ITeamChannelsSaved, ITeamChannelsView } from "../../shared/teamChannels";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Chips, Dot, Pick } from "./parts";
import { assignments, draftOf, find, isEmpty, missingCount, rowsOf, type IDraft, type IEntry } from "./states";
import styles from "./teamChannels.module.scss";

export type Result = { readonly ok: true; readonly saved: ITeamChannelsSaved; readonly text: string } | { readonly ok: false; readonly message: string };

export function TeamCard({ entry, view, owners, open, creating, busy, result, onToggle, onCreate, onDraft, onSave, onDiscard, onRemove, onRecheck }: {
    readonly entry: IEntry;
    readonly view: ITeamChannelsView;
    /** Tryout-Kanal-ID → Name des anderen Teams, dem er schon gehört. */
    readonly owners: ReadonlyMap<string, string>;
    readonly open: boolean;
    readonly creating: boolean;
    readonly busy: boolean;
    readonly result: Result | undefined;
    readonly onToggle: () => void;
    readonly onCreate: () => void;
    readonly onDraft: (draft: IDraft) => void;
    readonly onSave: () => void;
    readonly onDiscard: () => void;
    readonly onRemove: () => void;
    readonly onRecheck: () => void;
}): JSX.Element {
    const { team, draft, state, dirty } = entry;
    const channels = view.channels;
    const rows = rowsOf(draft, channels);
    const total = draft.textIds.length + draft.voiceIds.length;
    const gone = missingCount(draft, channels);
    const categories = channels.filter((channel) => channel.type === "category");
    const texts = channels.filter((channel) => channel.type === "text");
    const category = find(channels, draft.categoryId);
    const tryout = find(channels, draft.tryoutChannelId);
    const changedTryout = draft.tryoutChannelId !== "" && draft.tryoutChannelId !== (team.tryoutChannelId ?? "");
    const owner = changedTryout ? owners.get(draft.tryoutChannelId) : undefined;
    // Ein frisch gewählter Kanal ist noch nicht eingerichtet: Der Bot setzt die Rechte erst beim Speichern.
    const tryoutRow = changedTryout && rows.tryout === "ok" ? "rights" : rows.tryout;
    const bare = state === "none" && !dirty && !creating;
    const summary =
        state === "ok" ? `Alles ok · ${assignments(draft)} Zuordnungen` : state === "missing" ? (gone === 1 ? "1 Kanal fehlt" : `${gone} Kanäle fehlen`) : state === "rights" ? "Bot-Rechte fehlen" : "Nicht zugeordnet";

    return (
        <section className={`${styles.card} ${styles[`s_${state}`]} ${dirty ? styles.dirty : ""} ${open ? "" : styles.fold}`} aria-label={team.name}>
            <div className={styles.head}>
                <div>
                    <h3>{team.name}</h3>
                    <div className={styles.faint}>
                        {team.members === 1 ? "1 Mitglied" : `${team.members} Mitglieder`}
                        {dirty && (
                            <>
                                {" · "}
                                <span className={styles.unsaved}>ungespeichert</span>
                            </>
                        )}
                    </div>
                </div>
                <button type="button" className={`${styles.state} ${styles[`t_${state}`]}`} aria-expanded={bare ? undefined : open} onClick={onToggle} disabled={bare}>
                    <i />
                    {summary}
                    {!bare && <Icon name={open ? "chevron-up" : "chevron-down"} size={14} aria-hidden="true" />}
                </button>
            </div>

            {bare && (
                <div className={styles.emptyCard}>
                    <p>Noch nichts zugeordnet.</p>
                    <Button variant="primary" size="sm" onClick={onCreate}>
                        Zuordnung anlegen
                    </Button>
                </div>
            )}

            {open && !bare && (
                <>
                    <div className={styles.row}>
                        <label htmlFor={`cat-${team.id}`}>Kategorie</label>
                        <Pick id={`cat-${team.id}`} value={draft.categoryId} list={categories} channels={channels} none="Keine" state={rows.category} onChange={(categoryId) => onDraft({ ...draft, categoryId })} />
                        <Dot state={rows.category} />
                    </div>
                    <div className={styles.row}>
                        <label htmlFor={`txt-${team.id}`}>Text</label>
                        <div>
                            <Chips id={`txt-${team.id}`} title="Text-Kanal" type="text" channels={channels} picked={draft.textIds} max={view.max - draft.voiceIds.length} onChange={(textIds) => onDraft({ ...draft, textIds })} />
                            {rows.text === "missing" && <p className={styles.hint}>Auf Discord gelöscht. Entfernen oder neu wählen.</p>}
                        </div>
                        <Dot state={rows.text} />
                    </div>
                    <div className={styles.row}>
                        <label htmlFor={`voc-${team.id}`}>Voice</label>
                        <div>
                            <Chips id={`voc-${team.id}`} title="Sprachkanal" type="voice" channels={channels} picked={draft.voiceIds} max={view.max - draft.textIds.length} onChange={(voiceIds) => onDraft({ ...draft, voiceIds })} />
                            {rows.voice === "missing" && <p className={styles.hint}>Auf Discord gelöscht. Entfernen oder neu wählen.</p>}
                        </div>
                        <Dot state={rows.voice} />
                    </div>
                    <div className={styles.row}>
                        <label htmlFor={`try-${team.id}`}>Tryout</label>
                        <Pick id={`try-${team.id}`} value={draft.tryoutChannelId} list={texts} channels={channels} none="Keiner (Bot legt bei Bedarf einen an)" state={tryoutRow} onChange={(tryoutChannelId) => onDraft({ ...draft, tryoutChannelId })} />
                        <Dot state={tryoutRow} label={tryoutRow !== rows.tryout ? "Rechte werden beim Speichern gesetzt" : undefined} />
                    </div>
                    <p className={styles.count}>
                        {total} von {view.max} Kanälen
                    </p>

                    {category && category.botMissing.length > 0 && (
                        <div className={`${styles.note} ${styles.noteErr}`}>
                            <div>
                                <b>Kategorie „{category.name}“</b>
                                Dem Bot fehlt dort „{category.botMissing.join("“, „")}“. Rechte vergeben, dann neu prüfen.
                            </div>
                        </div>
                    )}
                    {tryout && tryout.botMissing.length > 0 && !changedTryout && (
                        <div className={`${styles.note} ${styles.noteErr}`}>
                            <div>
                                <b>Tryout-Kanal „{tryout.name}“</b>
                                Dem Bot fehlt dort: {tryout.botMissing.join(", ")}. Rechte vergeben, dann neu prüfen.
                            </div>
                        </div>
                    )}
                    {changedTryout && !owner && (
                        <div className={`${styles.note} ${styles.noteWarn}`}>
                            <div>
                                <b>Fremder Tryout-Kanal{tryout ? ` „${tryout.name}“` : ""}</b>
                                Der Bot setzt dort die Rechte neu und postet die Info-Nachricht.
                                {team.tryoutChannelId ? " Laufende Tryouts bleiben im alten Kanal, neue starten im neuen." : ""}
                            </div>
                        </div>
                    )}
                    {owner && (
                        <div className={`${styles.note} ${styles.noteErr}`}>
                            <div>
                                <b>Der Kanal gehört schon zu {owner}</b>
                                Ein Tryout-Kanal kann nur einem Team zugeordnet sein. Speichern wird abgelehnt.
                            </div>
                        </div>
                    )}

                    {result && (
                        <div className={`${styles.note} ${result.ok ? styles.noteOk : styles.noteErr}`} role={result.ok ? "status" : "alert"}>
                            {result.ok ? (
                                <div>
                                    <b>Gespeichert</b>
                                    {result.text}
                                    {result.saved.infoPosted === true && " Info-Nachricht ist aktuell."}
                                    {result.saved.notes.map((note) => (
                                        <span key={note} className={styles.line}>
                                            {note}
                                        </span>
                                    ))}
                                </div>
                            ) : (
                                <div>
                                    <b>Speichern fehlgeschlagen: {team.name}</b>
                                    {result.message}
                                    <button type="button" className={styles.link} onClick={onSave}>
                                        Erneut versuchen
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    <div className={styles.foot}>
                        <Button variant="danger" size="sm" disabled={busy || isEmpty(draftOf(team))} onClick={onRemove}>
                            Zuordnung entfernen
                        </Button>
                        <span className={styles.actions}>
                            {state === "rights" && !dirty && (
                                <Button size="sm" onClick={onRecheck}>
                                    Neu prüfen
                                </Button>
                            )}
                            {dirty && (
                                <Button size="sm" disabled={busy} onClick={onDiscard}>
                                    Verwerfen
                                </Button>
                            )}
                            <Button variant="primary" size="sm" icon="check" busy={busy} disabled={!dirty} onClick={onSave}>
                                Speichern
                            </Button>
                        </span>
                    </div>
                </>
            )}
        </section>
    );
}
