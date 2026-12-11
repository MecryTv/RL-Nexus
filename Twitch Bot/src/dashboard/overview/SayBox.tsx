import { useState, type FormEvent, type JSX } from "react";
import { answerError } from "../../../shared/commands";
import { ApiError, api } from "../../api/client";
import { Button } from "../../components/Button";
import { Panel } from "../../components/Panel";
import { useToast } from "../../components/Toast";
import { useMe } from "../me";
import styles from "./SayBox.module.scss";

/** Als Bot in den Chat schreiben. */
export function SayBox({ className, text, onText }: { readonly className: string; readonly text: string; readonly onText: (text: string) => void }): JSX.Element {
    const { me } = useMe();
    const toast = useToast();
    const [busy, setBusy] = useState(false);

    const setup = me?.setup;
    const blocked = !setup ? "" : !setup.botOn ? "Schalte zuerst den Bot ein." : !setup.botSignedIn ? "Der Bot ist gerade nicht erreichbar." : null;

    const send = (event: FormEvent): void => {
        event.preventDefault();
        if (text.trim() === "") return;

        const error = answerError(text);

        if (error) {
            toast(error, "error");

            return;
        }

        setBusy(true);
        api("/api/say", { method: "POST", body: { text } })
            .then(() => {
                onText("");
                toast("Gesendet");
            })
            .catch((reason: unknown) => toast(reason instanceof ApiError ? reason.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    return (
        <Panel as="section" className={className}>
            <h2 className={styles.title}>Als Bot schreiben</h2>
            <form className={styles.form} onSubmit={send}>
                <input
                    id="schreiben"
                    type="text"
                    value={text}
                    maxLength={400}
                    placeholder="Nachricht an deinen Chat"
                    aria-label="Nachricht an deinen Chat"
                    aria-describedby={blocked ? "schreiben-hint" : undefined}
                    autoComplete="off"
                    disabled={blocked !== null}
                    onChange={(event) => onText(event.target.value)}
                />
                <Button type="submit" variant="primary" size="sm" busy={busy} disabled={blocked !== null}>
                    Senden
                </Button>
            </form>
            {blocked && (
                <p id="schreiben-hint" className={styles.hint}>
                    {blocked}
                </p>
            )}
        </Panel>
    );
}
