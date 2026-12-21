/**
 * J-0067: Abfragen an die Bewerbungs-Routen (Vertrag: interfaces/services/apply/IApplyApi.ts).
 * Anders als api() in Ui.ts schreibt das nichts in eine Hinweiszeile, sondern gibt
 * den Grund zurück - die Bewerbungsseiten zeigen Fehler dort, wo sie passieren
 * (Liste, Rang-Karte, Transcript), und brechen veraltete Abfragen ab.
 */
import { BASE } from "./Base.js";
import { reasonOf } from "./Gallery.js";

export interface IApplyReply<T> {
    ok: boolean;
    status: number;
    data: T | null;
    /** Der Satz für die Anzeige, leer bei Erfolg. */
    error: string;
    /** Die Abfrage wurde abgebrochen (neuere Abfrage, Seite verlassen): nichts anzeigen. */
    aborted: boolean;
}

export function applyUrl(guildId: string, rest = ""): string {
    return `${BASE}/api/guild/${encodeURIComponent(guildId)}/apply${rest}`;
}

async function send<T>(url: string, init: RequestInit, signal?: AbortSignal): Promise<IApplyReply<T>> {
    try {
        const response = await fetch(url, { ...init, signal, headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) } });

        if (!response.ok) {
            const data = (await response.json().catch(() => ({}))) as { error?: string };

            return { ok: false, status: response.status, data: null, error: reasonOf(response.status, data), aborted: false };
        }

        return { ok: true, status: response.status, data: (await response.json()) as T, error: "", aborted: false };
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return { ok: false, status: 0, data: null, error: "", aborted: true };

        return { ok: false, status: 0, data: null, error: "Der Bot antwortet gerade nicht.", aborted: false };
    }
}

export function applyGet<T>(url: string, signal?: AbortSignal): Promise<IApplyReply<T>> {
    return send<T>(url, { method: "GET" }, signal);
}

export function applyPost<T>(url: string, body: Record<string, unknown>): Promise<IApplyReply<T>> {
    return send<T>(url, { method: "POST", body: JSON.stringify(body) });
}
