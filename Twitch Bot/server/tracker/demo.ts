import { randomBytes } from "node:crypto";
import type { ISkill, PlaylistKey } from "../../shared/ranks.ts";
import { query } from "../db.ts";
import { databaseOverlays } from "../overlay/store.ts";
import { RL_GAME_ID, type ITrackerDeps } from "./loop.ts";
import type { ITrackerStore } from "./store.ts";

/**
 * npm run demo: ein erfundener Stream, der sich wiederholt. Ohne Discord,
 * Twitch, Epic und Prime. Läuft durch denselben Takt wie echte Streams, sieht
 * aber nur seinen eigenen Nutzer.
 */

export const DEMO_ID = "0";
export const DEMO_EPIC = "d".repeat(32);
export const DEMO_TICK = 8_000;
/** Zwei Takte offline beenden den Stream. */
export const DEMO_GAP = 15_000;

const skill = (playlist: PlaylistKey, mmr: number, tier: number, division: number, matches: number, streak: number): ISkill => ({ playlist, value: (mmr - 100) / 20, tier, division, matches, placement: 10, streak });

type Table = Readonly<Record<PlaylistKey, ISkill>>;

const START: Table = { "1v1": skill("1v1", 1012, 15, 1, 320, 0), "2v2": skill("2v2", 1315, 17, 3, 900, 1), "3v3": skill("3v3", 1174, 16, 2, 500, 0) };

/** Was sich in einem Takt ändert. Das Spiel „offline“ heißt: nicht live. */
const STEPS: readonly { readonly game: "rl" | "chat" | "offline"; readonly skill?: ISkill }[] = [
    { game: "rl" },
    { game: "rl", skill: skill("2v2", 1324, 17, 3, 901, 2) },
    { game: "rl", skill: skill("2v2", 1316, 17, 3, 902, -1) },
    // Aufstieg
    { game: "rl", skill: skill("2v2", 1325, 18, 0, 903, 1) },
    { game: "rl", skill: skill("2v2", 1333, 18, 0, 904, 2) },
    { game: "chat" },
    { game: "rl", skill: skill("1v1", 1021, 15, 1, 321, 1) },
    // Abstieg
    { game: "rl", skill: skill("2v2", 1324, 17, 3, 905, -1) },
    // Zwei Spiele auf einmal
    { game: "rl", skill: skill("3v3", 1190, 16, 2, 502, 2) },
    { game: "rl", skill: skill("3v3", 1181, 16, 2, 503, -1) },
    { game: "offline" },
    { game: "offline" },
];

export function createDemo(now: () => number): Pick<ITrackerDeps, "prime" | "live"> {
    let tick = -1;
    let startedAt = now();

    return {
        prime: {
            async skills() {
                const table = STEPS.slice(0, (tick % STEPS.length) + 1).reduce<Table>((all, step) => (step.skill ? { ...all, [step.skill.playlist]: step.skill } : all), START);

                return new Map([[DEMO_EPIC, Object.values(table)]]);
            },
        },

        // Einmal je Takt gefragt, das treibt den Ablauf.
        async live() {
            tick += 1;

            const { game } = STEPS[tick % STEPS.length];
            if (tick % STEPS.length === 0) startedAt = now();
            if (game === "offline") return new Map();

            const stream = { login: "ballcam_demo", name: "Demo", streamId: `demo-${startedAt}`, startedAt, gameId: game === "rl" ? RL_GAME_ID : "509658", gameName: game === "rl" ? "Rocket League" : "Just Chatting", title: "Erfundener Stream", viewers: 41 };

            return new Map([[DEMO_ID, stream]]);
        },
    };
}

/** Nur der Demo-Nutzer. Sonst gälten alle echten Streamer als offline, und ihre Sessions endeten. */
export function onlyDemo(store: ITrackerStore): ITrackerStore {
    return Object.assign(Object.create(store) as ITrackerStore, {
        streamers: async () => (await store.streamers()).filter((streamer) => streamer.userId === DEMO_ID),
        sessions: async () => (await store.sessions()).filter((session) => session.userId === DEMO_ID),
        cleanup: async () => undefined,
    });
}

/** Legt den Demo-Nutzer frisch an, mit einem Overlay. */
export async function prepareDemo(now: number): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id = ?", [DEMO_ID]);
    await query("INSERT INTO streamers (user_id, login, name, access_checked_at, epic_account_id, epic_name, epic_linked_at, created_at, last_login_at) VALUES (?, 'ballcam_demo', 'Demo', ?, ?, 'Demo', ?, ?, ?)", [DEMO_ID, now, DEMO_EPIC, now, now, now]);

    const overlay = await databaseOverlays.create(DEMO_ID, "band", randomBytes(32).toString("base64url"), now);
    if (overlay !== "full") await databaseOverlays.update(DEMO_ID, overlay.id, { name: "Im Spiel" }, now);
}

/** Im echten Betrieb belegte er sonst einen Platz, und der Takt fragte Twitch nach ihm. */
export async function removeDemo(): Promise<void> {
    await query("DELETE FROM streamers WHERE user_id = ?", [DEMO_ID]);
}
