// J-0069: baut die drei Mockups aus den echten Quellen.
// Aufruf: node design/j-0069/_bauen.mjs   (aus dem Arbeitsordner)
// Es werden nur Dateien unter design/j-0069/ geschrieben. Produktcode bleibt unberührt.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const CLIENT = join(ROOT, "Discord Bot", "src", "dashboard", "client");

// ---------- Quellen: echtes Stylesheet, Sprite, Discord-CSS des Renderers ----------
const FONTS = "../../Discord%20Bot/src/dashboard/public/assets/fonts/";
const dashboardCss = readFileSync(join(CLIENT, "style.css"), "utf8").replaceAll('url("fonts/', `url("${FONTS}`);
const guildHtml = readFileSync(join(ROOT, "Discord Bot", "src", "dashboard", "public", "guild.html"), "utf8");
const sprite = guildHtml.slice(guildHtml.indexOf("<svg"), guildHtml.indexOf("</svg>", guildHtml.lastIndexOf("<symbol")) + 6);
const rendererSrc = readFileSync(join(ROOT, "Discord Bot", "src", "builder", "TranscriptHtml.ts"), "utf8");
const cssStart = rendererSrc.indexOf("const CSS = `") + "const CSS = `".length;
const liveCss = rendererSrc.slice(cssStart, rendererSrc.indexOf("`;", cssStart)).replace(":root{", ":host{display:block;");

// ---------- Nur für die Mockups: Neues mit Präfix apd (Vorgaben J-0069, J.12) ----------
const neuCss = `
:where(svg:not([width="0"])){width:16px;height:16px}
/* ===== NEU in J-0069 (alles andere ist unverändertes Bestands-CSS) ===== */
.apd__live svg{width:14px;height:14px}
.ltlive.apd__live.is-ro,.ltlive.apd__live.is-info,.ltlive.apd__live.is-load{padding:3px 9px 2px;border:1px solid var(--line-strong)}
.ltlive.apd__live.is-ro{color:var(--text-3)}
.ltlive.apd__live.is-info{color:var(--blue-soft);border-color:color-mix(in srgb,var(--blue) 34%,transparent)}
.ltlive.apd__live.is-load{color:var(--text-3);border-color:transparent}
.ltlive.apd__live.is-ro::before,.ltlive.apd__live.is-info::before{display:none}
.apd__logwrap{position:relative}
.apd__log{display:block;overflow-y:auto;overscroll-behavior:contain;background:#313338;height:var(--h,460px)}
.apd__logwrap .ltfresh{bottom:12px}
.apd__ro{display:flex;align-items:flex-start;gap:12px;padding:12px 14px;font-size:13.5px;color:var(--text-2);border-top:1px solid var(--line);background:var(--glass)}
.apd__ro svg{width:18px;height:18px;flex:none;margin-top:1px;color:var(--text-3)}
.apd__ro small{display:block;margin-top:2px;font-size:12.5px;color:var(--text-3)}
.apd__draft{margin-top:6px;padding:6px 10px;font-size:13px;color:var(--text-3);border:1px dashed var(--line-strong);white-space:pre-wrap}
.apd__sam{margin:12px 14px}
.apd__sam .btn{flex:none;height:40px;padding:0 14px;font-size:11.5px}
.apd__kanal{padding:0;overflow:hidden}
.apd__kanal > .apd__h{margin:0;padding:14px 18px 12px}
.apd__kanal .apd__tx{border-left:0;border-right:0;background:none}
.apd__kanal .apd__tx .apd__tbar{border-top:1px solid var(--line)}
.apd__tx .apd__tbar{border-bottom:1px solid var(--line)}
.apd__no-act{display:flex;align-items:center;gap:8px;margin:0;font-size:13.5px;color:var(--text-3)}
.apd__no-act svg{width:16px;height:16px;flex:none}
.apd__newdot{width:8px;height:8px;border-radius:50%;background:var(--blue);box-shadow:0 0 0 3px color-mix(in srgb,var(--blue) 22%,transparent);flex:none}
.apx__row.is-new{position:relative}
.apx__row.is-new::after{content:"";position:absolute;inset:-1px;border:1px solid var(--blue);pointer-events:none}
.apd__tc.is-dim{margin-left:0;color:var(--text-3)}

/* ===== nur Mockup-Gerüst (kein Produkt): Topbar, Legende, Abschnittstitel ===== */
body{background:radial-gradient(1200px 500px at 85% -10%,color-mix(in srgb,var(--brand) 12%,transparent),transparent 60%),var(--bg)}
.mk-top{height:var(--topbar-h);display:flex;align-items:center;gap:14px;padding:0 24px;border-bottom:1px solid var(--line);background:var(--bg-panel)}
.mk-top b{font-family:var(--f-accent);letter-spacing:.14em;font-size:14px}
.mk-top span{color:var(--text-3);font-size:13px}
.mk-wrap{max-width:1260px;margin:0 auto;padding:14px 18px 60px}
.mk-note{margin:0 0 14px;padding:10px 14px;font-size:13.5px;color:var(--text-2);border:1px solid color-mix(in srgb,var(--blue) 34%,transparent);background:color-mix(in srgb,var(--blue) 7%,transparent)}
.mk-note b{color:var(--blue-soft)}
.mk-note ul{margin:6px 0 0;padding-left:18px}
.mk-sec{margin:34px 0 12px;display:flex;align-items:center;gap:10px;font-family:var(--f-label);font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--text)}
.mk-sec::after{content:"";flex:1;height:1px;background:var(--line-strong)}
.mk-sec small{font-family:var(--f-display);font-size:12.5px;font-weight:400;letter-spacing:0;text-transform:none;color:var(--text-3)}
.mk-cap{margin:0 0 6px;font-family:var(--f-label);font-size:11.5px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--blue-soft)}
.mk-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}
.mk-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;align-items:start}
.mk-stack{display:grid;gap:16px}
.apd__head{position:static}
.apd__right{position:static;max-height:none}
@media (max-width:1100px){.mk-grid2,.mk-grid3{grid-template-columns:minmax(0,1fr)}}
`;

// ---------- Bausteine ----------
const ic = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const pillTone = (tone, icon, text) => `<span class="pill appill appill--${tone}">${ic(icon)}${text}</span>`;
const statusPill = {
  open: pillTone("warn", "inbox", "Offen"),
  accepted: pillTone("ok", "check", "Angenommen"),
  declined: pillTone("bad", "x", "Abgelehnt"),
};

const chip = {
  live: `<span class="ltlive apd__live">Live</span>`,
  off: `<span class="ltlive apd__live is-off">Verbindung weg, verbinde neu …</span>`,
  load: `<span class="ltlive apd__live is-load">Verbinde …</span>`,
  ro: `<span class="ltlive apd__live is-ro">${ic("archive")}Entschieden</span>`,
  sam: `<span class="ltlive apd__live is-info">${ic("message")}Sammelkanal</span>`,
};

function head({ status = "open", form = true, decide = true, wait = "wartet seit 9 Tagen" } = {}) {
  return `<header class="apd__head">
  <a class="btn btn--quiet snitem__edit apd__back" href="#">${ic("arrow").replace("<svg", '<svg style="transform:rotate(180deg)"')}Bewerbungen</a>
  <span class="apav apav--sm" aria-hidden="true">NL</span>
  <h1 class="apd__title"><b>Nordlicht</b><span> #14 · Spieler</span></h1>
  ${statusPill[status]}
  ${wait ? `<span class="apx__wait is-hot">${wait}</span>` : ""}
  <span class="apd__sp"></span>
  <div class="apd__pager"><button class="btn btn--quiet snitem__edit apd__nav" aria-label="Vorherige Bewerbung (K)">${ic("arrow").replace("<svg", '<svg style="transform:rotate(180deg)"')}</button><span>1 von 6</span><button class="btn btn--quiet snitem__edit apd__nav" aria-label="Nächste Bewerbung (J)">${ic("arrow")}</button></div>
  ${status === "open" && decide ? `<a class="btn btn--quiet snitem__edit" href="#entscheidung">Zur Entscheidung</a>` : ""}
  ${status === "open" && !decide ? `<a class="btn btn--quiet snitem__edit" href="#notiz">Zur Notiz</a>` : ""}
  <a class="btn btn--quiet snitem__edit" href="#">${ic("external")}In Discord</a>
</header>`;
}

const kps = `<div class="apd__kps">
  <div class="apd__kp"><span class="lbl">Rang (Prime)</span><b>Diamond II</b></div>
  <div class="apd__kp"><span class="lbl">Konto</span><b class="is-warn">12 Tage</b></div>
  <div class="apd__kp"><span class="lbl">Level</span><b>7</b></div>
  <div class="apd__kp"><span class="lbl">Mod-Fälle</span><b class="is-bad">2 offen / 4</b></div>
  <div class="apd__kp"><span class="lbl">Frühere</span><b>1× abgelehnt</b></div>
  <div class="apd__kp"><span class="lbl">Team</span><b>–</b></div>
</div>`;

const answers = (compact = false) => `<section class="apd__panel" data-sec="answers">
  <h2 class="apd__h">${ic("clipboard")}<span>Antworten</span><small>Formular „Spieler“</small></h2>
  <div class="apd__qa"><span class="lbl">Wie lange spielst du Rocket League?</span><p class="apd__a">Seit 2019, davon vier Jahre Ranked 3v3 und zwei Saisons in einer Amateurliga.</p></div>
  <div class="apd__qa"><span class="lbl">Welchen Rang hast du?</span><p class="apd__a">Diamond 2 in 3v3.</p><div class="apd__slot">${pillTone("ok", "check", "Passt zu Prime: Diamond II")}</div></div>
  ${compact ? "" : `<div class="apd__qa"><span class="lbl">Auf welcher Position spielst du?</span><p class="apd__a">Meistens Striker, bei Bedarf auch Mittelfeld. Rotation ist mir wichtig.</p></div>
  <div class="apd__qa"><span class="lbl">Warum möchtest du zu uns?</span><p class="apd__a">Ich suche ein festes Team für die Saison und mag die Trainingsstruktur der Org.</p></div>`}
</section>`;

const profile = `<details class="apd__prof" open>
  <summary class="apd__profsum">${ic("users")}<span><b>Profil</b><small>Nordlicht · Level 7</small></span>${ic("chevron")}</summary>
  <div class="apd__profbody">
    <div class="apd__sb"><div class="apd__who"><span class="apav apav--lg" aria-hidden="true">NL</span><div><b>Nordlicht</b><small>nordlicht_rl</small></div></div>
    <p class="apd__id">${ic("hash")}<span class="mono">482913650012233874</span></p>
    <dl class="apd__kvs"><div class="apd__kv"><dt>Konto</dt><dd class="apd__warn">12 Tage alt</dd></div><div class="apd__kv"><dt>Beigetreten</dt><dd>05.12.2026</dd></div><div class="apd__kv"><dt>Mod-Fälle</dt><dd class="apd__warn">2 offen, 4 gesamt</dd></div></dl></div>
  </div>
</details>`;

const history = `<section class="apd__panel" data-sec="history">
  <h2 class="apd__h">${ic("clock")}<span>Verlauf</span></h2>
  <ol class="apd__tl">
    <li style="--c:var(--warn)">Bewerbung eingegangen<small>12.12.2026, 18:05 · Nordlicht</small></li>
    <li>Kanal #bewerbung-miqorl-10 angelegt<small>12.12.2026, 18:05 · System</small></li>
    <li>Prüfer zugewiesen: Mecry<small>14.12.2026, 09:12</small></li>
  </ol>
</section>`;

// Entscheidungskarte: acc/dec = Formular erlaubt Annehmen / Ablehnen
function decision({ acc = true, dec = true, note = true, extra = "" } = {}) {
  const both = acc && dec;
  const noteBlock = note
    ? `<label class="apd__lbl" for="notiz">Notiz für das Team</label>
  <textarea id="notiz" class="text apd__note" placeholder="Optional, nur intern sichtbar"></textarea>
  <div class="apd__noteline"><p class="apd__err"></p><small class="apd__count">0 / 1000</small></div>`
    : "";
  const reason = dec
    ? `<label class="apd__lbl" for="grund">Begründung${acc ? " (Pflicht beim Ablehnen)" : " (Pflicht)"}</label>
  <textarea id="grund" class="text apd__note" style="min-height:56px" placeholder="Wird der Person mitgeteilt"></textarea>`
    : "";
  const buttons = !acc && !dec
    ? `<p class="apd__no-act">${ic("info")}Für dieses Formular ist keine Entscheidung im Dashboard vorgesehen.</p>`
    : `<div class="apd__acts" style="margin-top:12px">${acc ? `<button class="btn btn--quiet apd__yes">${ic("check")}Annehmen <kbd class="apd__kbd">A</kbd></button>` : ""}${dec ? `<button class="btn btn--quiet apd__no">${ic("x")}Ablehnen <kbd class="apd__kbd">R</kbd></button>` : ""}</div>`;
  return `<section class="apd__panel apd__decision" id="entscheidung">
  <h2 class="apd__h"><span>Entscheidung</span><small>offen seit 9 Tagen</small></h2>
  ${noteBlock}${reason}${buttons}${extra}
</section>`;
}

// ---------- Kanalverlauf (Shadow DOM, Renderer-Look) ----------
const av = (t, c) => `<span class="av"${c ? ` style="background:${c}"` : ""}>${t}</span>`;
const IMG = "data:image/svg+xml;utf8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="236" viewBox="0 0 420 236"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b3a6b"/><stop offset="1" stop-color="#ff1e2d"/></linearGradient></defs><rect width="420" height="236" fill="url(#g)"/><rect x="24" y="24" width="372" height="188" fill="none" stroke="#fff" stroke-opacity=".4"/><text x="210" y="112" fill="#fff" font-family="Segoe UI,Arial" font-size="22" text-anchor="middle">Rangscreenshot</text><text x="210" y="142" fill="#fff" fill-opacity=".8" font-family="Segoe UI,Arial" font-size="15" text-anchor="middle">Diamond II · 3v3</text></svg>`
);

function msgs({ mark = "", filter = "" } = {}) {
  const hl = (t) => (mark ? t.replace(new RegExp(`(${mark})`, "g"), "<mark>$1</mark>") : t);
  const list = [
    { t: "sys", files: false, team: false, h: `<div class="msg msg--system"><span class="msg__gutter"></span><div class="system"><b>Nordlicht</b> wurde dem Kanal hinzugefügt. <time>12.12.2026, 18:05</time></div></div>` },
    { t: "bot", files: false, team: false, h: `<div class="msg msg--head"><span class="msg__gutter">${av("RN", "#8a4dff")}</span><div class="msg__body"><div class="msg__top"><b class="name">RL Nexus Development</b><span class="tag">BOT</span><time>12.12.2026, 18:05</time></div>
      <div class="v2"><div class="container" style="--c:#ff1e2d"><div class="section"><div class="section__text md"><p class="h3">Neue Bewerbung: Nordlicht</p><small>Formular „Spieler“ · #14</small></div></div><hr class="sep">
      <div class="md"><p><strong>Wie lange spielst du Rocket League?</strong></p><p>Seit 2019, ${hl("Ranked 3v3")} und zwei Saisons in einer Amateurliga.</p><p><strong>Welchen ${hl("Rang")} hast du?</strong></p><p>Diamond 2 in 3v3.</p></div><hr class="sep">
      <div class="row"><span class="btn btn--3 is-disabled" aria-disabled="true" title="Nur Anzeige">Annehmen</span><span class="btn btn--4 is-disabled" aria-disabled="true" title="Nur Anzeige">Ablehnen</span><span class="btn is-disabled" aria-disabled="true" title="Nur Anzeige">Ticket schließen</span></div></div></div></div></div>` },
    { t: "bot2", files: false, team: false, h: `<div class="msg"><span class="msg__gutter"><time class="msg__hover">18:05</time></span><div class="msg__body"><div class="embed" style="--c:#ffc53d"><div class="embed__body"><div class="embed__title">Hinweise zur Person</div><div class="embed__desc">Das Konto ist erst 12 Tage alt, und es gibt offene Mod-Fälle.</div><div class="embed__fields"><div class="embed__field is-inline"><b>${hl("Rang")} (Prime)</b><div class="md"><p>Diamond II</p></div></div><div class="embed__field is-inline"><b>Mod-Fälle</b><div class="md"><p>2 offen</p></div></div><div class="embed__field is-inline"><b>Konto</b><div class="md"><p>12 Tage</p></div></div></div><div class="embed__footer">RL Nexus · Bewerbungen</div></div></div></div></div>` },
    { t: "team", files: false, team: true, h: `<div class="msg msg--head"><span class="msg__gutter">${av("ME", "#00afff")}</span><div class="msg__body"><div class="msg__top"><b class="name">Mecry</b><span class="tag tag--team">TEAM</span><time>14.12.2026, 09:14</time></div><div class="md"><p>Hi <span class="mention">@Nordlicht</span>, danke für die Bewerbung. Kannst du uns einen Screenshot von deinem ${hl("Rang")} schicken?</p></div></div></div>` },
    { t: "user", files: true, team: false, h: `<div class="msg msg--head"><span class="reply" style="grid-column:2">${av("ME", "#00afff").replace('class="av"', 'class="av av--tiny"')}<b class="name">Mecry</b><span>Hi @Nordlicht, danke für die Bewerbung. Kannst du uns …</span></span><span class="msg__gutter">${av("NL", "#5865f2")}</span><div class="msg__body"><div class="msg__top"><b class="name">Nordlicht</b><span class="tag tag--user">USER</span><time>14.12.2026, 17:40</time></div><div class="md"><p>Klar, hier ist mein ${hl("Rang")} und das Replay vom letzten Spiel.</p></div><div class="attach"><div class="attach__item"><img src="${IMG}" alt="Rangscreenshot" style="max-height:240px"></div><div class="attach__item"><div class="file"><svg class="file__icon" viewBox="0 0 30 40" aria-hidden="true"><path d="M2 0h18l10 10v28a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V2a2 2 0 0 1 2-2z" fill="#5865f2"/><path d="M20 0v8a2 2 0 0 0 2 2h8z" fill="#8a94f7"/></svg><div><b>replay-8f3a.replay</b><small>2,4 MB</small></div></div></div></div></div></div>` },
    { t: "gone", files: false, team: false, h: `<div class="msg msg--system"><span class="msg__gutter"></span><div class="system"><i>Nachricht gelöscht</i></div></div>` },
    { t: "team2", files: false, team: true, h: `<div class="msg msg--head"><span class="msg__gutter">${av("ME", "#00afff")}</span><div class="msg__body"><div class="msg__top"><b class="name">Mecry</b><span class="tag tag--team">TEAM</span><time>15.12.2026, 10:02</time></div><div class="md"><p>Perfekt, danke. Wir melden uns diese Woche.</p></div></div></div>` },
  ];
  const keep = list.filter((m) => (filter === "files" ? m.files : filter === "team" ? m.team : true));
  return { html: keep.map((m) => m.h).join("\n"), hidden: list.length - keep.length };
}

function log({ height = 460, mark = "", filter = "", fresh = 0, empty = false } = {}) {
  const { html } = msgs({ mark, filter });
  const body = empty
    ? `<div style="padding:40px 16px;text-align:center;color:#949ba4">Nichts im Verlauf passt zu den Filtern.</div>`
    : `<div class="log" style="padding:12px 0 12px">${html}</div>`;
  return `<div class="apd__logwrap"><div class="apd__log" style="--h:${height}px" role="log" aria-live="polite" aria-label="Verlauf des Kanals"><template shadowrootmode="open"><style>${liveCss}
mark{background:rgba(255,197,61,.32);color:inherit;font-weight:700;border-radius:2px;padding:0 1px}
mark.is-cur{outline:2px solid #ffc53d}
.msg{grid-template-columns:64px minmax(0,1fr)}</style>${body}</template></div>${fresh ? `<button class="ltfresh" type="button">${ic("down")}${fresh} neue Nachrichten</button>` : ""}</div>`;
}

function tbar({ q = "", count = "12 Nachrichten", files = false, staff = false, hidden = 0, full = true, dl = true } = {}) {
  return `<div class="apd__tbar">
  <input class="text apd__tq" type="search" maxlength="100" placeholder="Im Verlauf suchen" aria-label="Im Verlauf suchen" value="${q}">
  <button class="btn btn--quiet snitem__edit" aria-pressed="${files}">Nur Anhänge</button>
  <button class="btn btn--quiet snitem__edit" aria-pressed="${staff}" title="Nachrichten des Teams, ohne Bot">Nur Staff</button>
  <span class="apd__tc" aria-live="polite">${count}</span>${hidden ? `<span class="apd__tc is-dim">+${hidden} ausgeblendet</span>` : ""}
  ${full ? `<a class="btn btn--quiet snitem__edit" href="#">${ic("external")}Vollbild öffnen</a>` : ""}
  ${dl ? `<a class="btn btn--quiet snitem__edit" href="#" download>${ic("download")}Herunterladen</a>` : ""}
</div>`;
}

function compose({ off = false, draft = "", note = true } = {}) {
  return `<div class="ltcompose">
  ${note ? `<p class="ltact__note">${ic("info").replace("<svg", '<svg style="display:inline;vertical-align:-3px;margin-right:6px"')}Diese Nachricht sieht auch die Person, die sich beworben hat. Internes gehört in „Notiz für das Team“.</p>` : ""}
  <div class="ltcompose__row">
    <div class="ltcompose__tools"><button class="iconbtn" aria-label="Datei anhängen">${ic("paperclip")}</button><button class="iconbtn" aria-label="Aus der Galerie">${ic("image")}</button><button class="iconbtn emojibtn" aria-label="Emoji">${ic("smile")}</button></div>
    <textarea class="text ltcompose__input" placeholder="Antwort als Mecry …" aria-label="Antwort an die Person">${draft}</textarea>
    <button class="btn btn--primary ltcompose__send"${off ? " disabled" : ""}>${ic("arrow")}<span>Senden</span></button>
  </div>
  <p class="ltcompose__hint"><span${off ? ' style="color:var(--warn)"' : ""}>${off ? "Warte auf Verbindung … Dein Text bleibt stehen." : "Enter sendet, Shift+Enter macht eine neue Zeile. In Discord steht dein Name mit „via Dashboard“."}</span></p>
</div>`;
}

const roBand = (what = "von Mecry angenommen", extraDraft = "") => `<div class="apd__ro">${ic("archive")}<div>Der Kanal ist geschlossen. Die Bewerbung wurde am 21.12.2026, 16:51 ${what}. Der Verlauf ist nur zum Lesen.${extraDraft ? `<div class="apd__draft">${extraDraft}<br><small>Entwurf wird nicht gesendet</small></div>` : ""}</div></div>`;

const samHint = `<div class="apd__trk apd__sam">${ic("message")}<div><b>Diese Bewerbung hat keinen eigenen Kanal</b><small>Die Antworten stehen im Sammelkanal <span class="mono">#bewerbungen</span>. Einen Verlauf und ein Schreibfeld gibt es hier nicht.</small></div><a class="btn btn--quiet" href="#" target="_blank" rel="noopener noreferrer">${ic("external")}Kanal in Discord</a></div>`;

const kanalH = (chipHtml, small = "#bewerbung-miqorl-10 · 12 Nachrichten · 2 Anhänge") =>
  `<h2 class="apd__h">${ic("scroll")}<span>Kanal</span><small>${small}</small>${chipHtml}</h2>`;

// Kanal-Karte mit Zustand
function kanalPanel(state, { height = 460, bar = {}, logOpts = {} } = {}) {
  const h = (c, s) => kanalH(c, s);
  if (state === "live")
    return `<section class="apd__panel apd__kanal" data-sec="transcript">${h(chip.live)}${tbar(bar)}${log({ height, ...logOpts })}${compose()}</section>`;
  if (state === "off")
    return `<section class="apd__panel apd__kanal" data-sec="transcript">${h(chip.off)}${tbar(bar)}${log({ height, ...logOpts })}${compose({ off: true, draft: "Danke dir, wir schauen uns das Replay an und", note: false })}</section>`;
  if (state === "ro")
    return `<section class="apd__panel apd__kanal" data-sec="transcript">${h(chip.ro)}${tbar(bar)}${log({ height, ...logOpts })}${roBand()}</section>`;
  if (state === "sam")
    return `<section class="apd__panel apd__kanal" data-sec="transcript">${h(chip.sam, "#bewerbungen · Sammelkanal")}${samHint}</section>`;
  throw new Error(state);
}

// ---------- Posteingang-Skizze ----------
function inbox() {
  const row = (name, sub, wait, opts = {}) => `<li class="apx__row${opts.nu ? " is-new" : ""}" style="--bar:${opts.bar ?? "var(--line-strong)"}">
    <span class="apav" aria-hidden="true">${name.slice(0, 2).toUpperCase()}</span>
    <div class="apx__body"><div class="apx__t">${opts.nu ? `<span class="apd__newdot" style="display:inline-block;margin-right:8px"></span><span class="sr">Neu</span>` : ""}${name} <span>${sub}</span></div><div class="apx__m">${opts.meta ?? ""}<span class="${opts.hot ? "apx__wait is-hot" : "apx__wait"}">${wait}</span></div></div>
    <div class="apx__r">${opts.pill ?? statusPill.open}<a class="btn btn--quiet apx__go snitem__edit" href="#" aria-label="Öffnen">${ic("arrow")}</a></div></li>`;
  return `<div class="apd__panel" style="padding:14px 16px">
  <div class="apx__rline"><b>5 Bewerbungen</b><span>Filter: Offen</span><span class="apd__sp"></span><span class="ltlive apd__live">Live</span><span class="apx__upd">Aktualisiere …</span></div>
  <div class="apx__alert" style="margin-top:0">${ic("down").replace("<svg", '<svg style="transform:rotate(180deg)"')}<span>2 neue Bewerbungen darüber</span><button class="ltfresh" style="position:static;transform:none;margin-left:auto;box-shadow:none">${ic("up")}Nach oben</button></div>
  <section class="apx__grp"><h3 class="apx__gh is-urgent">Dringend <small>wartet länger als 7 Tage</small></h3><ul class="apx__rows">
    ${row("Nordlicht", "#14 · Spieler", "wartet seit 9 Tagen", { hot: true, bar: "var(--loss)" })}
  </ul></section>
  <section class="apx__grp"><h3 class="apx__gh is-waiting">Wartet <small>4</small></h3><ul class="apx__rows">
    ${row("Frostbyte", "#19 · Spieler", "wartet seit 1 Stunde", { nu: true, bar: "var(--blue)", meta: `<span class="appill appill--info pill">Neu</span>` })}
    ${row("Kometa", "#18 · Coach", "wartet seit 2 Tagen", { bar: "var(--warn)" })}
    ${row("Draft", "#16 · Spieler", "wartet seit 4 Tagen", { bar: "var(--warn)", meta: `<span class="appill appill--info pill">Geändert</span>` })}
  </ul></section>
  <p class="hintline">Neue Zeile: Punkt in <code>--blue</code> plus Text „Neu“ für Screenreader, ein Rahmen, der in 1,6 s ausblendet. Kein Ton, kein Toast, keine Verschiebung der anderen Zeilen. Unter dem Cursor bleibt eine Zeile stehen, bis Maus und Fokus weg sind.</p>
</div>`;
}

// ---------- Formular-Schalter: drei Beispiele ----------
function switches(wrap) {
  const mk = (cap, opts) => `<div><p class="mk-cap">${cap}</p>${wrap(decision(opts), opts)}</div>`;
  return `<div class="mk-grid3">
  ${mk("Annehmen und Ablehnen an", {})}
  ${mk("Nur Ablehnen an (Begründung Pflicht)", { acc: false })}
  ${mk("Beide aus: keine Knöpfe", { acc: false, dec: false })}
</div>`;
}

// ---------- Seite ----------
function page(title, noteHtml, bodyHtml) {
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
${dashboardCss}
${neuCss}
</style></head><body>
${sprite}
<div class="mk-top"><b>RL NEXUS</b><span>Dashboard · Bewerbungen · Entwurf J-0069 · statisches Mockup, ohne Skripte</span></div>
<div class="mk-wrap">
${noteHtml}
${bodyHtml}
</div></body></html>
`;
}

const legend = (extra) => `<div class="mk-note"><b>Was ist neu, was bleibt?</b>
<ul>
<li><b>Bleibt:</b> Kopf, Kennzahlen, Antworten, Verlauf, Profil, Entscheidungskarte (echtes Stylesheet <code>style.css</code>, echte Klassen <code>apd__*</code>, <code>lt*</code>, <code>apx__*</code>).</li>
<li><b>Neu:</b> Der Block „Kanal“ zeigt den Verlauf wie Live Tickets (Renderer-Look im Shadow DOM, hier per deklarativem Shadow DOM ohne Skript), mit Bot-Karte, Embed, Antwort, Anhängen und Chip für den Zustand. Dazu Schreibfeld, Nur-Lesen-Band, Sammelkanal-Hinweis, Formular-Schalter und der Live-Posteingang.</li>
${extra}
</ul></div>`;

// ================= Entwurf A: Block an der alten Stelle =================
const A = page(
  "Entwurf A · Kanal-Block an gleicher Stelle",
  legend(`<li><b>A:</b> Die Seite bleibt, wie sie ist. Der Kanal ersetzt nur das „Kanal-Transcript“ am Ende der linken Spalte, die Entscheidung bleibt darüber.</li>`),
  `${head()}
<div class="apd" style="margin-top:14px"><div class="apd__cols"><div class="apd__left">
${kps}
${answers()}
${decision()}
${history}
${kanalPanel("live", { logOpts: { fresh: 2 } })}
</div><aside class="apd__right">${profile}</aside></div></div>

<div class="mk-sec">Zustände des Kanal-Blocks <small>jeweils Text und Symbol, nie nur Farbe</small></div>
<div class="mk-grid2">
  <div><p class="mk-cap">Verbindung weg, Entwurf bleibt stehen</p>${kanalPanel("off", { height: 240 })}</div>
  <div class="mk-stack">
    <div><p class="mk-cap">Entschieden, Kanal geschlossen, nur lesen</p>${kanalPanel("ro", { height: 200 })}</div>
    <div><p class="mk-cap">Sammelkanal ohne eigenen Kanal</p>${kanalPanel("sam")}</div>
  </div>
</div>

<div class="mk-sec">Entscheidung je Formular <small>ein Knopf, der nicht erlaubt ist, existiert nicht</small></div>
${switches((c) => c)}

<div class="mk-sec">Live-Posteingang (Skizze)</div>
${inbox()}`
);

// ================= Entwurf B: Kanal neben der Entscheidung =================
const bRight = `<div class="mk-stack" style="gap:14px">${decision()}<details class="apd__sec" open><summary>${ic("clipboard")}Antworten<span class="apd__cnt"><span class="apd__cl">6 Fragen</span></span></summary><div class="apd__sb">
<div class="apd__qa"><span class="lbl">Rang</span><p class="apd__a">Diamond 2 in 3v3.</p></div><div class="apd__qa"><span class="lbl">Position</span><p class="apd__a">Meistens Striker, bei Bedarf Mittelfeld.</p></div><div class="apd__qa"><span class="lbl">Warum zu uns?</span><p class="apd__a">Fester Kader, gute Trainingsstruktur.</p></div></div></details>
<details class="apd__sec"><summary>${ic("users")}Profil<span class="apd__cnt"><span class="apd__cl">Level 7 · 12 Tage</span></span></summary><div class="apd__sb"><dl class="apd__kvs"><div class="apd__kv"><dt>Rang</dt><dd>Diamond II</dd></div><div class="apd__kv"><dt>Mod-Fälle</dt><dd class="apd__warn">2 offen</dd></div></dl></div></details>
<details class="apd__sec"><summary>${ic("clock")}Verlauf<span class="apd__cnt"><span class="apd__cl">3 Einträge</span></span></summary></details></div>`;

const B = page(
  "Entwurf B · Kanal neben der Entscheidung",
  legend(`<li><b>B:</b> Der Kanal rückt nach oben und steht neben der Entscheidung. Man liest den Verlauf, schreibt und entscheidet, ohne zu scrollen. Antworten, Profil und Verlauf wandern in aufklappbare Abschnitte rechts. Beispiel zeigt eine aktive Suche („Rang“, 2 von 4 Treffern, gelb markiert).</li>`),
  `${head()}
<div class="apd" style="margin-top:14px">${kps}
<div class="apd__cols" style="grid-template-columns:minmax(0,1fr) 420px;margin-top:14px"><div class="apd__left">
${kanalPanel("live", { height: 560, bar: { q: "Rang", count: "2 von 4" }, logOpts: { mark: "Rang" } })}
</div><aside class="apd__right">${bRight}</aside></div></div>

<div class="mk-sec">Zustände des Kanal-Blocks</div>
<div class="mk-grid2">
  <div><p class="mk-cap">Verbindung weg</p>${kanalPanel("off", { height: 240 })}</div>
  <div class="mk-stack">
    <div><p class="mk-cap">Entschieden, nur lesen</p>${kanalPanel("ro", { height: 200 })}</div>
    <div><p class="mk-cap">Sammelkanal ohne eigenen Kanal</p>${kanalPanel("sam")}</div>
  </div>
</div>

<div class="mk-sec">Entscheidung je Formular <small>in der rechten Spalte</small></div>
${switches((c) => c)}

<div class="mk-sec">Live-Posteingang (Skizze)</div>
${inbox()}`
);

// ================= Entwurf C: eine Karte wie Live Tickets =================
const cActions = (acc, dec) => `<div class="ltchat__actions">${acc ? `<button class="btn btn--quiet apd__yes">${ic("check")}Annehmen</button>` : ""}${dec ? `<button class="btn btn--quiet apd__no">${ic("x")}Ablehnen</button>` : ""}</div>`;

function cCard(state, { acc = true, dec = true, height = 420, open = false, bar = {}, logOpts = {} } = {}) {
  const c = { live: chip.live, off: chip.off, ro: chip.ro, sam: chip.sam }[state];
  const head2 = `<div class="ltchat__head"><div class="ltchat__title"><b>Nordlicht · #14 · Spieler</b><span class="mono">#bewerbung-miqorl-10 · 12 Nachrichten · 2 Anhänge</span></div>${c}${state === "live" || state === "off" ? (!acc && !dec ? `<span class="apd__no-act" style="font-size:12.5px">${ic("info")}Keine Entscheidung im Dashboard vorgesehen</span>` : cActions(acc, dec)) : ""}
  <details class="ltanswers"><summary>Antworten (6)</summary><dl class="ltanswers__list"><dt>Wie lange?</dt><dd>Seit 2019, vier Jahre Ranked 3v3.</dd><dt>Rang</dt><dd>Diamond 2 in 3v3. ${pillTone("ok", "check", "Passt zu Prime")}</dd><dt>Position</dt><dd>Meistens Striker, bei Bedarf Mittelfeld.</dd></dl></details></div>`;
  const reasonStrip = open
    ? `<div class="ltact is-danger">${ic("x")}<label class="ltact__label" for="cg">Begründung</label><textarea id="cg" class="text ltact__grow" placeholder="Wird der Person mitgeteilt (Pflicht)"></textarea><button class="btn btn--quiet apd__no">${ic("x")}Ablehnen</button><button class="btn btn--quiet">Abbrechen</button></div>`
    : "";
  let inner;
  if (state === "sam") inner = `${head2}${samHint}`;
  else
    inner = `${head2}${reasonStrip}${tbar(bar)}${log({ height, ...logOpts })}${state === "live" ? compose() : state === "off" ? compose({ off: true, draft: "Danke dir, wir schauen uns das Replay an und", note: false }) : roBand()}`;
  return `<section class="apd__panel apd__kanal" data-sec="transcript" style="padding:0;display:flex;flex-direction:column">${inner}</section>`;
}

const C = page(
  "Entwurf C · Ein Fenster wie Live Tickets",
  legend(`<li><b>C:</b> Der Kanal ist die Hauptkarte direkt unter dem Kopf, gebaut wie das Live-Ticket-Fenster. Annehmen und Ablehnen sitzen im Kartenkopf, die Begründung klappt als Leiste auf (Beispiel: Ablehnen angeklickt). Antworten sind eingeklappt, Profil und Verlauf stehen darunter. Beispiel zeigt „Nur Anhänge“ aktiv (+4 ausgeblendet).</li>`),
  `${head({ decide: false, wait: "wartet seit 9 Tagen" })}
<div class="apd" style="margin-top:14px">${kps}
${cCard("live", { open: true, height: 440, bar: { count: "1 Nachricht", files: true, hidden: 6 }, logOpts: { filter: "files", fresh: 1 } })}
<div class="apd__cols"><div class="apd__left">${history}${decision({ note: true })}</div><aside class="apd__right">${profile}</aside></div></div>

<div class="mk-sec">Zustände der Karte</div>
<div class="mk-grid2">
  <div><p class="mk-cap">Verbindung weg, Entwurf bleibt stehen</p>${cCard("off", { height: 220 })}</div>
  <div class="mk-stack">
    <div><p class="mk-cap">Entschieden, nur lesen (keine Knöpfe mehr)</p>${cCard("ro", { height: 200 })}</div>
    <div><p class="mk-cap">Sammelkanal ohne eigenen Kanal</p>${cCard("sam")}</div>
  </div>
</div>

<div class="mk-sec">Entscheidung je Formular <small>die Knöpfe im Kartenkopf</small></div>
<div class="mk-grid3">
  <div><p class="mk-cap">Annehmen und Ablehnen an</p><div class="apd__panel" style="padding:10px 14px"><div class="ltchat__head" style="padding:0;border:0"><div class="ltchat__title"><b>Nordlicht · #14</b></div>${chip.live}${cActions(true, true)}</div></div></div>
  <div><p class="mk-cap">Nur Annehmen an (Ablehnen gibt es nicht)</p><div class="apd__panel" style="padding:10px 14px"><div class="ltchat__head" style="padding:0;border:0"><div class="ltchat__title"><b>Nordlicht · #14</b></div>${chip.live}${cActions(true, false)}</div></div></div>
  <div><p class="mk-cap">Beide aus: keine Knöpfe, nur Hinweis</p><div class="apd__panel" style="padding:10px 14px"><div class="ltchat__head" style="padding:0;border:0"><div class="ltchat__title"><b>Nordlicht · #14</b></div>${chip.live}<span class="apd__no-act" style="font-size:12.5px">${ic("info")}Für dieses Formular ist keine Entscheidung im Dashboard vorgesehen.</span></div></div></div>
</div>

<div class="mk-sec">Live-Posteingang (Skizze)</div>
${inbox()}`
);

// ================= Entwurf B2: B, kombiniert mit der aktuellen großen Seite =================
const rank = `<section class="apd__panel" id="rang" data-sec="rank">
  <h2 class="apd__h">${ic("gamepad")}<span>Rang und Spielerdaten</span><small>Prime · Abruf 21.12.2026, 07:52</small></h2>
  <div class="apd__chips">${pillTone("ok", "check", "Aus Tracker-Link: Nordlicht_RL")}<span class="pill appill">Epic</span><span class="pill appill">Reward-Level 142</span><span class="apd__sp"></span><button class="btn btn--quiet snitem__edit">${ic("refresh")}Neu abrufen</button></div>
  <div class="apd__rkgrid">
    <div class="apd__rk"><span class="lbl">Duel · 1v1</span><b class="apd__rkt">Platinum II</b><span class="apd__rkd">Division III</span><div class="apd__bar"><i style="width:41%"></i></div><div class="apd__rkm"><span class="mono">782 MMR</span><span>214 Spiele</span><span class="apd__up">▲ 2 Siege</span></div></div>
    <div class="apd__rk"><span class="lbl">Doubles · 2v2</span><b class="apd__rkt">Diamond I</b><span class="apd__rkd">Division II</span><div class="apd__bar"><i style="width:53%"></i></div><div class="apd__rkm"><span class="mono">1015 MMR</span><span>388 Spiele</span><span class="apd__dn">▼ 1 Niederl.</span></div></div>
    <div class="apd__rk is-best"><span class="lbl">Standard · 3v3</span><b class="apd__rkt">Diamond II</b><span class="apd__rkd">Division I</span><div class="apd__bar"><i style="width:62%"></i></div><div class="apd__rkm"><span class="mono">1187 MMR</span><span>902 Spiele</span><span class="apd__up">▲ 4 Siege</span></div></div>
  </div>
  <div class="apd__club"><span class="lbl">Ingame-Club</span><b>NORDWIND [NWD]</b><span>6 Mitglieder · Ø 1 090 MMR · Spieler ist Mitglied</span></div>
</section>`;
const tracker = `<div class="apd__qa"><span class="lbl">Tracker-Link</span><div class="apd__trk">${ic("link")}<div><b>Tracker-Link erkannt ${pillTone("ok", "check", "Epic: Nordlicht_RL")}</b><span class="apd__trkurl">rocketleague.tracker.network/rocket-league/profile/epic/Nordlicht_RL/overview</span><small>Die Ränge unten kommen direkt von Prime, nicht aus dem Tracker.</small></div><a class="btn btn--quiet snitem__edit" href="#rang">Zu den Rängen</a></div></div>`;
const bannerMod = `<div class="apd__banner is-warn" role="status">${ic("warn")}<span><b>Offene Mod-Fälle (2) und Konto erst 12 Tage alt.</b> Vor der Entscheidung das Profil prüfen.</span><a href="#">Zum Fall</a></div>`;
const answersFull = answers().replace("</section>", `${tracker}</section>`);

const B2 = page(
  "Entwurf B2 · Kanal neben der Entscheidung, auf der aktuellen großen Seite",
  `<div class="mk-note"><b>B, kombiniert mit der aktuellen großen Seite.</b> Unverändert aus der heutigen Seite: Kopf, sechs Kennzahlen, Warnband, Antworten mit Tracker-Link, Rang und Spielerdaten (Prime), Verlauf, Profil rechts, Entscheidungskarte. Neu: Der Kanal steht als erster Block der linken Spalte (live, mit Schreibfeld). Die Entscheidung sitzt oben in der rechten Spalte, über dem Profil, und bleibt beim Lesen des Kanals im Blick (sticky). Nichts wurde gekürzt oder eingeklappt.</div>`,
  `${head()}
<div class="apd" style="margin-top:14px"><div class="apd__cols"><div class="apd__left">
${kps}
${bannerMod}
${kanalPanel("live", { height: 520, logOpts: { fresh: 2 } })}
${answersFull}
${rank}
${history}
</div><aside class="apd__right" style="position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto"><div class="mk-stack" style="gap:14px">${decision()}${profile}</div></aside></div></div>

<div class="mk-sec">Zustände des Kanal-Blocks</div>
<div class="mk-grid2">
  <div><p class="mk-cap">Verbindung weg</p>${kanalPanel("off", { height: 240 })}</div>
  <div class="mk-stack">
    <div><p class="mk-cap">Entschieden, nur lesen</p>${kanalPanel("ro", { height: 200 })}</div>
    <div><p class="mk-cap">Sammelkanal ohne eigenen Kanal</p>${kanalPanel("sam")}</div>
  </div>
</div>

<div class="mk-sec">Entscheidung je Formular</div>
${switches((c) => c)}

<div class="mk-sec">Live-Posteingang (Skizze)</div>
${inbox()}`
);
writeFileSync(join(HERE, "entwurf-b2.html"), B2);
writeFileSync(join(HERE, "entwurf-a.html"), A);
writeFileSync(join(HERE, "entwurf-b.html"), B);
writeFileSync(join(HERE, "entwurf-c.html"), C);
console.log("ok", A.length, B.length, C.length);
