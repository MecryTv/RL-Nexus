import { useState, type JSX } from "react";
import { ApiError, api } from "../api/client";
import { Switch } from "../components/Switch";
import { useToast } from "../components/Toast";
import { useMe } from "./me";
import styles from "./BotSwitch.module.scss";

/** Was gerade mit dem Bot im Chat ist. */
// oxlint-disable-next-line react/only-export-components
export function botText(setup: { readonly botSignedIn: boolean; readonly botOn: boolean; readonly botMod: boolean | null }): string {
    if (!setup.botSignedIn) return "Der Bot ist gerade nicht angemeldet";
    if (!setup.botOn) return "Noch nicht eingeschaltet";
    if (setup.botMod === null) return "Aktiv";

    return setup.botMod ? "Aktiv als Moderator" : "Aktiv, aber kein Moderator";
}

/** Den Bot im Chat ein- und ausschalten. Unten in der Seitenleiste und in den Einstellungen. */
export function BotSwitch({ slim = false, bare = false }: { readonly slim?: boolean; readonly bare?: boolean }): JSX.Element {
    const { me, reload } = useMe();
    const toast = useToast();
    const [busy, setBusy] = useState(false);

    const change = (chatOn: boolean): void => {
        setBusy(true);
        api("/api/me", { method: "PATCH", body: { chatOn } })
            .then(() => {
                toast(chatOn ? "Bot ist an" : "Bot ist aus");
                reload();
            })
            .catch((error: unknown) => toast(error instanceof ApiError ? error.message : "Das hat nicht geklappt.", "error"))
            .finally(() => setBusy(false));
    };

    const control = <Switch bare label="Bot im Chat" checked={me?.setup.botOn ?? false} disabled={me === null || busy} onChange={change} />;

    if (bare) return control;

    return (
        <div className={slim ? `${styles.box} ${styles.slim}` : styles.box}>
            <div className={styles.row}>
                <span>Bot im Chat</span>
                {control}
            </div>
            <small>{me ? botText(me.setup) : "…"}</small>
        </div>
    );
}
