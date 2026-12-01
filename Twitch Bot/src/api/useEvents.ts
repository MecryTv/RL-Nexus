import { useEffect } from "react";
import { api } from "./client";
import { useApi, type IApiState } from "./useApi";

/** Was sich auf dem Server geändert hat, siehe server/events.ts. */
export type Topic = "overview" | "activity" | "overlays" | "cards" | "commands" | "timers" | "streams" | "me";

const EVENT = "ballcam:topic";
const RETRY_MS = 5000;

/** Hält die Leitung zum Server offen. Einmal, im Shell. */
export function useEvents(): void {
    useEffect(() => {
        let source: EventSource;
        let timer = 0;
        let broken = false;

        const connect = (): void => {
            source = new EventSource("/api/me/events");
            source.onmessage = (event: MessageEvent<string>) => window.dispatchEvent(new CustomEvent(EVENT, { detail: event.data }));
            source.onerror = () => {
                broken = true;

                // Bei einer Fehlerantwort gibt der Browser auf: Sitzung vorbei oder Server im Neustart.
                // Im ersten Fall meldet die Anfrage das Abmelden, im zweiten geht es gleich weiter.
                if (source.readyState !== EventSource.CLOSED) return;
                api("/api/me").catch(() => undefined);
                timer = window.setTimeout(connect, RETRY_MS);
            };
            source.onopen = () => {
                // In der Lücke kann alles Mögliche passiert sein.
                if (broken) window.dispatchEvent(new CustomEvent(EVENT, { detail: null }));
                broken = false;
            };
        };

        connect();

        return () => {
            window.clearTimeout(timer);
            source.close();
        };
    }, []);
}

/** Wie useApi, lädt aber neu, sobald der Server eins der Themen meldet. */
export function useLive<T>(path: string, ...topics: readonly Topic[]): IApiState<T> {
    const state = useApi<T>(path);
    const { reload } = state;
    const key = topics.join(" ");

    useEffect(() => {
        const changed = (event: Event): void => {
            const topic = (event as CustomEvent<string | null>).detail;

            if (topic === null || key.split(" ").includes(topic)) reload();
        };

        window.addEventListener(EVENT, changed);

        return () => window.removeEventListener(EVENT, changed);
    }, [key, reload]);

    return state;
}
