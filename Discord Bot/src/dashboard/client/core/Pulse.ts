/**
 * Der Puls: die Seite zieht sich selbst nach, wenn sich auf dem Server etwas
 * tut - ein neuer Moderationsfall, ein frischer Temp-Voice-Kanal, jemand in der
 * 6Mans-Warteschlange. Ohne Neuladen, ohne Nachfragen im Sekundentakt.
 *
 * Eine Leitung je Server, geteilt von allen Abschnitten: wer sich anmeldet,
 * bekommt seine Stichworte, alle anderen stören sich nicht daran. Kommt nichts
 * mehr an, baut EventSource die Leitung von selbst wieder auf.
 *
 * Gemeldet wird nur, **dass** sich etwas geändert hat. Was darin steht, holt
 * die Seite danach über ihre eigene Route - so steht die Rechteprüfung an
 * einer Stelle.
 */

import { BASE } from "./Base.js";

type Handler = (kind: string, data: Record<string, unknown>) => void;

interface IStream {
    source: EventSource;
    listeners: Map<string, Set<Handler>>;
    /** Der Neuaufbau nach einer Leitung, die der Browser aufgegeben hat (z. B. nach 429 oder 5xx). */
    retry: number | undefined;
    /** Die Leitung war weg: beim nächsten "ready" wissen die Seiten, dass sie etwas verpasst haben könnten. */
    down: boolean;
    closed: boolean;
    /** J-0069: Die Leitung steht gerade (seit "ready", bis zum nächsten Fehler). */
    up: boolean;
}

/** Wartezeit, bevor eine aufgegebene Leitung neu aufgebaut wird. */
const RETRY_MS = 5000;

/** Das Stichwort, das eine Seite bekommt, wenn die Leitung wieder steht: sie lädt dann sicherheitshalber neu. */
export const RESYNC = "resync";

const KINDS = ["moderation", "voice", "sixmans", "roulette", "matchups", "lft", "clips", "guild", "levels", "staff"] as const;

/** Der persönliche Puls (W-0011): Anfragen vom Staff, ein frisch eingeladener Server. */
const MY_KINDS = ["staff", "guilds"] as const;
const ME = "@me";

const APPLY_KINDS = ["apply"] as const;

const streams = new Map<string, IStream>();

/**
 * Hört auf die genannten Stichworte eines Servers. Zurück kommt das Abmelden -
 * ein Abschnitt, der zugeht, gibt seinen Platz damit wieder frei.
 */
export function onPulse(guildId: string, kinds: readonly string[], handler: Handler): () => void {
    return listen(guildId, `${BASE}/api/guild/${encodeURIComponent(guildId)}/pulse`, KINDS, kinds, handler);
}

/** J-0069: Das Stichwort, wenn die Leitung der Bewerbungen steht ("up") oder wegbricht ("down") - der Verlauf zeigt es als Chip. */
export const LINK_UP = "up";
export const LINK_DOWN = "down";

/**
 * J-0069: Der Puls der Bewerbungen (Posteingang und Detailseite). Eigene Leitung, weil dort auch Prüfer zuhören dürfen,
 * die nicht zum Team gehören. Meldung: kind "apply" mit data.event "new" | "changed" | "decided" | "removed" und der
 * Nummer data.id (0: ein Formular hat sich geändert). Nach einem Abbruch kommt einmal data.event "resync".
 * Der spätere Live-Chat hängt sich mit neuen Werten für data.event an dieselbe Leitung.
 */
export function onApplyPulse(guildId: string, handler: Handler): () => void {
    return listen(`apply:${guildId}`, `${BASE}/api/guild/${encodeURIComponent(guildId)}/apply/live`, APPLY_KINDS, APPLY_KINDS, handler);
}

/** J-0069: Steht die Leitung der Bewerbungen gerade? Wer sich spät anmeldet, hat das "up" verpasst. */
export function applyLinkUp(guildId: string): boolean {
    return streams.get(`apply:${guildId}`)?.up ?? false;
}

/** Dasselbe für den persönlichen Puls: gilt auf jeder Seite, egal welcher Server. */
export function onMyPulse(kinds: readonly string[], handler: Handler): () => void {
    return listen(ME, `${BASE}/api/me/pulse`, MY_KINDS, kinds, handler);
}

function listen(key: string, address: string, known: readonly string[], kinds: readonly string[], handler: Handler): () => void {
    const stream = open(key, address, known);

    for (const kind of kinds) {
        const set = stream.listeners.get(kind) ?? new Set<Handler>();

        set.add(handler);
        stream.listeners.set(kind, set);
    }

    return () => {
        for (const kind of kinds) stream.listeners.get(kind)?.delete(handler);

        // Hört niemand mehr zu, kann die Leitung weg.
        if ([...stream.listeners.values()].every((set) => set.size === 0)) {
            stream.closed = true;
            window.clearTimeout(stream.retry);
            stream.source.close();
            streams.delete(key);
        }
    };
}

function open(key: string, address: string, known: readonly string[]): IStream {
    const found = streams.get(key);

    if (found) return found;

    const stream: IStream = { source: connect(address), listeners: new Map(), retry: undefined, down: false, closed: false, up: false };

    bind(stream, address, known);
    streams.set(key, stream);

    return stream;
}

function connect(address: string): EventSource {
    return new EventSource(address);
}

/** Hängt die Zuhörer an die aktuelle Leitung; bei einer neuen Leitung (nach einem Abbruch) ein weiteres Mal. */
function bind(stream: IStream, address: string, known: readonly string[]): void {
    const source = stream.source;

    for (const kind of known) {
        source.addEventListener(kind, (event) => {
            const set = stream.listeners.get(kind);

            if (!set?.size) return;

            let data: Record<string, unknown> = {};

            try {
                data = JSON.parse((event as MessageEvent<string>).data) as Record<string, unknown>;
            } catch {
                // Eine Meldung ohne brauchbare Daten ist trotzdem eine Meldung.
            }

            for (const handler of set) handler(kind, data);
        });
    }

    // Der Server schickt nach jedem (Neu-)Aufbau "ready". War die Leitung vorher weg, kann etwas verpasst worden sein.
    const say = (event: string): void => {
        // Nur die Leitung der Bewerbungen meldet ihren Zustand - die anderen Seiten laden bei jeder Meldung neu.
        if (known === APPLY_KINDS) for (const kind of known) for (const handler of stream.listeners.get(kind) ?? []) handler(kind, { event });
    };

    source.addEventListener("ready", () => {
        stream.up = true;
        say(LINK_UP);

        if (!stream.down) return;

        stream.down = false;

        for (const kind of known) for (const handler of stream.listeners.get(kind) ?? []) handler(kind, { event: RESYNC });
    });

    source.addEventListener("error", () => {
        stream.down = true;
        stream.up = false;
        say(LINK_DOWN);

        // CONNECTING: der Browser versucht es selbst weiter. CLOSED: er hat aufgegeben (Fehlercode vom Server) - dann bauen wir neu auf.
        if (source.readyState !== EventSource.CLOSED || stream.closed || stream.retry !== undefined) return;

        stream.retry = window.setTimeout(() => {
            stream.retry = undefined;

            if (stream.closed) return;

            stream.source = connect(address);
            bind(stream, address, known);
        }, RETRY_MS);
    });
}

/**
 * Sammelt Meldungen, die dicht hintereinander kommen: zehn Leute in der
 * Warteschlange sollen nicht zehn Abfragen auslösen. Die erste Meldung zieht
 * nach der Wartezeit einmal nach, alles dazwischen fällt weg.
 */
export function debounce(run: () => void, wait = 400): () => void {
    let timer: number | null = null;

    return () => {
        if (timer !== null) window.clearTimeout(timer);

        timer = window.setTimeout(() => {
            timer = null;
            run();
        }, wait);
    };
}
