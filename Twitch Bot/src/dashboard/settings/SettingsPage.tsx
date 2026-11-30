import { useState, type JSX, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError, SIGNED_OUT, api } from "../../api/client";
import { Button, LinkButton } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../components/Field";
import { Icon, type IconName } from "../../components/Icon";
import { Panel } from "../../components/Panel";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format";
import type { EpicHint } from "../../../shared/api";
import { PageHead } from "../PageHead";
import { botText, useBot } from "../bot";
import { useMe } from "../me";
import styles from "./SettingsPage.module.scss";

const EPIC_LINK = "/api/link/epic";

const EPIC_HINTS: Readonly<Record<EpicHint, readonly [title: string, text: string]>> = {
    ok: ["Epic-Konto verbunden", "Ränge und Overlay füllen sich mit dem nächsten Abruf."],
    taken: ["Dieses Epic-Konto ist schon vergeben", "Es gehört zu einem anderen Kanal. Melde dich bei Epic mit deinem eigenen Konto an."],
    cancelled: ["Die Anmeldung bei Epic wurde abgebrochen", "Es hat sich nichts geändert. Versuch es noch einmal."],
    unavailable: ["Epic antwortet gerade nicht", "Es hat sich nichts geändert. Versuch es gleich noch einmal."],
};

const EPIC_KEYS = Object.keys(EPIC_HINTS) as readonly EpicHint[];

function Row({ id, icon, title, text, danger = false, children }: { readonly id: string; readonly icon: IconName; readonly title: string; readonly text: ReactNode; readonly danger?: boolean; readonly children: ReactNode }): JSX.Element {
    return (
        <section id={id}>
            <Panel className={styles.row} accent={danger ? "rgb(255 30 45 / 60%)" : undefined}>
                <span className={danger ? `${styles.icon} ${styles.danger}` : styles.icon}>
                    <Icon name={icon} size={21} />
                </span>
                <div>
                    <h2>{title}</h2>
                    <p>{text}</p>
                </div>
                <div className={styles.action}>{children}</div>
            </Panel>
        </section>
    );
}

/** Konto, Epic, Bot und Löschen. */
export function SettingsPage(): JSX.Element {
    const { me } = useMe();
    const bot = useBot();
    const toast = useToast();
    const [params, setParams] = useSearchParams();
    const [asking, setAsking] = useState<"epic" | "delete" | null>(null);
    const [typed, setTyped] = useState("");
    const [busy, setBusy] = useState(false);

    const hint = EPIC_KEYS.find((value) => value === params.get("epic"));

    const leave = (path: string, method: "POST" | "DELETE"): void => {
        setBusy(true);
        api(path, { method, body: method === "POST" ? {} : undefined })
            .then(() => window.dispatchEvent(new Event(SIGNED_OUT)))
            .catch((error: unknown) => {
                setBusy(false);
                toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error");
            });
    };

    const close = (): void => {
        setAsking(null);
        setTyped("");
    };

    return (
        <>
            <PageHead title="Einstellungen" />
            {hint && (
                <Panel className={styles.hint} accent={hint === "ok" ? "rgb(53 224 127 / 60%)" : "rgb(255 197 61 / 80%)"}>
                    <Icon name={hint === "ok" ? "check" : "warning"} size={22} className={hint === "ok" ? styles.good : styles.warn} />
                    <div role="status">
                        <b>{EPIC_HINTS[hint][0]}</b>
                        <p>{EPIC_HINTS[hint][1]}</p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setParams({}, { replace: true })}>
                        Schließen
                    </Button>
                </Panel>
            )}
            {me && (
                <div className={styles.list}>
                    <Row id="twitch" icon="twitch" title="Twitch" text={me.discordName && me.beta ? `Angemeldet als ${me.name}, Beta-Zugang über Discord als ${me.discordName}` : `Angemeldet als ${me.name}`}>
                        <Button size="sm" busy={busy && asking === null} onClick={() => leave("/api/auth/logout", "POST")}>
                            Abmelden
                        </Button>
                    </Row>
                    <Row id="epic" icon="epic" title="Epic Games" text={me.epic ? `${me.epic.name ?? "Epic-Konto"}, verbunden am ${formatDate(me.epic.linkedAt)}` : "Noch nicht verbunden"}>
                        {me.epic ? (
                            <Button size="sm" onClick={() => setAsking("epic")}>
                                Konto wechseln
                            </Button>
                        ) : (
                            <LinkButton size="sm" variant="primary" href={EPIC_LINK}>
                                Bei Epic anmelden
                            </LinkButton>
                        )}
                    </Row>
                    <Row id="bot" icon="bot" title="Bot im Kanal" text={botText(me.setup)}>
                        <Button size="sm" variant={me.setup.botOn ? "outline" : "primary"} busy={bot.busy} onClick={() => bot.change(!me.setup.botOn)}>
                            {me.setup.botOn ? "Entfernen" : "Einschalten"}
                        </Button>
                    </Row>
                    <Row id="loeschen" icon="trash" title="Alles löschen" text="Konto, Verknüpfung, Overlays, Befehle, Timer und Streams. Lässt sich nicht rückgängig machen." danger>
                        <Button size="sm" variant="danger" onClick={() => setAsking("delete")}>
                            Konto löschen
                        </Button>
                    </Row>
                </div>
            )}

            <ConfirmDialog open={asking === "epic"} title="Epic-Konto wechseln?" confirmLabel="Bei Epic anmelden" onCancel={close} onConfirm={() => window.location.assign(EPIC_LINK)}>
                <p>Ränge und Höchststände von {me?.epic?.name ?? "deinem jetzigen Konto"} werden gelöscht, und ein laufender Stream beginnt mit dem neuen Konto von vorn. Beendete Streams bleiben.</p>
            </ConfirmDialog>

            <ConfirmDialog open={asking === "delete"} title="Wirklich alles löschen?" confirmLabel="Endgültig löschen" tone="danger" busy={busy} confirmDisabled={typed.trim().toLowerCase() !== me?.login} onCancel={close} onConfirm={() => leave("/api/me", "DELETE")}>
                <p>Damit verschwinden dein Konto bei Ballcam, die Verknüpfung mit Epic, alle Overlays, Befehle, Timer und Streams. Deine OBS-Links gehen danach nicht mehr.</p>
                <Field id="loeschen-name" label={`Tippe „${me?.login ?? ""}“ zum Bestätigen`}>
                    <input id="loeschen-name" type="text" value={typed} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} />
                </Field>
            </ConfirmDialog>
        </>
    );
}
