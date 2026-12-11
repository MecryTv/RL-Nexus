import { useState } from "react";
import type { ISetup } from "../../shared/api";
import { ApiError, api } from "../api/client";
import { useToast } from "../components/Toast";
import { useMe } from "./me";

/** Was gerade mit dem Bot im Chat ist. */
export function botText({ botSignedIn, botOn, botMod }: ISetup): string {
    if (!botOn) return "Noch nicht eingeschaltet";
    if (!botSignedIn) return "Eingeschaltet, aber der Bot ist gerade nicht erreichbar";
    if (botMod === null) return "Aktiv";

    return botMod ? "Aktiv als Moderator" : "Aktiv, aber kein Moderator";
}

/** Den Bot im Chat ein- und ausschalten. */
export function useBot(): { readonly busy: boolean; readonly change: (on: boolean) => void } {
    const { reload } = useMe();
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

    return { busy, change };
}
