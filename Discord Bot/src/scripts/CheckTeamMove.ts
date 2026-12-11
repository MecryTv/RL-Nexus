/**
 * Prüft Team Move ohne Discord und ohne Datenbank: Einstellungen, Zielwahl, wer
 * annehmen darf, die Menüs ab 26 Teams und den ganzen Ablauf mit einem
 * nachgebauten Server.
 *
 *   npm run check:teammove
 */
process.env.CLIENT_SECRET ||= "check-secret";
process.env.DEV_CLIENT_SECRET ||= "check-secret";

import { ChannelType, Collection, Guild, PermissionFlagsBits, PermissionsBitField, VoiceState } from "discord.js";
import BotClient from "../client/BotClient";
import { MoveAskMessage, MoveChooseMessage, MoveDoneMessage, MoveId, MoveMenus, MoveRetryMessage, MoveWaitingMessage, Name, ReadMoveId } from "../builder/TeamMoveView";
import { AllowedTimeouts, CappedTimeout, DefaultTeamMove, MOVE_COOLDOWN_MS, TeamMoveOf } from "../constants/TeamMove";
import { DefaultTeamSettings } from "../constants/Teams";
import TeamService, { NormalizeTeamSettings } from "../services/TeamService";
import TeamMoveService from "../services/TeamMoveService";
import { MayDecide, MissingMoveRights, MOVE_RIGHTS, MoveBlocker, TargetVoice } from "../services/teams/TeamMove";
import { CheckMove, MoveVoices } from "../routes/DashboardApiTeams";
import { SetFlags } from "../utils/moduleFlags";
import { ITeam, ITeamMoveSettings } from "../interfaces/services/teams/ITeams";

const GUILD = "90071992547409951";
const WAIT = "90071992547409960";
const ALPHA_1 = "90071992547409961";
const ALPHA_2 = "90071992547409962";
const CATEGORY = "90071992547409963";
const TEXT = "90071992547409964";
const MAX = "1001";
const LEA = "1002";
const TOM = "1003";
const FREMD = "1004";
const STAGE = "90071992547409965";
const ALL_RIGHTS = MOVE_RIGHTS.map((right) => right.flag);

let failures = 0;

function check(name: string, passed: boolean, detail = ""): void {
    if (!passed) failures++;

    console.log(`  ${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : `  → ${detail}`}`);
}

const pause = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

interface IFakeMessage {
    id: string;
    channelId: string;
    text: string;
    deleted: boolean;
    edit(payload: unknown): Promise<void>;
    delete(): Promise<void>;
}

function Json(payload: unknown): string {
    return JSON.stringify((payload as { components: { toJSON(): unknown }[] }).components.map((part) => part.toJSON()));
}

/** Ein Server mit Warte-Voice, zwei Team-Voices in einer Kategorie und einem Textkanal. */
function World() {
    const messages: IFakeMessage[] = [];
    const states = new Collection<string, { channelId: string }>();
    const members = new Collection<string, any>();
    const channels = new Collection<string, any>();
    const moves: string[] = [];
    const world = { messages, states, moves, denied: new Set<string>(), lacking: new Map<string, bigint>(), mute: new Set<string>(), moveError: null as Error | null };

    const channel = (id: string, type: ChannelType, parentId: string | null, rawPosition: number) => {
        const entry = {
            id,
            type,
            parentId,
            rawPosition,
            userLimit: 0,
            get members() {
                return members.filter((member) => states.get(member.id)?.channelId === id);
            },
            name: `voice-${id}`,
            permissionsFor: () => new PermissionsBitField(world.denied.has(id) ? [PermissionFlagsBits.ViewChannel] : ALL_RIGHTS.filter((right) => right !== world.lacking.get(id))),
            isSendable: () => type !== ChannelType.GuildCategory,
            isVoiceBased: () => type === ChannelType.GuildVoice,
            send: async (payload: unknown) => {
                if (world.mute.has(id)) throw new Error("Missing Permissions");

                const message: IFakeMessage = {
                    id: `m${messages.length}`,
                    channelId: id,
                    text: Json(payload),
                    deleted: false,
                    async edit(next) {
                        if (this.deleted) throw new Error("Unknown Message");
                        this.text = Json(next);
                    },
                    async delete() {
                        this.deleted = true;
                    },
                };

                messages.push(message);

                return message;
            },
        };

        channels.set(id, entry);
    };

    channel(WAIT, ChannelType.GuildVoice, null, 0);
    channel(ALPHA_1, ChannelType.GuildVoice, CATEGORY, 1);
    channel(ALPHA_2, ChannelType.GuildVoice, CATEGORY, 2);
    channel(CATEGORY, ChannelType.GuildCategory, null, 0);
    channel(TEXT, ChannelType.GuildText, CATEGORY, 0);

    const guild = { id: GUILD, channels: { cache: channels }, voiceStates: { cache: states }, members: { cache: members, me: { id: "bot" } } } as unknown as Guild;
    const join = (id: string, channelId: string | null, bot = false) => {
        if (!members.has(id)) {
            members.set(id, {
                id,
                displayName: id === LEA ? "Lea" : id,
                user: { bot },
                voice: {
                    get channelId() {
                        return states.get(id)?.channelId ?? null;
                    },
                    setChannel: async (target: string) => {
                        await pause(1);
                        if (world.moveError) throw world.moveError;
                        moves.push(`${id}>${target}`);
                        states.set(id, { channelId: target });
                    },
                },
            });
        }

        if (channelId) states.set(id, { channelId });
        else states.delete(id);
    };

    return { ...world, state: world, guild, channels, members, join };
}

function Team(id: number, name: string, over: Partial<ITeam> = {}): ITeam {
    return {
        id,
        name,
        channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [ALPHA_1, ALPHA_2] },
        players: [{ discordId: LEA, role: "coach" }, { discordId: TOM, role: "player" }, { discordId: null, role: "player" }],
        ...over,
    } as ITeam;
}

/** Der Dienst mit nachgebautem Bot; Klicks laufen wie echte Interaktionen. */
function Setup(move: Partial<ITeamMoveSettings> = {}, resultMs = 20, cooldownMs = 0) {
    const world = World();
    const config = {
        modules: ["teams"],
        move: { ...DefaultTeamMove(), enabled: true, waitChannelId: WAIT, ...move } as ITeamMoveSettings,
        teams: [Team(1, "Team Alpha"), Team(2, "Team Nova", { channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] } })],
    };
    const client = {
        databaseService: { Ready: true },
        settings: { Of: async () => ({ modules: config.modules }) },
        teamService: { Settings: async () => ({ move: config.move }), Teams: async () => config.teams },
    } as unknown as BotClient;
    const service = new TeamMoveService(client, resultMs, cooldownMs);
    const voice = async (id: string, channelId: string | null) => {
        const before = world.states.get(id)?.channelId ?? null;

        world.join(id, channelId);
        await service.Voice({ channelId: before } as VoiceState, { channelId, guild: world.guild, member: world.members.get(id) } as unknown as VoiceState);
    };
    /** Klickt in der Nachricht das Element, dessen Custom-ID mit der Aktion anfängt. */
    const click = async (userId: string, message: IFakeMessage, action: string, value?: number, customId?: string) => {
        const id = customId ?? new RegExp(`"custom_id":"(tmove:${action}:[^"]+)"`).exec(message.text)?.[1];
        const notes: string[] = [];

        if (!id) throw new Error(`Kein ${action} in: ${message.text}`);

        await service.Handle({
            customId: id,
            user: { id: userId },
            guild: world.guild,
            member: world.members.get(userId) ?? { displayName: userId },
            message,
            values: [String(value)],
            isStringSelectMenu: () => value !== undefined,
            reply: async (payload: unknown) => void notes.push(Json(payload)),
            followUp: async (payload: unknown) => void notes.push(Json(payload)),
            deferUpdate: async () => undefined,
        } as never);

        return notes.join();
    };
    const open = () => world.messages.filter((message) => !message.deleted);

    // Lea sitzt im zweiten Team-Voice.
    world.join(LEA, ALPHA_2);

    return { world, config, service, voice, click, open };
}

function checkSettings(): void {
    console.log("\n  — Einstellungen —");

    const base = DefaultTeamMove();

    check("Vorgabe: aus, mit Annahme, 2 Minuten", JSON.stringify(base) === JSON.stringify({ enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120 }));
    check("Alte Daten ohne move bekommen die Vorgabe", JSON.stringify(NormalizeTeamSettings({ channelId: null }).move) === JSON.stringify(base));
    check("Ohne Zeile ebenso", JSON.stringify(NormalizeTeamSettings(null).move) === JSON.stringify(base));

    const stored = { enabled: true, waitChannelId: WAIT, mode: "auto", timeoutSeconds: 600 };

    check("Gespeichertes bleibt", JSON.stringify(NormalizeTeamSettings({ move: stored }).move) === JSON.stringify(stored));

    const broken = NormalizeTeamSettings({ move: { enabled: "ja", waitChannelId: "abc", mode: "x", timeoutSeconds: 90 } }).move;

    check("Unsinn wird zur Vorgabe", JSON.stringify(broken) === JSON.stringify(base), JSON.stringify(broken));
    check("Über der Grenze gilt die längste erlaubte Zeit darunter", TeamMoveOf({ timeoutSeconds: 600 }, base, 400).timeoutSeconds === 300);

    const service = new TeamService({} as BotClient);
    const world = World();
    const { guild } = world;

    world.channels.set(STAGE, { id: STAGE, type: ChannelType.GuildStageVoice });

    const clean = (move: unknown, previous = DefaultTeamSettings()) => service.CleanSettings(guild, { move }, previous).move;

    check("Speichern übernimmt einen Sprachkanal", clean({ ...stored }).waitChannelId === WAIT);
    check("Ein Textkanal taugt nicht als Warte-Voice", clean({ waitChannelId: TEXT }).waitChannelId === null);
    check("Eine Bühne taugt auch nicht", clean({ waitChannelId: STAGE }, DefaultTeamSettings()).waitChannelId === null);
    check("Ohne move bleibt alles beim alten", clean(undefined, { ...DefaultTeamSettings(), move: { ...base, enabled: true } }).enabled);

    // Wie beim Speichern im Dashboard: prüfen, säubern, als JSON ablegen, wieder lesen.
    CheckMove(guild, stored, undefined, 600);

    const saved = service.CleanSettings(guild, { move: stored }, DefaultTeamSettings());
    const loaded = NormalizeTeamSettings(JSON.parse(JSON.stringify(saved))).move;

    check("Speichern und Laden über das Dashboard behält move", JSON.stringify(loaded) === JSON.stringify(stored), JSON.stringify(loaded));
}

function checkLimit(): void {
    console.log("\n  — Grenze für die Ablaufzeit —");

    check("Angeboten wird nur bis zur Grenze", AllowedTimeouts(600).join() === "60,120,300,600" && AllowedTimeouts(400).join() === "60,120,300" && AllowedTimeouts(60).join() === "60");
    check("Darüber gilt die längste erlaubte Zeit", CappedTimeout(600, 120) === 120 && CappedTimeout(60, 120) === 60);

    const service = new TeamService({} as BotClient);
    const { guild } = World();
    const previous = { ...DefaultTeamSettings(), move: { ...DefaultTeamMove(), timeoutSeconds: 600 } };
    const saved = (timeoutSeconds: number) => service.CleanSettings(guild, { move: { ...previous.move, timeoutSeconds } }, previous).move.timeoutSeconds;

    SetFlags([{ module: "teams", status: "on", notice: null, values: { maxMoveTimeoutSeconds: 120 } }], [], []);
    check("Neu gewählt über der Grenze: gekürzt", saved(300) === 120);
    check("Unverändert gespeichert: bleibt stehen", saved(600) === 600);
    SetFlags([], [], []);
}

function checkTarget(): void {
    console.log("\n  — Zielwahl —");

    const world = World();
    const list = Team(1, "A");
    const category = Team(2, "B", { channels: { kind: "category", categoryId: CATEGORY, textIds: [], voiceIds: [] } });
    const target = (team: ITeam) => TargetVoice(world.guild, team, WAIT)?.id ?? null;

    check("Alle leer: kein Ziel", target(list) === null && target(category) === null);

    world.join("bot1", ALPHA_1, true);
    check("Bots zählen nicht", target(list) === null);

    world.join(LEA, ALPHA_1);
    world.join(TOM, ALPHA_2);
    world.join(FREMD, ALPHA_2);
    check("Der Voice mit den meisten Spielern", target(list) === ALPHA_2);
    check("Bei einer Kategorie ihre Sprachkanäle", target(category) === ALPHA_2);
    check("Der Warte-Voice ist nie das Ziel", TargetVoice(world.guild, list, ALPHA_2)?.id === ALPHA_1);
    check("Kategorie ohne ID: kein Ziel", target(Team(3, "C", { channels: { kind: "category", categoryId: null, textIds: [], voiceIds: [ALPHA_2] } })) === null);

    const full = world.channels.get(ALPHA_2);

    full.userLimit = 2;
    check("Voll", MoveBlocker(world.guild, full) === "full");
    world.state.denied.add(ALPHA_2);
    check("Ohne Rechte", MoveBlocker(world.guild, full) === "rights");
    world.state.denied.clear();
    full.userLimit = 0;
    check("Mit allen Rechten geht es", MoveBlocker(world.guild, full) === null);
    check("Die Liste: ansehen, verbinden, verschieben, schreiben", MOVE_RIGHTS.map((right) => right.name).join() === "Kanal ansehen,Verbinden,Mitglieder verschieben,Nachrichten senden");

    for (const { flag, name, chat } of MOVE_RIGHTS) {
        world.state.lacking.set(ALPHA_2, flag);

        const voices = MoveVoices(world.guild, [list]);
        const hint = voices.missing[ALPHA_2]?.join();

        check(`Ohne „${name}“: das Dashboard nennt es`, MissingMoveRights(world.guild.members.me, full).map((right) => right.name).join() === name && hint === name, hint);
        check(
            chat ? `Ohne „${name}“: verschieben geht trotzdem` : `Ohne „${name}“: kein Verschieben`,
            MoveBlocker(world.guild, full) === (chat ? null : "rights") && voices.blocked.includes(ALPHA_2) === !chat
        );
    }
}

function checkRightsAndMenus(): void {
    console.log("\n  — Wer annehmen darf, Menüs —");

    const team = Team(1, "A");

    check("Jede Aufgabe im Kader darf", MayDecide(team, LEA) && MayDecide(team, TOM));
    check("Wer nicht im Kader steht, nicht", !MayDecide(team, FREMD));

    const teams = (count: number) => Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `Team ${index + 1}` }));

    check("25 Teams: ein Menü", MoveMenus(teams(25)).length === 1 && MoveMenus(teams(25))[0]!.placeholder === "Team wählen");

    const split = MoveMenus(teams(41));

    check("41 Teams: „Teams 1 – 25“ und „Teams 26 – 41“", split.map((menu) => menu.placeholder).join("|") === "Teams 1 – 25|Teams 26 – 41");
    check("Kein Team geht verloren", split.flatMap((menu) => menu.teams).length === 41);

    const most = Json(MoveChooseMessage({ userId: MAX, token: "t" }, teams(200)));

    check("200 Teams passen in eine Nachricht", (most.match(/"custom_id":"tmove:pick:/g) ?? []).length === 8);
    check("Die Custom-ID liest sich zurück", ReadMoveId(MoveId("pick", { userId: MAX, token: "t" }, 3))?.userId === MAX);
    check("Fremde Custom-IDs nicht", ReadMoveId("teams:menu") === null);
    check("Die Anfrage pingt niemanden", MoveAskMessage({ userId: MAX, token: "t" }, "A", 0).allowedMentions.users.length === 0);
}

async function checkFlow(): Promise<void> {
    console.log("\n  — Ablauf —");

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        check("Wer den Warte-Voice betritt, wird in dessen Chat gefragt", open().length === 1 && prompt.channelId === WAIT && prompt.text.includes("Team Move") && prompt.text.includes("Team Alpha"));
        check("Ein Fremder darf nicht wählen", (await click(FREMD, prompt, "pick", 1)).includes("Das ist die Auswahl von") && open().length === 1);

        const pickId = /"custom_id":"(tmove:pick:[^"]+)"/.exec(prompt.text)![1]!;

        await Promise.all([click(MAX, prompt, "pick", 1), click(MAX, prompt, "pick", 1, pickId)]);

        const ask = world.messages[1]!;

        check("Doppelklick: nur eine Anfrage, im Chat des vollsten Team-Voice", open().length === 2 && ask.channelId === ALPHA_2 && ask.text.includes("Jemand klopft an"));
        check("Der Warteraum zeigt „Warte auf“", prompt.text.includes("Warte auf Team Alpha"));
        check("Ein Nicht-Mitglied darf nicht annehmen", (await click(FREMD, ask, "accept")).includes("Annehmen dürfen nur Teammitglieder") && !world.moves.length);
        check("Auch nicht ablehnen", (await click(FREMD, ask, "deny")).includes("Ablehnen dürfen nur Teammitglieder") && !ask.deleted);

        await Promise.all([click(LEA, ask, "accept"), click(TOM, ask, "accept")]);

        check("Zwei nehmen gleichzeitig an: einmal verschoben", world.moves.join() === `${MAX}>${ALPHA_2}`, world.moves.join());
        check("Beide Nachrichten zeigen das Ergebnis", [prompt, ask].every((message) => message.text.includes("Verschoben") && message.text.includes("Angenommen von")));

        await pause(40);
        check("Das Ergebnis verschwindet wieder", open().length === 0);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;
        const acceptId = /"custom_id":"(tmove:accept:[^"]+)"/.exec(ask.text)![1]!;

        await voice(MAX, null);
        check("Warteraum verlassen: beide Nachrichten weg", open().length === 0);
        check("Annehmen danach verschiebt nicht", (await click(LEA, ask, "accept", undefined, acceptId)).includes("Anfrage abgelaufen") && !world.moves.length);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        // Weg, aber das Ereignis ist noch nicht da.
        world.join(MAX, null);
        await click(LEA, world.messages[1]!, "accept");
        check("Nicht mehr im Warteraum beim Annehmen: abgebrochen", open().length === 0 && !world.moves.length);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        await click(MAX, prompt, "pick", 1);

        const ask = world.messages[1]!;
        const oldAccept = /"custom_id":"(tmove:accept:[^"]+)"/.exec(ask.text)![1]!;

        await click(TOM, ask, "deny");
        check("Abgelehnt: neue Auswahl, Anfrage weg", ask.deleted && prompt.text.includes("Abgelehnt") && prompt.text.includes("Anderes Team wählen"));
        check("Der alte Knopf zählt nicht mehr", (await click(LEA, ask, "accept", undefined, oldAccept)).includes("Anfrage abgelaufen") && !world.moves.length);

        await click(MAX, prompt, "pick", 2);
        check("Leeres Team: „Niemand da“, kein Verschieben", prompt.text.includes("Niemand da") && !world.moves.length && open().length === 1);

        await click(MAX, prompt, "cancel");
        check("Abbrechen löscht die Nachricht", open().length === 0);
    }

    {
        const { world, voice, click, open } = Setup({ mode: "auto" });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Automatisch: sofort verschoben", world.moves.join() === `${MAX}>${ALPHA_2}` && world.messages.length === 1 && world.messages[0]!.text.includes("Verschoben"));

        // Das eigene Verschieben kommt als Ereignis zurück und darf das Ergebnis nicht löschen.
        await voice(MAX, ALPHA_2);
        check("Das Ergebnis bleibt erst stehen", open().length === 1);
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" });

        world.state.denied.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Fehlende Rechte: „Verschieben nicht möglich“", world.messages[0]!.text.includes("Verschieben nicht möglich") && !world.moves.length);
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" });

        world.state.lacking.set(ALPHA_2, PermissionFlagsBits.SendMessages);
        world.state.mute.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Automatisch, Ziel-Voice ohne „Nachrichten senden“: wird verschoben", world.moves.join() === `${MAX}>${ALPHA_2}` && world.messages[0]!.text.includes("Verschoben"), world.moves.join());
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" });

        world.state.moveError = new Error("kaputt");
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Discord lehnt das Verschieben ab: ebenso", world.messages[0]!.text.includes("Verschieben nicht möglich"));
    }

    {
        const { world, voice, click } = Setup();

        world.state.lacking.set(ALPHA_2, PermissionFlagsBits.SendMessages);
        world.state.mute.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Mit Annahme, im Team-Chat darf der Bot nicht schreiben: Hinweis auf den Chat", world.messages[0]!.text.includes("Ich kann im Chat dieses Voice nicht schreiben") && !world.moves.length);
    }

    {
        const { world, voice, open } = Setup();

        world.state.mute.add(WAIT);
        await voice(MAX, WAIT);
        check("Im Warteraum darf der Bot nicht schreiben: still, kein Fehler", open().length === 0);
    }

    {
        // 0,05 Sekunden statt einer Minute.
        const { world, voice, click, open } = Setup({ timeoutSeconds: 0.05 });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await pause(90);
        check("Keine Reaktion: „Keine Antwort“, Anfrage weg", open().length === 1 && world.messages[0]!.text.includes("Keine Antwort") && world.messages[1]!.deleted);
    }

    {
        const { world, voice, open } = Setup();

        world.channels.get(WAIT).type = ChannelType.GuildStageVoice;
        await voice(MAX, WAIT);
        check("Eine Bühne als Warte-Voice: keine Nachricht", open().length === 0);
    }

    {
        SetFlags([{ module: "teams", status: "on", notice: null, values: { maxMoveTimeoutSeconds: 60 } }], [], []);

        const { world, voice, click } = Setup({ timeoutSeconds: 600 });
        const before = Date.now();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const until = Number(/<t:(\d+):R>/.exec(world.messages[1]!.text)?.[1]) * 1000;

        check("Gesenkte Grenze gilt auch für alte Einstellungen", until > before && until <= Date.now() + 60_000);
        await voice(MAX, null);
        SetFlags([], [], []);
    }

    await checkRestart();

    {
        const { config, voice, open } = Setup();

        config.modules = [];
        await voice(MAX, WAIT);
        config.modules = ["teams"];
        config.move.enabled = false;
        await voice(TOM, WAIT);
        check("Modul oder Team Move aus: keine Nachricht", open().length === 0);
    }
}

/** Nach einem Neustart kennt der Dienst die alten Nachrichten nicht mehr. */
async function checkRestart(): Promise<void> {
    const old = Setup();

    await old.voice(MAX, WAIT);
    await old.click(MAX, old.world.messages[0]!, "pick", 1);

    const [prompt, ask] = old.world.messages as [IFakeMessage, IFakeMessage];
    const id = (message: IFakeMessage, action: string) => new RegExp(`"custom_id":"(tmove:${action}:[^"]+)"`).exec(message.text)![1]!;
    const cancel = id(prompt, "cancel");
    const accept = id(ask, "accept");
    const deny = id(ask, "deny");
    const fresh = Setup();
    const stale = async (userId: string, message: IFakeMessage, customId: string, value?: number) => {
        message.deleted = false;

        const note = await fresh.click(userId, message, "", value, customId);

        return note.includes("Anfrage abgelaufen") && message.deleted;
    };

    check("Neustart, Abbrechen: „Anfrage abgelaufen“, Nachricht weg", await stale(MAX, prompt, cancel));
    check("Neustart, Auswahl: ebenso", await stale(MAX, prompt, cancel.replace(":cancel:", ":pick:"), 1));
    check("Neustart, Klick eines Fremden: ebenso", await stale(FREMD, prompt, cancel));
    check("Neustart, Annehmen und Ablehnen: ebenso", (await stale(LEA, ask, accept)) && (await stale(FREMD, ask, deny)));

    await fresh.voice(MAX, WAIT);
    check("Alte Nachricht neben einer neuen Anfrage: nur die alte verschwindet", (await stale(LEA, ask, accept)) && fresh.open().length === 1);
    check("Nichts wird verschoben", !fresh.world.moves.length && !old.world.moves.length);
    await old.voice(MAX, null);
    await fresh.voice(MAX, null);

    prompt.deleted = false;
    prompt.delete = async () => {
        throw new Error("Missing Access");
    };
    await fresh.click(MAX, prompt, "", undefined, cancel);
    check("Nicht löschbar: Menü und Knöpfe verschwinden", prompt.text.includes("Anfrage abgelaufen") && !prompt.text.includes("custom_id"), prompt.text);
}

/** Nur die Texte, die Discord als Markdown liest - Menü-Einträge sind reiner Text. */
function Contents(json: string): string {
    return [...json.matchAll(/"content":("(?:[^"\\]|\\.)*")/g)].map((match) => JSON.parse(match[1]!) as string).join("\n");
}

/** Eine "[" ohne ungerade Zahl Backslashes davor kann einen Link eröffnen. */
function HasLink(text: string): boolean {
    return [...text.matchAll(/(\\*)\[[^\n]*?\]\(/g)].some((match) => match[1]!.length % 2 === 0);
}

async function checkLinks(): Promise<void> {
    console.log("\n  — Maskierte Links —");

    const ref = { userId: MAX, token: "t" };
    const names = {
        "ein Link": "[Text](https://evil.example)",
        "zwei Links": "[a](https://a.example) [b](https://b.example)",
        "Backslash davor": "\\[Text](https://evil.example)",
        "spitze Klammern": "[Text](<https://evil.example>)",
    };

    for (const [label, name] of Object.entries(names)) {
        const views = [
            MoveWaitingMessage(ref, name, 0),
            MoveAskMessage(ref, name, 0),
            MoveDoneMessage(MAX, name, name),
            ...(["denied", "timeout", "empty"] as const).map((reason) => MoveRetryMessage(ref, [{ id: 1, name: "A" }], reason, name, 60)),
        ];
        const texts = views.map((view) => Contents(Json(view)));

        check(`Name mit Link (${label}): in keiner Nachricht ein Link`, texts.every((text) => text.includes(Name(name)) && !HasLink(text)), texts.find(HasLink));
    }

    check("Normale Namen bleiben lesbar", Name("Team Alpha (EU) #1") === "Team Alpha (EU) #1");

    const { world, config, voice, click } = Setup();

    config.teams = [Team(1, names["zwei Links"])];
    await voice(MAX, WAIT);
    await click(MAX, world.messages[0]!, "pick", 1);

    const note = Contents(`[${await click(FREMD, world.messages[1]!, "accept")}]`);

    check("Auch der Hinweis an Nicht-Mitglieder zeigt keinen Link", note.includes("Du bist nicht in") && !HasLink(note), note);
    await voice(MAX, null);
}

async function checkCooldown(): Promise<void> {
    console.log("\n  — Abklingzeit —");

    const locks = (service: TeamMoveService) => (service as unknown as { cooldowns: Map<string, number> }).cooldowns;
    const timers = (service: TeamMoveService) => (service as unknown as { pending: Map<string, unknown> }).pending;

    {
        const { world, voice, click, open } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "cancel");
        await voice(MAX, null);
        await voice(MAX, WAIT);
        check("Nach Abbrechen: keine neue Nachricht", world.messages.length === 1 && open().length === 0);

        await voice(TOM, WAIT);
        check("Andere sind nicht gesperrt", open().length === 1);
        await voice(TOM, null);

        await pause(120);
        check("Wer drin bleibt, wird nach Ablauf gefragt", open().length === 1 && world.messages.at(-1)!.text.includes(`<@${MAX}>`));
        await voice(MAX, null);
    }

    {
        const { world, voice, open } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await voice(MAX, null);
        await pause(100);
        await voice(MAX, WAIT);
        check("Nach Ablauf wird beim Betreten sofort gefragt", world.messages.length === 2 && open().length === 1);
        await voice(MAX, null);
    }

    {
        const { world, voice, open } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await voice(MAX, null);
        await voice(MAX, WAIT);
        check("Nach Verlassen: keine neue Nachricht", world.messages.length === 1 && open().length === 0);
        await voice(MAX, null);
    }

    {
        const { world, service, voice, open } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await voice(MAX, null);

        // Mehrmals rein und raus, dazu ein Ereignis ohne Kanalwechsel (stumm schalten).
        for (const channelId of [WAIT, null, WAIT, ALPHA_1, WAIT, WAIT]) await voice(MAX, channelId);

        check("Während der Sperre läuft je Person ein Timer", timers(service).size === 1 && world.messages.length === 1);
        await pause(120);
        check("Nach der Sperre genau eine neue Nachricht", world.messages.length === 2 && open().length === 1 && timers(service).size === 0, `${world.messages.length}`);
        await voice(MAX, null);
    }

    for (const [label, channelId] of [["ganz", null], ["in einen anderen Voice", ALPHA_1]] as const) {
        const { world, service, voice, open } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await voice(MAX, null);
        await voice(MAX, WAIT);
        await voice(MAX, channelId);

        const left = timers(service).size;

        await pause(120);
        check(`Vor Ablauf ${label} gegangen: Timer weg, keine Nachricht`, left === 0 && world.messages.length === 1 && open().length === 0);
    }

    {
        const { world, voice } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await voice(MAX, null);
        await voice(MAX, WAIT);
        // Weg, aber das Ereignis ist noch nicht da.
        world.join(MAX, null);
        await pause(120);
        check("Beim Ablauf nicht mehr im Warteraum: keine Nachricht", world.messages.length === 1);
    }

    {
        const { world, config, voice } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await voice(MAX, null);
        await voice(MAX, WAIT);
        config.move.enabled = false;
        await pause(120);
        check("Inzwischen ausgeschaltet: keine Nachricht", world.messages.length === 1);
    }

    {
        const { world, voice, click, open } = Setup({}, 20, 80);

        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        await click(MAX, prompt, "pick", 1);
        await click(LEA, world.messages[1]!, "deny");

        const note = await click(MAX, prompt, "pick", 1);

        check("Nach Ablehnen: Hinweis mit Restzeit, keine neue Anfrage", note.includes("Warte noch 1 Sekunde") && world.messages.length === 2 && open().length === 1, note);

        await pause(100);
        await click(MAX, prompt, "pick", 1);
        check("Danach geht die Auswahl wieder", world.messages.length === 3 && world.messages[2]!.text.includes("Jemand klopft an"));
        await voice(MAX, null);
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" }, 20, 80);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await voice(MAX, ALPHA_2);
        await voice(MAX, WAIT);
        check("Nach dem Verschieben gibt es keine Sperre", world.messages.length === 2);
    }

    {
        const { service, voice } = Setup({}, 20, 40);

        for (const id of [MAX, TOM]) {
            await voice(id, WAIT);
            await voice(id, null);
        }

        const before = locks(service).size;

        await pause(60);
        await voice(FREMD, WAIT);
        check("Abgelaufene Einträge werden entfernt", before === 2 && locks(service).size === 0, `${before} → ${locks(service).size}`);
        await voice(FREMD, null);
    }

    {
        const { world, voice, click } = Setup({}, 20, MOVE_COOLDOWN_MS);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await click(LEA, world.messages[1]!, "deny");

        const note = await click(MAX, world.messages[0]!, "pick", 1);

        check("Die Sperre dauert 30 Sekunden", note.includes("Warte noch 30 Sekunden"), note);
        await voice(MAX, null);
    }
}

/** Was das Dashboard beim Speichern abweisen muss - mit der passenden Meldung. */
function checkRejects(): void {
    console.log("\n  — Dashboard weist ab —");

    const { guild, channels } = World();
    const good = { enabled: true, waitChannelId: WAIT, mode: "accept", timeoutSeconds: 120 };
    const error = (input: unknown, max = 600): string => {
        try {
            CheckMove(guild, input, undefined, max);
            return "";
        } catch (thrown) {
            return (thrown as Error).message;
        }
    };
    const rejects = (name: string, input: unknown, message: string, max?: number) => {
        const got = error(input, max);

        check(`Abgelehnt: ${name}`, got.includes(message), got || "angenommen");
    };

    channels.set(STAGE, { id: STAGE, type: ChannelType.GuildStageVoice });

    // Sonst könnte unten alles aus dem falschen Grund scheitern.
    check("Gültige Einstellungen gehen durch", error(good) === "" && error({ ...good, waitChannelId: null }) === "", error(good));

    rejects("unbekannter mode", { ...good, mode: "sofort" }, "Automatisch");
    rejects("Ablaufzeit, die es nicht gibt", { ...good, timeoutSeconds: 90 }, "1, 2, 5 oder 10 Minuten");
    rejects("Ablaufzeit länger als alle erlaubten", { ...good, timeoutSeconds: 3600 }, "1, 2, 5 oder 10 Minuten");
    rejects("Ablaufzeit über maxMoveTimeoutSeconds", { ...good, timeoutSeconds: 300 }, "höchstens 2 Minuten", 120);
    rejects("Text statt Objekt", "an", "unvollständig");
    rejects("null", null, "unvollständig");
    rejects("enabled als Text", { ...good, enabled: "true" }, "an oder aus");
    rejects("mode als Zahl", { ...good, mode: 1 }, "Automatisch");
    rejects("timeoutSeconds als Text", { ...good, timeoutSeconds: "120" }, "1, 2, 5 oder 10 Minuten");
    rejects("waitChannelId als Zahl", { ...good, waitChannelId: 5 }, "Sprachkanal dieses Servers");
    rejects("Textkanal als Warte-Voice", { ...good, waitChannelId: TEXT }, "Sprachkanal dieses Servers");
    rejects("Bühne als Warte-Voice", { ...good, waitChannelId: STAGE }, "Sprachkanal dieses Servers");
    rejects("Kanal eines fremden Servers", { ...good, waitChannelId: "80000000000000001" }, "Sprachkanal dieses Servers");
}

async function checkRaces(): Promise<void> {
    console.log("\n  — Wechsel, Gleichzeitigkeit, zweites Menü —");

    for (const picked of [false, true]) {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        if (picked) await click(MAX, world.messages[0]!, "pick", 1);

        const sent = world.messages.length;

        await voice(MAX, ALPHA_1);
        check(`In einen anderen Voice gewechselt (${picked ? "Anfrage läuft" : "noch beim Wählen"}): alles weg`, sent === (picked ? 2 : 1) && open().length === 0 && !world.moves.length);

        const last = world.messages.at(-1)!;
        const action = picked ? "accept" : "cancel";
        const id = new RegExp(`"custom_id":"(tmove:${action}:[^"]+)"`).exec(last.text)![1]!;
        const note = await click(picked ? LEA : MAX, last, action, undefined, id);

        check(`… ein später Klick (${action}) verschiebt nicht`, note.includes("Anfrage abgelaufen") && !world.moves.length, note);
    }

    for (const first of ["accept", "deny"] as const) {
        const { world, voice, click } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const [prompt, ask] = world.messages as [IFakeMessage, IFakeMessage];
        const second = first === "accept" ? "deny" : "accept";
        const notes = await Promise.all([click(LEA, ask, first), click(TOM, ask, second)]);
        const moved = first === "accept" ? `${MAX}>${ALPHA_2}` : "";
        const result = first === "accept" ? "Verschoben" : "Abgelehnt";
        const other = first === "accept" ? "Abgelehnt" : "Verschoben";
        const name = first === "accept" ? "Annehmen vor Ablehnen" : "Ablehnen vor Annehmen";

        check(`${name} gleichzeitig: nur der erste Klick zählt`, prompt.text.includes(result) && !prompt.text.includes(other) && world.moves.join() === moved, `${world.moves.join()} ${prompt.text}`);
        check(`${name}: der zweite bekommt einen Hinweis`, notes[0] === "" && notes[1] !== "", notes.join(" | "));
        await voice(MAX, null);
    }

    {
        const { world, config, voice, click } = Setup();

        // 30 Teams, nur bei Nummer 28 sitzt jemand.
        config.teams = Array.from({ length: 30 }, (_, index) =>
            Team(index + 1, `Team ${index + 1}`, index === 27 ? {} : { channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] } })
        );
        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;
        const menu = /"custom_id":"(tmove:pick:[^":]+:[^":]+:1)"/.exec(prompt.text)?.[1];

        check("Über 25 Teams gibt es ein zweites Menü", !!menu && prompt.text.includes("Teams 26 – 30"), prompt.text);
        await click(MAX, prompt, "pick", 28, menu);

        const ask = world.messages[1];

        check("Wahl aus dem zweiten Menü: das richtige Team wird gefragt", !!ask && ask.channelId === ALPHA_2 && ask.text.includes("Team 28") && prompt.text.includes("Warte auf Team 28"));
        await click(LEA, ask!, "accept");
        check("… und nach dem Annehmen wird verschoben", world.moves.join() === `${MAX}>${ALPHA_2}` && prompt.text.includes("Verschoben"), world.moves.join());
    }
}

async function main(): Promise<void> {
    checkSettings();
    checkRejects();
    checkLimit();
    checkTarget();
    checkRightsAndMenus();
    await checkFlow();
    await checkLinks();
    await checkCooldown();
    await checkRaces();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
