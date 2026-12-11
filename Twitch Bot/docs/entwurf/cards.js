const FAM = { d: ["#1f86ff", "#9ad2ff", "#08306e"], c: ["#9a5bff", "#d8bcff", "#2d1266"], g: ["#ff3347", "#ffb0a6", "#560a16"] };
const T = [["d3", "Diamond III", "d"], ["c1", "Champion I", "c"], ["c2", "Champion II", "c"], ["c3", "Champion III", "c"], ["gc1", "Grand Champ I", "g"]];
const DIV = ["I", "II", "III", "IV"];
const FLAME = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';
const sg = (n) => (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n);
const cls = (n) => (n > 0 ? "up" : n < 0 ? "dn" : "");
const CARDS = {
    band: { name: "Band", w: 1080, h: 272, hint: "Band am Bildrand" },
    frame: { name: "Rahmen", w: 1010, h: 208, hint: "Neonrahmen wie die Rangkarte" },
    tiles: { name: "Kacheln", w: 860, h: 344, hint: "alle drei Playlists" },
    badge: { name: "Spielerkarte", w: 350, h: 570, hint: "hochkant, Sammelkarte" },
    ring: { name: "Ring", w: 620, h: 260, hint: "Division als Ring" },
    cam: { name: "Kamerarahmen", w: 660, h: 500, hint: "um deine Webcam" },
    flag: { name: "Fahne", w: 196, h: 680, hint: "schmal am Rand" },
    plain: { name: "Schlicht", w: 880, h: 104, hint: "nur Text, ohne Fläche" },
};
function games(g, W, H, n, vert) {
    const w = (vert ? H : W) / n - 4, m = (vert ? W : H) / 2;
    return `<svg width="${W}" height="${H}" style="display:block;margin:auto;overflow:visible" aria-hidden="true">${vert ? `<rect x="${m - 1}" width="2" height="${H}" fill="rgba(255,255,255,.35)"/>` : `<rect y="${m - 1}" width="${W}" height="2" fill="rgba(255,255,255,.35)"/>`}${g.slice(-n).map((v, i) => { const l = Math.min(m - 3, (Math.abs(v) / 11) * m), c = v > 0 ? "#35e07f" : "#ff5566"; return vert ? `<rect y="${i * (w + 4)}" x="${v > 0 ? m + 2 : m - 2 - l}" height="${w}" width="${l}" fill="${c}"/>` : `<rect x="${i * (w + 4)}" y="${v > 0 ? m - 2 - l : m + 2}" width="${w}" height="${l}" fill="${c}"/>`; }).join("")}</svg>`;
}
function Card(id, S, o = {}) {
    const pl = o.pl && o.pl !== "auto" ? o.pl : S.pl, r = S.r[pl], [ic, nm, f] = T[r.t];
    const [a, b, c] = o.color ? [o.color, `color-mix(in srgb, ${o.color} 45%, #fff)`, `color-mix(in srgb, ${o.color} 38%, #05060a)`] : FAM[f];
    const hide = Object.entries(o.show || {}).filter(([, v]) => !v).map(([k]) => "no-" + k).join(" ");
    const bd = `<img class="bd" alt="" src="${IMG[ic]}">`, pips = `<div class="pips x-dv">${[0, 1, 2, 3].map((i) => `<i class="${i <= r.v ? "on" : ""}"></i>`).join("")}</div>`;
    const td = `<span class="n x-td ${cls(S.d)}">${sg(S.d)}</span>`, w = `<span class="n w">${S.w}</span>`, l = `<span class="n l">${S.l}</span>`;
    const sr = Math.abs(S.st) > 1 ? `<span class="n x-sr ${S.st > 0 ? "fire" : "dn"}">${S.st > 0 ? FLAME + " " : ""}${Math.abs(S.st)}x</span>` : "";
    const mm = `<div class="n mm">${r.m}</div>`, name = `<div class="x-nm">${S.name}</div>`;
    const body = {
        band: () => `<div class="sub"></div><div class="main sheen stripes"></div><div class="lip"></div>${bd}<div class="tx">${name}<div class="rn">${nm}</div>${pips}</div>${mm}<div class="ml">MMR im ${pl}</div><div class="bt n"><span class="x-wl">${w}<small>Siege</small></span><span class="x-wl">${l}<small>Niederlagen</small></span>${td}${sr}</div>`,
        frame: () => `<div class="box"><div class="neon"><div class="edge cut"></div><div class="fill cut sheen" style="--c:18.5px"></div></div></div>${bd}<div class="row"><div><div class="lb">${o.show?.nm ? S.name : pl + " Ranked"}</div><div class="rn" style="margin-top:10px">${nm}</div>${pips}</div><div><div class="lb">MMR</div>${mm}</div><div><div class="tri"><div class="x-wl"><b class="w">${S.w}</b><span class="lb">Siege</span></div><div class="x-wl"><b class="l">${S.l}</b><span class="lb">Niederl.</span></div><div class="x-td"><b class="${cls(S.d)}">${sg(S.d)}</b><span class="lb">heute</span></div></div></div></div>`,
        tiles: () => Object.entries(S.r).map(([k, v], i) => `<div class="tl ${k === pl ? "on" : ""}" style="left:${i * 293}px"><div class="edge cut"></div><div class="fill cut ${k === pl ? "sheen" : ""}" style="--c:18.5px"></div><div class="in"><div class="lb">${k}</div><img class="bd" alt="" src="${IMG[T[v.t][0]]}"><div class="rx">${T[v.t][1]}<span class="x-dv"> Div ${DIV[v.v]}</span></div><div class="n">${v.m}</div></div></div>`).join("") + `<div class="ses"><div class="edge cut" style="--c:16px"></div><div class="fill cut" style="--c:14.5px"></div><div class="in n"><span class="x-wl">${w}<small>Siege</small></span><span class="x-wl">${l}<small>Niederlagen</small></span><span class="x-sr">${games(S.g, 135, 52, 9)}</span>${td}</div></div>`,
        badge: () => `<div class="neon"><div class="bgd shape"></div><div class="inn shape sheen"></div></div><div class="con"><div class="pl n">${o.show?.nm ? S.name : pl}</div>${bd}<div class="rn">${nm}</div>${pips}${mm}<div class="tri n"><span class="x-wl">${w} <span style="color:var(--dm)">:</span> ${l}</span>${td}</div></div>`,
        ring: () => { const R = 116, C = 2 * Math.PI * R, q = C / 4 - 16; return `<div class="p2"></div><div class="p1 sheen stripes"></div><svg class="rg" viewBox="0 0 260 260"><circle cx="130" cy="130" r="122" fill="#0a0c13"/>${[0, 1, 2, 3].map((i) => `<circle cx="130" cy="130" r="${R}" fill="none" stroke="${i <= r.v ? "var(--hi)" : "rgba(255,255,255,.2)"}" stroke-width="14" stroke-dasharray="${q} ${C - q}" transform="rotate(${-86 + i * 90} 130 130)"/>`).join("")}</svg>${bd}<div class="rn">${o.show?.nm ? S.name : nm}</div>${mm}<div class="pl">MMR ${pl}</div><div class="bt"><span class="x-wl">${w} <span style="color:var(--dm)">:</span> ${l}</span>${td}${sr}</div>`; },
        cam: () => `<div class="you">deine Kamera</div><div class="fr"></div><div class="bar sheen stripes"></div>${bd}<div class="rn">${o.show?.nm ? S.name : nm}</div><div class="bt"><span class="x-dv" style="font:700 30px/1 Rajdhani">Div ${DIV[r.v]}</span><span class="x-wl">${w} : ${l}</span>${td}</div>${mm}`,
        flag: () => `<div class="neon"><div class="edge"></div><div class="fill sheen"></div></div><div class="con"><div class="pl n">${pl}</div>${bd}<div class="rx">${nm}</div>${pips}${mm}<div class="gm x-sr">${games(S.g, 110, 152, 9, true)}</div><div class="wl n x-wl">${S.w}<span style="color:var(--dm)"> : </span>${S.l}</div><div class="td">${td}</div></div>`,
        plain: () => `${bd}<div class="ln"><div class="rn">${o.show?.nm ? S.name : nm}</div><span class="lb x-dv">Div ${DIV[r.v]}</span>${mm}${td}<span class="x-wl n">${w} : ${l}</span>${sr}</div>`,
    }[id]();
    return `<div class="card c-${id} ${hide} ${o.still ? "still" : ""}" style="--rank:${a};--hi:${b};--deep:${c}">${body}</div>`;
}
