#!/usr/bin/env node
/* Informe nacional: España, comunidad a comunidad (uso interno, no se sirve en la web).

     python tools/informe/datos_espana.py espana.json
     node tools/informe/informe_espana.js --datos espana.json --out espana.pdf [--autor "Nombre - Cargo"] [--png]
       --poblacion poblacion.json  (de padron_xlsx.py) añade la extrapolación a municipales

   Portada, índice con enlaces, España en conjunto y, por cada comunidad: lo esencial, provincias
   (si tiene más de una), mapa municipal, una página por candidatura principal y participación.
   Comparaciones de voto y porcentaje con el censo de residentes (suma de municipios) en los dos
   años; escaños, los oficiales.
*/
"use strict";
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true); };
const D = JSON.parse(fs.readFileSync(String(opt("datos")), "utf8"));
const OUT = String(opt("out", "espana.pdf"));
const AUTHOR = opt("autor", null) ? String(opt("autor")) : "";
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = path.join(ROOT, "elecciones/static/elecciones/data");
const geoProv = JSON.parse(fs.readFileSync(path.join(DATA, "provinces.geojson"), "utf8"));
const geoMuniCache = {};
const geoMuni = prov => geoMuniCache[prov] || (geoMuniCache[prov] = JSON.parse(fs.readFileSync(path.join(DATA, "municipalities", prov + ".geojson"), "utf8")));

// ── formato ──
const NB = " ";
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n0 = n => Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const sgn = n => n > 0.0049 ? "+" : n < -0.0049 ? "−" : "";
const fmt = n => n == null ? "—" : (n < 0 ? "−" : "") + n0(n);
const dfmt = n => n == null ? "—" : (Math.round(n) === 0 ? "0" : sgn(n) + n0(n));
const pct = v => v == null || isNaN(v) ? "—" : v.toFixed(2).replace(".", ",") + NB + "%";
const pp = v => v == null || isNaN(v) ? "—" : sgn(v) + Math.abs(v).toFixed(2).replace(".", ",") + NB + "pp";
const ppn = v => pp(v).replace(NB + "pp", "");
const dseat = v => v == null ? "—" : v > 0 ? "+" + v : v < 0 ? "−" + (-v) : "=";
const cls = v => v == null ? "" : v > 0.0049 ? "pos" : v < -0.0049 ? "neg" : "";
const C = { navy: "#0E2A47", ink: "#1C2B3A", teal: "#0FA3B1", coral: "#E4572E", green: "#2E9E6B", grey: "#8A97A6", line: "#DDE3EA", soft: "#F4F6F9" };
const DIV = ["#C8452B", "#F0A58F", "#D9DEE5", "#8FD3C8", "#14897A"];
function tint(hex, t) { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return "rgb(" + c.map(x => Math.round(255 + (x - 255) * (0.1 + 0.9 * Math.max(0, Math.min(1, t))))).join(",") + ")"; }
const divColor = (d, s) => d == null ? "#eee" : DIV[d < -3 * s ? 0 : d < -s ? 1 : d <= s ? 2 : d <= 3 * s ? 3 : 4];
const PROV_AB = { "01": "VI", "02": "AB", "03": "A", "04": "AL", "05": "AV", "06": "BA", "07": "PM", "08": "B", "09": "BU", "10": "CC", "11": "CA", "12": "CS", "13": "CR", "14": "CO", "15": "C", "16": "CU", "17": "GI", "18": "GR", "19": "GU", "20": "SS", "21": "H", "22": "HU", "23": "J", "24": "LE", "25": "L", "26": "LO", "27": "LU", "28": "M", "29": "MA", "30": "MU", "31": "NA", "32": "OR", "33": "O", "34": "P", "35": "GC", "36": "PO", "37": "SA", "38": "TF", "39": "S", "40": "SG", "41": "SE", "42": "SO", "43": "T", "44": "TE", "45": "TO", "46": "V", "47": "VA", "48": "BI", "49": "ZA", "50": "Z", "51": "CE", "52": "ML" };

// ── coalición UPN-PP ──
// En 2026 UPN y PP concurren juntos en Navarra (UPN-PP); en 2023 fueron por separado. Para comparar
// lo mismo, UPN se suma al PP en todos los registros de los dos años: en Navarra la coalición se
// compara con UPN + PP de 2023, y en el total nacional «PP» incluye los votos y escaños de UPN-PP.
function mergeInto(rec, from, to) {
  if (!rec || !rec.p || !rec.p[from]) return;
  const a = rec.p[from], b = rec.p[to];
  rec.p[to] = { s: b ? "UPN + PP" : a.s, c: b ? b.c : a.c, v: a.v + (b ? b.v : 0) };   // 2023: iban por separado
  delete rec.p[from];
  if (rec.seats && rec.seats[from]) { rec.seats[to] = (rec.seats[to] || 0) + rec.seats[from]; delete rec.seats[from]; }
}
const RAW23_NAVARRA = (() => { const t = { cen: 0, vot: 0, nul: 0, p: {} };
  Object.entries(D.munis).filter(([k]) => k.startsWith("31")).forEach(([, m]) => { const r = m.prev; if (!r) return; t.vot += r.vot; t.nul += r.nul;
    Object.entries(r.p).forEach(([k, p]) => { t.p[k] = t.p[k] || { s: p.s, v: 0 }; t.p[k].v += p.v; }); }); return t; })();
[D.t26, D.t23].forEach(T => Object.values(T).forEach(r => mergeInto(r, "UPN", "PP")));
Object.values(D.munis).forEach(m => { mergeInto(m.cur, "UPN", "PP"); mergeInto(m.prev, "UPN", "PP"); });
D.t26.ES.p.PP.s = "PP"; D.t23.ES.p.PP.s = "PP";   // en el conjunto de España la etiqueta es PP

// ── colores y etiquetas de familia ──
const COLOR = {};
const famSiglas = {};
[D.t26, D.t23].forEach(T => Object.values(T).forEach(t => Object.entries(t.p).forEach(([k, p]) => { COLOR[k] = COLOR[k] || p.c; })));
const col = k => COLOR[k] || C.grey;
const SHORT = { SUMAR: "FA", "COMPROMÍS": "Compromís", NC: "NC-BC", "ADELANTE ANDALUCÍA": "Adelante And.", "TERUEL EXISTE": "Teruel Existe", "ESCAÑOS EN BLANCO": "Esc. en Blanco" };
function labelIn(T, k) {   // etiqueta de una familia dentro de un territorio
  if (k === "SUMAR") return "FA";
  const s = T && T.p[k] ? T.p[k].s : k;
  return s.length <= 13 ? s : (SHORT[k] || s.slice(0, 12) + "…");
}

// ── utilidades de datos ──
const valid = r => r ? r.vot - r.nul : 0;
const vv = (r, k) => r && r.p[k] ? r.p[k].v : 0;
const sh = (r, k) => r && valid(r) ? vv(r, k) / valid(r) * 100 : null;
const part = r => r && r.cen ? r.vot / r.cen * 100 : null;
const winnerOf = r => r ? Object.entries(r.p).sort((a, b) => b[1].v - a[1].v)[0][0] : null;
function sumMunis(list, key) {
  const t = { cen: 0, vot: 0, nul: 0, p: {} };
  list.forEach(m => { const r = m[key]; if (!r) return; t.cen += r.cen; t.vot += r.vot; t.nul += r.nul;
    Object.entries(r.p).forEach(([k, p]) => { const e = t.p[k] = t.p[k] || { s: p.s, c: p.c, v: 0 }; e.v += p.v; }); });
  // siglas más votada de cada familia en el conjunto
  return t;
}
const MUNIS = Object.entries(D.munis).map(([code, m]) => ({ code, prov: code.slice(0, 2), name: m.cur.n, c: m.cur, p: m.prev }));
const byProv = {};
MUNIS.forEach(m => { (byProv[m.prov] = byProv[m.prov] || []).push(m); });
const COMMS = Object.keys(D.t26).filter(k => k.startsWith("CM")).sort().map(k => {
  const ccaa = k.slice(2), provs = Object.keys(D.t26).filter(x => x.startsWith("PR") && D.t26[x].ccaa === ccaa).map(x => x.slice(2)).sort();
  return { key: k, ccaa, name: D.t26[k].n, provs, munis: provs.flatMap(p => byProv[p] || []) };
});
// ── extrapolación a municipales (necesita --poblacion) ──
const POB = opt("poblacion", null) ? JSON.parse(fs.readFileSync(String(opt("poblacion")), "utf8")) : null;
function concejales(pob) {   // art. 179 LOREG
  for (const [lim, n] of [[100, 3], [250, 5], [1000, 7], [2000, 9], [5000, 11], [10000, 13], [20000, 17], [50000, 21], [100000, 25]]) if (pob <= lim) return n;
  const n = 25 + Math.ceil((pob - 100000) / 100000);
  return n % 2 === 0 ? n + 1 : n;
}
function dhondt(rec, seats) {   // barrera del 5 % del voto válido
  const val = valid(rec), elig = Object.entries(rec.p).filter(([, p]) => p.v >= 0.05 * val && p.v > 0), out = {};
  for (let i = 0; i < seats && elig.length; i++) {
    let best = null;
    elig.forEach(([k, p]) => { const q = p.v / ((out[k] || 0) + 1); if (!best || q > best.q || (q === best.q && p.v > best.v)) best = { k, q, v: p.v }; });
    out[best.k] = (out[best.k] || 0) + 1;
  }
  return out;
}
function majority(m) {   // [clase, etiqueta]
  const s = m.mun, half = m.conc / 2, g = k => s[k] || 0;
  const abs = Object.keys(s).find(k => s[k] > half);
  if (abs) return ["abs:" + abs, null];
  if (g("PP") + g("VOX") > half) return ["ppvox", "PP + VOX"];
  if (g("PSOE") + g("SUMAR") > half) return ["psoefa", "PSOE + FA"];
  return ["otros", "Sin mayoría de bloque"];
}
if (POB) MUNIS.forEach(m => { m.pob = POB[m.code] || 0; m.conc = concejales(m.pob); m.mun = dhondt(m.c, m.conc); m.maj = majority(m); });
function munStats(list) {
  const t = { n: list.length, conc: 0, seats: {}, abs: {}, ppvox: 0, psoefa: 0, otros: 0 };
  list.forEach(m => { t.conc += m.conc; Object.entries(m.mun).forEach(([k, v]) => { t.seats[k] = (t.seats[k] || 0) + v; });
    const c = m.maj[0]; if (c.startsWith("abs:")) { const k = c.slice(4); t.abs[k] = (t.abs[k] || 0) + 1; } else t[c]++; });
  return t;
}
const majLabel = (m, T) => m.maj[1] || `${labelIn(T, m.maj[0].slice(4))} (mayoría absoluta)`;
function munTable(rows, T, withProv) {
  const ck = ["PP", "PSOE", "VOX", "SUMAR"];
  return `<table class="dense"><thead><tr><th class="l">Municipio</th>${withProv ? '<th class="l">Prov.</th>' : ""}<th>Habitantes</th><th>Conc.</th>${ck.map(k => `<th style="border-bottom-color:${col(k)}">${esc(k === "SUMAR" ? "FA" : k)}</th>`).join("")}<th class="l sep">Otros</th><th class="l sep">Mayoría</th></tr></thead><tbody>
  ${rows.map(m => `<tr><td class="l">${esc(m.name)}</td>${withProv ? `<td class="l mut">${PROV_AB[m.prov]}</td>` : ""}<td>${fmt(m.pob)}</td><td>${m.conc}</td>${ck.map(k => `<td class="b" style="color:${m.mun[k] ? col(k) : C.grey}">${m.mun[k] || "—"}</td>`).join("")}<td class="l sep">${Object.entries(m.mun).filter(([k]) => !ck.includes(k)).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(labelIn(m.c, k))} ${v}`).join(", ") || "—"}</td><td class="l sep">${esc(majLabel(m, m.c))}</td></tr>`).join("")}</tbody></table>`;
}
const MUN_SHORT = "Ejercicio ilustrativo, no una previsión: D'Hondt con barrera del 5 % y tamaño de corporación según el padrón de 2025; en unas municipales concurren además candidaturas locales (ver Metodología).";
const MUN_NOTE = `Ejercicio ilustrativo, no una previsión: reparto D'Hondt con barrera del 5 % del voto válido y tamaño de la corporación según el padrón de 2025 (art. 179 LOREG). En unas municipales concurren candidaturas locales e independientes que no existen en unas generales, y en los municipios de hasta 250 habitantes el sistema es de listas abiertas. «FA» representa a su espacio, que en cada municipio se presenta con su propia marca.`;

const stamp = (() => { const t = D.t26.ES.ts || ""; return t.length === 10 ? `${t.substr(4, 2)}/${t.substr(2, 2)}/20${t.substr(0, 2)} a las ${t.substr(6, 2)}:${t.substr(8, 2)}` : ""; })();

// ── mapas (coordenadas enteras para aligerar el PDF) ──
function projector(features, shift) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  const tr = (c, f) => shift && shift(f) ? [c[0] + 4.3, c[1] + 6.9] : c;
  const lat = (() => { let s = 0, n = 0; features.forEach(f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).forEach(p => p[0].forEach(c => { s += tr(c, f)[1]; n++; }))); return s / n; })();
  const cos = Math.cos(lat * Math.PI / 180);
  features.forEach(f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)
    .forEach(p => p.forEach(r => r.forEach(c0 => { const c = tr(c0, f); x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }))));
  const k = 600 / Math.max((x1 - x0) * cos, (y1 - y0));
  return { tr, X: c => (c[0] - x0) * cos * k, Y: c => (y1 - c[1]) * k, W: (x1 - x0) * cos * k, H: (y1 - y0) * k };
}
function dPath(f, pr) {
  return (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).map(p => p.map(r => {
    let last = "", s = "";
    r.forEach(c0 => { const c = pr.tr(c0, f), pt = Math.round(pr.X(c)) + "," + Math.round(pr.Y(c)); if (pt !== last) { s += (s ? "L" : "M") + pt; last = pt; } });
    return s + "Z";
  }).join("")).join("");
}
function mapSVG(features, fill, opts) {
  opts = opts || {};
  const pr = projector(features, opts.shift);
  let out = "";
  features.forEach(f => { out += `<path d="${dPath(f, pr)}" fill="${fill(f.properties.code)}" stroke="#fff" stroke-width="${opts.stroke || 0.5}" fill-rule="evenodd"/>`; });
  (opts.outline || []).forEach(code => { const f = features.find(x => x.properties.code === code); if (f) out += `<path d="${dPath(f, pr)}" fill="none" stroke="${C.navy}" stroke-width="1.6"/>`; });
  if (opts.inset) { const a = [pr.X(pr.tr([-18.4, 29.6], { properties: { code: "35" } })), pr.Y(pr.tr([-18.4, 29.6], { properties: { code: "35" } }))], b = [pr.X(pr.tr([-13.2, 27.5], { properties: { code: "35" } })), pr.Y(pr.tr([-13.2, 27.5], { properties: { code: "35" } }))];
    out += `<rect x="${a[0].toFixed(0)}" y="${a[1].toFixed(0)}" width="${(b[0] - a[0]).toFixed(0)}" height="${(b[1] - a[1]).toFixed(0)}" fill="none" stroke="${C.grey}" stroke-dasharray="4 4"/>`; }
  return `<svg viewBox="-4 -4 ${(pr.W + 8).toFixed(0)} ${(pr.H + 8).toFixed(0)}" width="100%" xmlns="http://www.w3.org/2000/svg">${out}</svg>`;
}
const legendSeq = (c, lo, hi, unit) => `<div class="legend"><span>${unit === "pp" ? ppn(lo) : pct(lo)}</span><i class="grad" style="background:linear-gradient(90deg,${tint(c, 0)},${tint(c, 1)})"></i><span>${unit === "pp" ? pp(hi) : pct(hi)}</span></div>`;
const legendDiv = s => `<div class="legend">${[`< −${3 * s}`, `−${3 * s} a −${s}`, `±${s}`, `+${s} a +${3 * s}`, `> +${3 * s}`].map((t, j) => `<span class="sw"><i style="background:${DIV[j]}"></i>${t}</span>`).join("")}<span>pp</span></div>`;
const legendWin = (keys, T) => `<div class="legend">${keys.map(k => `<span class="sw"><i style="background:${col(k)}"></i>${esc(labelIn(T, k))}</span>`).join("")}</div>`;
function bar(d, scale) {
  if (d == null) return "";
  const w = Math.min(50, Math.abs(d) / scale * 50);
  return `<div class="bar"><i style="${d >= 0 ? "left:50%" : "right:50%"};width:${w.toFixed(1)}%;background:${d >= 0 ? C.green : C.coral}"></i></div>`;
}
const list = rows => `<ul class="keys">${rows.filter(Boolean).map(r => `<li>${r}</li>`).join("")}</ul>`;
const sortBy = (arr, f, asc) => arr.slice().sort((a, b) => asc ? f(a) - f(b) : f(b) - f(a));
const andList = arr => arr.join(", ").replace(/, ([^,]*)$/, " y $1");

// ── páginas ──
const PAGES = [];   // {html, title, level, anchor}
function page(o) {
  // o: {region, kicker, title, body, lead, color, anchor, chapter}
  PAGES.push({ anchor: o.anchor, outline: o.outline, html: `<section class="page"${o.anchor ? ` id="${o.anchor}"` : ""}><header><span>Elecciones Generales 29N 2026 · España, comunidad a comunidad</span><span class="hr">${esc(o.region || "")}</span></header>
  ${o.chapter ? `<div class="chap" style="border-left-color:${o.chapterColor || C.teal}"><small>Comunidad autónoma</small><h1>${esc(o.chapter)}</h1></div>` : ""}
  <div class="kicker">${esc(o.kicker)}</div><h2>${o.color ? `<i class="sq" style="background:${o.color}"></i>` : ""}${o.title}</h2>${o.lead ? `<p class="lead">${o.lead}</p>` : ""}${o.body}
  <footer><span>resultadoselectoralesendirecto.es · Datos provisionales de 2026 · Fuente: Ministerio del Interior</span><span><a href="#indice">Índice</a> · @@PN@@</span></footer></section>` });
}

// Tabla de candidaturas de un territorio (votos y % con CER; escaños oficiales)
function partyTable(T26, T23, keys, seats26, seats23, wins26, wins23, region) {
  return `<table class="wide"><thead><tr><th class="l">Candidatura</th><th>Votos 2026</th><th>Votos 2023</th><th>Dif.</th><th class="sep">% 2026</th><th>% 2023</th><th>Dif.</th><th class="sep">Escaños</th><th>2023</th>${wins26 ? '<th class="sep">Municipios</th><th>2023</th>' : ""}</tr></thead><tbody>
  ${keys.map(k => { const s = sh(T26, k), s3 = T23.p[k] ? sh(T23, k) : null, v3 = T23.p[k] ? vv(T23, k) : null, e = seats26[k] || 0, e3 = seats23[k] || 0;
    return `<tr><td class="l"><i class="dot" style="background:${col(k)}"></i><b>${esc(labelIn(T26, k))}</b>${k === "SUMAR" ? ` <span class="mut">${esc(T26.p[k] && T26.p[k].s !== "FA" && T26.p[k].s.length <= 14 ? T26.p[k].s + " · " : "")}Sumar en 2023</span>` : ""}</td>
    <td class="b">${fmt(vv(T26, k))}</td><td>${fmt(v3)}</td><td class="${cls(v3 == null ? null : vv(T26, k) - v3)}">${v3 == null ? "—" : dfmt(vv(T26, k) - v3)}</td>
    <td class="b sep">${pct(s)}</td><td>${pct(s3)}</td><td class="${cls(s3 == null ? null : s - s3)} b">${s3 == null ? "—" : pp(s - s3)}</td>
    <td class="b sep">${e}</td><td>${e3} <span class="${cls(e - e3)}">${e - e3 ? "(" + dseat(e - e3) + ")" : ""}</span></td>${wins26 ? `<td class="sep">${wins26[k] || 0}</td><td>${wins23[k] || 0}</td>` : ""}</tr>`; }).join("")}</tbody></table>`;
}
function mainKeys(T26, seats26, seats23, max) {
  return Object.keys(T26.p).filter(k => sh(T26, k) >= 5 || seats26[k] || seats23[k]).sort((a, b) => vv(T26, b) - vv(T26, a)).slice(0, max || 7);
}
const seatsOf = (T, codes) => { const s = {}; codes.forEach(c => { const t = T["PR" + c]; if (t) Object.entries(t.seats).forEach(([k, v]) => { s[k] = (s[k] || 0) + v; }); }); return s; };

// ════════════════ Comunidad ════════════════
const LONG = { PP: "Partido Popular", VOX: "VOX", SUMAR: "Frente Amplio" };
function community(cm) {
  const id = "ca" + cm.ccaa, many = cm.munis.length > 1, multi = cm.provs.length > 1;
  const T26 = sumMunis(cm.munis, "c"), T23 = sumMunis(cm.munis, "p");
  const T23u = cm.ccaa === "13" ? RAW23_NAVARRA : null;
  const s26 = seatsOf(D.t26, cm.provs), s23 = seatsOf(D.t23, cm.provs);
  const E = cm.provs.reduce((t, p) => t + D.t26["PR" + p].esc, 0);
  const keys = mainKeys(T26, s26, s23, 7);
  const w26 = {}, w23 = {};
  cm.munis.forEach(m => { const a = winnerOf(m.c), b = winnerOf(m.p); w26[a] = (w26[a] || 0) + 1; if (b) w23[b] = (w23[b] || 0) + 1; });
  const lab = k => labelIn(T26, k);
  const p26 = part(T26), p23 = part(T23);
  const sel = (() => { const big = sortBy(cm.munis, m => m.c.cen); let s = big.filter(m => m.c.cen >= 15000); if (s.length < 15) s = big.slice(0, 15); return s.slice(0, 34); })();
  const pcol = multi ? '<th class="l">Prov.</th>' : "", pcell = m => multi ? `<td class="l mut">${PROV_AB[m.prov]}</td>` : "";
  const region = cm.name, sections = [];
  const first = keys[0], seatCh = keys.concat(Object.keys(s23)).filter((k, i, a) => a.indexOf(k) === i).filter(k => (s26[k] || 0) !== (s23[k] || 0));
  const moves = keys.filter(k => T23.p[k]).map(k => ({ k, d: sh(T26, k) - sh(T23, k) })).sort((a, b) => b.d - a.d);
  const changed = many ? cm.munis.filter(m => m.p && winnerOf(m.c) !== winnerOf(m.p)) : [];
  const provW = multi ? cm.provs.map(p => { const L = byProv[p] || []; const a = sumMunis(L, "c"), b = sumMunis(L, "p"); return { p, n: D.t26["PR" + p].n, a, b, w: winnerOf(a), w3: winnerOf(b) }; }) : [];
  const claves = [
    `<b>${esc(lab(first))}</b> es la primera fuerza con el ${pct(sh(T26, first))} y ${E === 1 ? (s26[first] ? "el único escaño" : "ningún escaño") : `${s26[first] || 0} de los ${E} escaños`}${s23[first] != null ? ` (${dseat((s26[first] || 0) - (s23[first] || 0))} respecto a 2023)` : ""}.`,
    seatCh.length ? `Cambios de escaños: ${seatCh.map(k => `${esc(labelIn(T26.p[k] ? T26 : T23, k))} ${dseat((s26[k] || 0) - (s23[k] || 0))}`).join(", ")}.` : `El reparto de escaños es el mismo que en 2023.`,
    moves.length ? `Respecto a 2023, quien más avanza es <b>${esc(lab(moves[0].k))}</b> (${pp(moves[0].d)}) y quien ${moves[moves.length - 1].d < 0 ? "más retrocede" : "menos avanza"}, <b>${esc(lab(moves[moves.length - 1].k))}</b> (${pp(moves[moves.length - 1].d)}).` : "",
    `La participación (residentes) es del <b>${pct(p26)}</b>, ${pp(p26 - p23)} respecto a 2023.`,
    many ? `${(() => { const o = Object.keys(w26).sort((a, b) => w26[b] - w26[a]); return `${esc(lab(o[0]))} gana en ${w26[o[0]]} de los ${cm.munis.length} municipios${o[1] ? ` y ${esc(lab(o[1]))} en ${w26[o[1]]}` : ""}`; })()}; ${changed.length ? `${changed.length} cambian de primera fuerza respecto a 2023.` : "ninguno cambia de primera fuerza."}` : "",
    multi ? (() => { const ch = provW.filter(x => x.w !== x.w3); return ch.length ? `Cambia la primera fuerza en ${andList(ch.map(x => `${esc(x.n)} (${esc(labelIn(x.b, x.w3))}→${esc(labelIn(x.a, x.w))})`))}.` : `La primera fuerza es la misma que en 2023 en las ${cm.provs.length} provincias.`; })() : "",
    keys.includes("COMPROMÍS") ? "Compromís se presentó en 2023 dentro de Sumar; en 2026 concurre por separado, así que FA y Compromís no se comparan con 2023 por separado." : "",
    cm.ccaa === "13" ? `UPN-PP concurre en coalición; en 2023 UPN (${pct(sh(T23u, "UPN"))}, 1 escaño) y PP (${pct(sh(T23u, "PP"))}, 1 escaño) fueron por separado. La coalición se compara con la suma de ambos.` : "",
  ];
  page({ anchor: id, region, chapter: cm.name, chapterColor: col(first), kicker: "Lo esencial", title: `El resultado en ${esc(cm.name)}`, outline: cm.name, body: `
    <div class="tiles">${[["Participación", pct(p26), pp(p26 - p23)], ["Votantes", fmt(T26.vot), dfmt(T26.vot - T23.vot)], ["Escaños en juego", String(E), cm.provs.length > 1 ? cm.provs.length + " provincias" : "1 circunscripción"], ["Municipios", fmt(cm.munis.length), many ? (() => { const k = Object.keys(w26).sort((a, b) => w26[b] - w26[a])[0]; return `${esc(lab(k))} gana en ${w26[k]}`; })() : ""]].map(t => `<div><small>${t[0]}</small><b>${t[1]}</b><span>${t[2]}</span></div>`).join("")}</div>
    ${partyTable(T26, T23, keys, s26, s23, many ? w26 : null, many ? w23 : null)}
    <h3>Claves</h3>${list(claves)}
    <p class="note">Votos y porcentajes: suma de municipios, con el censo de residentes en España en los dos años (el recuento de 2026 no incluye aún el voto CERA). Escaños: los oficiales de cada convocatoria. Candidaturas emparejadas por agrupación.</p>` });

  // Provincias
  if (multi) {
    const pk = keys.slice(0, 6);
    const feats = geoProv.features.filter(f => cm.provs.includes(f.properties.code));
    page({ anchor: id + "-prov", region, kicker: "Provincias", title: "Detalle provincial", body: `
      <div class="sx"><div>${mapSVG(feats, c => { const x = provW.find(y => y.p === c); return x ? col(x.w) : "#eee"; }, { stroke: 1.2 })}${legendWin([...new Set(provW.map(x => x.w))], T26)}</div>
      <div>${list(provW.map(x => { const e = D.t26["PR" + x.p], e3 = D.t23["PR" + x.p]; const ch = pk.filter(k => (e.seats[k] || 0) !== (e3.seats[k] || 0));
        return `<b>${esc(x.n)}</b> (${e.esc} esc.): gana ${esc(labelIn(x.a, x.w))} con ${pct(sh(x.a, x.w))}${x.w !== x.w3 ? `, que arrebata la primera posición a ${esc(labelIn(x.b, x.w3))}` : ""}. ${ch.length ? "Escaños: " + ch.map(k => `${esc(lab(k))} ${dseat((e.seats[k] || 0) - (e3.seats[k] || 0))}`).join(", ") + "." : "Sin cambios de escaños."}`; }))}</div></div>
      <table class="dense prov"><thead><tr><th class="l">Provincia</th><th>Esc.</th>${pk.map(k => `<th class="sep" style="border-bottom-color:${col(k)}">${esc(lab(k))}</th>`).join("")}<th class="sep">Part.</th></tr></thead><tbody>
      ${provW.map(x => { const e = D.t26["PR" + x.p], e3 = D.t23["PR" + x.p];
        return `<tr><td class="l"><b>${esc(x.n)}</b></td><td>${e.esc}</td>${pk.map(k => { const s = sh(x.a, k), d = x.b.p[k] ? s - sh(x.b, k) : null, es = e.seats[k] || 0, ds = es - (e3.seats[k] || 0);
          return `<td class="sep"><b>${pct(s)}</b> <span class="${cls(d)}">${d == null ? "" : ppn(d)}</span><br><small>${es} esc. <span class="${cls(ds)}">${ds ? dseat(ds) : ""}</span></small></td>`; }).join("")}<td class="sep">${pct(part(x.a))}<br><small class="${cls(part(x.a) - part(x.b))}">${pp(part(x.a) - part(x.b))}</small></td></tr>`; }).join("")}</tbody></table>
      <p class="note">En cada celda: % de voto válido 2026 y variación en puntos respecto a 2023; debajo, escaños 2026 y su variación.</p>` });
  }

  if (many) {
    // Mapa municipal
    const feats = cm.provs.flatMap(p => geoMuni(p).features);
    const W = Object.fromEntries(cm.munis.map(m => [m.code, m]));
    const winKeys = [...new Set(cm.munis.flatMap(m => [winnerOf(m.c), m.p ? winnerOf(m.p) : null]).filter(Boolean))].sort((a, b) => (w26[b] || 0) - (w26[a] || 0));
    const chRows = sortBy(changed, m => m.c.cen).slice(0, 20);
    page({ anchor: id + "-mapa", region, kicker: "Municipios", title: "El mapa de la primera fuerza", body: `
      <div class="two maps2"><div><h3>2026 (provisional)</h3>${mapSVG(feats, c => W[c] ? col(winnerOf(W[c].c)) : "#eee", { outline: changed.length <= 60 ? changed.map(m => m.code) : [] })}</div>
      <div><h3>2023</h3>${mapSVG(feats, c => W[c] && W[c].p ? col(winnerOf(W[c].p)) : "#eee")}</div></div>${legendWin(winKeys, T26)}
      <h3>${changed.length ? `Municipios que cambian de primera fuerza: ${changed.length}${changed.length > chRows.length ? ` (los ${chRows.length} con más electores)` : ""}` : "Ningún municipio cambia de primera fuerza"}</h3>
      ${chRows.length ? `<table class="dense mt"><thead><tr><th class="l">Municipio</th>${pcol}<th>Electores</th><th class="l">1.ª en 2023</th><th class="l">1.ª en 2026</th><th>% 2026</th><th class="l">2.ª en 2026</th><th>Ventaja</th></tr></thead><tbody>
      ${chRows.map(m => { const r = Object.entries(m.c.p).sort((a, b) => b[1].v - a[1].v), s1 = r[0][1].v / valid(m.c) * 100, s2 = r[1] ? r[1][1].v / valid(m.c) * 100 : 0, w3 = winnerOf(m.p);
        return `<tr><td class="l">${esc(m.name)}</td>${pcell(m)}<td>${fmt(m.c.cen)}</td><td class="l"><i class="dot" style="background:${col(w3)}"></i>${esc(labelIn(m.p, w3))}</td><td class="l"><i class="dot" style="background:${col(r[0][0])}"></i><b>${esc(labelIn(m.c, r[0][0]))}</b></td><td>${pct(s1)}</td><td class="l">${r[1] ? esc(labelIn(m.c, r[1][0])) : "—"}</td><td>${ppn(s1 - s2).replace("+", "")}</td></tr>`; }).join("")}</tbody></table>` : ""}
      ${changed.length && changed.length <= 60 ? '<p class="note">En el mapa de 2026 se marca el contorno de los municipios que cambian de primera fuerza.</p>' : ""}` });

    // Una página por candidatura
    keys.slice(0, 6).forEach(k => {
      const rows = sortBy(sel, m => sh(m.c, k) || 0);
      const vals = cm.munis.map(m => sh(m.c, k) || 0), lo = Math.min(...vals), hi = Math.max(...vals);
      const has23 = !!T23.p[k];
      const dif = m => m.p && m.p.p[k] ? sh(m.c, k) - sh(m.p, k) : null;
      const sc = Math.max(1, ...sel.map(m => Math.abs(dif(m) || 0)));
      const up = sel.filter(m => (dif(m) || 0) > 0).length, byD = sortBy(sel.filter(m => dif(m) != null), dif);
      const ins = [
        `En ${esc(cm.name)}: <b>${fmt(vv(T26, k))}</b> votos${has23 ? ` (${dfmt(vv(T26, k) - vv(T23, k))})` : ""} y <b>${pct(sh(T26, k))}</b>${has23 ? ` (${pp(sh(T26, k) - sh(T23, k))})` : ""}; ${s26[k] || 0} escaños${s23[k] != null || s26[k] ? ` (${dseat((s26[k] || 0) - (s23[k] || 0))})` : ""}. Primera fuerza en ${w26[k] || 0} municipios.`,
        `Entre los municipios de la tabla, su mejor resultado es <b>${esc(rows[0].name)}</b> (${pct(sh(rows[0].c, k))}) y el más bajo, <b>${esc(rows[rows.length - 1].name)}</b> (${pct(sh(rows[rows.length - 1].c, k))}).`,
        byD.length ? `Respecto a 2023 ${dif(byD[0]) > 0 ? "sube más" : "baja menos"} en <b>${esc(byD[0].name)}</b> (${pp(dif(byD[0]))}) y ${dif(byD[byD.length - 1]) < 0 ? "cae más" : "sube menos"} en <b>${esc(byD[byD.length - 1].name)}</b> (${pp(dif(byD[byD.length - 1]))}); sube en ${up} de ${byD.length}.` : "No se presentó en 2023: no hay comparación.",
      ];
      const title = k === "SUMAR" ? `Frente Amplio <span class="h2s">${esc(T26.p[k].s)} · Sumar en 2023</span>` : `${esc(LONG[k] || T26.p[k].s)}${LONG[k] || T26.p[k].s === lab(k) ? "" : ""}`;
      page({ anchor: `${id}-${k.replace(/[^A-Za-z]/g, "")}`, region, kicker: lab(k), title, color: col(k), body: `${list(ins)}
        <div class="pp"><table class="dense"><thead><tr><th class="l">Municipio</th>${pcol}<th>Votos 2026</th><th>2023</th><th>Dif.</th><th class="sep">% 2026</th><th>% 2023</th><th>Dif.</th><th class="barcol"></th></tr></thead><tbody>
        ${rows.map(m => { const d = dif(m), v3 = m.p ? vv(m.p, k) : null; return `<tr><td class="l">${esc(m.name)}</td>${pcell(m)}<td class="b">${fmt(vv(m.c, k))}</td><td>${has23 ? fmt(v3) : "—"}</td><td class="${cls(has23 ? vv(m.c, k) - v3 : null)}">${has23 ? dfmt(vv(m.c, k) - v3) : "—"}</td><td class="b sep">${pct(sh(m.c, k))}</td><td>${has23 && m.p ? pct(sh(m.p, k)) : "—"}</td><td class="${cls(d)} b">${pp(d)}</td><td class="barcol">${bar(d, sc)}</td></tr>`; }).join("")}
        <tr class="hl"><td class="l">${esc(cm.name)}</td>${multi ? "<td></td>" : ""}<td>${fmt(vv(T26, k))}</td><td>${has23 ? fmt(vv(T23, k)) : "—"}</td><td>${has23 ? dfmt(vv(T26, k) - vv(T23, k)) : "—"}</td><td class="sep">${pct(sh(T26, k))}</td><td>${has23 ? pct(sh(T23, k)) : "—"}</td><td>${has23 ? pp(sh(T26, k) - sh(T23, k)) : "—"}</td><td></td></tr></tbody></table>
        <div class="side"><h3>% de voto válido 2026</h3>${mapSVG(feats, c => W[c] ? tint(col(k), ((sh(W[c].c, k) || 0) - lo) / ((hi - lo) || 1)) : "#eee", { stroke: 0.3 })}${legendSeq(col(k), lo, hi)}
        ${has23 ? `<h3>Variación respecto a 2023</h3>${mapSVG(feats, c => W[c] ? divColor(dif(W[c]), 1) : "#eee", { stroke: 0.3 })}${legendDiv(1)}` : ""}<p class="note">Mapas: los ${fmt(cm.munis.length)} municipios.</p></div></div>
        <p class="note">Tabla: ${sel.length === 34 ? "los 34 municipios con más electores" : sel.length < 15 || sel.some(m => m.c.cen < 15000) ? `los ${sel.length} municipios con más electores` : `los ${sel.length} municipios de más de 15.000 electores`}, ordenados por % de voto 2026.</p>` });
    });

    // Participación
    const dp = m => m.p ? part(m.c) - part(m.p) : null;
    const rowsP = sortBy(sel, m => dp(m) || 0), dps = cm.munis.map(dp).filter(x => x != null);
    const lo = Math.min(...dps), hi = Math.max(...dps);
    page({ anchor: id + "-part", region, kicker: "Participación", title: "Quién ha ido a votar", body: `
      <div class="pp"><table class="dense"><thead><tr><th class="l">Municipio</th>${pcol}<th>Electores</th><th>Votantes</th><th class="sep">Part. 2026</th><th>Part. 2023</th><th>Dif.</th><th class="barcol"></th></tr></thead><tbody>
      ${rowsP.map(m => `<tr><td class="l">${esc(m.name)}</td>${pcell(m)}<td>${fmt(m.c.cen)}</td><td>${fmt(m.c.vot)}</td><td class="b sep">${pct(part(m.c))}</td><td>${m.p ? pct(part(m.p)) : "—"}</td><td class="${cls(dp(m))} b">${pp(dp(m))}</td><td class="barcol">${bar(dp(m), Math.max(...rowsP.map(x => Math.abs(dp(x) || 0)), 1))}</td></tr>`).join("")}
      <tr class="hl"><td class="l">${esc(cm.name)}</td>${multi ? "<td></td>" : ""}<td>${fmt(T26.cen)}</td><td>${fmt(T26.vot)}</td><td class="sep">${pct(p26)}</td><td>${pct(p23)}</td><td>${pp(p26 - p23)}</td><td></td></tr></tbody></table>
      <div class="side"><h3>Variación de la participación</h3>${mapSVG(feats, c => W[c] && dp(W[c]) != null ? tint(C.teal, (dp(W[c]) - lo) / ((hi - lo) || 1)) : "#eee", { stroke: 0.3 })}${legendSeq(C.teal, lo, hi, "pp")}
      ${list([`Sube en ${dps.filter(x => x > 0).length} de los ${fmt(dps.length)} municipios.`, `Entre los de la tabla, donde más: ${andList(rowsP.slice(0, 3).map(m => esc(m.name)))}.`])}</div></div>` });

    // Si las generales fueran municipales
    if (POB) {
      const st = munStats(cm.munis), big = sortBy(cm.munis, m => m.pob).slice(0, 34);
      const order = Object.keys(st.seats).sort((a, b) => st.seats[b] - st.seats[a]).slice(0, 6);
      const absTxt = Object.keys(st.abs).sort((a, b) => st.abs[b] - st.abs[a]).map(k => `<b>${esc(lab(k))}</b> en ${fmt(st.abs[k])}`);
      page({ anchor: id + "-mun", region, kicker: "Extrapolación a municipales", title: "Si las generales fueran municipales", body: `
        ${list([`En los ${fmt(st.n)} municipios se elegirían ${fmt(st.conc)} concejales: ${order.map(k => `${esc(lab(k))} ${fmt(st.seats[k])}`).join(", ")}.`,
          `Mayoría absoluta: ${absTxt.length ? andList(absTxt) + " municipios" : "ninguna candidatura la tendría"}. Sin mayoría absoluta, PP y VOX sumarían mayoría en ${fmt(st.ppvox)}, PSOE y FA en ${fmt(st.psoefa)}, y en ${fmt(st.otros)} no la tendría ningún bloque.`])}
        ${munTable(big, T26, multi)}
        <p class="note">Tabla: los ${big.length} municipios con más habitantes. ${MUN_SHORT}</p>` });
    }
  }
}

// ════════════════ España ════════════════
function spain() {
  const T26 = sumMunis(MUNIS, "c"), T23 = sumMunis(MUNIS, "p");
  const s26 = D.t26.ES.seats, s23 = D.t23.ES.seats;
  const keys = Object.keys(T26.p).filter(k => s26[k] || s23[k] || sh(T26, k) >= 1).sort((a, b) => vv(T26, b) - vv(T26, a));
  const w26 = {}, w23 = {}; MUNIS.forEach(m => { const a = winnerOf(m.c), b = winnerOf(m.p); w26[a] = (w26[a] || 0) + 1; if (b) w23[b] = (w23[b] || 0) + 1; });
  const p26 = part(T26), p23 = part(T23);
  const moves = ["PP", "PSOE", "VOX", "SUMAR"].map(k => ({ k, d: sh(T26, k) - sh(T23, k), e: (s26[k] || 0) - (s23[k] || 0) }));
  const ppvox = (s26.PP || 0) + (s26.VOX || 0);
  const provs = Object.keys(D.t26).filter(k => k.startsWith("PR")).map(k => k.slice(2));
  const pw = Object.fromEntries(provs.map(p => { const L = byProv[p] || []; return [p, { a: winnerOf(sumMunis(L, "c")), b: winnerOf(sumMunis(L, "p")) }]; }));
  const pch = provs.filter(p => pw[p].a !== pw[p].b);
  PAGES.push({ anchor: "es", html: "" }); PAGES.pop();
  page({ anchor: "es", region: "España", kicker: "España · Lo esencial", title: "El resultado en España", outline: "España", body: `
    <div class="tiles">${[["Participación", pct(p26), pp(p26 - p23)], ["Votantes", fmt(T26.vot), dfmt(T26.vot - T23.vot)], ["PP + VOX", ppvox + " escaños", ppvox >= 176 ? "mayoría absoluta" : `${176 - ppvox} por debajo de 176`], ["PSOE + FA", ((s26.PSOE || 0) + (s26.SUMAR || 0)) + " escaños", dseat((s26.PSOE || 0) + (s26.SUMAR || 0) - (s23.PSOE || 0) - (s23.SUMAR || 0)) + " vs 2023"]].map(t => `<div><small>${t[0]}</small><b>${t[1]}</b><span>${t[2]}</span></div>`).join("")}</div>
    ${partyTable(T26, T23, keys, s26, s23, null, null)}
    <h3>Claves</h3>${list([
      `El PP es primera fuerza con ${s26.PP} escaños (${dseat(s26.PP - s23.PP)}) y el ${pct(sh(T26, "PP"))}; el PSOE obtiene ${s26.PSOE} (${dseat(s26.PSOE - s23.PSOE)}).`,
      `VOX es quien más crece: ${pp(moves[2].d)} y ${dseat(moves[2].e)} escaños, hasta ${s26.VOX}. El FA obtiene ${s26.SUMAR || 0} escaños frente a los ${s23.SUMAR} de Sumar en 2023 (Compromís, que iba con Sumar, logra ${s26["COMPROMÍS"] || 0} por separado).`,
      `PP y VOX suman ${ppvox} escaños: ${ppvox >= 176 ? "mayoría absoluta" : `les faltan ${176 - ppvox} para la mayoría absoluta`}.`,
      `La participación de residentes sube al ${pct(p26)} (${pp(p26 - p23)}).`,
      `El PP gana en ${fmt(w26.PP || 0)} de los ${fmt(MUNIS.length)} municipios (${fmt(w23.PP || 0)} en 2023). ${pch.length ? `Cambia la primera fuerza en ${pch.length} provincias: ${andList(pch.map(p => `${esc(D.t26["PR" + p].n)} (${esc(labelIn(T23, pw[p].b))}→${esc(labelIn(T26, pw[p].a))})`))}.` : "Ninguna provincia cambia de primera fuerza."}`])}
    <p class="note">Votos y porcentajes: suma de los ${fmt(MUNIS.length)} municipios, censo de residentes en España en los dos años (el recuento de 2026 aún no incluye el voto CERA). Escaños: oficiales.</p>` });
  const feats = geoProv.features;
  const ck = ["PP", "PSOE", "VOX", "SUMAR"];
  page({ anchor: "es-mapa", region: "España", kicker: "España · Provincias y comunidades", title: "El mapa de la primera fuerza y los escaños", body: `
    <div class="two"><div><h3>2026 (provisional)</h3>${mapSVG(feats, c => pw[c] ? col(pw[c].a) : "#eee", { shift: f => ["35", "38"].includes(f.properties.code), inset: true, outline: pch })}</div>
    <div><h3>2023</h3>${mapSVG(feats, c => pw[c] ? col(pw[c].b) : "#eee", { shift: f => ["35", "38"].includes(f.properties.code), inset: true })}</div></div>
    ${legendWin([...new Set(provs.flatMap(p => [pw[p].a, pw[p].b]))], T26)}
    <h3>Escaños por comunidad autónoma</h3>
    <table class="dense"><thead><tr><th class="l">Comunidad</th><th>Total</th>${ck.map(k => `<th class="sep" style="border-bottom-color:${col(k)}">${labelIn(T26, k)}</th><th>Dif.</th>`).join("")}<th class="sep l">Otros</th></tr></thead><tbody>
    ${COMMS.map(cm => { const a = seatsOf(D.t26, cm.provs), b = seatsOf(D.t23, cm.provs), E = cm.provs.reduce((t, p) => t + D.t26["PR" + p].esc, 0);
      const ot = Object.entries(a).filter(([k]) => !ck.includes(k)).sort((x, y) => y[1] - x[1]);
      return `<tr><td class="l"><a href="#ca${cm.ccaa}">${esc(cm.name)}</a></td><td>${E}</td>${ck.map(k => `<td class="b sep">${a[k] || 0}</td><td class="${cls((a[k] || 0) - (b[k] || 0))}">${(a[k] || 0) - (b[k] || 0) ? dseat((a[k] || 0) - (b[k] || 0)) : ""}</td>`).join("")}<td class="sep l">${ot.map(([k, v]) => `${esc(labelIn(D.t26["CM" + cm.ccaa], k))} ${v}`).join(", ")}</td></tr>`; }).join("")}
    <tr class="hl"><td class="l">España</td><td>350</td>${ck.map(k => `<td class="sep">${s26[k] || 0}</td><td>${dseat((s26[k] || 0) - (s23[k] || 0))}</td>`).join("")}<td class="sep l otros">${Object.entries(s26).filter(([k]) => !ck.includes(k)).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${esc(labelIn(T26, k))} ${v}`).join(", ")}</td></tr></tbody></table>
    <p class="note">Mapa: candidatura más votada en cada provincia; en 2026 se marca el contorno de las que cambian respecto a 2023. Canarias, desplazada en el recuadro.</p>` });

  // Primera fuerza y escaños por provincia
  const PT = Object.fromEntries(provs.map(p => { const L = byProv[p] || []; return [p, { a: sumMunis(L, "c"), b: sumMunis(L, "p") }]; }));
  const prow = p => { const e = D.t26["PR" + p], e3 = D.t23["PR" + p], a = PT[p].a, b = PT[p].b, w = pw[p].a, w3 = pw[p].b;
    const ot = Object.entries(e.seats).filter(([k]) => !ck.includes(k)).sort((x, y) => y[1] - x[1]);
    return `<tr${w !== w3 ? ' class="chg"' : ""}><td class="l"><b>${esc(e.n)}</b></td><td>${e.esc}</td><td class="l sep"><i class="dot" style="background:${col(w)}"></i>${esc(labelIn(a, w))}</td><td>${pct(sh(a, w))}</td><td class="l"><i class="dot" style="background:${col(w3)}"></i>${esc(labelIn(b, w3))}</td>${ck.map(k => { const x = e.seats[k] || 0, d = x - (e3.seats[k] || 0); return `<td class="b sep">${x}</td><td class="${cls(d)}">${d ? dseat(d) : ""}</td>`; }).join("")}<td class="l sep">${ot.map(([k, v]) => `${esc(labelIn(e, k))} ${v}`).join(", ")}</td></tr>`; };
  page({ anchor: "es-prov", region: "España", kicker: "España · Provincias", title: "Primera fuerza y escaños por provincia", body: `
    <table class="dense pv"><thead><tr><th class="l">Provincia</th><th>Esc.</th><th class="l sep">1.ª 2026</th><th>% válido</th><th class="l">1.ª 2023</th>${ck.map(k => `<th class="sep" style="border-bottom-color:${col(k)}">${labelIn(T26, k)}</th><th>Dif.</th>`).join("")}<th class="l sep">Otros</th></tr></thead><tbody>
    ${COMMS.flatMap(cm => cm.provs).map(prow).join("")}
    <tr class="hl"><td class="l">España</td><td>350</td><td class="l sep">${esc(labelIn(T26, winnerOf(T26)))}</td><td>${pct(sh(T26, winnerOf(T26)))}</td><td class="l">${esc(labelIn(T23, winnerOf(T23)))}</td>${ck.map(k => `<td class="sep">${s26[k] || 0}</td><td>${dseat((s26[k] || 0) - (s23[k] || 0))}</td>`).join("")}<td class="sep"></td></tr></tbody></table>
    <p class="note">Provincias agrupadas por comunidad autónoma. Fila resaltada: cambia la primera fuerza respecto a 2023. Porcentaje con el censo de residentes; escaños oficiales y su variación. En Navarra, UPN-PP cuenta como PP.</p>` });

  // Si las generales fueran municipales
  if (POB) {
    const st = munStats(MUNIS), order = Object.keys(st.seats).sort((a, b) => st.seats[b] - st.seats[a]);
    const top = order.slice(0, 10), absK = Object.keys(st.abs).sort((a, b) => st.abs[b] - st.abs[a]);
    const absAll = absK.reduce((t, k) => t + st.abs[k], 0);
    const small = MUNIS.filter(m => m.pob <= 250).length;
    page({ anchor: "es-mun", region: "España", kicker: "España · Extrapolación a municipales", title: "Si las generales fueran municipales", outline: "Si fueran municipales", body: `
      <div class="tiles">${[["Municipios", fmt(st.n), fmt(st.conc) + " concejales"], ["Mayoría absoluta del PP", fmt(st.abs.PP || 0), pct((st.abs.PP || 0) / st.n * 100) + " de los municipios"], ["Mayoría absoluta del PSOE", fmt(st.abs.PSOE || 0), pct((st.abs.PSOE || 0) / st.n * 100) + " de los municipios"], ["PP + VOX sumarían", fmt(st.ppvox), "sin absoluta de ninguno"]].map(t => `<div><small>${t[0]}</small><b>${t[1]}</b><span>${t[2]}</span></div>`).join("")}</div>
      <div class="two"><div><h3>Concejales por candidatura</h3><table class="dense"><thead><tr><th class="l">Candidatura</th><th>Concejales</th><th>%</th><th>Mayorías absolutas</th></tr></thead><tbody>
        ${top.map(k => `<tr><td class="l"><i class="dot" style="background:${col(k)}"></i><b>${esc(labelIn(T26, k))}</b></td><td class="b">${fmt(st.seats[k])}</td><td>${pct(st.seats[k] / st.conc * 100)}</td><td>${fmt(st.abs[k] || 0)}</td></tr>`).join("")}
        <tr class="hl"><td class="l">Total</td><td>${fmt(st.conc)}</td><td></td><td>${fmt(absAll)}</td></tr></tbody></table></div>
      <div><h3>Claves</h3>${list([
        `Con el voto de las generales, <b>${fmt(absAll)}</b> de los ${fmt(st.n)} municipios tendrían una candidatura con mayoría absoluta: ${andList(absK.slice(0, 4).map(k => `${esc(labelIn(T26, k))} en ${fmt(st.abs[k])}`))}${absK.length > 4 ? " y otras en " + fmt(absK.slice(4).reduce((t, k) => t + st.abs[k], 0)) : ""}.`,
        `En los ${fmt(st.n - absAll)} restantes, PP y VOX sumarían mayoría en <b>${fmt(st.ppvox)}</b> y PSOE y FA en <b>${fmt(st.psoefa)}</b>; en ${fmt(st.otros)} no bastaría ninguno de los dos bloques.`,
        `El PP sería la candidatura con más concejales (${fmt(st.seats.PP)}), seguido del PSOE (${fmt(st.seats.PSOE)}) y VOX (${fmt(st.seats.VOX)}).`,
        `${fmt(small)} municipios tienen 250 habitantes o menos: pesan mucho en el número de municipios y de concejales, y muy poco en población.`])}</div></div>
      <h3>Por comunidad autónoma</h3>
      <table class="dense c50"><thead><tr><th class="l">Comunidad</th><th>Munic.</th><th>Concej.</th>${ck.map(k => `<th class="sep" style="border-bottom-color:${col(k)}">${labelIn(T26, k)}</th>`).join("")}<th>Otros</th><th class="sep">Abs. PP</th><th>Abs. PSOE</th><th>Abs. otros</th><th class="sep">PP+VOX</th><th>PSOE+FA</th><th>Ningún bloque</th></tr></thead><tbody>
      ${COMMS.map(cm => { const x = munStats(cm.munis), ot = x.conc - ck.reduce((t, k) => t + (x.seats[k] || 0), 0), ao = Object.entries(x.abs).filter(([k]) => k !== "PP" && k !== "PSOE").reduce((t, e) => t + e[1], 0);
        return `<tr><td class="l"><a href="#ca${cm.ccaa}${cm.munis.length > 1 ? "-mun" : ""}">${esc(cm.name)}</a></td><td>${fmt(x.n)}</td><td>${fmt(x.conc)}</td>${ck.map(k => `<td class="b sep">${fmt(x.seats[k] || 0)}</td>`).join("")}<td>${fmt(ot)}</td><td class="sep">${fmt(x.abs.PP || 0)}</td><td>${fmt(x.abs.PSOE || 0)}</td><td>${fmt(ao)}</td><td class="sep">${fmt(x.ppvox)}</td><td>${fmt(x.psoefa)}</td><td>${fmt(x.otros)}</td></tr>`; }).join("")}
      <tr class="hl"><td class="l">España</td><td>${fmt(st.n)}</td><td>${fmt(st.conc)}</td>${ck.map(k => `<td class="sep">${fmt(st.seats[k] || 0)}</td>`).join("")}<td>${fmt(st.conc - ck.reduce((t, k) => t + (st.seats[k] || 0), 0))}</td><td class="sep">${fmt(st.abs.PP || 0)}</td><td>${fmt(st.abs.PSOE || 0)}</td><td>${fmt(absAll - (st.abs.PP || 0) - (st.abs.PSOE || 0))}</td><td class="sep">${fmt(st.ppvox)}</td><td>${fmt(st.psoefa)}</td><td>${fmt(st.otros)}</td></tr></tbody></table>
      <p class="note">${MUN_SHORT} Columnas de la derecha: municipios con mayoría absoluta de una candidatura y, en el resto, municipios donde suma mayoría cada bloque.</p>` });
    const big = sortBy(MUNIS, m => m.pob).slice(0, 50);
    page({ anchor: "es-mun-ciudades", region: "España", kicker: "España · Extrapolación a municipales", title: "Las 50 mayores ciudades, si se votara igual", body: `
      ${munTable(big, T26, true).replace('<table class="dense">', '<table class="dense c50">')}
      <p class="note">Concejales que obtendría cada candidatura con el voto de las generales. ${MUN_SHORT}</p>` });
  }
}

// ════════════════ Portada, índice, metodología y montaje ════════════════
function cover() {
  const T26 = sumMunis(MUNIS, "c"), s26 = D.t26.ES.seats, s23 = D.t23.ES.seats;
  const top = Object.keys(s26).sort((a, b) => s26[b] - s26[a]).slice(0, 6);
  const author = AUTHOR ? (() => { const [n, ...r] = AUTHOR.split(/\s+[-–—]\s+/); return `<div class="c-author"><small>Elaborado por</small><b>${esc(n)}</b>${r.length ? `<span>${esc(r.join(" - "))}</span>` : ""}</div>`; })() : "";
  return `<section class="page cover" id="portada"><div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>CONGRESO DE LOS DIPUTADOS</span></div>
  <div class="c-mid"><div class="c-kicker">Informe de resultados</div><h1>España,<br>comunidad a comunidad</h1>
  <div class="c-sub">Recuento provisional de 2026 frente a 2023 en las ${COMMS.length} comunidades y ciudades autónomas, con detalle provincial y municipal.</div>
  <div class="c-parties six">${top.map(k => `<div style="border-top-color:${col(k)}"><b>${esc(labelIn(T26, k))}</b><span>${s26[k]} <i>esc.</i></span><small>${pct(sh(T26, k))} · ${dseat(s26[k] - (s23[k] || 0))} escaños</small></div>`).join("")}</div></div>
  <div>${author}<div class="c-bot"><div><small>Escrutado</small>${pct(D.t26.ES.scr / 100)}</div><div><small>Participación (residentes)</small>${pct(part(T26))}</div><div><small>Envío oficial</small>#${D.envio}${stamp ? " · " + stamp : ""}</div></div></div></section>`;
}
function indexPage() {
  const T26 = sumMunis(MUNIS, "c");
  const link = (a, t) => `<a href="#${a}">${t}</a>`;
  const entry = cm => {
    const id = "ca" + cm.ccaa, keys = PAGES.filter(p => p.anchor && p.anchor.startsWith(id + "-") && p.label).map(p => link(p.anchor, esc(p.label)));
    return `<div class="ix"><a class="ixh" href="#${id}"><span>${esc(cm.name)}</span><b>@@P:${id}@@</b></a>
      ${cm.provs.length > 1 ? `<div class="ixp">${cm.provs.map(p => esc(D.t26["PR" + p].n)).join(" · ")}</div>` : ""}<div class="ixs">${keys.join(" · ")}</div></div>`;
  };
  return `<section class="page" id="indice"><header><span>Elecciones Generales 29N 2026 · España, comunidad a comunidad</span><span class="hr">Índice</span></header>
    <div class="kicker">Índice</div><h2>Contenido</h2><p class="lead">Pulsa en una comunidad o en cualquiera de sus apartados para ir directamente. En cada página, «Índice» (al pie) devuelve aquí.</p>
    <div class="ix es"><a class="ixh" href="#es"><span>España</span><b>@@P:es@@</b></a><div class="ixs">${link("es", "Lo esencial")} · ${link("es-mapa", "Mapa y escaños por comunidad")} · ${link("es-prov", "Primera fuerza y escaños por provincia")}${POB ? ` · ${link("es-mun", "Si las generales fueran municipales")} · ${link("es-mun-ciudades", "Las 50 mayores ciudades")}` : ""} · ${link("metodo", "Metodología")}</div></div>
    <div class="ixgrid">${COMMS.map(entry).join("")}</div>
    <footer><span>resultadoselectoralesendirecto.es · Datos provisionales de 2026 · Fuente: Ministerio del Interior</span><span>@@PN@@</span></footer></section>`;
}
function method() {
  page({ anchor: "metodo", region: "Metodología", kicker: "Metodología y fuentes", title: "Cómo leer este informe", outline: "Metodología", body: `<div class="txt">
    <h3>Fuente</h3><p>API de descargas para medios del Ministerio del Interior. 2026: recuento provisional, envío #${D.envio}${stamp ? ` (${stamp})` : ""}; puede variar en el escrutinio general y con el voto de los residentes en el extranjero (CERA), que aún no está incluido. 2023: resultados de aquella convocatoria servidos por la misma fuente.</p>
    <h3>Censo y comparaciones</h3><p>Los votos, porcentajes y participación de cada territorio son la suma de sus municipios, que solo incluyen a los residentes en España (CER), en los dos años. Así se compara lo mismo con lo mismo: los totales oficiales de 2023 sí incluyen el CERA. Los escaños son los oficiales de cada convocatoria.</p>
    <h3>Candidaturas</h3><p>Se emparejan entre convocatorias por su agrupación oficial, no por el código. Frente Amplio (FA) y sus marcas territoriales se comparan con Sumar 2023. Compromís concurrió en 2023 dentro de Sumar y en 2026 por separado. En Navarra, la coalición UPN-PP se compara con la suma de UPN y PP de 2023, que se presentaron por separado; en los totales de España, «PP» incluye los votos y escaños de UPN-PP. Las etiquetas usan la sigla más votada de cada agrupación en el territorio (por ejemplo, PSC en Cataluña).</p>
    <h3>Municipios</h3><p>Las tablas municipales recogen los municipios de más de 15.000 electores de cada comunidad (al menos los 15 mayores y como máximo los 36 mayores). Los mapas incluyen todos los municipios. Porcentaje siempre sobre voto válido (votos a candidaturas más votos en blanco); «pp» son puntos porcentuales.</p>
    ${POB ? `<h3>Extrapolación a municipales</h3><p>${MUN_NOTE}</p>` : ""}
    <h3>Cartografía</h3><p>Provincias y municipios: IGN (paquete es-atlas). Hay ${MUNIS.filter(m => !m.p).length} municipio de nueva creación sin datos de 2023.</p></div>` });
}

const css = `@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,"Helvetica Neue",Arial,sans-serif;color:${C.ink};font-size:9.4pt;line-height:1.42;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;height:297mm;padding:14mm 14mm 15mm;position:relative;page-break-after:always;overflow:hidden;background:#fff}
header{display:flex;justify-content:space-between;font-size:7.2pt;letter-spacing:.08em;text-transform:uppercase;color:${C.grey};border-bottom:1px solid ${C.line};padding-bottom:6px;margin-bottom:7mm}
footer{position:absolute;left:14mm;right:14mm;bottom:9mm;display:flex;justify-content:space-between;font-size:7.4pt;color:${C.grey};border-top:1px solid ${C.line};padding-top:5px}
.kicker{font-size:8pt;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${C.teal}}
h2{font-family:Caladea,Georgia,serif;font-size:21pt;line-height:1.12;color:${C.navy};margin:3px 0 7px;font-weight:700}.sq{display:inline-block;width:14px;height:14px;border-radius:3px;margin-right:9px}
h3{font-size:8.2pt;font-weight:700;color:${C.navy};margin:10px 0 5px;text-transform:uppercase;letter-spacing:.05em}
.lead{font-size:10pt;color:#4A5868;margin-bottom:7px;max-width:170mm}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{font-size:6.9pt;text-transform:uppercase;letter-spacing:.04em;color:${C.grey};font-weight:600;text-align:right;padding:4px 4px;border-bottom:1.5px solid ${C.navy}}
td{text-align:right;padding:5px 4px;border-bottom:1px solid ${C.line};white-space:nowrap}td.l,th.l{text-align:left}
.b{font-weight:700}.pos{color:${C.green}}.neg{color:${C.coral}}.mut{color:${C.grey};font-size:7.6pt;font-weight:400}.sep{border-left:1px solid ${C.line};padding-left:7px}
tr.hl td{background:${C.soft};font-weight:700;border-bottom:1.5px solid ${C.navy}}
.dense td{padding:2.75px 3.5px;font-size:7.8pt}.dense th{padding:3.5px 3.5px}.rk td{padding:2.6px 3px;font-size:7.7pt}.dist td{padding:3.6px 3px}
.barcol{width:12%;padding-left:5px;padding-right:2px}
.bar{position:relative;height:6px;background:linear-gradient(90deg,transparent calc(50% - .5px),${C.grey} calc(50% - .5px),${C.grey} calc(50% + .5px),transparent calc(50% + .5px))}.bar i{position:absolute;top:0;height:6px;border-radius:1.5px}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle}
.two{display:grid;grid-template-columns:1fr 1fr;gap:8mm;align-items:start}.three{display:grid;grid-template-columns:1fr 1fr 1fr;gap:5mm;align-items:start}.four{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;align-items:start}
.four .rk td{font-size:7.1pt;padding:2.5px 2px}.four th{font-size:6.3pt}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:4mm 8mm}.ext h3{margin-top:4px}
.pp .dense td{padding:2.15px 3.5px;font-size:7.6pt}.pp .dense th{padding:3px 3.5px}
.pp{display:grid;grid-template-columns:1fr 50mm;gap:5mm;align-items:start}.pp.wide2{grid-template-columns:1fr 46mm}.side h3:first-child{margin-top:0}
.sx{display:grid;grid-template-columns:70mm 1fr;gap:7mm;align-items:start}.sx svg{display:block;max-height:74mm}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:4mm;margin:2px 0 10px}.tiles div{border:1px solid ${C.line};border-top:3px solid ${C.navy};padding:8px 10px;border-radius:3px}
.tiles small{display:block;font-size:7pt;text-transform:uppercase;letter-spacing:.07em;color:${C.grey}}.tiles b{display:block;font-family:Caladea,Georgia,serif;font-size:17pt;color:${C.navy}}.tiles span{font-size:8pt;color:#4A5868}
.keys{list-style:none;margin:2px 0 6px}.keys li{padding:4px 0 4px 15px;border-bottom:1px solid ${C.line};position:relative;font-size:8.9pt}.keys li:before{content:"";position:absolute;left:0;top:10px;width:7px;height:7px;background:${C.teal};border-radius:1px}
.note{font-size:7.6pt;color:#6B7887;margin-top:6px}
.legend{display:flex;gap:7px;align-items:center;justify-content:center;flex-wrap:wrap;font-size:7.2pt;color:#4A5868;margin-top:2px}
.legend .grad{width:54px;height:7px;border-radius:2px}.legend .sw i{display:inline-block;width:9px;height:7px;margin-right:3px;border-radius:1px}
.ml{font-size:8px;font-weight:700;fill:#fff;font-family:Inter,Arial}
.cover{background:${C.navy};color:#fff;padding:20mm 18mm;display:flex;flex-direction:column;justify-content:space-between}
.cover:before{content:"";position:absolute;right:-60mm;top:-40mm;width:190mm;height:190mm;border-radius:50%;background:radial-gradient(circle,rgba(15,163,177,.55),rgba(15,163,177,0) 68%)}
.cover:after{content:"";position:absolute;left:-50mm;bottom:-70mm;width:170mm;height:170mm;border-radius:50%;background:radial-gradient(circle,rgba(228,87,46,.32),rgba(228,87,46,0) 68%)}
.cover>*{position:relative;z-index:2}.c-top{display:flex;justify-content:space-between;font-size:8pt;letter-spacing:.14em;color:rgba(255,255,255,.75)}
.c-kicker{font-size:10pt;letter-spacing:.2em;text-transform:uppercase;color:#7FE0E8;font-weight:700}
.cover h1{font-family:Caladea,Georgia,serif;font-size:46pt;line-height:1.03;margin:8px 0 16px;font-weight:700}
.c-sub{font-size:12.5pt;color:rgba(255,255,255,.82);max-width:150mm;line-height:1.4}
.c-parties{display:grid;grid-template-columns:repeat(4,1fr);gap:5mm;margin-top:14mm}.c-parties div{border-top:4px solid #fff;padding-top:8px}
.c-parties b{display:block;font-size:11pt}.c-parties span{display:block;font-family:Caladea,Georgia,serif;font-size:24pt;font-weight:700;line-height:1.15}.c-parties small{font-size:8.2pt;color:rgba(255,255,255,.72)}
.c-author{border-left:3px solid #7FE0E8;padding:2px 0 2px 12px;margin-bottom:8mm}.c-author small{display:block;font-size:7.2pt;text-transform:uppercase;letter-spacing:.1em;color:rgba(255,255,255,.6);margin-bottom:3px}
.c-author b{display:block;font-size:13pt}.c-author span{display:block;font-size:10pt;color:rgba(255,255,255,.82)}
.c-bot{display:grid;grid-template-columns:1fr 1fr 1.6fr;gap:5mm;font-size:10.5pt;border-top:1px solid rgba(255,255,255,.25);padding-top:10px}
.c-bot small{display:block;font-size:7.2pt;text-transform:uppercase;letter-spacing:.07em;color:rgba(255,255,255,.6);margin-bottom:3px}`;
const extraCss = `
header .hr{color:${C.navy};font-weight:700}footer a{color:${C.grey};text-decoration:none}
.chap{border-left:5px solid ${C.teal};padding:2px 0 2px 12px;margin:-2mm 0 5mm}.chap small{display:block;font-size:7.2pt;letter-spacing:.14em;text-transform:uppercase;color:${C.grey}}
.chap h1{font-family:Caladea,Georgia,serif;font-size:28pt;line-height:1.05;color:${C.navy}}
.h2s{font-family:Inter,Arial,sans-serif;font-size:10pt;font-weight:500;color:${C.grey};margin-left:8px}
.prov td{padding:4px 4px;font-size:7.9pt;line-height:1.3}.prov small{font-size:7.1pt;color:#4A5868}
.maps2 svg{display:block;margin:0 auto;max-height:76mm}
tr.chg td{background:#FFF6E5}.pv td{padding:1.15px 3px;font-size:7.2pt;line-height:1.22}.pv th{padding:2.5px 3px}.c50 td{padding:1.7px 3px;font-size:7.3pt;line-height:1.25}
.side svg{display:block;margin:0 auto;max-height:88mm}
.pp td.l:first-child,.mt td.l:first-child{max-width:52mm;overflow:hidden;text-overflow:ellipsis}
.wide td.l{white-space:normal}.otros{white-space:normal!important;max-width:60mm}
.ixgrid{display:grid;grid-template-columns:1fr 1fr;gap:3.2mm 8mm;margin-top:4mm}
.ix{border-top:2px solid ${C.navy};padding-top:3px}.ix.es{margin-top:2mm}
.ixh{display:flex;justify-content:space-between;text-decoration:none;color:${C.navy};font-weight:700;font-size:10pt}.ixh b{font-family:Inter,Arial;color:${C.teal}}
.ixp{font-size:7.2pt;color:${C.grey};margin-top:1px}.ixs{font-size:7.6pt;margin-top:2px;line-height:1.5}.ixs a{color:#3D4B5C;text-decoration:none;border-bottom:1px dotted ${C.grey}}
.txt p{margin-bottom:6px;max-width:172mm;font-size:9.2pt;color:#3D4B5C}
.c-parties.six{grid-template-columns:repeat(3,1fr);gap:7mm 6mm}.c-parties span i{font-style:normal;font-size:12pt;font-weight:400}
`;
(async () => {
  spain();
  COMMS.forEach(cm => community(cm));
  method();
  // etiquetas para el índice
  PAGES.forEach(p => { if (!p.anchor) return; const m = p.anchor.match(/^ca\d\d-(.+)$/); if (!m) return;
    const k = m[1]; p.label = k === "prov" ? "Provincias" : k === "mun" ? "Si fueran municipales" : k === "mapa" ? "Municipios" : k === "part" ? "Participación" : (() => { const cm = COMMS.find(c => p.anchor.startsWith("ca" + c.ccaa)); const T = sumMunis(cm.munis, "c"); const key = Object.keys(T.p).find(x => x.replace(/[^A-Za-z]/g, "") === k); return key ? labelIn(T, key) : k; })(); });
  const all = [cover(), indexPage(), ...PAGES.map(p => p.html)];
  const pageOf = {}; PAGES.forEach((p, i) => { if (p.anchor) pageOf[p.anchor] = i + 3; });
  let n = 0;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>España, comunidad a comunidad · Generales 29N 2026</title><style>${css}${extraCss}</style></head><body>${all.join("")}</body></html>`
    .replace(/@@P:([\w-]+)@@/g, (x, a) => pageOf[a] || "")
    .replace(/<section class="page/g, s => { n++; return s; })
    .replace(/@@PN@@/g, (() => { let k = 1; return () => String(++k); })());
  const { chromium } = require("playwright");
  const browser = await chromium.launch(), pg = await browser.newPage();
  await pg.setContent(html, { waitUntil: "load", timeout: 0 });
  await pg.pdf({ path: OUT, format: "A4", printBackground: true, preferCSSPageSize: true, outline: true, tagged: true, timeout: 0 });
  if (opt("png", false)) {
    await pg.setViewportSize({ width: 794, height: 1123 });
    const k = await pg.locator(".page").count(), dir = String(opt("png") === true ? OUT.replace(/\.pdf$/, "") : opt("png"));
    for (let i = 0; i < k; i++) await pg.locator(".page").nth(i).screenshot({ path: `${dir}-p${String(i + 1).padStart(3, "0")}.png` });
    const over = await pg.evaluate(() => [...document.querySelectorAll(".page")].map((p, i) => { const f = p.querySelector(":scope > footer"); if (!f) return null; const top = f.getBoundingClientRect().top; let max = 0; [...p.children].forEach(e => { if (e.tagName !== "FOOTER") max = Math.max(max, e.getBoundingClientRect().bottom); }); return max > top - 2 ? (i + 1) + ":" + Math.round(max - top) : null; }).filter(Boolean));
    if (over.length) console.log("DESBORDES (página:px):", over.join(" "));
  }
  await browser.close();
  console.log(`${OUT} · ${n} páginas`);
})().catch(e => { console.error(e); process.exit(1); });
