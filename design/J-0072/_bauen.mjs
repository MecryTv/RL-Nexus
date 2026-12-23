// J-0072: baut die Entwürfe der Discord-Nachrichten und Karten (statisches HTML, ohne Skripte).
// Aufruf (aus dem Arbeitsordner): node design/J-0072/_bauen.mjs
// Schreibt nur unter design/J-0072/. Produktcode bleibt unberührt. Schriften stammen aus den Dateien des Bots.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FONTDIR = join(HERE, "..", "..", "Discord Bot", "nginx", "ersatzseite");
const font = (file, family, weight) => `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/woff2;base64,${readFileSync(join(FONTDIR, file)).toString("base64")}) format("woff2")}`;
const FONTS = [font("orbitron-700.woff2", "Orbitron", 700), font("oxanium-700.woff2", "Oxanium", 700), font("oxanium-800.woff2", "Oxanium", 800), font("rajdhani-600.woff2", "Rajdhani", 600), font("rajdhani-700.woff2", "Rajdhani", 700)].join("\n");

mkdirSync(join(HERE, "karten"), { recursive: true });

/* ---------- Beispieldaten ---------- */
const TEAM = "RLN Phoenix";
const SERVER = "RL Nexus";
const PLAYER = "Kaito";
const COLOR = "#ff7a1a";
const BLUE = "#5865f2", GREEN = "#57f287", YELLOW = "#fee75c";
const MIN = 1, MAX = 3000;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>");

/* ---------- Teamlogo (Platzhalter) ---------- */
const logo = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="Teamlogo"><rect width="100" height="100" rx="18" fill="#121a24"/><path d="M50 12 84 31v38L50 88 16 69V31z" fill="${COLOR}"/><path d="M50 22 75 36v28L50 78 25 64V36z" fill="#121a24"/><text x="50" y="62" text-anchor="middle" font-family="Orbitron" font-weight="700" font-size="30" fill="#f2f4f7">P</text></svg>`;

const nf = (n) => new Intl.NumberFormat("de-DE").format(n);

/* ---------- Willkommens-Bildkarte (1000 × 360, wie TeamCard) ---------- */
const WK_CSS = `
.wk{position:relative;width:1000px;height:360px;background:#070b10;overflow:hidden;font-family:Rajdhani,sans-serif;color:#f2f4f7;border-radius:0}
.wk *{box-sizing:border-box}
.wk .pic{position:absolute;inset:0;background:linear-gradient(115deg,#223a5e 0%,#3a2150 55%,#12303a 100%)}
.wk .dim{position:absolute;inset:0;background:rgba(5,8,12,.72)}
.wk .glow{position:absolute;inset:0;background:radial-gradient(circle at 92% -8%,${COLOR}4d 0,transparent 520px)}
.wk .red{position:absolute;inset:0;background:radial-gradient(circle at 0% 100%,rgba(255,30,45,.10) 0,transparent 420px)}
.wk .lines{position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0 1px,transparent 1px 4px)}
.wk .rand{position:absolute;inset:0;border:1px solid ${COLOR}73}
.wk .bar{position:absolute;left:0;top:0;bottom:0;width:7px;background:${COLOR}}
.wk .lg{position:absolute;left:44px;top:110px;width:140px;height:140px}
.wk .kopf{position:absolute;left:210px;top:34px;font-weight:700;font-size:15px;letter-spacing:3px;color:#c9d1dc;text-transform:uppercase;line-height:20px}
.wk .team{position:absolute;left:210px;top:56px;width:740px;font-family:Oxanium,sans-serif;font-weight:800;font-size:44px;line-height:52px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wk .name{position:absolute;left:210px;top:110px;width:740px;font-family:Oxanium,sans-serif;font-weight:700;font-size:28px;line-height:34px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wk .chips{position:absolute;left:210px;top:154px;display:flex;gap:10px}
.wk .chip{height:26px;padding:0 12px;border-radius:13px;background:${COLOR}24;border:1px solid ${COLOR}59;font-weight:700;font-size:13px;letter-spacing:2px;line-height:24px;color:#c9d1dc;text-transform:uppercase}
.wk .chip.warte{background:rgba(255,255,255,.06);border-color:rgba(255,255,255,.18)}
.wk .tiles{position:absolute;left:210px;top:200px;display:flex;gap:14px}
.wk .tile{position:relative;width:172px;height:92px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);padding:10px 14px}
.wk .tile.leer{border-style:dashed;border-color:rgba(255,255,255,.22)}
.wk .tile .m{font-weight:700;font-size:15px;color:#a8b0bc;letter-spacing:2px;line-height:18px;text-transform:uppercase}
.wk .tile .w{position:absolute;left:14px;top:34px;font-family:Orbitron,sans-serif;font-weight:700;font-size:34px;line-height:42px;color:#f2f4f7}
.wk .tile .r{position:absolute;left:14px;top:72px;font-weight:600;font-size:13px;color:#a8b0bc;line-height:16px}
.wk .tile .badge{position:absolute;right:10px;top:6px;width:44px;height:44px;object-fit:contain}
.wk.d .tiles{gap:12px}
.wk.d .tile{width:176px}
.wk.d .tile.avg{background:${COLOR}24;border-color:${COLOR}73}
.wk.d .tile.avg.leer{border-style:dashed}
.wk.d .tile.nicht{background:transparent;border:1px dotted rgba(255,255,255,.28)}
.wk.d .tile.nicht .w{color:#a8b0bc}
.wk.c .tile{height:100px;top:0}
.wk.c .tiles{top:196px}
.wk.c .tile .r{top:76px}
.wk .zeile{position:absolute;left:210px;top:208px;font-family:Orbitron,sans-serif;font-weight:700;font-size:26px;line-height:36px;color:#f2f4f7;white-space:nowrap}
.wk .zeile i{font-style:normal;font-family:Rajdhani,sans-serif;font-weight:700;font-size:15px;letter-spacing:2px;color:#a8b0bc;margin:0 8px 0 18px}
.wk .zeile i:first-child{margin-left:0}
.wk .zeile.warte{font-family:Rajdhani,sans-serif;font-weight:700;font-size:22px;color:#c9d1dc;letter-spacing:1px}
.wk .fuss{position:absolute;left:210px;right:44px;bottom:22px;display:flex;justify-content:space-between;font-weight:600;font-size:16px;color:#a8b0bc;line-height:20px}
`;

/* Echte Rang-Symbole aus dem Bot (Dashboard-Bilder). Die Zuordnung Wert -> Rang ist hier nur Beispiel. */
const RANKDIR = join(HERE, "..", "..", "Discord Bot", "src", "dashboard", "public", "assets", "images", "rocketleague", "rlranks", "small");
const EX = { 1210: ["Diamond 3", "Diamond III"], 1411: ["Champion 1", "Champion I"], 1424: ["Champion 1", "Champion I"], 1450: ["Champion 1", "Champion I"], 1531: ["Champion 2", "Champion II"], 1612: ["Champion 3", "Champion III"] };
const icon = (mmr) => `<img class="badge" width="44" height="44" alt="" src="data:image/webp;base64,${readFileSync(join(RANKDIR, EX[mmr][0] + ".webp")).toString("base64")}">`;

/* Zustände der Variante D: 1v1, 2v2, 3v3 immer sichtbar. null = in diesem Server nicht gefragt, "w" = ausstehend. */
const D_STATES = {
  wtsi: { titel: "WTSI: 2v2 und 3v3 gefragt, 1v1 ist schon vorhanden und wird mitgezeigt", modes: [["1v1", 1210], ["2v2", 1450], ["3v3", 1612]], avg: 1424 },
  wtsi0: { titel: "WTSI: 1v1 ist nicht vorhanden", modes: [["1v1", "e"], ["2v2", 1450], ["3v3", 1612]], avg: 1531 },
  formel: { titel: "Formel mit 1v1 und 3v3 (2v2 nicht gefragt)", modes: [["1v1", 1210], ["2v2", "n"], ["3v3", 1612]], avg: 1411 },
  alle: { titel: "Formel mit allen drei Modi", modes: [["1v1", 1210], ["2v2", 1450], ["3v3", 1612]], avg: 1424 },
  warte: { titel: "Peaks ausstehend (nichts vorhanden)", modes: [["1v1", "e"], ["2v2", "w"], ["3v3", "w"]], avg: null },
};

function wk(variant, state) {
  const modes = [["2v2", 1450], ["3v3", 1612]];
  const warte = state === "warte";
  let mitte;
  if (variant === "a") {
    mitte = warte
      ? `<div class="zeile warte">Peaks ausstehend</div>`
      : `<div class="zeile">${modes.map(([m, v]) => `<i>${m}</i>${nf(v)}`).join("")}</div>`;
  } else if (variant === "d") {
    const st = D_STATES[state];
    const leer = { n: "nicht gefragt", e: "nicht eingetragen", w: "ausstehend" };
    mitte = `<div class="tiles">${st.modes.map(([m, v]) => typeof v === "number"
      ? `<div class="tile"><div class="m">${m}</div><div class="w">${nf(v)}</div>${icon(v)}<div class="r">${EX[v][1]}</div></div>`
      : `<div class="tile ${v === "w" ? "leer" : "nicht"}"><div class="m">${m}</div><div class="w">–</div><div class="r">${leer[v]}</div></div>`).join("")}${st.avg
      ? `<div class="tile avg"><div class="m">Schnitt</div><div class="w">${nf(st.avg)}</div>${icon(st.avg)}<div class="r">${EX[st.avg][1]}</div></div>`
      : `<div class="tile avg leer"><div class="m">Schnitt</div><div class="w">–</div><div class="r">ausstehend</div></div>`}</div>`;
  } else {
    mitte = `<div class="tiles">${modes.map(([m, v]) => `<div class="tile${warte ? " leer" : ""}"><div class="m">${m}</div><div class="w">${warte ? "–" : nf(v)}</div>${variant === "c" && !warte ? `${icon(v)}<div class="r">${EX[v][1]}</div>` : ""}</div>`).join("")}</div>`;
  }
  const kls = variant === "c" ? " c" : variant === "d" ? " c d" : "";
  const warteChip = warte && variant !== "a";
  return `<div class="wk${kls}" role="img" aria-label="Willkommenskarte"><div class="pic"></div><div class="dim"></div><div class="glow"></div><div class="red"></div><div class="lines"></div><div class="rand"></div><div class="bar"></div>
<div class="lg">${logo(140)}</div><div class="kopf">Willkommen im Team</div><div class="team">${esc(TEAM)}</div><div class="name">${esc(PLAYER)}</div>
<div class="chips"><span class="chip">Spieler</span>${warteChip ? `<span class="chip warte">Peaks ausstehend</span>` : ""}</div>${mitte}
<div class="fuss"><span>${esc(SERVER)}</span><span>23.12.2026</span></div></div>`;
}

const altText = (state) => {
  const kopf = `Willkommenskarte: ${PLAYER} ist jetzt Spieler im Team ${TEAM} auf ${SERVER}.`;
  if (state === "warte") return `${kopf} Peaks ausstehend. Durchschnitt ausstehend.`;
  if (state === "wtsi") return `${kopf} Peaks: 1v1 1.210 (Diamond III), 2v2 1.450 (Champion I), 3v3 1.612 (Champion III). Durchschnitt 1.424 (Champion I).`;
  if (state === "wtsi0") return `${kopf} Peaks: 2v2 1.450 (Champion I), 3v3 1.612 (Champion III). 1v1 nicht eingetragen. Durchschnitt 1.531 (Champion II).`;
  if (state === "formel") return `${kopf} Peaks: 1v1 1.210 (Diamond III), 3v3 1.612 (Champion III). 2v2 nicht gefragt. Durchschnitt 1.411 (Champion I).`;
  if (state === "alle") return `${kopf} Peaks: 1v1 1.210 (Diamond III), 2v2 1.450 (Champion I), 3v3 1.612 (Champion III). Durchschnitt 1.424 (Champion I).`;
  return `${kopf} Peaks: 2v2 1.450, 3v3 1.612.`;
};

/* ---------- Discord-Oberfläche (Mock) ---------- */
const DC_CSS = `
.dc{background:#313338;border-radius:8px;overflow:hidden;font-family:"gg sans","Segoe UI",Arial,sans-serif;color:#dbdee1;font-size:15px;line-height:1.35;max-width:640px;box-shadow:0 0 0 1px rgba(255,255,255,.06)}
.dc .kopf{padding:10px 16px;background:#2b2d31;font-size:13px;color:#b5bac1;border-bottom:1px solid #1f2023;display:flex;gap:8px;align-items:center}
.dc .kopf b{color:#f2f3f5}
.dc .msg{display:flex;gap:14px;padding:12px 16px}
.dc .av{flex:none;width:40px;height:40px;border-radius:50%;background:#5865f2;color:#fff;display:grid;place-items:center;font-weight:700;font-size:15px}
.dc .body{min-width:0;flex:1}
.dc .wer{font-weight:600;color:#f2f3f5;font-size:15px}
.dc .tag{display:inline-block;margin-left:6px;padding:0 5px;border-radius:3px;background:#5865f2;color:#fff;font-size:10px;font-weight:600;vertical-align:1px;line-height:15px}
.dc .zeit{margin-left:8px;font-size:12px;color:#949ba4}
.dc .eph{margin-top:6px;font-size:12px;color:#949ba4}
.dc .plain{margin:2px 0 6px;font-size:15px}
.cv2{position:relative;margin-top:6px;padding:14px 16px 14px 18px;border-radius:8px;background:#2b2d31;border:1px solid #1f2023;overflow:hidden;max-width:520px}
.cv2::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--ac)}
.cv2 .row{display:flex;gap:14px;align-items:flex-start;justify-content:space-between}
.cv2 .row>div{min-width:0}
.cv2 .th{flex:none}
.cv2 .th svg{display:block;border-radius:8px}
.cv2 .ti{font-weight:700;font-size:16px;color:#f2f3f5}
.cv2 .su{font-size:12px;color:#949ba4;margin-top:1px;margin-bottom:6px}
.cv2 .tx{margin-top:6px;color:#dbdee1;white-space:pre-line}
.cv2 .tx:first-child{margin-top:0}
.cv2 ul{margin:6px 0 0;padding-left:20px}
.cv2 li{margin:2px 0}
.cv2 .st{margin-top:8px;font-size:12px;color:#949ba4}
.cv2 hr{border:0;border-top:1px solid #3f4147;margin:10px 0}
.cv2 .media{margin-top:10px;border-radius:6px;overflow:hidden;line-height:0}
.cv2 .media .fit{width:488px;height:176px;position:relative}
.cv2 .media .fit>div{transform:scale(.488);transform-origin:0 0}
.btn{display:inline-block;margin-top:10px;padding:0 14px;height:32px;line-height:32px;border-radius:4px;font-size:14px;font-weight:500;color:#fff;background:#5865f2;white-space:nowrap}
.btn.sek{background:#4e5058}
.btn.link{background:#4e5058}
.btn.link::after{content:" ↗";font-size:12px}
.btn.alt{opacity:.55}
.cv2 .alt{margin-top:8px;font-size:12px;color:#949ba4}
.mdl{background:rgba(0,0,0,.55);padding:26px 16px;border-radius:8px}
.mdl .box{margin:0 auto;width:440px;max-width:100%;background:#313338;border-radius:6px;color:#dbdee1;font-family:"gg sans","Segoe UI",Arial,sans-serif;font-size:14px;box-shadow:0 8px 30px rgba(0,0,0,.5)}
.mdl .mh{padding:16px 16px 4px;font-size:20px;font-weight:700;color:#f2f3f5}
.mdl .mb{padding:8px 16px 4px}
.mdl .mt{margin:2px 0 12px;color:#dbdee1}
.mdl label{display:block;font-size:12px;font-weight:700;color:#b5bac1;text-transform:uppercase;letter-spacing:.02em}
.mdl .d{font-size:12px;color:#949ba4;margin:2px 0 6px}
.mdl .in{background:#1e1f22;border-radius:4px;height:40px;padding:0 10px;line-height:40px;color:#dbdee1;margin-bottom:14px;border:1px solid transparent}
.mdl .in.ph{color:#6d6f78}
.mdl .in.bad{border-color:#fee75c}
.mdl .mf{margin:0 0 14px;color:#949ba4;font-size:13px}
.mdl .ft{display:flex;justify-content:flex-end;gap:10px;padding:14px 16px;background:#2b2d31;border-radius:0 0 6px 6px}
.mdl .ft span{padding:8px 16px;border-radius:3px;font-weight:500}
.mdl .ft .ab{color:#f2f3f5}
.mdl .ft .ok{background:#5865f2;color:#fff}
`;

/** Eine Components-V2-Karte. */
function card(o) {
  const ac = o.color ?? BLUE;
  const kopf = o.title ? `<div class="ti">${md(o.title)}</div>${o.sub ? `<div class="su">${md(o.sub)}</div>` : ""}` : "";
  const links = `${kopf}${o.text ? `<div class="tx">${md(o.text)}</div>` : ""}`;
  const innen = o.thumb ? `<div class="row"><div>${links}</div><div class="th">${o.thumb}</div></div>` : links;
  const liste = o.list?.length ? `<ul>${o.list.map((l) => `<li>${md(l)}</li>`).join("")}</ul>` : "";
  const sub = (o.subtext ?? []).map((s) => `<div class="st">${md(s)}</div>`).join("");
  const medien = o.media ? `<div class="media">${o.media}</div>` : "";
  const trenn = o.sep ? "<hr>" : "";
  const knopf = o.button ? `<div><span class="btn ${o.button.tone ?? ""}${o.button.link ? " link" : ""}">${esc(o.button.label)}</span></div>` : "";
  return `<div class="cv2" style="--ac:${ac}">${innen}${liste}${sub}${medien}${trenn}${o.after ?? ""}${knopf}</div>`;
}

const bild = (variant, state) => `<div class="fit">${wk(variant, state)}</div>`;

function dm(inhalt, o = {}) {
  return `<div class="dc"><div class="kopf">${o.kopf ?? `Direktnachricht · <b>RL Nexus Bot</b>`}</div><div class="msg"><div class="av">RL</div><div class="body"><div><span class="wer">RL Nexus Bot</span><span class="tag">APP</span><span class="zeit">${o.zeit ?? "23.12.2026"}</span></div>${o.plain ? `<div class="plain">${md(o.plain)}</div>` : ""}${inhalt}${o.eph ? `<div class="eph">Nur für dich sichtbar</div>` : ""}</div></div></div>`;
}
const kanal = (inhalt, o = {}) => dm(inhalt, { ...o, kopf: `<b># team-phoenix</b> · Teamkanal` });

function modal(o) {
  const felder = o.felder.map((f) => `<label>${esc(f.label)}</label><div class="d">${esc(f.desc)}</div><div class="in${f.val ? "" : " ph"}${f.bad ? " bad" : ""}">${esc(f.val ?? f.ph)}</div>`).join("");
  return `<div class="mdl"><div class="box"><div class="mh">${esc(o.titel)}</div><div class="mb"><div class="mt">${md(o.kopf)}</div>${felder}${o.fuss ? `<div class="mf">${md(o.fuss)}</div>` : ""}</div><div class="ft"><span class="ab">Abbrechen</span><span class="ok">Absenden</span></div></div></div>`;
}

/* ---------- Texte je Variante ---------- */
const WTSI = ["2v2", "3v3"];
const FORMEL = ["1v1", "3v3"];
const bold = (a) => a.map((m) => `**${m}**`);
const mmrZeile = (v) => `**2v2** ${nf(v[0])} · **3v3** ${nf(v[1])}`;

const VAR_D_ZEILEN = { wtsi: "Peaks: **1v1** 1.210 · **2v2** 1.450 · **3v3** 1.612
Durchschnitt: **1.424**", wtsi0: "Peaks: **2v2** 1.450 · **3v3** 1.612
Durchschnitt: **1.531**", formel: "Peaks: **1v1** 1.210 · **3v3** 1.612
Durchschnitt: **1.411**", alle: "Peaks: **1v1** 1.210 · **2v2** 1.450 · **3v3** 1.612
Durchschnitt: **1.424**", warte: "Peaks: ausstehend" };
const VAR = {
  a: {
    name: "A · Kompakt",
    satz: "Kürzeste Texte, eine Karte pro Schritt, Peaks in der Bildkarte als eine Zeile.",
    ask: (modes) => card({ title: `🎮 Willkommen im Team ${TEAM}`, sub: SERVER, text: "Du bist jetzt Spieler im Kader. Trag deine Peak Ranks ein:", list: bold(modes), subtext: [`Peak = deine höchste MMR im Modus, von ${MIN} bis ${nf(MAX)}.`], button: { label: "Peaks eintragen", tone: "" } }),
    modalKopf: `**${TEAM}** · trag je Modus deine höchste MMR ein.`,
    modalFuss: "Du kannst die Werte später ändern.",
    label: (m) => `Peak ${m}`,
    desc: () => `Zahl von ${MIN} bis ${nf(MAX)}`,
    ok: () => card({ color: GREEN, title: "✅ Peaks gespeichert", sub: SERVER, text: mmrZeile([1450, 1612]), subtext: ["Der Kader ist aktualisiert. Quelle: deine Angabe."], button: { label: "Peaks ändern", tone: "sek" } }),
    fehler: (zeilen, extra) => card({ color: YELLOW, text: zeilen.length > 1 ? undefined : zeilen[0], list: zeilen.length > 1 ? zeilen : undefined, button: { label: "Noch einmal" }, ...extra }),
    erinnerung: () => card({ text: `Für deinen Platz im Team **${TEAM}** fehlen noch deine Peak Ranks.`, button: { label: "Peaks eintragen" } }),
    fertig: () => card({ color: GREEN, text: `Schon erledigt, danke. Eingetragen: ${mmrZeile([1450, 1612])}.` }),
    willkommen: (state) => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.`, media: bild("a", state) }),
    hinweis: () => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.`, media: bild("a", "warte"), subtext: ["Peaks ausstehend. Ein Captain kann sie im Dashboard eintragen."] }),
  },
  b: {
    name: "B · Ausführlich",
    satz: "Erklärt jeden Schritt, nennt die Quelle und den Weg zum Ändern, Werte stehen zusätzlich als Text im Kanal.",
    ask: (modes) => card({ title: `🎮 Willkommen im Team ${TEAM}`, sub: SERVER, text: "Du bist jetzt als Spieler im Kader. Trag deine Peak Ranks ein, damit der Kader stimmt:", list: modes.map((m) => `**${m}**: deine höchste MMR, Zahl von ${MIN} bis ${nf(MAX)}`), subtext: ["Peak = deine höchste MMR im Modus. Die Zahl kommt von dir, du kannst sie später mit „Peaks ändern“ korrigieren."], button: { label: "Peaks eintragen" } }),
    modalKopf: `**${TEAM}** · trag je Modus deine höchste MMR ein.`,
    modalFuss: "Du kannst die Werte später ändern: Knopf „Peaks ändern“ unter der Bestätigung.",
    label: (m) => `Peak ${m}`,
    desc: (m) => `Deine höchste MMR im ${m}, ganze Zahl von ${MIN} bis ${nf(MAX)}`,
    ok: () => card({ color: GREEN, title: "✅ Peaks gespeichert", sub: SERVER, text: "Das hast du für **" + TEAM + "** eingetragen:", list: ["**2v2** 1.450", "**3v3** 1.612"], subtext: ["Der Kader ist aktualisiert. Quelle: deine Angabe.", "Stimmt etwas nicht? Mit „Peaks ändern“ trägst du die Werte neu ein."], button: { label: "Peaks ändern", tone: "sek" } }),
    fehler: (zeilen, extra) => card({ color: YELLOW, title: "⚠️ Nichts gespeichert", text: zeilen.length > 1 ? "Diese Werte passen noch nicht:" : zeilen[0], list: zeilen.length > 1 ? zeilen : undefined, subtext: ["Deine richtigen Eingaben bleiben beim nächsten Öffnen stehen."], button: { label: "Noch einmal" }, ...extra }),
    erinnerung: () => card({ text: `Für deinen Platz im Team **${TEAM}** fehlen noch deine Peak Ranks.`, subtext: ["Erste Nachricht am 20.12."], button: { label: "Peaks eintragen" } }),
    fertig: () => card({ color: GREEN, title: "✅ Schon erledigt, danke.", text: `Eingetragen: ${mmrZeile([1450, 1612])}.` }),
    willkommen: (state) => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.${state === "warte" ? "" : "\nPeaks: **2v2** 1.450 · **3v3** 1.612"}`, media: bild("b", state) }),
    hinweis: () => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.\nPeaks: ausstehend`, media: bild("b", "warte") }) +
      card({ color: YELLOW, title: "Peaks ausstehend", text: "Der neue Spieler hat keine DMs offen. Ein Captain kann die Peaks im Dashboard eintragen.", button: { label: "Im Dashboard", link: true } }),
  },
  c: {
    name: "C · Mit Bildern",
    satz: "Teamlogo als Bild neben dem Text, Rang-Symbole mit Rangname in der Willkommenskarte, Hinweis fest in der Kanalkarte.",
    ask: (modes) => card({ title: `🎮 Willkommen im Team ${TEAM}`, sub: SERVER, text: "Du bist jetzt Spieler im Kader. Trag deine Peak Ranks ein:", list: bold(modes), subtext: [`Peak = deine höchste MMR im Modus, von ${MIN} bis ${nf(MAX)}.`], thumb: logo(72), button: { label: "Peaks eintragen" } }),
    modalKopf: `**${TEAM}** · trag je Modus deine höchste MMR ein.`,
    modalFuss: "Du kannst die Werte später ändern.",
    label: (m) => `Peak ${m}`,
    desc: () => `Zahl von ${MIN} bis ${nf(MAX)}`,
    ok: () => card({ color: GREEN, title: "✅ Peaks gespeichert", sub: SERVER, text: mmrZeile([1450, 1612]), subtext: ["Der Kader ist aktualisiert. Quelle: deine Angabe."], thumb: logo(72), button: { label: "Peaks ändern", tone: "sek" } }),
    fehler: (zeilen, extra) => card({ color: YELLOW, text: zeilen.length > 1 ? undefined : zeilen[0], list: zeilen.length > 1 ? zeilen : undefined, button: { label: "Noch einmal" }, ...extra }),
    erinnerung: () => card({ text: `Für deinen Platz im Team **${TEAM}** fehlen noch deine Peak Ranks.`, thumb: logo(56), button: { label: "Peaks eintragen" } }),
    fertig: () => card({ color: GREEN, text: `Schon erledigt, danke. Eingetragen: ${mmrZeile([1450, 1612])}.`, thumb: logo(56) }),
    willkommen: (state) => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.`, media: bild("c", state) }),
    hinweis: () => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.`, media: bild("c", "warte"), sep: true, subtext: ["Peaks ausstehend: Der Spieler hat keine DMs offen. Ein Captain kann sie im Dashboard eintragen."] }),
  },
  d: {
    name: "D · Ausarbeitung (Wahl)",
    satz: "Gewählte Richtung: Willkommenskarte mit 1v1 (wenn vorhanden), 2v2, 3v3, Durchschnitt und Rang-Logo. DM mit Teamlogo, klarem Ablauf und Hinweis auf die Karte im Teamkanal.",
    ask: (modes) => card({ title: `🎮 Willkommen im Team ${TEAM}`, sub: SERVER, text: "Du bist jetzt als Spieler im Kader. Trag deine Peak Ranks ein, damit der Kader stimmt:", list: modes.map((m) => `**${m}**: deine höchste MMR, z. B. 1.450`), subtext: [`Zahl von ${MIN} bis ${nf(MAX)}. Ohne Eingabe bleibt dein Platz im Kader bestehen.`, "Danach steht deine Willkommenskarte im Teamkanal. Ändern kannst du die Werte später mit „Peaks ändern“."], thumb: logo(72), button: { label: "Peaks eintragen" } }),
    modalKopf: `**${TEAM}** · trag je Modus deine höchste MMR ein.`,
    modalFuss: "Du kannst die Werte später ändern.",
    label: (m) => `Peak ${m}`,
    desc: (m) => `Deine höchste MMR im ${m}, ${MIN} bis ${nf(MAX)}`,
    ok: () => card({ color: GREEN, title: "✅ Peaks gespeichert", sub: SERVER, text: `Das steht jetzt für **${TEAM}** im Kader:`, list: ["**2v2** 1.450", "**3v3** 1.612"], subtext: ["Durchschnitt: **1.531**. Deine Willkommenskarte steht in <#team-phoenix>.", "Quelle: deine Angabe."], thumb: logo(72), button: { label: "Peaks ändern", tone: "sek" } }),
    fehler: (zeilen, extra) => card({ color: YELLOW, title: "⚠️ Nichts gespeichert", text: zeilen.length > 1 ? "Diese Werte passen noch nicht:" : zeilen[0], list: zeilen.length > 1 ? zeilen : undefined, subtext: [`Erlaubt ist eine ganze Zahl von ${MIN} bis ${nf(MAX)}. Richtige Eingaben bleiben stehen.`], button: { label: "Noch einmal" }, ...extra }),
    erinnerung: () => card({ text: `Für deinen Platz im Team **${TEAM}** fehlen noch deine Peak Ranks:`, list: bold(WTSI), subtext: ["Erste Nachricht am 20.12."], thumb: logo(56), button: { label: "Peaks eintragen" } }),
    fertig: () => card({ color: GREEN, text: `Schon erledigt, danke. Eingetragen: ${mmrZeile([1450, 1612])}.`, subtext: ["Durchschnitt: **1.531**."], thumb: logo(56) }),
    willkommen: (state) => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.
${VAR_D_ZEILEN[state]}`, media: bild("d", state) }),
    hinweis: () => card({ text: `Willkommen im Team **${TEAM}**, ${PLAYER}.
${VAR_D_ZEILEN.warte}`, media: bild("d", "warte"), sep: true, subtext: ["Der Spieler hat keine DMs offen. Ein Captain kann die Peaks im Dashboard eintragen."] }),
  },
};

/* ---------- Seite je Variante ---------- */
const PAGE_CSS = `
*{box-sizing:border-box}
body{margin:0;background:#1a1b1e;color:#e6e8eb;font-family:"Segoe UI",Arial,sans-serif;line-height:1.5}
.wrap{max-width:1080px;margin:0 auto;padding:28px 20px 80px}
h1{font-size:26px;margin:0 0 4px}
h2{font-size:19px;margin:44px 0 4px;padding-top:18px;border-top:1px solid #34363b}
h3{font-size:14px;margin:22px 0 8px;color:#c9ced6;text-transform:uppercase;letter-spacing:.06em}
p.n{margin:0 0 12px;color:#aab0ba;font-size:14px;max-width:760px}
.nav a{color:#8ab4ff;margin-right:14px;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(520px,1fr));gap:22px;align-items:start}
.cap{margin:6px 0 0;font-size:12.5px;color:#9aa1ac;max-width:640px}
.cap code{background:#2a2c31;padding:1px 5px;border-radius:3px}
.fr{margin-bottom:10px}
.tagw{display:inline-block;font-size:12px;background:#2a2c31;border:1px solid #3b3e44;border-radius:4px;padding:1px 7px;margin-bottom:6px;color:#c9ced6}
code{font-family:Consolas,monospace}
.dc b{color:#f2f3f5}
.alt-box{margin-top:8px;max-width:640px;font-size:12.5px;background:#25272b;border-left:3px solid #5865f2;padding:6px 10px;color:#b8bec8}
img.shot{max-width:100%;border-radius:6px}
${DC_CSS}
${WK_CSS}
`;

const fr = (label, html, cap) => `<div class="fr"><span class="tagw">${esc(label)}</span>${html}${cap ? `<p class="cap">${cap}</p>` : ""}</div>`;

function seite(key) {
  const v = VAR[key];
  const felderFuer = (modes, werte = {}, bad = {}) => modes.map((m) => ({ label: v.label(m), desc: v.desc(m), ph: "z. B. 1450", val: werte[m], bad: bad[m] }));
  const mod = (modes, werte, titel = "Deine Peak Ranks") => modal({ titel, kopf: v.modalKopf, felder: felderFuer(modes, werte), fuss: v.modalFuss });
  const fehlerZeilen = [`**3v3**: „abc“ ist keine Zahl. Trag nur Ziffern ein, z. B. 1450.`, `**2v2**: 3500 liegt nicht zwischen ${MIN} und ${nf(MAX)}.`];

  const zust = key === "d" ? ["wtsi", "wtsi0", "formel", "alle", "warte"] : ["peaks", "warte"];
  const titelZ = (z) => (key === "d" ? D_STATES[z].titel : z === "warte" ? "Peaks ausstehend" : "Mit Peaks");
  const S = [];
  S.push(`<h2>1 · Abfrage-DM und Fenster</h2><p class="n">Die Karte kommt per DM, Akzent Blau. Der Knopf öffnet das Fenster. Gefragt werden nur die Modi der Rechnungsart (K1). Die Rechnungsart selbst steht nie in der DM, die Beschriftungen unter den Bildern sind nur Anmerkung für dich.</p>
<div class="grid">${fr("Abfrage-DM (WTSI: 2v2, 3v3)", dm(v.ask(WTSI)))}${fr("Abfrage-DM (Formel mit 1v1: 1v1, 3v3)", dm(v.ask(FORMEL)))}</div>
<div class="grid">${fr("Fenster bei WTSI", mod(WTSI), "Zwei Felder, Reihenfolge 2v2, 3v3.")}${fr("Fenster bei Formel (1v1 und 3v3 kommen vor, 2v2 nicht)", mod(FORMEL), "Nur die Modi aus der Formel. Reihenfolge immer 1v1, 2v2, 3v3.")}${fr("Fenster nach „Peaks ändern“ (Werte vorbelegt)", mod(WTSI, { "2v2": "1450", "3v3": "1612" }), "Gleiches Fenster, die gespeicherten Werte stehen schon drin.")}</div>`);
  S.push(`<h2>2 · Bestätigung mit „Peaks ändern“</h2><p class="n">Die Abfrage-Karte wird bearbeitet: Akzent Grün, statt „Peaks eintragen“ jetzt der Knopf „Peaks ändern“ (grau, <code>peak:edit:&lt;id&gt;</code>). Er öffnet dasselbe Fenster mit den gespeicherten Werten. Nach dem Ändern wird dieselbe Karte erneut aktualisiert.</p>
<div class="grid">${fr("Vorher: Abfrage", dm(v.ask(WTSI)))}${fr("Nachher: Bestätigung", dm(v.ok()))}</div>`);
  S.push(`<h2>3 · Fehler und Sperre</h2><p class="n">Gelb, nie Rot. Ein Fehler heißt: nichts wird gespeichert, der Knopf „Noch einmal“ bleibt. Eingegebener Text wird auf 20 Zeichen gekürzt und entschärft (K6).</p>
<div class="grid">${fr("Zwei Felder falsch", dm(v.fehler(fehlerZeilen), { eph: false }))}${fr("Dezimalzahl", dm(v.fehler([`**2v2**: Trag eine ganze Zahl ein.`])))}${fr("Alles leer", dm(v.fehler(["Du hast nichts eingetragen."])))}${fr("Sperre (mehr als 5 ungültige Versuche in 10 Minuten)", dm(card({ color: YELLOW, text: "Das waren viele Versuche hintereinander. Probier es in ein paar Minuten noch einmal.", subtext: key === "d" ? ["Dein Platz im Kader bleibt bestehen."] : undefined })), "Ohne Knopf. Wortlaut wie <code>TooManyReply</code>. Der Bot nimmt in dieser Zeit keine Eingabe an.")}</div>`);
  S.push(`<h2>4 · Erinnerung (einmalig, nach 3 Tagen)</h2><p class="n">Eine zweite, kurze Nachricht. Der Knopf der alten Karte wird entfernt, damit nur ein Knopf offen ist. Danach schweigt der Bot.</p>
<div class="grid">${fr("Alte Karte, Knopf entfernt", dm(card({ title: `🎮 Willkommen im Team ${TEAM}`, sub: SERVER, text: "Du bist jetzt Spieler im Kader. Trag deine Peak Ranks ein:", list: bold(WTSI), subtext: [`Peak = deine höchste MMR im Modus, von ${MIN} bis ${nf(MAX)}.`] }), { zeit: "20.12.2026" }))}${fr("Erinnerung", dm(v.erinnerung(), { zeit: "23.12.2026" }))}</div>`);
  S.push(`<h2>5 · „Bereits eingetragen“</h2><p class="n">Antwort auf den Knopf einer alten Abfrage, nur für das Mitglied sichtbar, Grün, ohne Knopf.</p>
<div class="grid">${fr("Alles vorhanden", dm(v.fertig(), { eph: true, kopf: "Direktnachricht · <b>RL Nexus Bot</b>" }))}${fr("Nicht mehr im Team", dm(card({ color: YELLOW, text: `Du bist nicht mehr im Team **${TEAM}**. Dazu musst du nichts mehr eintragen.` }), { eph: true }))}</div>`);
  S.push(`<h2>6 · Willkommenskarte im Team-Kanal</h2><p class="n">Das Bild (1000 × 360 px, mit Faktor 2 gerendert) geht in den Team-Kanal, nicht in die DM. Es pingt nicht (<code>allowedMentions: { parse: [] }</code>). Der Begleittext steht über dem Bild. Hat der Spieler noch keine Peaks, zeigt die Karte „Peaks ausstehend“. Vorschlag: Der Bot schickt sie sofort bei der Rollenvergabe und aktualisiert dieselbe Nachricht, sobald die Peaks da sind.</p>
<div class="grid">${zust.map((z) => fr(titelZ(z), kanal(v.willkommen(z)), `<span class="alt-box">Alt-Text: ${esc(altText(z))}</span>`)).join("")}</div>
<h3>Das Bild in voller Größe (1000 × 360 px)</h3>${zust.map((z) => `<div style="overflow-x:auto;margin-bottom:12px">${wk(key, z)}</div>`).join("")}`);
  S.push(`<h2>7 · Hinweis bei geschlossenen DMs</h2><p class="n">Der Spieler merkt nichts, es gibt keinen Fehler und kein Log. Im Team-Kanal steht ein dezenter Hinweis ohne Namen und ohne Ping. Der Kadereintrag bleibt, es gibt keinen zweiten Versuch und keine Erinnerung.</p>
<div class="grid">${fr("Hinweis im Kanal", kanal(v.hinweis()))}</div>`);

  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>J-0072 ${esc(v.name)}</title><style>${FONTS}\n${PAGE_CSS}</style></head><body><div class="wrap">
<div class="nav"><a href="index.html">← Übersicht</a><a href="variante-a.html">A</a><a href="variante-b.html">B</a><a href="variante-c.html">C</a><a href="variante-d.html">D</a></div>
<h1>Variante ${esc(v.name)}</h1><p class="n">${esc(v.satz)} Beispiel: Team „${TEAM}“, Server „${SERVER}“, Spieler „${PLAYER}“. Alle Texte sind Vorschläge nach K1–K14.</p>${S.join("\n")}</div></body></html>`;
}

for (const k of Object.keys(VAR)) writeFileSync(join(HERE, `variante-${k}.html`), seite(k));

/* ---------- Einzelkarten für die PNG-Bilder ---------- */
for (const k of Object.keys(VAR)) for (const s of (k === "d" ? ["wtsi", "wtsi0", "formel", "alle", "warte"] : ["peaks", "warte"])) {
  writeFileSync(join(HERE, "karten", `willkommen-${k}-${s}.html`), `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Willkommenskarte ${k} ${s}</title><style>${FONTS}\nbody{margin:0;background:#070b10}${WK_CSS}</style></head><body>${wk(k, s)}</body></html>`);
}

/* ---------- Übersicht ---------- */
const kartenReihe = (k) => `<div><span class="tagw">${VAR[k].name}</span><div style="overflow-x:auto">${wk(k, k === "d" ? "alle" : "peaks")}</div></div>`;
const index = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>J-0072 Übersicht</title><style>${PAGE_CSS}
table{border-collapse:collapse;width:100%;font-size:14px;margin:10px 0}th,td{border:1px solid #3b3e44;padding:8px 10px;text-align:left;vertical-align:top}th{background:#25272b}
a{color:#8ab4ff}li{margin:4px 0}.k{background:#25272b;border:1px solid #3b3e44;border-radius:8px;padding:14px 18px;margin:14px 0}</style></head><body><div class="wrap">
<h1>J-0072 · Peak-Rang-Abfrage: Nachrichten und Karten</h1>
<p class="n">Vier Varianten (D ist die Ausarbeitung), alle nach <code>design/vorgaben.md</code> Abschnitt „Discord-Nachrichten &amp; Karten“ (K1–K14). Jede Variante zeigt die sieben Teile aus dem Auftrag. Es wurde kein Code geändert.</p>
<p class="nav"><a href="variante-a.html">Variante A öffnen</a><a href="variante-b.html">Variante B öffnen</a><a href="variante-c.html">Variante C öffnen</a><a href="variante-d.html"><b>Variante D öffnen (Ausarbeitung)</b></a></p>
<div class="k"><b>Stand nach der Rückmeldung zu A–C:</b> Die Willkommenskarte soll <b>1v1, 2v2 und 3v3</b> zeigen, dazu das <b>Rang-Logo</b>, und die DM soll besser werden. Das ist <a href="variante-d.html">Variante D</a>.<ul>
<li><b>Willkommenskarte:</b> vier Kacheln: 1v1, 2v2, 3v3 und <b>Schnitt</b> (Durchschnitt der vorhandenen Peaks, mit Rang-Logo). Ein vorhandener 1v1-Wert wird auch gezeigt, wenn der Server ihn nicht abfragt. Ein Modus, den der Server nicht abfragt, steht als „nicht gefragt“ da (gepunktet), damit keine Zahl vorgetäuscht wird. Noch fehlende Werte stehen als „ausstehend“ da. Das Rang-Logo ist das echte Symbol aus den Bildern des Bots (<code>rlranks</code>), mit Rangname darunter.</li>
<li><b>Zweite Runde (1v1 und Durchschnitt):</b> Die Karte zeigt jetzt auch einen vorhandenen 1v1-Rang und einen Durchschnitt über die gezeigten Werte. Offen: Woher stammt ein „vorhandener“ 1v1-Wert, wenn der Server ihn nicht abfragt (früher gespeichert, vom Captain im Dashboard)? Oder sollte 1v1 als freiwilliges Feld ins Fenster? Letzteres widerspräche K1 und ist nicht gezeigt. Die DM nennt jetzt Beispielwert, Ablauf („danach steht deine Karte im Teamkanal“), den Durchschnitt und, bei der Sperre, dass der Platz bleibt.</li>
<li><b>Abfrage-DM:</b> Teamlogo neben dem Text, je Modus eine Zeile („deine höchste MMR“), der Hinweis, dass der Platz im Kader auch ohne Eingabe bleibt, und die Quelle „deine Angabe“ mit Verweis auf „Peaks ändern“. Das Fenster beschreibt die Felder genauer.</li>
<li><b>Bestätigung:</b> mit Teamlogo, Werte als Liste, Knopf „Peaks ändern“. Fehler und Erinnerung sind klarer gegliedert („Nichts gespeichert“, Datum der ersten Nachricht).</li></ul>
<b>Bitte prüfen:</b> Die Zuordnung Wert → Rang (z. B. 1.450 = Champion I) ist nur ein Beispiel. Im Bot gibt es dafür keine Tabelle für MMR, sie müsste vor dem Bauen festgelegt werden. K1 sagt „nur gefragte Modi“. Die Karte zeigt deshalb nicht gefragte Modi nur als Platzhalter, nie mit Wert.</div>
<h2>Die Willkommenskarte im Vergleich</h2><div style="display:grid;gap:14px">${["a", "b", "c"].map(kartenReihe).join("")}</div>
<h2>Unterschiede</h2>
<table><tr><th></th><th>A · Kompakt</th><th>B · Ausführlich</th><th>C · Mit Bildern</th></tr>
<tr><th>Abfrage-DM</th><td>Ein Satz, Modi als Liste, kurzer Hinweis.</td><td>Längerer Text, je Modus eine erklärende Zeile, Hinweis auf „Peaks ändern“.</td><td>Wie A, dazu das Teamlogo als Bild neben dem Text.</td></tr>
<tr><th>Bestätigung</th><td>Werte in einer Zeile, Quelle „deine Angabe“.</td><td>Werte als Liste, Quelle und Erklärung des Knopfs.</td><td>Wie A, mit Teamlogo.</td></tr>
<tr><th>Fehler</th><td>Nur der Grund und „Noch einmal“.</td><td>Mit Überschrift „Nichts gespeichert“ und Hinweis, dass richtige Werte stehen bleiben.</td><td>Wie A.</td></tr>
<tr><th>Erinnerung</th><td>Ein Satz und Knopf.</td><td>Dazu das Datum der ersten Nachricht.</td><td>Mit Teamlogo.</td></tr>
<tr><th>Willkommenskarte</th><td>Peaks als eine Zeile, schlicht.</td><td>Eine Kachel je Modus (wie K9), Werte zusätzlich als Text im Kanal.</td><td>Kacheln mit Rang-Symbol und Rangname.</td></tr>
<tr><th>Hinweis bei geschlossenen DMs</th><td>Eine graue Zeile unter der Willkommenskarte.</td><td>Eigene kleine gelbe Karte mit Knopf „Im Dashboard“.</td><td>Graue Zeile hinter einer Trennlinie in derselben Karte.</td></tr></table>
<h2>Was aus den Entscheidungen von Nutzer und Chef eingebaut ist</h2>
<ul><li>Immer „Spieler“, gefragt wird per DM. Modi nach Rechnungsart (WTSI: 2v2 und 3v3, Formel: nur die Modi der Formel), Werte 1 bis 3.000.</li>
<li>Willkommenskarte im <b>Team-Kanal</b>, nicht in der DM. Ohne Peaks zeigt sie „Peaks ausstehend“.</li>
<li>„Peaks ändern“ als Knopf in der Bestätigung, das Fenster zeigt die gespeicherten Werte.</li>
<li>Eine Erinnerung nach 3 Tagen. Sperre bei mehr als 5 Fehleingaben in 10 Minuten.</li>
<li>Quelle in der DM: „deine Angabe“. Prime kommt nirgends vor.</li>
<li>Geschlossene DMs: kein Fehler für den Spieler, dezenter Hinweis im Team-Kanal.</li></ul>
<h2>Abweichungen und offene Punkte (bitte mitentscheiden)</h2>
<div class="k"><ul>
<li><b>Hinweis im Kanal gegen K10:</b> K10 verbietet einen öffentlichen Ersatz mit Namen und sieht eine DM an den Captain vor. Die Entwürfe zeigen den Hinweis ohne Namen und ohne Ping. Wer gemeint ist, sieht man an der Willkommenskarte darüber. Offen: Entfällt die Captain-DM aus K10 dann, oder bleibt sie zusätzlich?</li>
<li><b>Knopf „Peaks ändern“ (K5, K2):</b> K5 sah in der Bestätigung keinen Knopf vor. Er ist jetzt der einzige Knopf der Karte und grau (<code>secondary</code>), weil er nicht die Hauptaktion ist. K2 nennt nur <code>primary</code>. Bei „Bereits eingetragen“ (K8) bleibt es ohne Knopf.</li>
<li><b>Fußtext im Fenster (K4/K14 Punkt 1):</b> „Du kannst die Werte später ändern.“ steht jetzt drin, weil es mit dem Knopf einen Weg dafür gibt.</li>
<li><b>Willkommenskarte sofort oder erst nach den Peaks:</b> Der Entwurf zeigt beide Zustände. Vorschlag: sofort senden und dieselbe Nachricht danach aktualisieren. Das kostet ein zweites Rendern.</li>
<li><b>Variante A, Bild:</b> Die Peaks stehen als eine Zeile statt als Kacheln. Das weicht von der Kachel-Vorgabe in K9 ab, damit der Unterschied sichtbar wird.</li>
<li><b>Rang-Symbole (C und D):</b> Rangname und Symbol leiten sich aus den Peak-Werten ab. Die Zuordnung im Entwurf ist nur ein Beispiel und muss aus einer geprüften Tabelle kommen. Das ist eine Rechnung, die K5 für die DM ausschließt. Deshalb stehen die Symbole nur im Bild, nicht in der DM. Dazu der Logo-Thumbnail im Text (Section mit Thumbnail), der in <code>ComponentV2Builder</code> vorgesehen sein muss.</li>
<li><b>Peaks über 3.000</b> (K14 Punkt 4): Sie lassen sich weiter nicht eintragen.</li>
<li><b>Bildformat:</b> Im Bot ist es WebP (K9). Hier sind die Karten als HTML nachgebaut (PNG war in dieser Umgebung nicht renderbar).</li>
<li><b>Teamfarbe der Kanal-Nachricht:</b> Die Karte um das Bild bleibt blau, die Teamfarbe zeigt nur das Bild (K3).</li></ul></div>
<h2>Dateien</h2>
<ul><li><code>variante-a.html</code>, <code>variante-b.html</code>, <code>variante-c.html</code>: <code>variante-d.html</code>: die Ausarbeitung. Alle sieben Teile je Variante (statisch, ohne Skripte, Schriften eingebettet).</li>
<li><code>karten/*.html</code>: die Bildkarten einzeln (zum Ausdrucken oder Screenshot). <code>_bauen.mjs</code>: erzeugt alle Dateien.</li></ul>
</div></body></html>`;
writeFileSync(join(HERE, "index.html"), index);
console.log("fertig");
