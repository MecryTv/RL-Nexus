import { useCallback, useEffect, useRef, useState } from "react";
import type { IOverlayEvent, IOverlayState } from "../../shared/cards";
import { FxQueue, tooOld } from "../../shared/fx";

/** Die Leitung zum Server und was gerade abgespielt wird. Fehler bleiben unsichtbar: Im Stream steht nie ein Text darüber. */

const RETRY_MS = 5000;
const GONE_MS = 60_000;
/** So lange wartet die Schlange, damit Sieg und Aufstieg desselben Spiels zusammenfinden. */
const GATHER_MS = 150;
/** Danach ist die Karte unter der Animation verschwunden und darf sich ändern. */
const COVERED_MS = 350;

const isRank = (event: IOverlayEvent): boolean => event.kind === "up" || event.kind === "down";

export interface IOverlayView {
    readonly state: IOverlayState | null;
    /** Aufstieg oder Abstieg, der gerade läuft. */
    readonly rank: IOverlayEvent | null;
    /** Der letzte Sieg oder die letzte Niederlage. */
    readonly game: IOverlayEvent | null;
    readonly done: () => void;
}

export function useOverlay(token: string): IOverlayView {
    const [state, setState] = useState<IOverlayState | null>(null);
    const [rank, setRank] = useState<IOverlayEvent | null>(null);
    const [game, setGame] = useState<IOverlayEvent | null>(null);

    const queue = useRef(new FxQueue());
    const playing = useRef(false);
    /** Solange ein Aufstieg ansteht, zeigt die Karte noch den alten Rang. */
    const hold = useRef(false);
    const latest = useRef<IOverlayState | null>(null);

    const run = useCallback((): void => {
        if (playing.current) return;

        let event = queue.current.next();

        while (event && !isRank(event)) {
            setGame(event);
            event = queue.current.next();
        }

        // Nichts mehr da, oder die Karte ist gerade ausgeblendet: Dann gibt es nichts abzuspielen.
        if (!event || !latest.current?.visible) {
            hold.current = false;
            setState(latest.current);

            return;
        }

        playing.current = true;
        setRank(event);
        window.setTimeout(() => {
            hold.current = false;
            setState(latest.current);
        }, COVERED_MS);
    }, []);

    const done = useCallback((): void => {
        playing.current = false;
        setRank(null);
        run();
    }, [run]);

    useEffect(() => {
        const url = `/api/overlay/${token}/events`;
        let source: EventSource;
        let timer = 0;
        let stopped = false;
        /** Wie weit die Uhr des Servers vor dieser geht, je Verbindung neu gemessen. */
        let offset: number | null = null;

        const later = (ms: number): void => {
            if (!stopped) timer = window.setTimeout(connect, ms);
        };

        function connect(): void {
            source = new EventSource(url);

            source.onopen = () => {
                offset = null;
            };

            source.addEventListener("state", (message: MessageEvent<string>) => {
                offset ??= Number(message.lastEventId) - Date.now();
                latest.current = JSON.parse(message.data) as IOverlayState;
                if (!hold.current) setState(latest.current);
            });

            source.addEventListener("event", (message: MessageEvent<string>) => {
                const event = JSON.parse(message.data) as IOverlayEvent;
                if (tooOld(event.at, Date.now(), offset ?? 0)) return;

                if (isRank(event)) hold.current = true;
                queue.current.push(event);
                window.setTimeout(run, GATHER_MS);
            });

            source.onerror = () => {
                // Verbindungsabbruch: Der Browser versucht es selbst, das letzte Bild bleibt stehen.
                if (source.readyState !== EventSource.CLOSED) return;

                // Abgelehnt. Nur wenn es das Overlay nicht mehr gibt, verschwindet die Karte.
                const abort = new AbortController();

                fetch(url, { signal: abort.signal })
                    .then((response) => {
                        abort.abort();
                        if (response.status === 404) setState(null);
                        later(response.status === 404 ? GONE_MS : RETRY_MS);
                    })
                    .catch(() => later(RETRY_MS));
            };
        }

        connect();

        return () => {
            stopped = true;
            window.clearTimeout(timer);
            source.close();
        };
    }, [run, token]);

    return { state, rank, game, done };
}
