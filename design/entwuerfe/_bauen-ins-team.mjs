// Baut die drei Entwürfe für „Ins Team eintragen“ (J-0075).
// Aufruf: node design/entwuerfe/_bauen-ins-team.mjs
import { writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
const OUT = dirname(fileURLToPath(import.meta.url));

const C = { red: "#ff1e2d", blue: "#00afff", green: "#23a55a", yellow: "#f0b232", grey: "#80848e" };
const ZIEL = `<span class="mention">@Mecry</span>`;
const STAFF = `<span class="mention">@Lena</span>`;

const CSS = `
*{box-sizing:border-box}
body{margin:0;background:#1e1f22;color:#dbdee1;font:16px/1.375 "gg sans","Segoe UI",Helvetica,Arial,sans-serif}
header.top{padding:28px 32px 8px;max-width:1240px;margin:0 auto}
header.top h1{margin:0 0 6px;font-size:26px;color:#f2f3f5}
header.top p{margin:4px 0;color:#b5bac1;max-width:78ch}
.tag{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;background:#383a40;color:#b5bac1;margin-right:10px;vertical-align:4px}
main{max-width:1240px;margin:0 auto;padding:0 32px 64px}
h2{font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:#949ba4;margin:40px 0 4px;border-bottom:1px solid #3f4147;padding-bottom:6px}
.grid{display:flex;flex-wrap:wrap;gap:28px;align-items:flex-start;margin-top:14px}
figure{margin:0;width:480px;max-width:100%}
figcaption{font-size:13px;color:#949ba4;margin-top:8px}
figcaption b{color:#dbdee1}
.chan{background:#313338;padding:14px 16px 16px}
.msg{display:flex;gap:12px}
.av{flex:none;width:40px;height:40px;border-radius:50%;background:#ff1e2d;color:#fff;display:grid;place-items:center;font-weight:800;font-size:15px}
.mb{min-width:0;flex:1}
.who{font-weight:600;color:#f2f3f5}
.app{font-size:10px;font-weight:700;background:#5865f2;color:#fff;padding:1px 5px;margin-left:6px;vertical-align:2px;border-radius:3px}
.eph{font-size:12px;color:#949ba4;margin-top:6px}
.cont{background:#2b2d31;border:1px solid #3f4147;border-left:4px solid var(--c);padding:14px 16px;margin-top:6px;border-radius:8px}
.cont>*+*{margin-top:10px}
.cont h3{margin:0;font-size:20px;font-weight:700;color:#f2f3f5;line-height:1.25}
.cont p{margin:0}
.sub{font-size:12px;color:#949ba4}
.sep{height:1px;background:#3f4147}
.kv{display:grid;grid-template-columns:76px 1fr;gap:3px 8px}
.kv b:nth-child(odd){color:#b5bac1;font-weight:600}
.mention{background:rgba(88,101,242,.3);color:#c9cdfb;padding:0 3px;border-radius:3px}
b{color:#f2f3f5}
.sel{display:flex;justify-content:space-between;align-items:center;background:#1e1f22;padding:9px 12px;color:#949ba4;border-radius:4px;font-size:15px}
.sel.has{color:#dbdee1}
.sel.off{opacity:.5}
.sel::after{content:"";width:8px;height:8px;border-right:2px solid #b5bac1;border-bottom:2px solid #b5bac1;transform:rotate(45deg);margin:-4px 2px 0 8px;flex:none}
.row{display:flex;gap:8px;flex-wrap:wrap}
.btn{padding:7px 16px;font:600 14px/20px "gg sans","Segoe UI",Arial,sans-serif;color:#fff;border-radius:3px;min-height:32px}
.btn.primary{background:#5865f2}.btn.success{background:#248046}.btn.secondary{background:#4e5058}
.btn.off{opacity:.5}
.menu{background:#111214;border:1px solid #1e1f22;border-radius:4px;padding:6px;box-shadow:0 8px 16px rgba(0,0,0,.4)}
.menu .o{padding:7px 10px;border-radius:3px}
.menu .o b{display:block;font-weight:600;color:#f2f3f5;font-size:15px}
.menu .o span{display:block;font-size:12.5px;color:#949ba4}
.menu .o.dim b{color:#949ba4}
.ctx{background:#111214;width:260px;padding:6px;border-radius:4px;box-shadow:0 8px 16px rgba(0,0,0,.4);font-size:14px}
.ctx div{padding:6px 8px;border-radius:3px;color:#dbdee1}
.ctx .hl{background:#5865f2;color:#fff}
.ctx .gr{color:#949ba4;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.note{background:#232428;border-left:3px solid #5865f2;padding:10px 14px;margin:14px 0 0;color:#b5bac1;font-size:14px;max-width:96ch}
.steps{font-size:12px;color:#b5bac1}
.steps .d{color:#f2f3f5;font-weight:700}
.legend{display:flex;gap:16px;flex-wrap:wrap;margin-top:14px;font-size:13px;color:#b5bac1}
.legend i{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px}
`;

// ---------- Bausteine ----------
const bold = (s) => `<b>${s}</b>`;
const btn = (l, t = "secondary", off = false) => `<span class="btn ${t}${off ? " off" : ""}">${l}</span>`;
const row = (...b) => `<div class="row">${b.join("")}</div>`;
const sel = (txt, o = {}) => `<div class="sel${o.has ? " has" : ""}${o.off ? " off" : ""}">${txt}</div>`;
const sub = (t) => `<div class="sub">${t}</div>`;
const sep = `<div class="sep"></div>`;
const expSub = sub("Läuft ab in 5 Minuten");

function card(color, inner, { eph = true, cls = "" } = {}) {
  return `<div class="chan ${cls}"><div class="msg"><div class="av">RL</div><div class="mb">
<div><span class="who">RL Nexus</span><span class="app">APP</span></div>
<div class="cont" style="--c:${color}">${inner}</div>
${eph ? `<div class="eph">Nur du kannst das sehen</div>` : ""}
</div></div></div>`;
}
const fig = (html, cap) => `<figure>${html}<figcaption>${cap}</figcaption></figure>`;
const menu = (opts) =>
  `<div class="menu">${opts.map((o) => `<div class="o${o.dim ? " dim" : ""}"><b>${o.l}</b><span>${o.d}</span></div>`).join("")}</div>`;

const TEAMS = [
  { l: "Nexus Red", d: "NXR · 7/12 Spieler" },
  { l: "Nexus Blue", d: "NXB · Kader voll (12/12)", dim: true },
  { l: "Nexus Academy", d: "ACA · 5/12 Spieler" },
  { l: "Nexus Girls", d: "NXG · 9/12 Spieler" },
];
const ROLLEN = [
  { l: "Stamm", d: "Spielt fest mit, zählt in die Team-MMR." },
  { l: "Ersatz", d: "Springt ein, zählt in die Team-MMR." },
  { l: "Trial", d: "Spielt auf Probe mit, zählt noch nicht in die Team-MMR." },
  { l: "Captain", d: "Im Team gibt es schon einen Captain." },
  { l: "Co-Captain", d: "Vertritt den Captain, zählt in die Team-MMR." },
  { l: "Coach", d: "Betreut das Team, spielt nicht mit." },
  { l: "Manager", d: "Organisiert das Team, spielt nicht mit." },
];
const ROLLEN_EIGEN = ROLLEN.filter((r) => ["Stamm", "Ersatz", "Trial", "Coach"].includes(r.l));
const person = `Person: ${ZIEL} · Mecry`;

const HINT_MISS = `Die Person bekommt eine DM für Peaks und Epic-Namen. Der Platz ist ab jetzt belegt, die Team-Rolle folgt nach dem Eintragen. Bis dahin zählt die Person nicht in die Team-MMR.`;
const HINT_OK = `Die Person ist sofort offiziell im Team.`;

// ---------- Ergebnis / Fehler (in allen Entwürfen gleich) ----------
function results() {
  return [
    fig(card(C.green, `<h3>✅ Eingetragen</h3><p>${ZIEL} ist jetzt ${bold("Stamm")} im Team ${bold("Nexus Red")}.</p>${sub("Server: Nexus Esports")}`),
      "<b>Sofort offiziell.</b> Grün, keine Knöpfe, kein neues Menü. Die Team-Rolle ist schon vergeben."),
    fig(card(C.yellow, `<h3>⏳ Eingetragen, Peaks fehlen</h3><p>${ZIEL} steht als ${bold("Stamm")} im Kader von ${bold("Nexus Red")}. Die Peaks fehlen noch. Die Person hat eine DM bekommen; die Team-Rolle folgt nach dem Eintragen.</p>${sub("Der Platz ist belegt (8/12). Zählt erst mit Peaks in die Team-MMR.")}`),
      "<b>Ausstehend.</b> Gelb mit Sanduhr und Wort. Die Fußzeile sagt, dass der Platz belegt ist (H5)."),
    fig(card(C.yellow, `<h3>⏳ Eingetragen, Peaks fehlen</h3><p>${ZIEL} steht als ${bold("Stamm")} im Kader von ${bold("Nexus Red")}. Die Peaks fehlen noch. Die Person hat eine DM bekommen; die Team-Rolle folgt nach dem Eintragen.</p><p>Die DM ging nicht raus. Die Peaks lassen sich im Dashboard beim Spieler eintragen.</p>`),
      "<b>Ausstehend, DM gesperrt (F7).</b> Eine Zeile mehr mit dem Ausweg. Der Satz „hat eine DM bekommen“ entfällt in diesem Fall im Bau."),
  ];
}
function errors(skip = []) {
  const e = (p, extra = "") => card(C.red, `<h3>⚠ Eintragen nicht möglich</h3><p>${p}</p>${extra}`);
  const all = [
    ["f1", fig(e("Das dürfen nur Server-Staff sowie Captains, Co-Captains und Manager im eigenen Team."),
      "<b>F1 Keine Rechte.</b> Neuer Wortlaut wegen H1. Keine Knöpfe.")],
    ["h1", fig(e("Du kannst nur ins eigene Team eintragen und nur als Stamm, Ersatz, Trial oder Coach."),
      "<b>H1 Grenze für Captain/Manager.</b> Greift, wenn eine alte Karte oder ein Rechteverlust dazwischenkommt. Im Menü stehen die gesperrten Einträge gar nicht erst.")],
    ["f2", fig(e(`Das Team ${bold("Nexus Blue")} ist voll (12/12). Wähl ein anderes Team oder erhöhe die Grenze in den Einstellungen.`, row(btn("Anderes Team wählen"))),
      "<b>F2 Kader voll (D1).</b> Das Team stand mit „Kader voll“ im Menü; erst die Wahl führt hierher. Knopf zurück zu Schritt 1.")],
    ["f3", fig(card(C.yellow, `<h3>⚠ Schon im Team</h3><p>${ZIEL} ist schon ${bold("Stamm")} bei ${bold("Nexus Red")}.</p>${row(btn("Anderes Team wählen"))}`),
      "<b>F3 Schon im Team.</b> Gelb. Nur „Anderes Team wählen“, kein „Rolle ändern“ im ersten Bau.")],
    ["f5", fig(e(`Mir fehlen Rechte für die Rolle ${bold("Nexus Red Spieler")}. Sag bitte einem Admin Bescheid. Die Person ist trotzdem im Kader eingetragen.`),
      "<b>F5 Bot darf die Rolle nicht vergeben.</b> Eintrag bleibt; der Satz muss zum echten Ablauf passen.")],
    ["f8", fig(e("Bots lassen sich nicht in ein Team eintragen."),
      "<b>F8 Ziel ist ein Bot.</b> Sich selbst eintragen darf Staff, dafür gibt es keinen Fehler.")],
    ["f6", fig(card(C.grey, `<h3>⌛ Abgelaufen</h3><p>Die Auswahl ist abgelaufen. Starte „Ins Team eintragen“ noch einmal.</p>`),
      "<b>F6 Zeit abgelaufen.</b> Grau, alle Komponenten entfernt.")],
    ["f11", fig(card(C.grey, `<p>Das ist nicht deine Auswahl.</p>`),
      "<b>F11 Fremde Bedienung.</b> Grau, ephemer, ein Satz.")],
  ];
  return all.filter(([k]) => !skip.includes(k)).map(([, f]) => f);
}

// ---------- DM an die Person ----------
function dmCard(v, kind) {
  let inner;
  if (v === "A") {
    const list = kind === "epic" ? "<li>Epic-Name</li>" : kind === "peak" ? "<li>2v2</li><li>3v3</li>" : "<li>Epic-Name</li><li>2v2</li><li>3v3</li>";
    const what = kind === "epic" ? "deinen Epic-Namen" : kind === "peak" ? "deine Peak Ranks" : "deinen Epic-Namen und deine Peak Ranks";
    inner = `<h3>🎮 Willkommen im Team Nexus Red</h3>${sub("Nexus Esports")}
<p>${STAFF} hat dich als ${bold("Stamm")} in den Kader eingetragen. Trag ${what} ein, dann bekommst du die Team-Rolle:</p>
<ul style="margin:0;padding-left:22px">${list}</ul>
${sub(kind === "epic" ? "Mit dem Epic-Namen finden wir dich in der Lobby." : "Peak = deine höchste MMR im Modus, von 1 bis 3000.")}
${row(btn(kind === "epic" ? "Epic-Namen eintragen" : "Peaks eintragen", "primary"))}`;
  } else if (v === "B") {
    inner = `<h3>🎮 Willkommen im Team Nexus Red</h3>${sub("Nexus Esports")}
<p>${STAFF} hat dich als ${bold("Stamm")} in den Kader eingetragen. Zwei Schritte noch:</p>
<div class="kv" style="grid-template-columns:24px 1fr"><b>1</b><span>Peaks eintragen (2v2, 3v3)</span><b>2</b><span>Die Team-Rolle bekommst du danach automatisch.</span></div>
${sub("Peak = deine höchste MMR im Modus, von 1 bis 3000.")}
${row(btn("Peaks eintragen", "primary"))}`;
  } else {
    inner = `<h3>🎮 Willkommen im Team Nexus Red</h3>${sub("Nexus Esports")}
<p>Du bist als ${bold("Stamm")} im Kader. Trag deine ${bold("Peaks")} ein, dann bekommst du die Team-Rolle.</p>
${row(btn("Peaks eintragen", "primary"))}`;
  }
  return card("#5865f2", inner, { eph: false });
}
function dms(v) {
  const a = [
    fig(dmCard(v, "both"), "<b>Spieler-DM, es fehlt alles.</b> Blau wie die bisherige Peak-DM (K3). Neu: wer eingetragen hat und dass die Team-Rolle folgt. Die Rechnungsart steht nie drin."),
    fig(dmCard(v, "peak"), "<b>Nur Peaks fehlen.</b> Die Liste nennt nur, was gefragt wird. Gleicher Knopf, gleiche <code>peak:ask</code>-Kennung."),
  ];
  if (v === "A") a.push(fig(dmCard(v, "epic"), "<b>Nur der Epic-Name fehlt.</b> Eigener Text und Knopf, nichts zu Peaks."));
  a.push(fig(card("#57f287", `<h3>✅ Peaks gespeichert</h3><p>Danke. Du bist jetzt offiziell im Team ${bold("Nexus Red")} und hast die Team-Rolle.</p>`, { eph: false }),
    "<b>Bestätigung nach dem Eintragen</b> (K5, Grün wie bisher). Der neue Satz sagt, dass die Team-Rolle jetzt kommt (H3). Fehlt nichts, geht keine Abfrage-DM raus."));
  return a;
}

const ctx = fig(`<div class="ctx"><div class="gr">Apps</div><div>Beweis speichern</div><div class="hl">Ins Team eintragen</div><div>Profil</div></div>`,
  "Rechtsklick auf ein Mitglied, Apps, „Ins Team eintragen“. Für Nicht-Staff per Standardrecht verborgen, die Prüfung im Ablauf bleibt Pflicht.");

// ---------- Schritte (A und B) ----------
function teamFigs(steps, capt = false) {
  const t = capt ? [{ l: "Nexus Red", d: "NXR · 7/12 Spieler" }] : TEAMS;
  const head = `<h3>Ins Team eintragen</h3>${steps ? sub(steps) : ""}`;
  return [
    fig(card(C.red, `${head}<p>${person}</p><p>Wähl das Team, in das die Person soll.</p>${sel("Team wählen")}${row(btn("Abbrechen"))}${expSub}`),
      "<b>Schritt 1.</b> Person in der ersten Zeile, nur „Abbrechen“, Ablaufzeit in der Fußzeile."),
    fig(card(C.red, `${head}<p>${person}</p>${sel("Team wählen")}${menu(t)}`),
      capt ? "<b>Captain, Co-Captain, Manager</b> sehen nur das eigene Team. Server-Staff sieht alle."
        : "<b>Menü geöffnet.</b> Das volle Team bleibt sichtbar, „Kader voll“ steht in der Beschreibung (D1). Bei mehr als 25 Teams zwei Menüs „Teams 1 – 25“ und „Teams 26 – 40“."),
  ];
}
function roleFigs(steps, capt = false) {
  const head = `<h3>Rolle wählen</h3>${steps ? sub(steps) : ""}`;
  return [
    fig(card(C.red, `${head}<p>Person: ${ZIEL} → Team ${bold("Nexus Red")}</p>${sel("Rolle wählen")}${row(btn("Zurück"), btn("Abbrechen"))}${expSub}`),
      "<b>Rolle wählen.</b> Die gewählte Rolle führt sofort zur Bestätigung, kein Weiter-Knopf."),
    fig(card(C.red, `${head}<p>Person: ${ZIEL} → Team ${bold("Nexus Red")}</p>${sel("Rolle wählen")}${menu(capt ? ROLLEN_EIGEN : ROLLEN)}`),
      capt ? "<b>Nur vier Rollen</b> für Captain, Co-Captain und Manager: Stamm, Ersatz, Trial, Coach (H1)."
        : "<b>Menü in der Reihenfolge nach Häufigkeit</b> (D2). Doppelter Captain: Hinweis in der Beschreibung, Wahl bleibt erlaubt."),
  ];
}
function confirmFigs(steps) {
  const mk = (hint) =>
    card(C.blue, `<h3>Eintragen bestätigen</h3>${steps ? sub(steps) : ""}<div class="kv"><b>Person</b><span>${ZIEL}</span><b>Team</b><span>Nexus Red</span><b>Rolle</b><span>Stamm</span><b>Kader</b><span>7/12 → 8/12 Spieler</span></div>${sep}<p>${hint}</p>${row(btn("Zurück"), btn("Abbrechen"), btn("Eintragen", "success"))}${expSub}`);
  return [
    fig(mk(HINT_MISS), "<b>Es fehlt etwas.</b> Der Hinweis nennt nur, was zutrifft (Peaks, Epic-Name oder beides). „Ausstehend“ belegt schon einen Platz (H5)."),
    fig(mk(HINT_OK), "<b>Es fehlt nichts.</b> Sofort offiziell, die Team-Rolle wird gleich vergeben."),
  ];
}

function page(id, title, lead, desc, sections) {
  const s = sections.map(([h, figs, note]) => `<h2>${h}</h2>${note ? `<p class="note">${note}</p>` : ""}<div class="grid">${figs.join("")}</div>`).join("\n");
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>J-0075 Entwurf ${id}: ${title}</title><style>${CSS}</style></head><body>
<header class="top"><h1><span class="tag">Entwurf ${id}</span>${title}</h1><p>${lead}</p><p>${desc}</p>
<div class="legend"><span><i style="background:${C.red}"></i>Rot: Ablauf läuft, Fehler</span><span><i style="background:${C.blue}"></i>Blau: Zusammenfassung</span><span><i style="background:${C.green}"></i>Grün: Erfolg</span><span><i style="background:${C.yellow}"></i>Gelb: ausstehend, Hinweis</span><span><i style="background:${C.grey}"></i>Grau: abgelaufen</span></div></header>
<main>${s}</main></body></html>
`;
}

const captNote = "Server-Staff (Besitzer, Server verwalten, Staff-Rollen) sieht alle Teams und alle sieben Rollen. Captain, Co-Captain und Manager sehen nur das eigene Team und vier Rollen (H1).";

// A: eine Karte je Schritt
writeFileSync(`${OUT}/ins-team-a-karten.html`, page("A", "Eine Karte je Schritt (Components V2)",
  "Genau nach den Vorgaben: Container mit Farbstreifen, ein Menü je Schritt, Zurück und Abbrechen links, Hauptaktion rechts.",
  "<b>Stärken:</b> geringster Bauaufwand, ein Menü je Karte ist auf dem Handy klar, die Bestätigung fängt Fehlklicks ab. <b>Preis:</b> drei Klicks bis zum Eintragen.",
  [
    ["Start", [ctx]],
    ["Schritt 1: Team wählen", teamFigs(null)],
    ["Schritt 2: Rolle wählen", roleFigs(null)],
    ["Schritt 3: Bestätigung", confirmFigs(null)],
    ["Ansicht für Captain, Co-Captain und Manager", [...teamFigs(null, true).slice(1), ...roleFigs(null, true).slice(1)], captNote],
    ["Ergebnis", results()],
    ["Fehler und Grenzfälle", errors()],
    ["DM an die eingetragene Person", dms("A")],
  ]));

// B: Schritt-Anzeige
const s1 = `<span class="steps"><span class="d">Schritt 1 von 3</span> · ◉ Team · ○ Rolle · ○ Bestätigen</span>`;
const s2 = `<span class="steps"><span class="d">Schritt 2 von 3</span> · ● Team · ◉ Rolle · ○ Bestätigen</span>`;
const s3 = `<span class="steps"><span class="d">Schritt 3 von 3</span> · ● Team · ● Rolle · ◉ Bestätigen</span>`;
writeFileSync(`${OUT}/ins-team-b-schritte.html`, page("B", "Schritt-Anzeige 1/2/3",
  "Wie A, dazu eine Fortschrittszeile unter der Überschrift. Die Zeichen ● ◉ ○ sind Text und tragen den Zustand auch ohne Farbe.",
  "<b>Stärken:</b> Staff sieht, wie weit der Weg ist; die DM nennt der Person ebenfalls zwei Schritte. <b>Preis:</b> eine Zeile mehr je Karte; bei nur drei Schritten ist der Gewinn klein.",
  [
    ["Start", [ctx]],
    ["Schritt 1 von 3: Team", teamFigs(s1)],
    ["Schritt 2 von 3: Rolle", roleFigs(s2)],
    ["Schritt 3 von 3: Bestätigung", confirmFigs(s3)],
    ["Ansicht für Captain, Co-Captain und Manager", [...teamFigs(s1, true).slice(1), ...roleFigs(s2, true).slice(1)], captNote],
    ["Ergebnis", results()],
    ["Fehler und Grenzfälle", errors()],
    ["DM an die eingetragene Person", dms("B")],
  ]));

// C: kompakt
const cardC = ({ team, rolle, hint, accent, okBtn, offTeam }) =>
  card(accent || (team ? C.blue : C.red),
    `<h3>Ins Team eintragen</h3><p>${person}</p>
${sel(team || "Team wählen", { has: !!team })}
${sel(rolle || (team ? "Rolle wählen" : "Erst ein Team wählen"), { has: !!rolle, off: !team || offTeam })}
${hint ? sep + `<p>${hint}</p>` : ""}
${row(btn("Abbrechen"), btn("Eintragen", "success", !!okBtn === false))}${expSub}`);
const kader = `${bold("Kader")} 7/12 → 8/12 Spieler<br>`;
writeFileSync(`${OUT}/ins-team-c-kompakt.html`, page("C", "Kompakt: eine Karte, beide Menüs",
  "Team und Rolle liegen in einer Karte. Die Zusammenfassung wächst unter den Menüs, dann „Eintragen“.",
  "<b>Stärken:</b> am schnellsten, am wenigsten Nachrichtenwechsel. <b>Preis:</b> weicht von den Vorgaben D2/D3 ab (Rolle und Bestätigung in der Karte), kein Zurück-Knopf, das Rollenmenü hängt am Teammenü und die Karte wird bei jedem Klick ersetzt. Fehlklicks fängt nur die sichtbare Zusammenfassung ab.",
  [
    ["Start", [ctx]],
    ["Eine Karte, zwei Menüs", [
      fig(cardC({ accent: C.red }), "<b>Start.</b> Das Rollenmenü ist gesperrt, der Grund steht im Platzhalter."),
      fig(card(C.red, `<h3>Ins Team eintragen</h3><p>${person}</p>${sel("Team wählen")}${menu(TEAMS)}`), "<b>Team-Menü offen.</b> Wie in A, „Kader voll“ steht in der Beschreibung."),
      fig(cardC({ team: "Nexus Red", hint: "Wähl noch die Rolle." }), "<b>Team gewählt.</b> Rollenmenü ist frei, die Karte wird blau, „Eintragen“ bleibt gesperrt."),
      fig(cardC({ team: "Nexus Red", rolle: "Stamm", hint: kader + HINT_MISS, okBtn: true }), "<b>Beides gewählt, es fehlt etwas.</b> Zusammenfassung und Hinweis stehen unter den Menüs, die Bestätigung entfällt als eigener Schritt."),
      fig(cardC({ team: "Nexus Red", rolle: "Stamm", hint: kader + HINT_OK, okBtn: true }), "<b>Beides gewählt, es fehlt nichts.</b> Sofort offiziell."),
      fig(card(C.yellow, `<h3>Ins Team eintragen</h3><p>${person}</p>${sel("Nexus Blue", { has: true })}${sel("Erst ein anderes Team wählen", { off: true })}${sep}<p>⚠ Das Team ${bold("Nexus Blue")} ist voll (12/12). Wähl ein anderes Team oder erhöhe die Grenze in den Einstellungen.</p>${row(btn("Abbrechen"), btn("Eintragen", "success", true))}${expSub}`),
        "<b>F2 Kader voll direkt in der Karte.</b> Gelb, „Eintragen“ gesperrt, kein Wechsel der Nachricht. F3 (schon im Team) läuft genauso."),
      fig(card(C.red, `<h3>Ins Team eintragen</h3><p>${person}</p>${sel("Nexus Red", { has: true })}${sel("Rolle wählen")}${menu(ROLLEN_EIGEN)}`),
        "<b>Captain, Co-Captain, Manager:</b> Das Team steht fest, das Rollenmenü zeigt nur Stamm, Ersatz, Trial, Coach (H1)."),
    ]],
    ["Ergebnis", results()],
    ["Fehler und Grenzfälle", errors(["f2", "f3"])],
    ["DM an die eingetragene Person", dms("C")],
  ]));
console.log("ok");
