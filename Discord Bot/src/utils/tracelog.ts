import logger from "./logger";

/**
 * Spuren für übersprungene Fälle (J-0073): eine Logzeile je Schlüssel höchstens alle gapMs, damit eine Welle
 * von Rollenänderungen das Log nicht füllt. Der Speicher bleibt klein (ältere Schlüssel fallen heraus).
 */
export default class TraceLog {
    private readonly seen = new Map<string, number>();

    constructor(private readonly gapMs: number = 10 * 60_000, private readonly maxKeys: number = 500) {}

    /** true, wenn die Zeile geschrieben wurde. */
    Write(level: "debug" | "info" | "warn", key: string, text: string): boolean {
        const now = Date.now();
        const last = this.seen.get(key);

        if (last !== undefined && now - last < this.gapMs) return false;

        if (this.seen.size >= this.maxKeys) for (const [old, at] of this.seen) if (now - at >= this.gapMs || this.seen.size >= this.maxKeys) this.seen.delete(old);

        this.seen.set(key, now);
        logger[level](text);

        return true;
    }
}
