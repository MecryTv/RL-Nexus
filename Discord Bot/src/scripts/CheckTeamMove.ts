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
import { IMoveLook, MoveAskMessage, MoveChooseMessage, MoveFailedMessage, MoveWho, MoveDoneMessage, MoveId, MoveMenus, MoveRetryMessage, MoveWaitingMessage, Name, ReadMoveId } from "../builder/TeamMoveView";
import { AllowedTimeouts, CappedTimeout, DefaultMoveMessages, DefaultTeamMove, FillMove, MOVE_FOOTER_MAX, MOVE_TEXT_MAX, MoveMessagesOf, MOVE_COOLDOWN_MS, TeamMoveOf } from "../constants/TeamMove";
import { DefaultTeamSettings } from "../constants/Teams";
import type { IMoveCardInput } from "../builder/TeamMoveCard";
import TeamService, { NormalizeTeamSettings } from "../services/TeamService";
import TeamMoveService from "../services/TeamMoveService";
import { MayDecide, MissingMoveRights, MOVE_RIGHTS, MoveBlocker, TargetVoice, TeamMentions } from "../services/teams/TeamMove";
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
const DEVELOPER = "1005";
const DEVTESTER = "1006";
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
    /** Ephemere Antwort (nur für eine Person sichtbar). */
    ephemeral?: boolean;
    /** Wer gepingt werden darf (allowedMentions.users) und wie viele Dateien mitgingen. */
    mentions: string[];
    files: number;
    flags: { has(flag: unknown): boolean };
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
    const ephemerals: IFakeMessage[] = [];
    const world = { messages, ephemerals, dmBlocked: new Set<string>(), states, moves, denied: new Set<string>(), lacking: new Map<string, bigint>(), mute: new Set<string>(), moveError: null as Error | null, disconnects: [] as string[], disconnectError: null as (Error & { code?: number }) | null, gate: null as null | { entered: Promise<void>; enter: () => void; release: Promise<void>; open: () => void }, onLeave: null as null | ((id: string, before: string | null) => Promise<void>) };

    let counter = 0;
    const make = (channelId: string, payload: unknown, list: IFakeMessage[] = messages, ephemeral = false): IFakeMessage => {
        const message: IFakeMessage = {
            id: `${ephemeral ? "e" : "m"}${++counter}`,
            channelId,
            text: Json(payload),
            deleted: false,
            ephemeral,
            mentions: (payload as { allowedMentions?: { users?: string[] } }).allowedMentions?.users ?? [],
            files: (payload as { files?: unknown[] }).files?.length ?? 0,
            flags: { has: () => ephemeral },
            async edit(next) {
                if (this.deleted) throw new Error("Unknown Message");
                this.text = Json(next);
            },
            async delete() {
                this.deleted = true;
            },
        };

        list.push(message);

        return message;
    };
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

                return make(id, payload);
            },
        };

        channels.set(id, entry);
    };

    channel(WAIT, ChannelType.GuildVoice, null, 0);
    channel(ALPHA_1, ChannelType.GuildVoice, CATEGORY, 1);
    channel(ALPHA_2, ChannelType.GuildVoice, CATEGORY, 2);
    channel(CATEGORY, ChannelType.GuildCategory, null, 0);
    channel(TEXT, ChannelType.GuildText, CATEGORY, 0);

    const guild = { id: GUILD, name: "Testserver", channels: { cache: channels }, voiceStates: { cache: states }, members: { cache: members, me: { id: "bot" }, fetch: async (id: string) => members.get(id) ?? Promise.reject(new Error("Unknown Member")) } } as unknown as Guild;
    const join = (id: string, channelId: string | null, bot = false) => {
        if (!members.has(id)) {
            members.set(id, {
                id,
                displayName: id === LEA ? "Lea" : id,
                user: {
                    bot,
                    send: async (payload: unknown) => {
                        if (world.dmBlocked.has(id)) throw new Error("Cannot send messages to this user");

                        return make(`dm:${id}`, payload);
                    },
                },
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
                    // Wie Discord: danach kommt das VoiceStateUpdate zurück.
                    disconnect: async () => {
                        await pause(1);
                        if (world.disconnectError) throw world.disconnectError;
                        world.disconnects.push(id);

                        const before = states.get(id)?.channelId ?? null;

                        states.delete(id);
                        await world.onLeave?.(id, before);
                    },
                },
            });
        }

        if (channelId) states.set(id, { channelId });
        else states.delete(id);
    };

    return { ...world, state: world, guild, channels, members, join, make };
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
function Setup(move: Partial<ITeamMoveSettings> = {}, resultMs = 20, cooldownMs = 0, render?: (input: IMoveCardInput) => Promise<Buffer>) {
    const world = World();
    const config = {
        modules: ["teams"],
        move: { ...DefaultTeamMove(), enabled: true, waitChannelId: WAIT, ...move } as ITeamMoveSettings,
        teams: [Team(1, "Team Alpha"), Team(2, "Team Nova", { channels: { kind: "channels", categoryId: null, textIds: [], voiceIds: [] } })],
        devIds: [] as string[],
        testers: [] as string[],
        dbDown: false,
    };
    const client = {
        get config() {
            return { DEV_USER_IDs: config.devIds };
        },
        databaseService: {
            Ready: true,
            Query: async () => {
                if (config.dbDown) throw new Error("Datenbank weg");

                return config.testers.map((user_id) => ({ user_id }));
            },
        },
        settings: { Of: async () => ({ modules: config.modules }) },
        teamService: { Settings: async () => ({ move: config.move }), Teams: async () => config.teams },
    } as unknown as BotClient;
    const renders: IMoveCardInput[] = [];
    const service = new TeamMoveService(client, resultMs, cooldownMs, async (input) => {
        renders.push(input);

        return render ? render(input) : Buffer.from("png");
    });
    const voice = async (id: string, channelId: string | null) => {
        const before = world.states.get(id)?.channelId ?? null;

        world.join(id, channelId);
        await service.Voice({ channelId: before } as VoiceState, { channelId, guild: world.guild, member: world.members.get(id) } as unknown as VoiceState);
    };
    world.onLeave = async (id, before) => {
        await service.Voice({ channelId: before } as VoiceState, { channelId: null, guild: world.guild, member: world.members.get(id) } as unknown as VoiceState);
    };
    /** Klickt in der Nachricht das Element, dessen Custom-ID mit der Aktion anfängt. */
    const click = async (userId: string, message: IFakeMessage, action: string, value?: number, customId?: string) => {
        const id = customId ?? new RegExp(`"custom_id":"(tmove:${action}:[^"]+)"`).exec(message.text)?.[1];
        const notes: string[] = [];

        if (!id) throw new Error(`Kein ${action} in: ${message.text}`);

        const inDm = message.channelId.startsWith("dm:");
        const status = (payload: unknown) => !!(payload as { allowedMentions?: unknown }).allowedMentions;

        await service.Handle({
            customId: id,
            user: { id: userId, globalName: null, username: userId },
            guild: inDm ? null : world.guild,
            guildId: inDm ? null : GUILD,
            member: world.members.get(userId) ?? { displayName: userId },
            message,
            values: [String(value)],
            isStringSelectMenu: () => value !== undefined,
            reply: async (payload: unknown) => void notes.push(Json(payload)),
            // Der Wartestatus (mit allowedMentions) ist eine eigene ephemere Nachricht, alles andere ein Hinweis.
            followUp: async (payload: unknown) => {
                const isStatus = status(payload);

                if (world.state.gate) {
                    world.state.gate.enter();
                    await world.state.gate.release;
                }

                if (!isStatus) notes.push(Json(payload));

                return Object.assign(world.make("ephemeral", payload, world.ephemerals, true), { status: isStatus });
            },
            webhook: {
                editMessage: async (messageId: string, payload: unknown) => {
                    const target = world.ephemerals.find((entry) => entry.id === messageId);

                    if (!target || target.deleted) throw new Error("Unknown Message");

                    target.text = Json(payload);
                },
                deleteMessage: async (messageId: string) => {
                    const target = world.ephemerals.find((entry) => entry.id === messageId);

                    if (!target || target.deleted) throw new Error("Unknown Message");

                    target.deleted = true;
                },
            },
            deferUpdate: async () => undefined,
        } as never);

        return notes.join();
    };
    const open = () => world.messages.filter((message) => !message.deleted);
    /** Was die Person gerade sieht: ihre ephemere Antwort, sonst die Nachricht im Chat. */
    const seen = (): IFakeMessage | undefined => world.ephemerals.filter((message) => (message as { status?: boolean }).status).at(-1);

    // Lea sitzt im zweiten Team-Voice.
    world.join(LEA, ALPHA_2);

    return { world, config, service, voice, click, open, seen, renders };
}

function checkSettings(): void {
    console.log("\n  — Einstellungen —");

    const base = DefaultTeamMove();

    check("Vorgabe: aus, mit Annahme, 2 Minuten, Auswahl im Warte-Voice", JSON.stringify(base) === JSON.stringify({ enabled: false, waitChannelId: null, mode: "accept", timeoutSeconds: 120, delivery: "voice", image: true, messages: DefaultMoveMessages() }));
    check("Alte Daten ohne move bekommen die Vorgabe", JSON.stringify(NormalizeTeamSettings({ channelId: null }).move) === JSON.stringify(base));
    check("Ohne Zeile ebenso", JSON.stringify(NormalizeTeamSettings(null).move) === JSON.stringify(base));

    const stored = { enabled: true, waitChannelId: WAIT, mode: "auto", timeoutSeconds: 600, delivery: "dm", image: false, messages: { choose: { text: "Hallo {user}", footer: "" }, ask: { text: "{user} → {team}", footer: "{guild}" } } };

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
    check("Die Anfrage pingt niemanden", MoveAskMessage({ userId: MAX, token: "t" }, "A").allowedMentions.users.length === 0);
}

async function checkFlow(): Promise<void> {
    console.log("\n  — Ablauf —");

    {
        const { world, voice, click, open, seen } = Setup();

        await voice(MAX, WAIT);
        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        check("Wer den Warte-Voice betritt, wird in dessen Chat gefragt", open().length === 1 && prompt.channelId === WAIT && prompt.text.includes("Team Move") && prompt.text.includes("Team Alpha"));
        check("Ein Fremder darf nicht wählen", (await click(FREMD, prompt, "pick", 1)).includes("Das ist die Auswahl von") && open().length === 1);

        const pickId = /"custom_id":"(tmove:pick:[^"]+)"/.exec(prompt.text)![1]!;

        await Promise.all([click(MAX, prompt, "pick", 1), click(MAX, prompt, "pick", 1, pickId)]);

        const ask = world.messages[1]!;

        check("Doppelklick: nur eine Anfrage, im Chat des vollsten Team-Voice; die Auswahl ist gelöscht", prompt.deleted && open().length === 1 && ask.channelId === ALPHA_2 && ask.text.includes("tmove:accept"));
        check("Der Wartestatus kommt ephemer an die Person", world.ephemerals.filter((entry) => (entry as { status?: boolean }).status).length === 1 && !!seen()?.text.includes("Warte auf Team Alpha") && !open().some((message) => message.text.includes("Warte auf")));
        check("Ein Nicht-Mitglied darf nicht annehmen", (await click(FREMD, ask, "accept")).includes("Annehmen dürfen nur Teammitglieder") && !world.moves.length);
        check("Auch nicht ablehnen", (await click(FREMD, ask, "deny")).includes("Ablehnen dürfen nur Teammitglieder") && !ask.deleted);

        await Promise.all([click(LEA, ask, "accept"), click(TOM, ask, "accept")]);

        check("Zwei nehmen gleichzeitig an: einmal verschoben", world.moves.join() === `${MAX}>${ALPHA_2}`, world.moves.join());
        check("Beide Nachrichten zeigen das Ergebnis", [seen()!, ask].every((message) => message.text.includes("Verschoben") && message.text.includes("Angenommen von")));

        await pause(40);
        check("Das Ergebnis verschwindet wieder", open().length === 0 && !!seen()?.deleted);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;
        const acceptId = /"custom_id":"(tmove:accept:[^"]+)"/.exec(ask.text)![1]!;

        await voice(MAX, null);
        check("Warteraum verlassen: alle Nachrichten weg, auch der ephemere Status", open().length === 0 && !!world.ephemerals.every((entry) => entry.deleted));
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
        const { world, voice, click, open, seen } = Setup();

        await voice(MAX, WAIT);

        const first = world.messages[0]!;

        await click(MAX, first, "pick", 1);

        const prompt = seen()!;
        const ask = world.messages[1]!;
        const oldAccept = /"custom_id":"(tmove:accept:[^"]+)"/.exec(ask.text)![1]!;

        await click(TOM, ask, "deny");
        check("Abgelehnt: neue Auswahl (ephemer), Anfrage weg, nichts bleibt im Chat", ask.deleted && open().length === 0 && prompt.text.includes("Abgelehnt") && prompt.text.includes("Anderes Team wählen"));
        check("Der alte Knopf zählt nicht mehr", (await click(LEA, ask, "accept", undefined, oldAccept)).includes("Anfrage abgelaufen") && !world.moves.length);

        await click(MAX, prompt, "pick", 2);
        check("Leeres Team: „Niemand da“, kein Verschieben", prompt.text.includes("Niemand da") && !world.moves.length && open().length === 0);

        await click(MAX, prompt, "cancel");
        check("Abbrechen löscht die Nachricht", open().length === 0 && prompt.deleted);
    }

    {
        const { world, voice, click, open, seen } = Setup({ mode: "auto" });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Automatisch: sofort verschoben, Ergebnis ephemer, Auswahl gelöscht", world.moves.join() === `${MAX}>${ALPHA_2}` && world.messages.length === 1 && world.messages[0]!.deleted && !!seen()?.text.includes("Verschoben"));

        // Das eigene Verschieben kommt als Ereignis zurück und darf das Ergebnis nicht löschen.
        await voice(MAX, ALPHA_2);
        check("Das Ergebnis bleibt erst stehen", open().length === 0 && !seen()!.deleted);
    }

    {
        const { world, voice, click, seen } = Setup({ mode: "auto" });

        world.state.denied.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Fehlende Rechte: „Verschieben nicht möglich“", seen()!.text.includes("Verschieben nicht möglich") && !world.moves.length);
    }

    {
        const { world, voice, click, seen } = Setup({ mode: "auto" });

        world.state.lacking.set(ALPHA_2, PermissionFlagsBits.SendMessages);
        world.state.mute.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Automatisch, Ziel-Voice ohne „Nachrichten senden“: wird verschoben", world.moves.join() === `${MAX}>${ALPHA_2}` && seen()!.text.includes("Verschoben"), world.moves.join());
    }

    {
        const { world, voice, click, seen } = Setup({ mode: "auto" });

        world.state.moveError = new Error("kaputt");
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Discord lehnt das Verschieben ab: ebenso", seen()!.text.includes("Verschieben nicht möglich"));
    }

    {
        const { world, voice, click, seen } = Setup();

        world.state.lacking.set(ALPHA_2, PermissionFlagsBits.SendMessages);
        world.state.mute.add(ALPHA_2);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Mit Annahme, im Team-Chat darf der Bot nicht schreiben: Hinweis auf den Chat", seen()!.text.includes("Ich kann im Chat dieses Voice nicht schreiben") && !world.moves.length);
    }

    {
        const { world, voice, open } = Setup();

        world.state.mute.add(WAIT);
        await voice(MAX, WAIT);
        check("Im Warteraum darf der Bot nicht schreiben: still, kein Fehler", open().length === 0);
    }

    {
        // 0,05 Sekunden statt einer Minute.
        const { world, voice, click, open, seen } = Setup({ timeoutSeconds: 0.05 });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await pause(90);
        check("Keine Reaktion: „Keine Antwort“ (ephemer), Anfrage weg", open().length === 0 && !!seen()?.text.includes("Keine Antwort") && world.messages[1]!.deleted);
    }

    {
        const { world, voice, open } = Setup();

        world.channels.get(WAIT).type = ChannelType.GuildStageVoice;
        await voice(MAX, WAIT);
        check("Eine Bühne als Warte-Voice: keine Nachricht", open().length === 0);
    }

    {
        SetFlags([{ module: "teams", status: "on", notice: null, values: { maxMoveTimeoutSeconds: 60 } }], [], []);

        const { world, voice, click, seen } = Setup({ timeoutSeconds: 600 });
        const before = Date.now();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const until = Number(/<t:(\d+):R>/.exec(seen()!.text)?.[1]) * 1000;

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
            MoveAskMessage(ref, name),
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
        const { world, voice, click, open, seen } = Setup({}, 20, 80);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await click(LEA, world.messages[1]!, "deny");

        const prompt = seen()!;
        const note = await click(MAX, prompt, "pick", 1);

        check("Nach Ablehnen: Hinweis mit Restzeit, keine neue Anfrage", note.includes("Warte noch 1 Sekunde") && world.messages.length === 2 && open().length === 0, note);

        await pause(100);
        await click(MAX, prompt, "pick", 1);
        check("Danach geht die Auswahl wieder", world.messages.length === 3 && world.messages[2]!.text.includes("tmove:accept"));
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
        const { world, voice, click, seen } = Setup({}, 20, MOVE_COOLDOWN_MS);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await click(LEA, world.messages[1]!, "deny");

        const note = await click(MAX, seen()!, "pick", 1);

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
        const { world, voice, click, seen } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;
        const prompt = seen()!;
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
        const { world, config, voice, click, seen } = Setup();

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

        check("Wahl aus dem zweiten Menü: das richtige Team wird gefragt", !!ask && ask.channelId === ALPHA_2 && ask.text.includes("Team 28") && !!seen()?.text.includes("Warte auf Team 28"));
        await click(LEA, ask!, "accept");
        check("… und nach dem Annehmen wird verschoben", world.moves.join() === `${MAX}>${ALPHA_2}` && !!seen()?.text.includes("Verschoben"), world.moves.join());
    }
}

async function checkDelivery(): Promise<void> {
    console.log("\n  — Zustellung, Pings, Aufräumen —");

    // Alte Einstellungen ohne delivery.
    const legacy = { enabled: true, waitChannelId: WAIT, mode: "auto", timeoutSeconds: 300 };

    check("Alte Einstellungen ohne delivery: Warte-Voice", NormalizeTeamSettings({ move: legacy }).move.delivery === "voice");
    check("Unsinn bei delivery: Warte-Voice", TeamMoveOf({ delivery: "mail" }, DefaultTeamMove()).delivery === "voice");
    check("Gespeichertes dm bleibt, fehlendes Feld ändert nichts", TeamMoveOf({ delivery: "dm" }).delivery === "dm" && TeamMoveOf({ mode: "auto" }, { ...DefaultTeamMove(), delivery: "dm" }).delivery === "dm");

    const { guild } = World();
    const check_ = (input: unknown): string => {
        try {
            CheckMove(guild, input, undefined, 600);
            return "";
        } catch (thrown) {
            return (thrown as Error).message;
        }
    };
    const good = { enabled: true, waitChannelId: WAIT, mode: "accept", timeoutSeconds: 120 };

    check("Dashboard: delivery dm und voice gehen durch, fehlendes auch", check_({ ...good, delivery: "dm" }) === "" && check_({ ...good, delivery: "voice" }) === "" && check_(good) === "");
    check("Dashboard: unbekannte delivery wird abgewiesen", check_({ ...good, delivery: "mail" }).includes("DM"));

    // Pings.
    {
        const { world, voice, click } = Setup();

        world.join(TOM, ALPHA_2);
        world.join("2000", ALPHA_2, true);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        check("Anfrage erwähnt alle im Team-Voice, nicht den Bot", ask.text.includes(`<@${LEA}>`) && ask.text.includes(`<@${TOM}>`) && !ask.text.includes("<@2000>"));
        check("Die erste Zeile nennt die Teammitglieder im Voice, nicht den Wartenden", Contents(ask.text).split("\n")[0]!.includes(`<@${LEA}>`) && !Contents(ask.text).split("\n")[0]!.includes(`<@${MAX}>`));

        const message = MoveAskMessage({ userId: MAX, token: "t" }, "Alpha", undefined, MoveWho([LEA, TOM]));

        check("allowedMentions: nur diese Nutzer, keine Rollen, kein @everyone", JSON.stringify(message.allowedMentions) === JSON.stringify({ users: [LEA, TOM], parse: [] }));

        const crowd = { members: new Collection(Array.from({ length: 130 }, (_, index) => [String(5000 + index), { id: String(5000 + index), user: { bot: false } }])) } as never;
        const everyone = { players: Array.from({ length: 130 }, (_, index) => ({ discordId: String(5000 + index), role: "player" })) } as never;
        const many = MoveAskMessage({ userId: MAX, token: "t" }, "Alpha", undefined, MoveWho(TeamMentions(crowd, everyone, MAX)));

        check("Höchstens 25 Pings, der Rest nur als „+N weitere“", TeamMentions(crowd, everyone, MAX).length === 130 && many.allowedMentions.users.length === 25 && Contents(Json(many)).includes("+105 weitere") && !Contents(Json(many)).includes("<@5025>"));
        check("Ohne Mitglieder: kein Ping, keine Erwähnungszeile", MoveAskMessage({ userId: MAX, token: "t" }, "Alpha").allowedMentions.users.length === 0);
        await voice(MAX, null);
    }

    // Auswahl im Warte-Voice: gelöscht nach der Wahl, Rest ephemer, Chat bleibt leer.
    {
        const { world, voice, click, open, seen } = Setup({}, 20);

        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        await click(MAX, prompt, "pick", 1);
        check("Warte-Voice: Auswahl nach der Teamwahl gelöscht, Status ephemer", prompt.deleted && !!seen()?.text.includes("Warte auf Team Alpha") && open().length === 1);

        await click(TOM, world.messages[1]!, "deny");
        check("Ablehnung: nichts bleibt im Warte-Chat, die neue Auswahl ist ephemer", open().length === 0 && !!seen()?.text.includes("Abgelehnt"));

        await click(MAX, seen()!, "pick", 1);
        await click(LEA, world.messages[2]!, "accept");
        check("Zweite Runde klappt aus der ephemeren Antwort", world.moves.join() === `${MAX}>${ALPHA_2}` && !!seen()?.text.includes("Verschoben"));
        await pause(40);
        check("Ergebnis wird danach gelöscht, im Chat liegt nichts", open().length === 0 && !!seen()?.deleted);
    }

    // DM.
    {
        const { world, voice, click, open, seen } = Setup({ delivery: "dm" }, 20);

        await voice(MAX, WAIT);

        const dm = world.messages[0]!;

        check("DM: Auswahl kommt per DM, nicht in den Warte-Chat", dm.channelId === `dm:${MAX}` && dm.text.includes("Team Move") && dm.text.includes("Testserver") && world.messages.length === 1);
        check("DM: ein Fremder darf nicht wählen", (await click(FREMD, dm, "pick", 1)).includes("Das ist die Auswahl von"));

        await click(MAX, dm, "pick", 1);

        const ask = world.messages[1]!;

        check("DM: Teamauswahl ohne guild, Anfrage im Team-Chat", ask.channelId === ALPHA_2 && ask.text.includes("tmove:accept") && dm.text.includes("Warte auf Team Alpha") && !dm.deleted && !world.ephemerals.length);

        await click(TOM, ask, "deny");
        check("DM: Ablehnung bearbeitet die DM mit neuer Auswahl", dm.text.includes("Abgelehnt") && ask.deleted && !dm.deleted);

        await click(MAX, dm, "pick", 1);
        await click(LEA, world.messages[2]!, "accept");
        check("DM: angenommen, verschoben, Ergebnis in der DM", world.moves.join() === `${MAX}>${ALPHA_2}` && dm.text.includes("Verschoben") && !seen());
        await pause(40);
        check("DM: Ergebnis verschwindet wieder", open().length === 0);
    }

    {
        const { world, voice, click, open } = Setup({ delivery: "dm" });

        await voice(MAX, WAIT);

        const dm = world.messages[0]!;

        await click(MAX, dm, "cancel");
        check("DM: Abbrechen löscht die DM", dm.deleted && open().length === 0);
    }

    {
        const { world, voice, open } = Setup({ delivery: "dm" });

        await voice(MAX, WAIT);
        await voice(MAX, null);
        check("DM: Warteraum verlassen löscht die DM", world.messages[0]!.deleted && open().length === 0);
    }

    {
        // Nach einem Neustart kennt der Dienst die alte DM nicht mehr.
        const old = Setup({ delivery: "dm" });

        await old.voice(MAX, WAIT);

        const fresh = Setup({ delivery: "dm" });
        const note = await fresh.click(MAX, old.world.messages[0]!, "cancel");

        check("DM nach Neustart: „Anfrage abgelaufen“, DM weg", note.includes("Anfrage abgelaufen") && old.world.messages[0]!.deleted);
    }

    // DM gesperrt: Rückfall auf den Warte-Voice-Chat.
    {
        const { world, voice, click, open, seen } = Setup({ delivery: "dm" }, 20);

        world.dmBlocked.add(MAX);
        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        check("DMs gesperrt: die Auswahl kommt in den Warte-Voice-Chat", prompt.channelId === WAIT && open().length === 1);

        await click(MAX, prompt, "pick", 1);
        check("… und verhält sich wie dort: Auswahl gelöscht, Status ephemer", prompt.deleted && !!seen()?.text.includes("Warte auf Team Alpha"));
        await click(LEA, world.messages[1]!, "accept");
        check("… verschoben", world.moves.join() === `${MAX}>${ALPHA_2}`);
        await voice(MAX, null);
    }

    {
        // Die Person ist nicht (mehr) bekannt: auch das ist ein Rückfall, kein Fehler.
        const { world, voice, open } = Setup({ delivery: "dm" });

        world.members.get(MAX);
        world.join(MAX, null);
        world.members.delete(MAX);
        await voice(MAX, WAIT).catch(() => undefined);
        check("DM ohne bekanntes Mitglied: still ohne Absturz", open().length <= 1);
    }
}

async function checkCards(): Promise<void> {
    console.log("\n  — Karten, Texte, Bild —");

    const ref = { userId: MAX, token: "t" };
    const look = (over: Partial<IMoveLook> = {}): IMoveLook => ({ server: "RL Nexus", userName: "Max", dm: false, timeoutSeconds: 120, settings: { messages: DefaultMoveMessages() }, ...over });
    const teams = [{ id: 1, name: "Team Alpha" }];

    // Platzhalter, Chat gegen DM.
    {
        const chat = MoveChooseMessage(ref, teams, look());
        const dm = MoveChooseMessage(ref, teams, look({ dm: true }));
        const chatText = Contents(Json(chat));
        const dmText = Contents(Json(dm));

        check("Standardtext: Teamauswahl im Chat mit Erwähnung, Fußzeile mit Server und Zeit", chatText.includes(`<@${MAX}>, wohin soll es gehen? Wähle ein Team, ich frage dort für dich nach.`) && chatText.includes("RL Nexus · 2 Minuten"), chatText);
        check("In der DM steht {user} als Name, ohne Erwähnung und ohne Ping", dmText.includes("Max, wohin soll es gehen?") && !dmText.includes(`<@${MAX}>`) && dm.allowedMentions.users.length === 0);
        check("Im Chat pingt nur die erste Frage den Gefragten", JSON.stringify(chat.allowedMentions.users) === JSON.stringify([MAX]));
        check("Teamauswahl: Menü und Knopf „Abbrechen“", Json(chat).includes('"custom_id":"tmove:pick:') && Json(chat).includes('"label":"Abbrechen"'));
        check("Ein Name mit Markdown bleibt unschädlich", Contents(Json(MoveChooseMessage(ref, teams, look({ dm: true, userName: "[x](https://evil.example)" })))).includes("\\[x\\]"));

        const all = { user: "<@1>", team: "T", server: "S", guild: "S2", timeout: "5 Minuten", members: "@a", members_count: "1" };

        check("Alle Platzhalter, {guild} wie {server}", FillMove("{user}|{team}|{server}|{guild}|{timeout}|{members}|{members_count}", "ask", all) === "<@1>|T|S|S2|5 Minuten|@a|1");
        check("Unbekanntes bleibt stehen, in der Teamauswahl bleiben {team} und {members} leer", FillMove("{foo} {team}{members_count}!", "choose", all) === "{foo} !");
    }

    // Eigene Texte und die Fußzeile.
    {
        const messages = { choose: { text: "Hey {user} bei {guild}", footer: "" }, ask: { text: "{members_count} da: {members} - {team}", footer: "bis {timeout}" } };
        const custom = look({ settings: { messages } });
        const choose = Contents(Json(MoveChooseMessage(ref, teams, custom)));
        const ask = Contents(Json(MoveAskMessage(ref, "Team Alpha", custom, MoveWho([LEA, TOM]))));

        check("Eigener Text der Teamauswahl, leere Fußzeile: keine", choose.includes(`Hey <@${MAX}> bei RL Nexus`) && !choose.includes("·") && choose.split("\n").length === 2, choose);
        check("Eigener Text der Anfrage mit {members}, {members_count}, {team}", ask.includes(`2 da: <@${LEA}> <@${TOM}> - **Team Alpha**`) && ask.includes("bis 2 Minuten"), ask);
        check("Team-Anfrage: erste Zeile = Erwähnungen, dann der Text", ask.split("\n")[0] === `<@${LEA}> <@${TOM}>`);
        check("Team-Anfrage: Annehmen grün, Ablehnen rot", Json(MoveAskMessage(ref, "A", custom)).includes('"style":3') && Json(MoveAskMessage(ref, "A", custom)).includes('"style":4'));
        check("Karten haben den Akzent #ff1e2d", [MoveChooseMessage(ref, teams, custom), MoveAskMessage(ref, "A", custom)].every((view) => Json(view).includes(`"accent_color":${0xff1e2d}`)));

        const standard = Contents(Json(MoveAskMessage(ref, "Team Alpha", look(), MoveWho([LEA]))));

        check("Standardtext der Anfrage und Fußzeile", standard.includes(`<@${MAX}> möchte zu **Team Alpha**. Wer von euch gerade im Voice ist, darf entscheiden.`) && standard.includes("RL Nexus · läuft ab in 2 Minuten"), standard);
        check("Warten, Abgelehnt und Ergebnis tragen den Server in der Fußzeile", [MoveWaitingMessage(ref, "A", 0, "RL Nexus"), MoveRetryMessage(ref, teams, "denied", "A", 60, "RL Nexus"), MoveDoneMessage(MAX, "A", null, "RL Nexus"), MoveFailedMessage("full", "RL Nexus")].every((view) => Contents(Json(view)).includes("RL Nexus")));
    }

    // Einstellungen: Vorgabe, alte Daten, Längen.
    {
        const old = NormalizeTeamSettings({ move: { enabled: true, waitChannelId: WAIT, mode: "accept", timeoutSeconds: 120 } }).move;

        check("Alte Daten ohne Bild und Texte: Bild an, Standardtexte", old.image === true && JSON.stringify(old.messages) === JSON.stringify(DefaultMoveMessages()));
        check("Ein Text allein ändert nur ihn", MoveMessagesOf({ ask: { text: "Neu" } }, undefined).ask.text === "Neu" && MoveMessagesOf({ ask: { text: "Neu" } }, undefined).choose.text === DefaultMoveMessages().choose.text);

        const kept = MoveMessagesOf({ choose: { footer: 5 } }, { choose: { text: "Mein Text", footer: "Mein Fuß" } });

        check("Kein Text: der alte Wert bleibt", kept.choose.text === "Mein Text" && kept.choose.footer === "Mein Fuß");
        check("Leerer Text wird der Standard, leere Fußzeile bleibt leer", MoveMessagesOf({ choose: { text: "  ", footer: "" } }, undefined).choose.text === DefaultMoveMessages().choose.text && MoveMessagesOf({ choose: { text: "x", footer: "" } }, undefined).choose.footer === "");
        check("Zu lange Texte werden gekürzt", MoveMessagesOf({ ask: { text: "x".repeat(2000), footer: "y".repeat(2000) } }, undefined).ask.text.length === MOVE_TEXT_MAX && MoveMessagesOf({ ask: { text: "x", footer: "y".repeat(2000) } }, undefined).ask.footer.length === MOVE_FOOTER_MAX);

        const { guild } = World();
        const error = (move: unknown): string => {
            try {
                CheckMove(guild, { enabled: true, waitChannelId: WAIT, mode: "accept", timeoutSeconds: 120, ...(move as object) }, undefined, 600);

                return "";
            } catch (thrown) {
                return (thrown as Error).message;
            }
        };

        check("Dashboard: gültige Texte und fehlende gehen durch", error({ image: false, messages: { choose: { text: "a", footer: "" } } }) === "" && error({}) === "");
        check("Dashboard weist ab: Bild als Text, zu langer Text, Fußzeile, kein Objekt", error({ image: "ja" }).includes("Bild") && error({ messages: { ask: { text: "x".repeat(MOVE_TEXT_MAX + 1) } } }).includes(String(MOVE_TEXT_MAX)) && error({ messages: { ask: { footer: "x".repeat(MOVE_FOOTER_MAX + 1) } } }).includes(String(MOVE_FOOTER_MAX)) && error({ messages: "x" }).includes("unvollständig") && error({ messages: { choose: 3 } }).includes("unvollständig"));
    }

    // Im Ablauf: Bild, Rückfall, eigene Texte, Pings.
    {
        const { world, voice, click, renders } = Setup();

        world.join(TOM, ALPHA_2);
        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;

        check("Mit Bild: Datei dabei, Karte verweist auf sie, Bild zeigt „Team wählen“", prompt.files === 1 && prompt.text.includes("attachment://team-move.png") && renders[0]!.title === "Team wählen" && renders[0]!.userName === MAX && renders[0]!.dots === 0);
        await click(MAX, prompt, "pick", 1);

        const ask = world.messages[1]!;

        check("Anfrage: Bild mit Teamname, Spielerzahl und Punkten", ask.files === 1 && renders[1]!.title === "Team Alpha" && renders[1]!.subtitle === "2 im Voice" && renders[1]!.dots === 2, JSON.stringify(renders[1]));
        check("Die Zustandskarten danach tragen kein Bild mehr", (await click(TOM, ask, "accept"), !ask.text.includes("attachment://") && ask.text.includes("Verschoben")));
        await voice(MAX, null);
    }

    {
        const { world, voice, click } = Setup({}, 20, 0, async () => {
            throw new Error("Skia kaputt");
        });

        await voice(MAX, WAIT);

        const prompt = world.messages[0]!;
        const withImage = Contents(Json(MoveChooseMessage({ userId: MAX, token: "x" }, [{ id: 1, name: "Team Alpha" }], look({ userName: MAX }), Buffer.from("png"))));

        check("Rendern schlägt fehl: Karte ohne Bild, gleicher Text", prompt.files === 0 && !prompt.text.includes("attachment://") && Contents(prompt.text).includes("wohin soll es gehen?") && prompt.text.includes("Team Move") && withImage.includes("wohin soll es gehen?"));
        await click(MAX, prompt, "pick", 1);
        check("Auch die Anfrage geht ohne Bild raus, mit Annehmen und Ablehnen", world.messages[1]!.files === 0 && world.messages[1]!.text.includes("tmove:accept") && world.messages[1]!.text.includes("tmove:deny"));
        await voice(MAX, null);
    }

    {
        const { world, voice, renders } = Setup({ image: false });

        await voice(MAX, WAIT);
        check("Bild aus: nichts gezeichnet, keine Datei", renders.length === 0 && world.messages[0]!.files === 0);
        await voice(MAX, null);
    }

    {
        const { world, config, voice, click } = Setup({ messages: { choose: { text: "Wohin, {user}?", footer: "{server}" }, ask: { text: "{user} → {team} ({members_count})", footer: "" } } });

        void config;
        await voice(MAX, WAIT);
        check("Eigener Text kommt aus den Einstellungen des Servers", Contents(world.messages[0]!.text).includes(`Wohin, <@${MAX}>?`) && Contents(world.messages[0]!.text).includes("Testserver"));
        await click(MAX, world.messages[0]!, "pick", 1);
        check("… ebenso in der Anfrage", Contents(world.messages[1]!.text).includes(`<@${MAX}> → **Team Alpha** (1)`));
        await voice(MAX, null);
    }

    {
        // 30 Teammitglieder im Voice, dazu einer, der nicht im Kader steht: gepingt werden 25.
        const { world, config, voice, click, renders } = Setup();
        const ids = Array.from({ length: 30 }, (_, index) => String(7000 + index));

        config.teams = [Team(1, "Team Alpha", { players: ids.map((discordId) => ({ discordId, role: "player" })) as never })];

        for (const id of ids) world.join(id, ALPHA_2);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        check("Ping-Grenze 25: genau 25 Nutzer erlaubt, ohne den Wartenden und ohne Fremde", ask.mentions.length === 25 && !ask.mentions.includes(MAX) && !ask.mentions.includes(LEA) && new Set(ask.mentions).size === 25, `${ask.mentions.length}`);
        check("Der Rest steht als „+5 weitere“ ohne Ping da", Contents(ask.text).includes("+5 weitere") && !Contents(ask.text).includes("<@7025>") && Contents(ask.text).includes("(30)") === false);
        check("Im Bild höchstens 8 Punkte", renders[1]!.dots === 8 && renders[1]!.subtitle === "31 im Voice", JSON.stringify(renders[1]));
        await voice(MAX, null);
    }

    {
        // Niemand im Team-Voice: wie bisher „Niemand da“.
        const { world, config, voice, click, seen } = Setup();

        world.join(LEA, null);
        void config;
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Niemand im Voice: „Niemand da“, keine Anfrage", !!seen()?.text.includes("Niemand da") && world.messages.length === 1);
        await voice(MAX, null);
    }
}

async function checkDisconnect(): Promise<void> {
    console.log("\n  — Abbruch trennt aus dem Warte-Voice —");

    {
        const { world, voice, click, open, seen } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const sent = world.messages.length;

        await click(MAX, seen()!, "cancel");
        await pause(20);
        check("„Anfrage abbrechen“ trennt aus dem Warte-Voice", world.disconnects.join() === MAX && !world.states.has(MAX), world.disconnects.join());
        check("… Anfrage zu, keine neue Nachricht, nichts verschoben", open().length === 0 && world.messages.length === sent && !world.moves.length);
    }

    {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);

        const sent = world.messages.length;

        await click(MAX, world.messages[0]!, "cancel");
        await pause(20);
        check("„Abbrechen“ in der Teamauswahl trennt ebenfalls", world.disconnects.join() === MAX && !world.states.has(MAX) && open().length === 0 && world.messages.length === sent, world.disconnects.join());
    }

    {
        const { world, voice, click, open, seen } = Setup({ mode: "accept" });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        // Schon im Warteraum weg (anderer Voice, Ereignis noch nicht da): nichts zu trennen.
        world.join(MAX, ALPHA_1);
        await click(MAX, seen()!, "cancel");
        await pause(20);
        check("Nicht mehr im Warte-Voice: kein Trennen", !world.disconnects.length && world.states.get(MAX)?.channelId === ALPHA_1 && open().length === 0 && ask.deleted);
    }

    {
        const { world, voice, click, seen } = Setup();

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await click(TOM, world.messages[1]!, "deny");
        await pause(20);
        check("Ablehnung durch das Team trennt nicht", !world.disconnects.length && world.states.get(MAX)?.channelId === WAIT && !!seen()?.text.includes("Abgelehnt"));
    }

    {
        const { world, voice, click, seen } = Setup({ timeoutSeconds: 0.05 });

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        await pause(80);
        check("Ablauf der Zeit trennt nicht", !world.disconnects.length && world.states.get(MAX)?.channelId === WAIT && !!seen()?.text.includes("Keine Antwort"));
    }

    {
        const { world, voice, click } = Setup({ mode: "auto" });

        await voice(MAX, WAIT);
        world.state.moveError = new Error("kaputt");
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Verschieben (auch gescheitert) trennt nicht", !world.disconnects.length);
    }

    {
        const { world, voice, service, click, open, seen } = Setup();
        const state = service as unknown as { open: Map<string, { state: string }> };

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const status = seen()!;

        state.open.get(`${GUILD}:${MAX}`)!.state = "moving";
        await click(MAX, status, "cancel");
        await pause(20);
        check("Abbrechen bei „moving“ ändert nichts", !world.disconnects.length && open().length === 1 && world.states.get(MAX)?.channelId === WAIT);
    }

    {
        const { world, voice, click, open, seen } = Setup({}, 20, 60_000);

        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        world.state.disconnectError = Object.assign(new Error("Missing Permissions"), { code: 50013 });
        world.state.lacking.set(WAIT, PermissionFlagsBits.MoveMembers);

        const note = await click(MAX, seen()!, "cancel");

        await pause(20);
        check("Trennen scheitert (kein Recht): Anfrage trotzdem zu, kein Absturz", open().length === 0 && !world.disconnects.length);
        check("… die Person bekommt einen Hinweis mit dem fehlenden Recht", note.includes("nicht aus dem Warteraum trennen") && note.includes("Mitglieder verschieben"), note);

        const sent = world.messages.length;

        world.state.disconnectError = null;
        world.state.lacking.delete(WAIT);
        await voice(MAX, null);
        await voice(MAX, WAIT);
        await pause(20);
        check("Abklingzeit gilt trotzdem", world.messages.length === sent);
    }

    {
        const { world, voice, click, open } = Setup({}, 20, 60_000);

        await voice(MAX, WAIT);
        world.state.disconnectError = new Error("Unknown");

        const note = await click(MAX, world.messages[0]!, "cancel");

        check("Anderer Fehler: Hinweis ohne Rechte-Behauptung", open().length === 0 && note.includes("nicht aus dem Warteraum trennen") && !note.includes("Mitglieder verschieben"), note);
    }

    {
        const { world, voice, click, open } = Setup({}, 20, 60_000);

        await voice(MAX, WAIT);

        const note = await click(MAX, world.messages[0]!, "cancel");

        check("Klappt das Trennen, gibt es keinen Hinweis", note === "" && open().length === 0 && world.disconnects.join() === MAX, note);
    }

    {
        // Auswahl per DM: keine Gilde in der Interaktion, das Mitglied kommt über Gilde und Kennung.
        const { world, voice, click, open } = Setup({ delivery: "dm" });

        await voice(MAX, WAIT);

        const dm = world.messages[0]!;

        await click(MAX, dm, "cancel");
        await pause(20);
        check("DM: Abbrechen trennt aus dem Warte-Voice", dm.deleted && open().length === 0 && world.disconnects.join() === MAX && !world.states.has(MAX), world.disconnects.join());
    }

    {
        const { world, voice, click } = Setup({ delivery: "dm" }, 20, 60_000);

        await voice(MAX, WAIT);
        world.state.disconnectError = Object.assign(new Error("Missing Permissions"), { code: 50013 });

        const note = await click(MAX, world.messages[0]!, "cancel");

        check("DM: Trennen scheitert → Hinweis in der DM-Antwort", note.includes("nicht aus dem Warteraum trennen"), note);
    }

    // Warteraum verlassen, während die erste Status-Antwort entsteht: sie darf nicht stehen bleiben.
    // Das followUp hängt an einem Tor, das der Test selbst öffnet - das Verlassen passiert sicher dazwischen.
    for (const [name, team] of [
        ["Ask (Wartestatus)", 1],
        ["Retry (Niemand da, erster Wechsel zu ephemer)", 2],
        ["Ask (Team gelöscht, Liste neu)", 99],
    ] as const) {
        const { world, voice, click, open } = Setup();

        await voice(MAX, WAIT);

        let enter = () => {};
        let openGate = () => {};
        const entered = new Promise<void>((resolve) => (enter = resolve));
        const release = new Promise<void>((resolve) => (openGate = resolve));

        world.state.gate = { entered, enter, release, open: openGate };

        const picking = click(MAX, world.messages[0]!, "pick", team);

        await entered;
        await voice(MAX, null);
        openGate();
        await picking;
        await pause(30);
        check(`Abbruch während Show() in ${name}: Status-Antwort wird gelöscht`, world.ephemerals.length === 1 && world.ephemerals.every((message) => message.deleted) && open().length === 0, JSON.stringify(world.ephemerals.map((message) => message.deleted)));
    }
}

async function checkTesters(): Promise<void> {
    console.log("\n  — Developer und Dev-Tester —");

    for (const [name, id, setup] of [
        ["Dev-Tester", DEVTESTER, (config: { testers: string[] }) => config.testers.push(DEVTESTER)],
        ["Developer", DEVELOPER, (config: { devIds: string[] }) => config.devIds.push(DEVELOPER)],
    ] as const) {
        const { world, config, voice, click, seen } = Setup();

        // Lea und Tom verlassen den Voice; nur der Tester sitzt im Team-Call.
        world.join(LEA, null);
        setup(config as never);
        world.join(id, ALPHA_1);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        check(`${name} im Team-Voice ohne Kader: Voice zählt als belegt, Anfrage geht dorthin`, !!ask && ask.channelId === ALPHA_1 && !!seen()?.text.includes("Warte auf Team Alpha"));
        check(`${name} wird gepingt`, ask.mentions.includes(id), ask.mentions.join());
        check("Ein normaler Nicht-Kader-Nutzer darf weiterhin nicht", (await click(FREMD, ask, "accept")).includes("Annehmen dürfen nur Teammitglieder") && !world.moves.length);
        await click(id, ask, "accept");
        check(`${name} darf annehmen: verschoben`, world.moves.join() === `${MAX}>${ALPHA_1}` && !!seen()?.text.includes("Verschoben"), world.moves.join());
    }

    {
        // Ablehnen darf er auch; sitzt er nicht im Team-Voice, zählt er nicht.
        const { world, config, voice, click, seen } = Setup();

        config.testers.push(DEVTESTER);
        world.join(DEVTESTER, ALPHA_1);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        world.join(DEVTESTER, WAIT);
        check("Dev-Tester außerhalb des Team-Voice darf nicht", (await click(DEVTESTER, ask, "deny")).includes("dürfen nur Teammitglieder") && !seen()?.text.includes("Abgelehnt"));
        world.join(DEVTESTER, ALPHA_1);
        await click(DEVTESTER, ask, "deny");
        check("Im Team-Voice darf er ablehnen", !!seen()?.text.includes("Abgelehnt") && !world.moves.length);
    }

    {
        // Der Anfragende selbst: kein Ping, keine Entscheidung.
        const { world, config, voice, click, seen } = Setup();

        world.join(LEA, null);
        config.testers.push(DEVTESTER);
        world.join(ALPHA_1, null);
        world.join(DEVTESTER, ALPHA_1);
        await voice(DEVTESTER, WAIT);
        world.join(MAX, ALPHA_2);
        await click(DEVTESTER, world.messages[0]!, "pick", 1);

        const ask = world.messages[1];

        check("Nur der Anfragende ist Tester: Voice mit anderem Spieler wird gefragt, ohne Selbst-Ping", !!ask && !ask.mentions.includes(DEVTESTER), ask?.mentions.join());
        check("… und er entscheidet nicht über die eigene Anfrage", !!ask && (await click(DEVTESTER, ask, "accept")).includes("eigene Anfrage") && !world.moves.length && !!seen());
    }

    {
        const { world, config, voice, click } = Setup();

        world.join(LEA, null);
        config.devIds.push(DEVELOPER);
        config.testers.push(DEVTESTER);
        config.dbDown = true;
        world.join(DEVTESTER, ALPHA_1);
        world.join(DEVELOPER, ALPHA_1);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        check("Datenbank weg: nur Developer aus der Env, kein Absturz", ask.mentions.includes(DEVELOPER) && !ask.mentions.includes(DEVTESTER), ask.mentions.join());
    }

    {
        const { world, config, service, voice, click } = Setup();
        let queries = 0;
        const db = (service as unknown as { client: { databaseService: { Query: () => Promise<unknown[]> } } }).client.databaseService;
        const query = db.Query;

        db.Query = async () => {
            queries++;

            return query();
        };
        config.testers.push(DEVTESTER);
        world.join(DEVTESTER, ALPHA_1);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);

        const ask = world.messages[1]!;

        await click(FREMD, ask, "accept");
        await click(FREMD, ask, "deny");
        await click(DEVTESTER, ask, "deny");
        check("Dev-Tester-Liste wird gemerkt, nicht pro Klick geladen", queries === 1, String(queries));
    }

    {
        const { world, voice, click } = Setup();

        world.join(LEA, null);
        world.join(FREMD, ALPHA_1);
        await voice(MAX, WAIT);
        await click(MAX, world.messages[0]!, "pick", 1);
        check("Normale Nutzer im Voice: „Niemand da“ gilt unverändert nicht, aber ohne Kader kein Ping", world.messages[1]?.mentions.length === 0);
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
    await checkDelivery();
    await checkDisconnect();
    await checkTesters();
    await checkCards();

    console.log(failures === 0 ? "\n✅ Alle Prüfungen bestanden.\n" : `\n❌ ${failures} Prüfung(en) fehlgeschlagen.\n`);

    process.exit(failures > 0 ? 1 : 0);
}

void main();
