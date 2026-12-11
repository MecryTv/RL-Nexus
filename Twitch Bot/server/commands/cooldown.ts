/** Pausen zwischen zwei Aufrufen und die Sendebremse von Twitch. Beides nur im Speicher. */

const SWEEP = 500;

export class Cooldowns {
    /** Wann eine Pause endet. */
    private readonly until = new Map<string, number>();

    get size(): number {
        return this.until.size;
    }

    /** Pausen in Sekunden. true: jetzt erlaubt, und die Pausen beginnen. Ein abgelehnter Versuch verlängert nichts. */
    take(channel: string, command: number, user: string, now: number, all: number, each: number): boolean {
        const forAll = `${channel} ${command}`;
        const forUser = `${channel} ${command} ${user}`;

        if ((this.until.get(forAll) ?? 0) > now) return false;
        if (each > 0 && (this.until.get(forUser) ?? 0) > now) return false;

        if (this.until.size >= SWEEP) for (const [key, until] of this.until) if (until <= now) this.until.delete(key);

        this.until.set(forAll, now + all * 1000);
        if (each > 0) this.until.set(forUser, now + each * 1000);

        return true;
    }
}

const WINDOW = 30_000;
const NORMAL = 20;
const AS_MOD = 100;
const GAP = 1_000;

/** Grenzen von Twitch: ohne Mod 20 in 30 Sekunden über alle Kanäle und eine je Sekunde und Kanal, als Mod 100. */
export class SendBudget {
    private normal: number[] = [];
    private asMod: number[] = [];
    private readonly last = new Map<string, number>();

    take(channel: string, mod: boolean, now: number): boolean {
        const recent = (times: readonly number[]): number[] => times.filter((at) => now - at < WINDOW);

        if (mod) {
            this.asMod = recent(this.asMod);
            if (this.asMod.length >= AS_MOD) return false;
            this.asMod.push(now);

            return true;
        }

        this.normal = recent(this.normal);
        if (this.normal.length >= NORMAL || now - (this.last.get(channel) ?? -Infinity) < GAP) return false;

        this.normal.push(now);
        this.last.set(channel, now);

        return true;
    }
}
