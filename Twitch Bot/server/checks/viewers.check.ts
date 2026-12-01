import assert from "node:assert/strict";
import { createWatch } from "../commands/viewers.ts";
import type { IChatter } from "../twitch/botapi.ts";
import { MemoryCommands } from "./fakes.ts";
import { check, section } from "./harness.ts";

const T0 = 1_800_000_000_000;
const person = (id: string, login = `z${id}`): IChatter => ({ id, login, name: login.toUpperCase() });

function world() {
    const commands = new MemoryCommands();
    const state = {
        now: T0,
        channels: ["1001"] as readonly string[],
        live: new Set(["1001"]),
        mods: new Set(["1001"]),
        chatters: [person("50"), person("51"), person("777", "ballcam"), person("1001", "mecrytv")] as readonly IChatter[],
        asked: [] as string[],
        fails: "",
        added: [] as [string, readonly string[], number, number][],
        cleaned: [] as number[],
    };
    const watch = createWatch({
        botId: () => "777",
        channels: () => state.channels,
        live: (channel) => state.live.has(channel),
        modIn: (channel) => state.mods.has(channel),
        commands,
        chatters: async (channel) => {
            state.asked.push(channel);
            if (channel === state.fails) throw new Error("Twitch weg");

            return state.chatters;
        },
        store: {
            addMinutes: async (channel, chatters, minutes, now) => void state.added.push([channel, chatters.map((one) => one.id), minutes, now]),
            cleanup: async (before) => void state.cleaned.push(before),
        },
        now: () => state.now,
        log: () => undefined,
    });
    const enable = async (name: string, channel = "1001", enabled = true) => commands.patch(channel, (await commands.list(channel)).find((command) => command.name === name)!.id, { enabled });

    return { state, watch, commands, enable };
}

export async function checkViewers(): Promise<void> {
    section("Zuschauzeit");

    await check("Ab Werk wird nichts gezählt", async () => {
        const w = world();
        await w.watch.round();
        assert.deepEqual([w.state.asked, w.state.added], [[], []]);
    });

    await check("Mit !watchtime oder !top: fünf Minuten für alle im Chat, ohne Bot und Streamer", async () => {
        for (const name of ["watchtime", "top"]) {
            const w = world();
            w.commands.install("1001");
            await w.enable(name);
            await w.watch.round();
            assert.deepEqual(w.state.added, [["1001", ["50", "51"], 5, T0]], name);
        }
    });

    await check("Ein eigener Befehl namens top reicht nicht", async () => {
        const w = world();
        await w.commands.create("1001", { name: "top", aliases: [], template: null, category: null, answer: "x", level: "all", cooldown: 10, cooldownUser: 30, when: "always", enabled: true });
        await w.watch.round();
        assert.deepEqual(w.state.added, []);
    });

    await check("Bekannte Bots zählen nicht", async () => {
        const w = world();
        await w.enable("watchtime");
        w.state.chatters = [person("60", "nightbot"), person("61", "streamelements"), person("50")];
        await w.watch.round();
        assert.deepEqual(w.state.added[0][1], ["50"]);
    });

    await check("Offline, ohne Moderator oder ohne Bot im Kanal: nicht", async () => {
        for (const change of [(w: ReturnType<typeof world>) => w.state.live.clear(), (w: ReturnType<typeof world>) => w.state.mods.clear(), (w: ReturnType<typeof world>) => (w.state.channels = [])]) {
            const w = world();
            await w.enable("watchtime");
            change(w);
            await w.watch.round();
            assert.deepEqual([w.state.asked, w.state.added], [[], []]);
        }
    });

    await check("Niemand da: nichts schreiben", async () => {
        const w = world();
        await w.enable("watchtime");
        w.state.chatters = [person("777", "ballcam")];
        await w.watch.round();
        assert.deepEqual(w.state.added, []);
    });

    await check("Ein Kanal mit Fehler hält die anderen nicht auf", async () => {
        const w = world();
        w.state.channels = ["2002", "1001"];
        w.state.live.add("2002");
        w.state.mods.add("2002");
        w.state.fails = "2002";
        await w.enable("watchtime");
        await w.enable("watchtime", "2002");
        await w.watch.round();
        assert.deepEqual(
            w.state.added.map(([channel]) => channel),
            ["1001"],
        );
    });

    await check("Wer 180 Tage weg war, wird gelöscht", async () => {
        const w = world();
        await w.watch.cleanup();
        assert.deepEqual(w.state.cleaned, [T0 - 180 * 24 * 60 * 60_000]);
    });
}
