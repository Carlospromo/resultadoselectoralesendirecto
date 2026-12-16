#!/usr/bin/env node
/* Informe postelectoral por secciones censales y mesas (uso interno).

     python tools/informe/datos_secciones.py carpeta_mesas_2026 espana.json poblacion2025.json secciones.json
     python tools/informe/analisis_secciones.py secciones.json analisis.json
     node tools/informe/informe_secciones.js --datos analisis.json [--mesas … --transferencias … --prioridad … --escenarios … --melilla …]
          [--fotos carpeta] [--portada-opacidad 0.75] --out informe.pdf [--png prefijo]

   Informe completo: portada con foto, página de créditos, índice en dos páginas, resumen ejecutivo,
   capítulos 1 a 16 con apertura fotográfica y metodología. --fotos: carpeta con portada.jpg, resumen.jpg,
   c1.jpg … c16.jpg y meta.json (tools/informe/fotos_informe.py); sin ella, las aperturas van sin foto.
*/
"use strict";
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true); };
const R = JSON.parse(fs.readFileSync(String(opt("datos")), "utf8"));
const MA = opt("mesas", null) ? JSON.parse(fs.readFileSync(String(opt("mesas")), "utf8")) : null;   // de mesas_atipicas.py
const ONLY_MESAS = !!opt("solo-mesas", false);
const TR = opt("transferencias", null) ? JSON.parse(fs.readFileSync(String(opt("transferencias")), "utf8")) : null;   // de transferencias.py
const PRI = opt("prioridad", null) ? JSON.parse(fs.readFileSync(String(opt("prioridad")), "utf8")) : null;         // de secciones_prioritarias.py
const ONLY_NEW = !!opt("solo-nuevos", false);
const MEL = opt("melilla", null) ? JSON.parse(fs.readFileSync(String(opt("melilla")), "utf8")) : null;   // de melilla.py
const ONLY_MEL = !!opt("solo-melilla", false);
const ESC = opt("escenarios", null) ? JSON.parse(fs.readFileSync(String(opt("escenarios")), "utf8")) : null;   // de escenarios_escanos.py
const ONLY_ESC = !!opt("solo-escanos", false);
const EXEC = !!opt("ejecutivo", false);   // versión ejecutiva: portada a media página y seis páginas (necesita todos los datos)
const OUT = String(opt("out", "secciones.pdf"));
const AUTHOR = opt("autor", null) ? String(opt("autor")) : "";
const ROOT = path.resolve(__dirname, "..", "..");
const SECGEO = path.join(ROOT, "elecciones/static/elecciones/data/sections");

// ── estilo de la casa (mismo CSS que el informe nacional) ──
// Paleta básica: azul #21599E, tinta oscura, grises y un rojo para lo negativo.
const BLUE = "#21599E";
const C = { navy: "#14233A", ink: "#1E2A38", teal: BLUE, coral: "#C4432B", green: BLUE, grey: "#7C8794", line: "#D9DEE5", soft: "#F2F5F9" };
const FOTOS = opt("fotos", null) ? String(opt("fotos")) : null;   // carpeta con portada.jpg, resumen.jpg, c1.jpg… y meta.json (fotos_informe.py)
const BOOK = !(ONLY_MEL || ONLY_MESAS || ONLY_ESC || ONLY_NEW);   // informe completo: portada con foto, créditos, índice, aperturas
const FMETA = FOTOS && fs.existsSync(path.join(FOTOS, "meta.json")) ? JSON.parse(fs.readFileSync(path.join(FOTOS, "meta.json"), "utf8")) : {};
const foto = k => { const f = FOTOS && path.join(FOTOS, k + ".jpg"); return f && fs.existsSync(f) ? "data:image/jpeg;base64," + fs.readFileSync(f).toString("base64") : null; };
const COVER_OPACITY = Math.max(0, Math.min(1, parseFloat(opt("portada-opacidad", "0.75")) || 0.75));   // 0,75 = foto un 25 % traslúcida
const ORG = "Secretaría General del Partido Popular";
// Créditos (página 2). La autoría no aparece en la portada ni en los pies.
const CREDITS = [
  ["Contenido y gráficos", "Carlos Poza, secretario ejecutivo de Segmentación y Audiencias"],
  ["Supervisión", "Coordinación de Planificación y Estrategia"],
  ["Maquetación y revisión", "Claude Opus / Fable (Anthropic), como herramienta de maquetación y de revisión de datos"],
  ["Fotografías", "Flickr del Partido Popular (flickr.com/photos/populares) y sus autores. El pie de cada fotografía indica el acto y la fecha"]];
// Logotipo: símbolo del PP en blanco (logo_pp_blanco.png en la carpeta de fotos) + «SECRETARÍA GENERAL» en Montserrat 700
// (montserrat-700.woff2 en la misma carpeta; si falta, Inter). Proporciones tomadas del logotipo oficial (símbolo de 195 unidades de alto).
function ppLogo(h) {
  const mk = FOTOS && fs.existsSync(path.join(FOTOS, "logo_pp_blanco.png")) ? "data:image/png;base64," + fs.readFileSync(path.join(FOTOS, "logo_pp_blanco.png")).toString("base64") : null;
  if (!mk) return "";
  const k = h / 195, fz = 111.5 * k, top = y => (y - 0.1585 * 111.5) * k;
  return `<div class="pplogo" style="height:${h}mm;width:${(451 + 760) * k}mm"><img src="${mk}" alt="" style="height:${h}mm">
    <i style="left:${358 * k}mm;height:${h}mm"></i>
    ${[["SECRETARÍA", 12], ["GENERAL", 117]].map(([t, y]) => `<span style="left:${451 * k}mm;top:${top(y)}mm;font-size:${fz}mm">${t}</span>`).join("")}</div>`;
}
const LOGOFONT = FOTOS && fs.existsSync(path.join(FOTOS, "montserrat-700.woff2")) ? `@font-face{font-family:"PPLogo";font-weight:700;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(FOTOS, "montserrat-700.woff2")).toString("base64")}) format("woff2")}` : "";
const TITLE = "Informe postelectoral 29N", SUBTITLE = "Feijóo Presidente";
const srcEs = fs.readFileSync(path.join(__dirname, "informe_espana.js"), "utf8");
const grab = name => { const i = srcEs.indexOf(`const ${name} = \``); return srcEs.slice(i + name.length + 10, srcEs.indexOf("`;", i)); };
const BASECSS = Function("C", "return `" + grab("css") + "`")(C) + Function("C", "return `" + grab("extraCss") + "`")(C);

// ── formato ──
const NB = " ";
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n0 = n => Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const fmt = n => n == null ? "—" : (n < 0 ? "−" : "") + n0(n);
const dec = (v, d) => v == null || isNaN(v) ? "—" : (v < 0 ? "−" : "") + Math.abs(v).toFixed(d).replace(".", ",");
const pct = (v, d = 1) => v == null || isNaN(v) ? "—" : dec(v, d) + NB + "%";
const sg = v => v > 0.049 ? "+" : v < -0.049 ? "−" : "";
const pp = (v, d = 1) => v == null || isNaN(v) ? "—" : sg(v) + Math.abs(v).toFixed(d).replace(".", ",");
const ppu = (v, d = 1) => v == null || isNaN(v) ? "—" : pp(v, d) + NB + "pts";
const ppa = (v, d = 1) => v == null || isNaN(v) ? "—" : Math.abs(v).toFixed(d).replace(".", ",") + NB + "pts";   // tras «sube», «baja»...
const cls = v => v == null ? "" : v > 0.049 ? "pos" : v < -0.049 ? "neg" : "";
const eur = v => v == null ? "—" : fmt(v) + NB + "€";
const rr = v => v == null ? "—" : (v < 0 ? "−" : "") + Math.abs(v).toFixed(2).replace(".", ",");
const GC = { PP: BLUE, PSOE: "#E3001B", VOX: "#5AB52B", SUMAR: "#C2185B", SALF: "#6D4C41", NAC: "#F5A623", OTROS: "#9AA5B1" };
const GL = { PP: "PP", PSOE: "PSOE", VOX: "VOX", SUMAR: "Sumar / FA", SALF: "SALF", NAC: "Nacionalistas", OTROS: "Otros" };
const MAIN = ["PP", "PSOE", "VOX", "SUMAR"];
function tint(hex, t) { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); t = Math.max(0, Math.min(1, t)); return "rgb(" + c.map(x => Math.round(255 + (x - 255) * (0.08 + 0.92 * t))).join(",") + ")"; }
const DIV = ["#B2182B", "#E07B67", "#F4C5B5", "#E9ECEF", "#B9CDE6", "#6A93C7", "#21599E"];
const divCol = d => d == null ? "#F1F3F5" : DIV[d < -5 ? 0 : d < -2 ? 1 : d < -0.5 ? 2 : d <= 0.5 ? 3 : d <= 2 ? 4 : d <= 5 ? 5 : 6];
const dot = c => `<i class="dot" style="background:${c}"></i>`;
const list = rows => `<ul class="keys">${rows.filter(Boolean).map(r => `<li>${r}</li>`).join("")}</ul>`;
const sh = (a, k) => a && a.sh ? a.sh[k] : null;
const dsh = (c, k) => c && c.sh23 ? c.sh[k] - c.sh23[k] : null;

const META = R.meta, PROV = META.provinces;
const CCAA = {}; Object.entries(META.ccaa).forEach(([p, [c, n]]) => { CCAA[c] = CCAA[c] || { code: c, name: n, provs: [] }; CCAA[c].provs.push(p); });
const COMMS = Object.values(CCAA).sort((a, b) => a.code.localeCompare(b.code));
const NAT = R.nat, ALL = NAT.all, CMP = NAT.cmp;
// provincias donde VOX no tuvo votos en julio de 2023 (su subida de 2026 no es comparable)
// secciones con una mesa a revisar (gravedad media o alta): se marcan con † allí donde aparecen como hallazgo
const REV = new Set(MA ? MA.cases.filter(c => c.sev >= 2 && c.code !== "A4").map(c => c.cusec) : []), dag = id => REV.has(id) ? " †" : "";
const joinY = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " y " + a[a.length - 1];
// escaños del PP según los escenarios (votos que hay que mover): más baratos de ganar y en riesgo
const seatsWin = () => ESC ? Object.values(ESC.prov).map(x => ({ ...x, cost: Math.min(...[x.pp_from_vox, x.pp_from_psoe].filter(v => v != null)) })).filter(x => isFinite(x.cost)).sort((a, b) => a.cost - b.cost) : [];
const seatsRisk = () => ESC ? Object.values(ESC.prov).map(x => ({ ...x, risk: Math.min(...[x.pp_risk_vox, x.pp_risk_psoe].filter(v => v != null)), toPsoe: x.pp_risk_psoe != null && x.pp_risk_psoe <= (x.pp_risk_vox ?? 1e9) })).filter(x => x.risk < 2000).sort((a, b) => a.risk - b.risk) : [];
const NOVOX23 = Object.keys(R.prov).filter(p => R.prov[p].dvox != null && R.prov[p].vox - R.prov[p].dvox < 0.5).sort();

// ── gráficos SVG ──
function lineChart(series, opts) {
  // series: [{label, color, values[10]}]; x = deciles
  const W = 560, H = opts.h || 210, l = 34, r = 70, t = 12, b = 26, n = series[0].values.length;
  const ys = series.flatMap(s => s.values.filter(v => v != null));
  const y0 = opts.min != null ? opts.min : Math.floor(Math.min(...ys) / 5) * 5, y1 = opts.max != null ? opts.max : Math.ceil(Math.max(...ys) / 5) * 5;
  const X = i => l + i * (W - l - r) / (n - 1), Y = v => t + (1 - (v - y0) / (y1 - y0)) * (H - t - b);
  let o = "";
  for (let v = y0; v <= y1 + 0.01; v += opts.step || 5) o += `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#E6EAEF"/><text x="${l - 5}" y="${Y(v) + 3}" text-anchor="end" font-size="8" fill="#7A8796">${v}${opts.unit === "%" ? NB + "%" : opts.unit || ""}</text>`;
  (opts.xlabels || []).forEach((x, i) => { o += `<text x="${X(i)}" y="${H - 10}" text-anchor="middle" font-size="8" fill="#7A8796">${x}</text>`; });
  if (opts.xtitle) o += `<text x="${(l + W - r) / 2}" y="${H}" text-anchor="middle" font-size="8" fill="#7A8796">${opts.xtitle}</text>`;
  series.forEach(s => {
    const pts = s.values.map((v, i) => v == null ? null : [X(i), Y(v)]).filter(Boolean);
    o += `<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="${s.color}" stroke-width="${s.dash ? 1.4 : 2.4}" ${s.dash ? 'stroke-dasharray="4 3"' : ""} stroke-linejoin="round"/>`;
    if (!s.dash) pts.forEach(p => { o += `<circle cx="${p[0]}" cy="${p[1]}" r="2.4" fill="${s.color}"/>`; });
    const last = pts[pts.length - 1];
    if (!s.nolabel) o += `<text x="${last[0] + 6}" y="${last[1] + 3}" font-size="8.5" font-weight="700" fill="${s.color}">${esc(s.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter,Arial">${o}</svg>`;
}

function groupedBars(cats, series, opts) {
  // barras verticales agrupadas (por ejemplo variación por decil); valores positivos y negativos
  const W = 560, H = opts.h || 190, l = 34, r = 8, t = 10, b = 26;
  const vals = series.flatMap(s => s.values.filter(v => v != null));
  const y1 = Math.max(1, Math.ceil(Math.max(...vals))), y0 = Math.min(-1, Math.floor(Math.min(...vals)));
  const Y = v => t + (1 - (v - y0) / (y1 - y0)) * (H - t - b);
  const gw = (W - l - r) / cats.length, bw = Math.min(10, (gw - 6) / series.length);
  let o = "";
  for (let v = y0; v <= y1; v += opts.step || 1) o += `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? "#8A97A6" : "#EEF1F4"}"/><text x="${l - 5}" y="${Y(v) + 3}" text-anchor="end" font-size="8" fill="#7A8796">${v > 0 ? "+" : ""}${v}</text>`;
  cats.forEach((c, i) => {
    const x0 = l + i * gw + (gw - bw * series.length) / 2;
    series.forEach((s, j) => { const v = s.values[i]; if (v == null) return; const y = Y(Math.max(0, v)), h = Math.abs(Y(v) - Y(0));
      o += `<rect x="${x0 + j * bw}" y="${y}" width="${bw - 1}" height="${Math.max(0.5, h)}" fill="${s.color}" rx="1"/>`; });
    o += `<text x="${l + i * gw + gw / 2}" y="${H - 12}" text-anchor="middle" font-size="8" fill="#7A8796">${esc(c)}</text>`;
  });
  if (opts.xtitle) o += `<text x="${(l + W - r) / 2}" y="${H}" text-anchor="middle" font-size="8" fill="#7A8796">${opts.xtitle}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter,Arial">${o}</svg>`;
}
const legend = items => `<div class="legend">${items.map(([c, t, dash]) => `<span class="sw"><i style="background:${dash ? "transparent;border-top:2px dashed " + c + ";height:0;margin-bottom:2px" : c}"></i>${esc(t)}</span>`).join("")}</div>`;

function hbars(rows, opts) {
  // rows: [{label, value, color}] barras horizontales (admite negativos)
  const W = 270, rh = opts.rh || 13, H = rows.length * rh + 8, lab = opts.lab || 92;
  const vals = rows.map(r => r.value).filter(v => v != null);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = (hi - lo) || 1;
  const X = v => lab + (v - lo) / span * (W - lab - 34);
  let o = "";
  rows.forEach((r, i) => {
    const y = 4 + i * rh;
    o += `<text x="${lab - 4}" y="${y + rh - 4}" text-anchor="end" font-size="7.6" fill="#3D4B5C">${esc(r.label)}</text>`;
    if (r.value != null) {
      const x = Math.min(X(0), X(r.value)), w = Math.abs(X(r.value) - X(0));
      o += `<rect x="${x}" y="${y + 2}" width="${Math.max(0.8, w)}" height="${rh - 5}" fill="${r.color || C.teal}" rx="1"/>`;
      o += `<text x="${r.value >= 0 ? X(r.value) + 3 : X(0) + 3}" y="${y + rh - 4}" font-size="7.2" fill="#3D4B5C">${opts.fmt(r.value)}</text>`;
    }
  });
  if (lo < 0) o += `<line x1="${X(0)}" x2="${X(0)}" y1="2" y2="${H - 2}" stroke="#8A97A6"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter,Arial">${o}</svg>`;
}

// mapas de secciones
const geoCache = {};
const geo = prov => geoCache[prov] || (geoCache[prov] = JSON.parse(fs.readFileSync(path.join(SECGEO, prov + ".geojson"), "utf8")));
function sectionMap(muni, fill, opts) {
  opts = opts || {};
  let feats = geo(muni.slice(0, 2)).features.filter(f => f.properties.c.slice(0, 5) === muni);
  // encuadre: sin el 6 % de secciones más extensas (rurales)
  const bb = f => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).forEach(p => p.forEach(r => r.forEach(c => { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }))); return [x0, x1, y0, y1]; };
  const boxes = feats.map(f => ({ f, b: bb(f) })).map(o => ({ ...o, a: (o.b[1] - o.b[0]) * (o.b[3] - o.b[2]) })).sort((a, b) => a.a - b.a);
  // encuadre en las secciones más compactas que reúnen el 85 % del censo (el casco urbano)
  const cen = c => (opts.census && opts.census[c]) || 1;
  const totC = boxes.reduce((a, o) => a + cen(o.f.properties.c), 0);
  let acc = 0; const keep = [];
  for (const o of boxes) { keep.push(o); acc += cen(o.f.properties.c); if (acc >= totC * 0.85 && keep.length >= 3) break; }
  const X0 = Math.min(...keep.map(o => o.b[0])), X1 = Math.max(...keep.map(o => o.b[1])), Y0 = Math.min(...keep.map(o => o.b[2])), Y1 = Math.max(...keep.map(o => o.b[3]));
  const cos = Math.cos((Y0 + Y1) / 2 * Math.PI / 180), k = 1000;
  const W = (X1 - X0) * cos * k, H = (Y1 - Y0) * k;
  const P = c => ((c[0] - X0) * cos * k).toFixed(1) + "," + ((Y1 - c[1]) * k).toFixed(1);
  let o = "";
  feats.forEach(f => { const d = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).map(p => p.map(r => "M" + r.map(P).join("L") + "Z").join("")).join("");
    o += `<path d="${d}" fill="${fill(f.properties.c)}" stroke="#fff" stroke-width="${Math.max(W, H) / 900}" fill-rule="evenodd"/>`; });
  return `<svg viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" width="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" style="max-height:${opts.maxh || 80}mm;overflow:hidden"><clipPath id="cp${muni}${opts.id || ""}"><rect x="0" y="0" width="${W.toFixed(0)}" height="${H.toFixed(0)}"/></clipPath><g clip-path="url(#cp${muni}${opts.id || ""})">${o}</g></svg>`;
}

// ── páginas ──
const PAGES = [];
const HEADER = BOOK ? `${TITLE} · ${SUBTITLE}` : ONLY_MEL ? `${TITLE} · Melilla, mesa a mesa` : "Generales 29N 2026 · El voto por secciones censales";
const IDXLINK = (BOOK && !EXEC) || ONLY_NEW ? '<a href="#indice">Índice</a> · ' : "";
const FOOT = BOOK || ONLY_MEL ? "Elecciones generales del 29 de noviembre de 2026 · Documento de uso interno" : "Secciones censales · 2026 provisional frente a julio de 2023 · Ministerio del Interior e INE";
const plain = h => String(h || "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const OPEN = {};   // capítulo → { n, k (foto), s (entradilla) }; se rellena más abajo
let CHAP = null;
function opener(o) {
  const m = OPEN[o.chapter] || {}, im = foto(m.k), fm = FMETA[m.k];
  const fecha = fm && fm.date ? fm.date.split("-").reverse().join("-") : "";
  PAGES.push({ anchor: o.anchor, label: o.label, kind: "open", n: m.n, title: o.chapter, html: `<section class="page open" id="${o.anchor}">
  ${im ? `<img class="ph" src="${im}" alt="">` : `<div class="ph"></div>`}
  <div class="ob"><div class="num">${m.n != null ? String(m.n).padStart(2, "0") : ""}</div><h1>${esc(o.chapter)}</h1>${m.s ? `<p class="stand">${m.s}</p>` : ""}</div>
  <footer><span>${fm ? `Fotografía: Partido Popular · «${esc(fm.title.replace(/\.$/, ""))}»${fecha ? ", " + fecha : ""}` : esc(FOOT)}</span><span><a href="#indice">Índice</a> · @@PN@@</span></footer></section>` });
}
function page(o) {
  let anchor = o.anchor;
  if (BOOK && o.chapter && o.chapter !== CHAP) { opener(o); anchor = o.anchor + "-1"; }
  if (o.chapter) CHAP = o.chapter;
  if (!anchor) anchor = "pg" + PAGES.length;
  PAGES.push({ anchor, label: BOOK && o.chapter ? null : o.label, kind: "page", title: plain(o.title), html: `<section class="page" id="${anchor}"><header><span>${HEADER}</span><span class="hr">${esc(o.region || "")}</span></header>
  ${o.chapter && !BOOK ? `<div class="chap"><small>${esc(o.chapterSmall || "Capítulo")}</small><h1>${esc(o.chapter)}</h1></div>` : ""}
  <div class="kicker">${esc(o.kicker)}</div><h2>${o.title}</h2>${o.lead ? `<p class="lead">${o.lead}</p>` : ""}${o.body}
  <footer><span>${esc(FOOT)}</span><span>${IDXLINK}@@PN@@</span></footer></section>` });
}

// Tabla de grupos por categoría (fila = categoría)
function catTable(rows, opts) {
  const parts = opts.parties || MAIN;
  return `<table class="dense"><thead><tr><th class="l">${esc(opts.first)}</th>${opts.extra ? opts.extra.map(e => `<th>${e[0]}</th>`).join("") : ""}${parts.map(k => `<th>${dot(GC[k])}${esc(GL[k])}</th><th>Δ</th>`).join("")}<th class="sep">Partic.</th><th>Δ</th></tr></thead>
  <tbody>${rows.map(r => `<tr${r.hl ? ' class="hl"' : ""}><td class="l">${r.label}</td>${opts.extra ? opts.extra.map(e => `<td>${e[1](r)}</td>`).join("") : ""}${parts.map(k => {
    const d = dsh(r.cmp, k); return `<td class="b">${pct(sh(r.all, k))}</td><td class="${cls(d)}">${pp(d)}</td>`; }).join("")}
    <td class="sep">${pct(r.all.part)}</td><td class="${cls(r.cmp && r.cmp.part23 ? r.cmp.part - r.cmp.part23 : null)}">${r.cmp && r.cmp.part23 ? pp(r.cmp.part - r.cmp.part23) : "—"}</td></tr>`).join("")}</tbody></table>`;
}

const decLabels = R.renta_dec.map(d => "D" + d.d);
const D1 = R.renta_dec[0], D10 = R.renta_dec[9];

// ═════════ Aperturas de capítulo ═════════
function fillOpen() {
  const q = k => R[k].rows, typ = k => R.types.find(t => t.k === k), urb = R.urban, P = R.pp;
  const set = (t, n, k, s) => { OPEN[t] = { n, k, s }; };
  set("El voto según la renta del barrio", 1, "c1", `El voto al PP da un salto en lo alto de la escala: ${pct(sh(D10.all, "PP"))} en el decil más rico, entre el ${Math.floor(Math.min(...R.renta_dec.slice(1, 9).map(d => sh(d.all, "PP"))))} y el ${Math.ceil(Math.max(...R.renta_dec.slice(1, 9).map(d => sh(d.all, "PP"))))}${NB}% en las rentas medias y ${pct(sh(D1.all, "PP"))} en el más pobre. VOX llega al ${pct(sh(D1.all, "VOX"))} en los barrios de menos renta.`);
  set("El voto según la edad y el hogar", 2, "c2", `El PP obtiene el ${pct(sh(q("q_edad_media")[4].all, "PP"))} en el quinto de barrios más envejecidos. VOX hace lo contrario: ${pct(sh(q("q_edad_media")[0].all, "VOX"))} en los más jóvenes.`);
  set("El voto según el origen de la población", 3, "c3", `VOX sube ${ppa(dsh(q("q_pct_espanola")[0].cmp, "VOX"))} en los barrios con más población extranjera y ${ppa(dsh(q("q_pct_espanola")[4].cmp, "VOX"))} en los que menos tienen. Su avance no depende de cuánta inmigración hay en el barrio.`);
  set("La participación: quién se movilizó", 4, "c4", `La participación pasa del ${pct(CMP.part23)} al ${pct(CMP.part)}. La distancia entre los barrios más ricos y los más pobres se estrecha de ${dec(D10.cmp.part23 - D1.cmp.part23, 1)} a ${dec(D10.cmp.part - D1.cmp.part, 1)} puntos.`);
  set("Qué ha cambiado en los barrios", 5, "c5", `Entre 2022 y 2024 cambian la renta, la edad y el origen de la población de casi todas las secciones. Este capítulo comprueba si el voto se mueve con ellas.`);
  set("Nueve tipos de barrio", 6, "c6", `El PP es más fuerte en el urbano muy acomodado (${pct(sh(typ("muy_acomodado").all, "PP"))}) y en el rural envejecido (${pct(sh(typ("rural_env").all, "PP"))}). El PSOE cede sobre todo en la periferia popular: ${ppu(dsh(typ("popular").cmp, "PSOE"))}.`);
  set("Voto urbano y voto rural", 7, "c7", `El PP gana ${ppa(dsh(urb[4].cmp, "PP"))} en las ciudades de más de 250.000 habitantes y pierde ${ppa(dsh(urb[0].cmp, "PP"))} en los municipios de menos de 2.000.`);
  set("Comunidades y provincias comparadas", 8, "c8", `Las mismas pautas, comunidad a comunidad y provincia a provincia: dónde la renta ordena más el voto y dónde gana o pierde secciones el PP.`);
  set("El Partido Popular a fondo", 9, "c9", `El perfil del barrio y la provincia explican el ${Math.round(P.model.r2 * 100)}${NB}% del voto al PP; la provincia sola, el ${Math.round(P.model.r2_prov_only * 100)}${NB}%. Hay ${fmt(P.swing.n)} secciones donde queda segundo a menos de 5 puntos y ${fmt(P.fragile.n)} donde gana por menos de 5.`);
  set("Las 52 capitales de provincia", 10, "c10", `Una ficha por capital: el mapa del voto por secciones, los barrios donde el PP gana y pierde, y lo que cabía esperar por su perfil social.`);
  if (MA) set("Mesas a revisar en el escrutinio general", 11, "c11", `${fmt(Object.values(MA.stats).reduce((a, x) => a + x.mesas, 0))} mesas analizadas y ${fmt(MA.cases.length)} casos que conviene comprobar en el escrutinio general. Son puntos de control, no pruebas de irregularidad.`);
  if (TR) { const N = TR.groups.nat.ES, O = TR.orig, Dd = TR.dest, f = (a, b) => N[O.indexOf(a)][Dd.indexOf(b)] / N[O.indexOf(a)].reduce((x, y) => x + y, 0) * 100;
    set("Transferencias de voto 2023 → 2026", 12, "c12", `El PP retiene el ${pct(f("PP", "PP"))} de sus votantes de 2023 y recibe el ${pct(f("PSOE", "PP"))} de los del PSOE. Su principal fuga es hacia VOX: ${pct(f("PP", "VOX"))}.`); }
  if (PRI) set("Secciones prioritarias para el trabajo de campo", 13, "c13", `${fmt(PRI.totals.pot)} votos potenciales ordenados sección a sección. Las 1.000 primeras reúnen ${fmt(PRI.totals.pot_A)} con solo el ${pct(PRI.totals.census_A / ALL.census * 100)} del censo.`);
  if (ESC) set("Del barrio al escaño", 14, "c14", `PP y VOX suman ${ESC.base.blocs.DER} escaños. Volver a la participación de 2023 le daría escaños, pero no es una palanca disponible: con la participación en máximos, el margen está en cómo se reparte el voto.`);
  if (MEL) set("Melilla, mesa a mesa", 15, "c15", `El PSOE pasa de ${fmt(MEL.totals["2023"].g.PSOE)} a ${fmt(MEL.totals["2026"].g.PSOE)} votos y la participación, del ${pct(MEL.totals["2023"].part)} al ${pct(MEL.totals["2026"].part)}. La explicación está en los barrios que no votaron en 2023, no en mesas concretas.`);
  set("Diez acciones para 2027", 16, "c16", `Lo que el informe deja abierto y lo que conviene poner en marcha en los próximos doce meses, con el dato que justifica cada acción.`);
}

// ═════════ Resumen ejecutivo ═════════
function resumen() {
  const typ = k => R.types.find(t => t.k === k), P = R.pp, urb = R.urban, B = ESC ? ESC.base : null;
  const N = TR ? TR.groups.nat.ES : null, O = TR ? TR.orig : [], Dd = TR ? TR.dest : [];
  const f = (a, b) => N[O.indexOf(a)][Dd.indexOf(b)] / N[O.indexOf(a)].reduce((x, y) => x + y, 0) * 100, nv = (a, b) => N[O.indexOf(a)][Dd.indexOf(b)];
  const flipsTo = Object.entries(NAT.flips).filter(([k]) => k.endsWith(">PP")).reduce((x, [, v]) => x + v, 0);
  const flipsFrom = Object.entries(NAT.flips).filter(([k]) => k.startsWith("PP>")).reduce((x, [, v]) => x + v, 0);
  const qe = R.q_edad_media.rows, qo = R.q_pct_espanola.rows, thr = ESC ? ESC.swing_threshold : null;
  const nMesas = MA ? Object.values(MA.stats).reduce((x, y) => x + y.mesas, 0) : null;
  const seats = PRI ? Object.entries(PRI.seat).map(([p, x]) => ({ name: PROV[p], ...x })) : [];
  const toWin = seats.filter(x => !x.pp_holds).sort((x, y) => x.margin - y.margin), toHold = seats.filter(x => x.pp_holds);
  const im = foto("resumen"), fm = FMETA.resumen;
  PAGES.push({ anchor: "resumen", label: "Resumen ejecutivo", kind: "open", title: "Resumen ejecutivo", html: `<section class="page open" id="resumen">
  ${im ? `<img class="ph" src="${im}" alt="">` : `<div class="ph"></div>`}
  <div class="ob"><div class="num" style="font-size:15pt;letter-spacing:.14em;text-transform:uppercase;line-height:1.4">Lo esencial</div><h1>Resumen ejecutivo</h1>
  <p class="stand">${B ? `El PP gana las elecciones con ${B.party.PP} escaños y la derecha suma ${B.blocs.DER}. ` : ""}Con la participación en el ${pct(ALL.part)}, el margen para crecer ya no está en movilizar más, sino en convencer: en los barrios populares, entre los jóvenes y en el votante socialista de clase media.</p></div>
  <footer><span>${fm ? `Fotografía: Partido Popular · «${esc(fm.title)}», ${fm.date.split("-").reverse().join("-")}` : esc(FOOT)}</span><span><a href="#indice">Índice</a> · @@PN@@</span></footer></section>` });
  page({ anchor: "resumen-1", region: "Resumen ejecutivo", kicker: "Resumen ejecutivo", title: "Diez ideas que resumen el 29N",
    body: `<p class="lead">Recuento provisional. Las variaciones son frente a julio de 2023 en las secciones comparables.</p>
    <div class="tiles"><div><small>PP</small><b>${pct(sh(ALL, "PP"))}</b><span>${B ? B.party.PP + " escaños · " : ""}${ppu(dsh(CMP, "PP"))}</span></div>
      <div><small>PSOE</small><b>${pct(sh(ALL, "PSOE"))}</b><span>${B ? B.party.PSOE + " escaños · " : ""}${ppu(dsh(CMP, "PSOE"))}</span></div>
      <div><small>VOX</small><b>${pct(sh(ALL, "VOX"))}</b><span>${B ? B.party.VOX + " escaños · " : ""}${ppu(dsh(CMP, "VOX"))}</span></div>
      <div><small>Participación</small><b>${pct(ALL.part)}</b><span>${pct(CMP.part23)} en julio de 2023</span></div></div>
    ${list([
      B ? `<b>La derecha tiene mayoría, pero no holgada.</b> PP (${B.party.PP}) y VOX (${B.party.VOX}) suman ${B.blocs.DER} escaños, ${B.blocs.DER - 176} más de los 176 necesarios.${thr != null ? ` La mayoría se pierde si cede ${dec(thr, 1)} puntos de voto a la izquierda en cada provincia.` : ""}` : null,
      `<b>La participación sube ${ppa(CMP.part - CMP.part23)} y lo hace más en los barrios pobres.</b> La distancia entre el decil más rico y el más pobre baja de ${dec(D10.cmp.part23 - D1.cmp.part23, 1)} a ${dec(D10.cmp.part - D1.cmp.part, 1)} puntos.${N ? ` De quienes no votaron en 2023 y ahora sí, la mayoría eligió al PSOE (${pct(f("ABST", "PSOE"))} de aquella abstención) o a VOX (${pct(f("ABST", "VOX"))}); el PP apenas captó (${pct(f("ABST", "PP"))}).` : ""}`,
      `<b>El voto al PP da un salto en lo alto de la escala de renta.</b> ${pct(sh(D10.all, "PP"))} en el 10${NB}% de barrios más ricos, entre el ${Math.floor(Math.min(...R.renta_dec.slice(1, 9).map(d => sh(d.all, "PP"))))} y el ${Math.ceil(Math.max(...R.renta_dec.slice(1, 9).map(d => sh(d.all, "PP"))))}${NB}% en los ocho deciles centrales y ${pct(sh(D1.all, "PP"))} en el más pobre, donde el PSOE llega al ${pct(sh(D1.all, "PSOE"))}.`,
      `<b>El PP mejora donde ya era fuerte y cede donde era débil.</b> Sube ${ppa(dsh(D10.cmp, "PP"))} en el decil más rico y baja ${ppa(dsh(D1.cmp, "PP"))} en el más pobre; gana ${ppa(dsh(urb[4].cmp, "PP"))} en las ciudades de más de 250.000 habitantes y pierde ${ppa(dsh(urb[0].cmp, "PP"))} en los municipios de menos de 2.000.`,
      `<b>VOX crece en todas partes, pero mucho más abajo.</b> Sube ${ppa(dsh(D1.cmp, "VOX"))} en el decil más pobre y ${ppa(dsh(D10.cmp, "VOX"))} en el más rico, y llega al ${pct(sh(qe[0].all, "VOX"))} en los barrios más jóvenes. Su avance es casi igual donde hay mucha inmigración (${ppu(dsh(qo[0].cmp, "VOX"))}) y donde hay poca (${ppu(dsh(qo[4].cmp, "VOX"))}).`,
      `<b>El PSOE retrocede en todos los tipos de barrio.</b> Donde más, en la periferia popular (${ppu(dsh(typ("popular").cmp, "PSOE"))}), que es también donde más sube VOX (${ppu(dsh(typ("popular").cmp, "VOX"))}).`,
      N ? `<b>El PP conserva a los suyos y crece por el centro.</b> Retiene el ${pct(f("PP", "PP"))} de sus votantes de 2023. Su principal entrada es el PSOE (${fmt(nv("PSOE", "PP"))} votos, el ${pct(f("PSOE", "PP"))} del voto socialista de 2023). Con VOX el intercambio casi se compensa: recibe ${fmt(nv("VOX", "PP"))} y cede ${fmt(nv("PP", "VOX"))}.` : null,
      `<b>El PP gana ${fmt(flipsTo)} secciones y pierde ${fmt(flipsFrom)}.</b> Es primera fuerza en ${fmt(NAT.first26cmp.PP)} de las ${fmt(NAT.n_cmp)} secciones comparables (${fmt(NAT.first23.PP)} en 2023). Quedan ${fmt(P.swing.n)} donde es segundo a menos de 5 puntos y ${fmt(P.fragile.n)} donde gana por menos de 5.`,
      ESC ? (() => { const w = seatsWin().slice(0, 5), r = seatsRisk(); return `<b>Los escaños más cercanos cuestan pocos votos.</b> ${joinY(w.map(x => `${esc(x.name)} (${fmt(x.cost)} votos ${x.cost === x.pp_from_vox ? "desde VOX" : "desde el PSOE"})`))}.${r.length ? ` A cambio, el PP podría perder ${r.length === 1 ? "el de" : "los de"} ${joinY(r.map(x => `${esc(x.name)} (${fmt(x.risk)} votos, ${x.toPsoe ? "frente al PSOE" : "frente a VOX"})`))}.` : ""} Quitar votos a VOX mueve sobre todo escaños dentro del bloque; el voto que llega del PSOE es el que amplía la mayoría.`; })() : null,
      MEL ? `<b>Melilla es el mayor cambio de España y tiene explicación.</b> El PSOE pasa de ${fmt(MEL.totals["2023"].g.PSOE)} a ${fmt(MEL.totals["2026"].g.PSOE)} votos porque vuelven a votar los barrios que se abstuvieron en 2023, no por mesas concretas.${MA ? ` En toda España hay ${fmt(MA.cases.filter(c => c.sev === 3).length)} mesas de revisión prioritaria en el escrutinio general; ninguna prueba una irregularidad.` : ""}` : null,
    ])}` });
  page({ anchor: "resumen-2", region: "Resumen ejecutivo", kicker: "Resumen ejecutivo", title: "Qué significa para el Partido Popular",
    body: `<p class="key">El PP tiene el electorado más fiel y un techo claro: gana donde hay renta y edad, y no llega a los barrios que más han cambiado su voto. Con la participación en máximos, cada voto nuevo hay que ganárselo a otro partido.</p>
    <div class="rs">
    <h3>Lo que el PP tiene</h3>
    <p>Un votante que repite${N ? ` (${pct(f("PP", "PP"))})` : ""} y una base sólida en el urbano muy acomodado (${pct(sh(typ("muy_acomodado").all, "PP"))}) y en el rural envejecido (${pct(sh(typ("rural_env").all, "PP"))}). Perfil del barrio y provincia explican el ${Math.round(P.model.r2 * 100)}${NB}% de su voto (la provincia sola, el ${Math.round(P.model.r2_prov_only * 100)}${NB}%): se sabe con bastante precisión dónde debería estar más alto y no lo está.</p>
    <h3>Lo que le falta</h3>
    <p>Barrios populares, jóvenes y pueblos. En el decil más pobre se queda en el ${pct(sh(D1.all, "PP"))} y baja; en la periferia popular, en el ${pct(sh(typ("popular").all, "PP"))}. En los barrios más jóvenes VOX ya alcanza el ${pct(sh(qe[0].all, "VOX"))}. Y en los municipios pequeños pierde voto frente a 2023.</p>
    <h3>De dónde puede venir el crecimiento</h3>
    <p>${PRI ? `De los ${fmt(PRI.totals.pot)} votos potenciales estimados, ${fmt(PRI.totals.trans)} son votantes del PSOE en barrios donde el paso al PP ya se está produciendo, ${fmt(PRI.totals.gap)} son la distancia con lo que predice el perfil del barrio y ${fmt(PRI.totals.rec)} son voto propio que se fue. La abstención afín solo aporta ${fmt(PRI.totals.aff)}.` : ""} La prioridad es persuadir, no movilizar.</p>
    <h3>Dónde concentrar el trabajo</h3>
    <p>${PRI ? `Las 1.000 secciones de prioridad A reúnen ${fmt(PRI.totals.pot_A)} votos potenciales con el ${pct(PRI.totals.census_A / ALL.census * 100)} del censo.` : ""}${ESC ? ` En escaños, las provincias decisivas son ${joinY(seatsWin().slice(0, 6).map(x => esc(x.name)))}${seatsRisk().length ? `, y hay que proteger ${joinY(seatsRisk().map(x => esc(x.name)))}` : ""}.` : ""} El capítulo 13 resume la lista (completa en el anexo en Excel) y el 14 calcula lo que cuesta cada escaño.</p>
    <h3>Qué conviene leer con cautela</h3>
    <p>Las cifras de 2026 son del recuento provisional y no incluyen el voto exterior. Las transferencias, los votos potenciales y los escenarios son estimaciones. ${NOVOX23.length ? `En ${NOVOX23.map(p => esc(PROV[p])).join(" y ")} VOX no tuvo votos en 2023 y la comparación no es homogénea. ` : ""}En Ceuta y Melilla las transferencias no son fiables y no se usan.</p>
    <h3>Cómo está organizado el informe</h3>
    <p>Los capítulos 1 a 8 describen quién vota a quién según la renta, la edad, el origen, la participación y el territorio. El 9 y el 10 miran al PP a fondo y capital a capital. El 11 revisa las mesas. Del 12 al 14 se pasa a la estrategia: transferencias, secciones prioritarias y escaños. El 15 estudia Melilla y el 16 propone diez acciones para 2027.</p>
    </div>` });
}

// ═════════ 1 · Renta ═════════
function chRenta() {
  const D = R.renta_dec;
  page({ anchor: "renta", label: "1 · El voto según la renta", region: "1 · Renta", chapter: "El voto según la renta del barrio", chapterSmall: "Capítulo 1",
    kicker: "Deciles de renta neta media por persona (INE 2024)", title: "Diez Españas según la renta",
    lead: `Las secciones se ordenan por su renta por persona y se agrupan en diez deciles con el mismo número de electores (${fmt(ALL.census / 10)} cada uno). D1 es el 10 % de electores que vive en los barrios más pobres y D10, el 10 % de los más ricos.`,
    body: `${lineChart(MAIN.map(k => ({ label: GL[k], color: GC[k], values: D.map(d => sh(d.all, k)) })), { xlabels: decLabels, unit: "%", min: 0, max: 50, step: 10, xtitle: "Deciles de renta por persona · de más pobre (D1) a más rica (D10)", h: 200 })}
    <table class="dense"><thead><tr><th class="l">Decil</th><th>Renta (€/pers.)</th><th>Edad media</th><th>% españoles</th>${MAIN.map(k => `<th>${dot(GC[k])}${GL[k]}</th>`).join("")}<th>${dot(GC.NAC)}Nac.</th><th class="sep">Partic.</th><th>Primera fuerza (secc.)</th></tr></thead><tbody>
    ${D.map(d => { const w = Object.entries(d.all.votes).sort((a, b) => b[1] - a[1])[0][0];
      return `<tr><td class="l b">D${d.d}</td><td>${fmt(d.lo)}–${fmt(d.hi)}</td><td>${dec(d.edad, 1)}</td><td>${pct(d.esp)}</td>${MAIN.map(k => `<td class="${k === w ? "b" : ""}">${pct(sh(d.all, k))}</td>`).join("")}<td>${pct(sh(d.all, "NAC"))}</td><td class="sep">${pct(d.all.part)}</td><td>${dot(GC[w])}${GL[w]}</td></tr>`; }).join("")}</tbody></table>
    ${list([
      `La relación de la renta con el voto es lineal para el PSOE (correlación ${rr(R.corr_nat.PSOE)} entre secciones) y para VOX (${rr(R.corr_nat.VOX)}), pero no para el PP (${rr(R.corr_nat.PP)}): el PP es débil en los barrios pobres, estable en las rentas medias y se dispara en el decil más rico (${pct(sh(D10.all, "PP"))}, ${dec(sh(D10.all, "PP") - sh(R.renta_dec[8].all, "PP"), 1)} puntos más que en D9).`,
      `El voto nacionalista y regionalista se concentra en las rentas medias-altas (D6-D9), por el peso de Cataluña y el País Vasco, donde la renta es superior a la media y el PP es débil: por eso la curva del PP se hunde en D7-D8.`])}` });

  page({ anchor: "renta-cambio", region: "1 · Renta", kicker: "Cambio frente a julio de 2023 (secciones comparables)", title: "Quién gana y quién pierde en cada decil",
    lead: "Variación en puntos del porcentaje de voto válido entre julio de 2023 y 2026, en las mismas secciones. Sumar 2023 se compara con Frente Amplio y sus confluencias.",
    body: `${groupedBars(decLabels, MAIN.map(k => ({ color: GC[k], values: D.map(d => dsh(d.cmp, k)) })), { h: 190, step: 1, xtitle: "Deciles de renta por persona" })}
    ${legend(MAIN.map(k => [GC[k], GL[k]]))}
    <div class="two" style="margin-top:4mm"><div><h3>Variación por decil (puntos)</h3><table class="dense"><thead><tr><th class="l">Decil</th>${MAIN.map(k => `<th>${GL[k]}</th>`).join("")}<th>Partic.</th></tr></thead><tbody>
      ${D.map(d => `<tr><td class="l b">D${d.d}</td>${MAIN.map(k => `<td class="${cls(dsh(d.cmp, k))}">${pp(dsh(d.cmp, k))}</td>`).join("")}<td class="${cls(d.cmp.part - d.cmp.part23)}">${pp(d.cmp.part - d.cmp.part23)}</td></tr>`).join("")}</tbody></table></div>
    <div><h3>Secciones que cambian de primera fuerza</h3><table class="dense"><thead><tr><th class="l">Decil</th><th>PSOE → PP</th><th>PP → PSOE</th><th>→ VOX</th><th>→ Nac.</th></tr></thead><tbody>
      ${D.map(d => { const f = d.flips, g = k => f[k] || 0; const toV = Object.entries(f).filter(([k]) => k.endsWith(">VOX")).reduce((a, [, v]) => a + v, 0), toN = Object.entries(f).filter(([k]) => k.endsWith(">NAC")).reduce((a, [, v]) => a + v, 0);
        return `<tr><td class="l b">D${d.d}</td><td class="pos">${g("PSOE>PP")}</td><td class="neg">${g("PP>PSOE")}</td><td>${toV}</td><td>${toN}</td></tr>`; }).join("")}</tbody></table>
      <p class="note">El paso del PSOE a los nacionalistas se concentra en Cataluña (PSC → Junts o ERC) y en el País Vasco.</p></div></div>
    ${list([
      (() => { const up = R.renta_dec.filter(d => dsh(d.cmp, "PP") > 0.049).map(d => "D" + d.d); return `El PP solo mejora en los ${up.length} deciles más ricos (${up[0]} a ${up[up.length - 1]}) y empeora en el resto: ${ppu(dsh(D10.cmp, "PP"))} en D10 frente a ${ppu(dsh(D1.cmp, "PP"))} en D1.`; })(),
      `VOX crece en todos los deciles, pero su subida en D1 (${ppu(dsh(D1.cmp, "VOX"))}) cuadruplica la de D10 (${ppu(dsh(D10.cmp, "VOX"))}).`,
      R.renta_dec22 ? `La foto de 2023 con la renta de 2022 ya mostraba el mismo escalón del PP: ${pct(R.renta_dec22[0].pp23)} en D1 y ${pct(R.renta_dec22[9].pp23)} en D10.` : null])}` });

  // comunidades: gradiente de renta
  const rows = COMMS.map(c => ({ c, ...R.ccaa[c.code] })).filter(x => x.k);
  page({ anchor: "renta-ccaa", region: "1 · Renta", kicker: "Comparación entre comunidades", title: "La renta pesa distinto en cada comunidad",
    lead: "Dentro de cada comunidad, voto al PP en el 20 % de electores de los barrios más pobres (Q1) y en el 20 % de los más ricos (Q5), y correlación entre renta y voto al PP en sus secciones.",
    body: `<div class="two"><div><table class="dense"><thead><tr><th class="l">Comunidad</th><th>Renta media</th><th>PP Q1</th><th>PP Q5</th><th>Brecha</th><th>r renta-PP</th></tr></thead><tbody>
      ${rows.sort((a, b) => (b.pp_gap || 0) - (a.pp_gap || 0)).map(x => `<tr><td class="l">${esc(x.c.name)}</td><td>${eur(x.renta)}</td><td>${pct(x.pp_q1)}</td><td>${pct(x.pp_q5)}</td><td class="b ${cls(x.pp_gap)}">${pp(x.pp_gap)}</td><td>${rr(x.r_pp)}</td></tr>`).join("")}</tbody></table></div>
      <div><h3>Brecha PP entre barrios ricos y pobres (pts)</h3>${hbars(rows.sort((a, b) => (b.pp_gap || 0) - (a.pp_gap || 0)).map(x => ({ label: x.c.name.replace("Comunidad ", "C. ").replace("Principado de ", "").replace("Región de ", "").replace("Ciudad Autónoma de ", "").replace("Comunidad Foral de ", ""), value: x.pp_gap, color: (x.pp_gap || 0) >= 0 ? "#1F6FB2" : C.coral })), { fmt: v => pp(v), lab: 96 })}</div></div>
    ${list([
      (() => { const s = rows.slice().sort((a, b) => (b.pp_gap || 0) - (a.pp_gap || 0)); return `La brecha es máxima en ${esc(s[0].c.name)} (${ppu(s[0].pp_gap)}) y ${esc(s[1].c.name)} (${ppu(s[1].pp_gap)}): allí el voto al PP es, sobre todo, un voto de los barrios acomodados.`; })(),
      (() => { const s = rows.filter(x => x.pp_gap != null).sort((a, b) => a.pp_gap - b.pp_gap); return `En ${esc(s[0].c.name)} y ${esc(s[1].c.name)} la brecha es la más pequeña (${ppu(s[0].pp_gap)} y ${ppu(s[1].pp_gap)}): allí el voto al PP depende menos de la renta del barrio.`; })()])}` });
}

// ═════════ 2 · Edad y hogar ═════════
function chEdad() {
  const qr = (key, lab, unit) => R["q_" + key].rows.map(q => ({ label: `Q${q.q} · ${dec(q.lo, 1)}–${dec(q.hi, 1)}${unit}`, all: q.all, cmp: q.cmp }));
  page({ anchor: "edad", label: "2 · Edad y hogar", region: "2 · Edad y hogar", chapter: "El voto según la edad y el hogar", chapterSmall: "Capítulo 2",
    kicker: "Quintiles de edad media y de mayores de 65 años (INE 2024)", title: "Los barrios envejecidos son del PP",
    body: `<h3>Por edad media de la sección</h3>${catTable(qr("edad_media", "", " años"), { first: "Quintil de edad media" })}
    <h3>Por porcentaje de mayores de 65 años</h3>${catTable(qr("pct_65mas", "", " %"), { first: "Quintil de % ≥ 65" })}
    <h3>Por porcentaje de hogares unipersonales</h3>${catTable(qr("pct_unipersonales", "", " %"), { first: "Quintil de hogares unipersonales" })}
    ${list([
      `El PP alcanza el ${pct(sh(R.q_pct_65mas.rows[4].all, "PP"))} en el quintil más envejecido y baja al ${pct(sh(R.q_pct_65mas.rows[1].all, "PP"))} en el segundo más joven. VOX hace lo contrario: ${pct(sh(R.q_pct_65mas.rows[0].all, "VOX"))} en los barrios con menos mayores y ${pct(sh(R.q_pct_65mas.rows[4].all, "VOX"))} en los más envejecidos.`,
      `El quintil más joven es una excepción para el PP (${pct(sh(R.q_edad_media.rows[0].all, "PP"))}): son barrios nuevos de familias jóvenes, con renta media-alta, donde compite con VOX (${pct(sh(R.q_edad_media.rows[0].all, "VOX"))}).`,
      `En 2026 el PP apenas se mueve en ningún quintil de edad (entre ${ppu(Math.min(...R.q_edad_media.rows.map(x => dsh(x.cmp, "PP"))))} y ${ppu(Math.max(...R.q_edad_media.rows.map(x => dsh(x.cmp, "PP"))))}); VOX sube más en los barrios jóvenes (${ppu(dsh(R.q_edad_media.rows[0].cmp, "VOX"))}) que en los envejecidos (${ppu(dsh(R.q_edad_media.rows[4].cmp, "VOX"))}).`])}` });

  const M = R.matrix, cell = (i, j) => M.cells[`${i}${j}`];
  const rl = ["Renta baja", "Renta media", "Renta alta"], el = ["Jóvenes", "Edad media", "Envejecidos"];
  const box = c => { const w = c.w, d = dsh(c.cmp, "PP");
    return `<td style="background:${tint(GC[w], 0.55 + Math.min(1, Math.max(0, (sh(c, w) - 28) / 14)) * 0.45)};color:#fff;text-align:center;padding:8px 4px;white-space:normal">
      <b style="font-size:10pt">${GL[w]}</b><br><span style="font-size:7.6pt">PP ${pct(sh(c, "PP"))} (${pp(d)}) · PSOE ${pct(sh(c, "PSOE"))} · VOX ${pct(sh(c, "VOX"))}</span><br><span style="font-size:7pt;opacity:.85">${pct(c.pc)} del censo · partic. ${pct(c.part)}</span></td>`; };
  page({ anchor: "edad-matriz", region: "2 · Edad y hogar", kicker: "Renta × edad", title: "Nueve tipos de barrio según renta y edad",
    lead: `Las secciones se reparten en tercios de renta (cortes en ${eur(M.t_renta[0])} y ${eur(M.t_renta[1])} por persona) y de edad media (${dec(M.t_edad[0], 1)} y ${dec(M.t_edad[1], 1)} años). Cada casilla muestra la primera fuerza y el voto de los tres principales partidos; entre paréntesis, la variación del PP frente a 2023.`,
    body: `<table class="matrix"><thead><tr><th></th>${el.map(e => `<th style="text-align:center">${e}</th>`).join("")}</tr></thead><tbody>
      ${[2, 1, 0].map(i => `<tr><th class="l" style="text-align:left">${rl[i]}</th>${[0, 1, 2].map(j => box(cell(i, j))).join("")}</tr>`).join("")}</tbody></table>
    ${list([
      `El PSOE solo gana en el tercio de renta baja, sea cual sea la edad del barrio; en los otros seis tipos gana el PP.`,
      `El mejor terreno del PP son los barrios ricos y envejecidos (${pct(sh(cell(2, 2), "PP"))}) y los ricos y jóvenes (${pct(sh(cell(2, 0), "PP"))}); el peor, los pobres y jóvenes (${pct(sh(cell(0, 0), "PP"))}), donde VOX llega al ${pct(sh(cell(0, 0), "VOX"))}.`,
      `El PP crece en los tres tipos de renta alta (${pp(dsh(cell(2, 0).cmp, "PP"))}, ${pp(dsh(cell(2, 1).cmp, "PP"))} y ${pp(dsh(cell(2, 2).cmp, "PP"))} puntos) y retrocede en los tres de renta baja (${pp(dsh(cell(0, 0).cmp, "PP"))}, ${pp(dsh(cell(0, 1).cmp, "PP"))} y ${pp(dsh(cell(0, 2).cmp, "PP"))}).`])}` });
}

// ═════════ 3 · Origen ═════════
function chOrigen() {
  const O = R.origin, cell = (i, j) => O.cells[`${i}${j}`];
  const ql = ["Q1 · más pobre", "Q2", "Q3", "Q4", "Q5 · más rico"], tl = ["Más población extranjera", "Intermedio", "Menos población extranjera"];
  page({ anchor: "origen", label: "3 · Origen de la población", region: "3 · Origen", chapter: "El voto según el origen de la población", chapterSmall: "Capítulo 3",
    kicker: "% de población de nacionalidad española (INE 2024)", title: "VOX no crece más donde hay más inmigración",
    body: `<h3>Por quintil de población española</h3>${catTable(R.q_pct_espanola.rows.map(q => ({ label: `Q${q.q} · ${dec(q.lo, 1)}–${dec(q.hi, 1)} %`, all: q.all, cmp: q.cmp })), { first: "% población española" })}
    <h3>Voto a VOX por renta y peso de la población extranjera (2026 y variación)</h3>
    <table class="dense"><thead><tr><th class="l">Quintil de renta</th>${tl.map(t => `<th>${t}</th><th>Δ</th>`).join("")}</tr></thead><tbody>
      ${[0, 1, 2, 3, 4].map(i => `<tr><td class="l">${ql[i]}</td>${[0, 1, 2].map(j => { const c = cell(i, j); return c ? `<td class="b" style="background:${tint(GC.VOX, (sh(c, "VOX") - 10) / 14)}">${pct(sh(c, "VOX"))}</td><td class="${cls(dsh(c.cmp, "VOX"))}">${pp(dsh(c.cmp, "VOX"))}</td>` : "<td>—</td><td></td>"; }).join("")}</tr>`).join("")}</tbody></table>
    ${list([
      `A igual renta, VOX apenas varía con el peso de la población extranjera: en el quintil más pobre obtiene ${pct(sh(cell(0, 0), "VOX"))} donde hay más extranjeros y ${pct(sh(cell(0, 2), "VOX"))} donde hay menos. Su voto lo explica la renta, no la convivencia con la inmigración (correlación con el % de españoles: ${rr(R.corr_origin.VOX)}).`,
      `Donde más extranjeros hay, la participación cae al ${pct(R.q_pct_espanola.rows[0].all.part)}, ${dec(R.q_pct_espanola.rows[4].all.part - R.q_pct_espanola.rows[0].all.part, 1)} puntos menos que en los barrios con menos extranjeros: buena parte de esos vecinos no vota y los que votan, lo hacen más a la izquierda (Sumar/FA ${pct(sh(R.q_pct_espanola.rows[0].all, "SUMAR"))}).`,
      `El PP sí crece con el porcentaje de población española: del ${pct(sh(R.q_pct_espanola.rows[0].all, "PP"))} al ${pct(sh(R.q_pct_espanola.rows[4].all, "PP"))}.`])}` });
}

// ═════════ 4 · Participación ═════════
function chPart() {
  const D = R.renta_dec;
  const rows = COMMS.map(c => ({ c, ...R.ccaa[c.code] })).filter(x => x.k);
  page({ anchor: "participacion", label: "4 · Participación", region: "4 · Participación", chapter: "La participación: quién se movilizó", chapterSmall: "Capítulo 4",
    kicker: "Participación por decil de renta y avances de la jornada", title: "Se movilizan más los barrios populares",
    body: `<div class="two"><div><h3>Participación por decil de renta</h3>${lineChart([
        { label: "2026", color: C.navy, values: D.map(d => d.cmp.part) }, { label: "2023", color: C.grey, values: D.map(d => d.cmp.part23), dash: true }], { xlabels: decLabels, unit: "%", min: 55, max: 90, step: 5, h: 180 })}</div>
      <div><h3>Avances: participación a las 14:00 y a las 18:00</h3>${lineChart([
        { label: "18:00", color: C.teal, values: D.map(d => d.all.av ? d.all.av[1] : null) }, { label: "14:00", color: C.coral, values: D.map(d => d.all.av ? d.all.av[0] : null) },
        { label: "", color: C.teal, values: D.map(d => d.cmp.av23 ? d.cmp.av23[1] : null), dash: true, nolabel: true }, { label: "", color: C.coral, values: D.map(d => d.cmp.av23 ? d.cmp.av23[0] : null), dash: true, nolabel: true }],
        { xlabels: decLabels, unit: "%", min: 20, max: 80, step: 10, h: 180 })}${legend([[C.coral, "14:00"], [C.teal, "18:00"], [C.grey, "2023 (discontinua)", true]])}</div></div>
    <h3>Variación de la participación y del voto</h3>
    <table class="dense"><thead><tr><th class="l">Quintil de subida de la participación</th><th>Subida</th>${MAIN.map(k => `<th>Δ ${GL[k]}</th>`).join("")}</tr></thead><tbody>
      ${R.dpart_q.map(q => `<tr><td class="l">Q${q.q}${q.q === 1 ? " · la que menos sube" : q.q === 5 ? " · la que más sube" : ""}</td><td>${pp(q.lo)} a ${pp(q.hi)}</td>${MAIN.map(k => `<td class="${cls(dsh(q.cmp, k))}">${pp(dsh(q.cmp, k))}</td>`).join("")}</tr>`).join("")}</tbody></table>
    ${list([
      `La participación sube ${ppa(D1.cmp.part - D1.cmp.part23)} en los barrios más pobres y ${ppa(D10.cmp.part - D10.cmp.part23)} en los más ricos. La brecha se reduce de ${dec(D10.cmp.part23 - D1.cmp.part23, 1)} a ${dec(D10.cmp.part - D1.cmp.part, 1)} puntos.`,
      `A las 14:00 ya votaba el ${pct(D10.all.av ? D10.all.av[0] : null)} en los barrios más ricos y el ${pct(D1.all.av ? D1.all.av[0] : null)} en los más pobres: el voto de los barrios populares llega por la tarde.`,
      `Donde más sube la participación cae más el PSOE (${ppu(dsh(R.dpart_q[4].cmp, "PSOE"))}) y Sumar/FA, VOX crece ${ppa(dsh(R.dpart_q[4].cmp, "VOX"))} y el PP mejora algo (${ppu(dsh(R.dpart_q[4].cmp, "PP"))}). Las dos lecturas del informe son compatibles: según las transferencias (capítulo 12), buena parte de los nuevos votantes eligió al PSOE, pero en esos barrios el PSOE pierde todavía más votantes propios hacia el PP, VOX y los nacionalistas.`])}` });
  page({ anchor: "participacion-ccaa", region: "4 · Participación", kicker: "Comparación entre comunidades", title: "La brecha de participación, comunidad a comunidad",
    lead: "Diferencia de participación entre el 20 % de electores de los barrios más ricos y el 20 % de los más pobres de cada comunidad, y variación frente a 2023.",
    body: `<div class="two"><div><table class="dense"><thead><tr><th class="l">Comunidad</th><th>Partic.</th><th>Δ</th><th>Brecha rico-pobre</th></tr></thead><tbody>
      ${rows.sort((a, b) => (b.part_gap || 0) - (a.part_gap || 0)).map(x => `<tr><td class="l">${esc(x.c.name)}</td><td>${pct(x.part)}</td><td class="${cls(x.dpart)}">${pp(x.dpart)}</td><td class="b">${pp(x.part_gap)}</td></tr>`).join("")}</tbody></table></div>
      <div><h3>Subida de la participación (pts)</h3>${hbars(rows.sort((a, b) => (b.dpart || 0) - (a.dpart || 0)).map(x => ({ label: x.c.name.replace("Comunidad ", "C. ").replace("Principado de ", "").replace("Región de ", "").replace("Ciudad Autónoma de ", "").replace("Comunidad Foral de ", ""), value: x.dpart, color: C.navy })), { fmt: v => pp(v), lab: 96 })}</div></div>` });
}

// ═════════ 5 · Cambio de los barrios ═════════
function chCambio() {
  const CH = R.change;
  if (!CH || !CH.drenta) {
    page({ anchor: "cambio", label: "5 · Qué ha cambiado en los barrios", region: "5 · Cambio", chapter: "Qué ha cambiado en los barrios", chapterSmall: "Capítulo 5", kicker: "INE 2024 frente a 2022", title: "Sin datos del INE de 2022", body: "<p>No se han podido cargar los indicadores del INE de 2022.</p>" });
    return;
  }
  const t = (key, lab, unit) => catTable(CH[key].map(q => ({ label: `Q${q.q} · ${pp(q.lo, 1)} a ${pp(q.hi, 1)}${unit}`, cmp: q.cmp, all: q.cmp })), { first: lab });
  const r = CH.r_drenta, r65 = CH.r_d65, re = CH.r_desp;
  page({ anchor: "cambio", label: "5 · Qué ha cambiado en los barrios", region: "5 · Cambio", chapter: "Qué ha cambiado en los barrios", chapterSmall: "Capítulo 5",
    kicker: "Indicadores del INE de 2024 frente a 2022, en las mismas secciones", title: "¿Vota distinto el barrio que cambia?",
    lead: `Entre 2022 y 2024 la renta neta por persona creció de media un ${pct(CH.renta_growth)} en las ${fmt(CH.n)} secciones con dato en los dos años. Se comparan las secciones según cuánto han cambiado su renta, su envejecimiento, su población extranjera y su población total.`,
    body: `<h3>Según el crecimiento de la renta (%)</h3>${t("drenta", "Crecimiento de la renta", " %")}
    <h3>Según la variación del peso de los mayores de 65 años (puntos)</h3>${t("d65", "Variación % ≥ 65", "")}
    <h3>Según la variación del peso de la población española (puntos; negativo = llegan extranjeros)</h3>${t("desp", "Variación % españoles", "")}
    ${list([
      `<b>El cambio del barrio explica poco el cambio del voto:</b> todas las correlaciones están por debajo de 0,1 en valor absoluto (renta: ${rr(r.PP)} con el PP y ${rr(r.VOX)} con VOX). El voto de 2026 depende mucho más de cómo es el barrio que de cuánto ha cambiado en dos años.`,
      `<b>Donde más crece la renta, más sube VOX y más baja el PP:</b> en el quintil de mayor crecimiento VOX gana ${ppa(dsh(CH.drenta[4].cmp, "VOX"))} y el PP ${ppu(dsh(CH.drenta[4].cmp, "PP"))}; donde menos crece, VOX ${ppu(dsh(CH.drenta[0].cmp, "VOX"))} y el PP ${ppu(dsh(CH.drenta[0].cmp, "PP"))}.`,
      `<b>El envejecimiento favorece al PP:</b> donde más aumenta el peso de los mayores de 65 el PP varía ${ppu(dsh(CH.d65[4].cmp, "PP"))}, frente a ${ppu(dsh(CH.d65[0].cmp, "PP"))} donde disminuye.`,
      `<b>La llegada de población extranjera no se traduce en más VOX:</b> VOX sube ${ppa(dsh(CH.desp[0].cmp, "VOX"))} donde más cae el peso de los españoles y ${ppa(dsh(CH.desp[4].cmp, "VOX"))} donde menos cambia. Coincide con el capítulo 3.`,
      `<b>Los barrios que más crecen en población no son terreno del PP:</b> en el 20 % que más crece el PP varía ${ppu(dsh(CH.dpob[4].cmp, "PP"))} y VOX ${ppu(dsh(CH.dpob[4].cmp, "VOX"))}.`])}` });
}

// ═════════ 6 · Tipología ═════════
function chTipos() {
  const T = R.types;
  page({ anchor: "tipos", label: "6 · Tipología de secciones", region: "6 · Tipología", chapter: "Nueve tipos de barrio", chapterSmall: "Capítulo 6",
    kicker: "Clasificación de todas las secciones por su perfil", title: "Dónde está cada voto",
    lead: "Cada sección se asigna a un tipo según el tamaño de su municipio, su decil de renta, su edad media, el peso de los menores y el de la población extranjera. Las reglas están en la metodología.",
    body: `<table class="dense"><thead><tr><th class="l">Tipo</th><th>% censo</th><th>Renta</th><th>Edad</th><th>% esp.</th>${MAIN.map(k => `<th>${dot(GC[k])}${GL[k]}</th><th>Δ</th>`).join("")}<th class="sep">Partic.</th></tr></thead><tbody>
      ${T.map(t => `<tr><td class="l b">${esc(t.label)}</td><td>${pct(t.pc)}</td><td>${fmt(t.renta)}</td><td>${dec(t.edad, 1)}</td><td>${dec(t.esp, 0)}</td>${MAIN.map(k => `<td class="b">${pct(sh(t.all, k))}</td><td class="${cls(dsh(t.cmp, k))}">${pp(dsh(t.cmp, k))}</td>`).join("")}<td class="sep">${pct(t.all.part)}</td></tr>`).join("")}</tbody></table>
    <div class="two" style="margin-top:5mm"><div><h3>De dónde salen los votos del PP</h3>${hbars(T.map(t => ({ label: t.label, value: t.pp_share_of_votes, color: GC.PP })), { fmt: v => pct(v), lab: 110 })}</div>
      <div><h3>Variación del PP por tipo (pts)</h3>${hbars(T.map(t => ({ label: t.label, value: dsh(t.cmp, "PP"), color: dsh(t.cmp, "PP") >= 0 ? GC.PP : C.coral })), { fmt: v => pp(v), lab: 110 })}</div></div>
    ${list([
      (() => { const ma = T.find(t => t.k === "muy_acomodado"), ac = T.find(t => t.k === "acomodado"); return `Los barrios acomodados y muy acomodados (deciles de renta 9 y 10) aportan el ${pct(ma.pp_share_of_votes + ac.pp_share_of_votes)} de los votos del PP con el ${pct(ma.pc + ac.pc)} del censo, y es donde más crece (${pp(dsh(ma.cmp, "PP"))} y ${pp(dsh(ac.cmp, "PP"))}).`; })(),
      `La periferia popular es el tipo más disputado: el PSOE cae ${ppa(dsh(T.find(t => t.k === "popular").cmp, "PSOE"))} y VOX sube ${ppa(dsh(T.find(t => t.k === "popular").cmp, "VOX"))}, hasta el ${pct(sh(T.find(t => t.k === "popular").all, "VOX"))}.`,
      `El rural envejecido sigue siendo del PP (${pct(sh(T.find(t => t.k === "rural_env").all, "PP"))}), pero es donde más retrocede junto a los barrios populares y de inmigración.`])}` });
}

// ═════════ 7 · Urbano y rural ═════════
function chUrbano() {
  const U = R.urban;
  const rows = COMMS.map(c => ({ c, ...R.ccaa[c.code] })).filter(x => x.k && x.pp_rural != null && x.pp_urban != null);
  page({ anchor: "urbano", label: "7 · Voto urbano y rural", region: "7 · Urbano y rural", chapter: "Voto urbano y voto rural", chapterSmall: "Capítulo 7",
    kicker: "Tamaño del municipio (padrón 2025)", title: "El PP crece en las grandes ciudades y retrocede en los pueblos",
    body: `${catTable(U.map(u => ({ label: u.label, all: u.all, cmp: u.cmp })), { first: "Municipio", parties: ["PP", "PSOE", "VOX", "SUMAR", "NAC"], extra: [["% censo", r => pct(r.all.census / ALL.census * 100)]] })}
    <h3>PP en municipios rurales (&lt; 10.000) y urbanos, por comunidad</h3>
    <table class="dense"><thead><tr><th class="l">Comunidad</th><th>PP rural</th><th>Δ</th><th>PP urbano</th><th>Δ</th><th>Diferencia urbano-rural</th></tr></thead><tbody>
      ${rows.sort((a, b) => (b.pp_urban - b.pp_rural) - (a.pp_urban - a.pp_rural)).map(x => `<tr><td class="l">${esc(x.c.name)}</td><td>${pct(x.pp_rural)}</td><td class="${cls(x.dpp_rural)}">${pp(x.dpp_rural)}</td><td>${pct(x.pp_urban)}</td><td class="${cls(x.dpp_urban)}">${pp(x.dpp_urban)}</td><td class="b ${cls(x.pp_urban - x.pp_rural)}">${pp(x.pp_urban - x.pp_rural)}</td></tr>`).join("")}</tbody></table>
    ${list([
      `El PP tiene su mejor resultado en los pueblos de menos de 2.000 habitantes (${pct(sh(U[0].all, "PP"))}) y en las grandes ciudades (${pct(sh(U[4].all, "PP"))}), y el peor en las ciudades de 10.000 a 50.000 (${pct(sh(U[2].all, "PP"))}), el terreno donde más crece VOX.`,
      `En 2026 el PP pierde ${ppa(dsh(U[0].cmp, "PP"))} en los pueblos pequeños y gana ${ppa(dsh(U[4].cmp, "PP"))} en las grandes ciudades. El peso del voto rural en el total del PP baja del ${pct(R.pp.by_urb_votes[0].pc23)} al ${pct(R.pp.by_urb_votes[0].pc)}.`,
      `La participación sube mucho menos en el mundo rural (${ppu(U[0].cmp.part - U[0].cmp.part23)}) que en las ciudades medias (${ppu(U[3].cmp.part - U[3].cmp.part23)}): la movilización de 2026 fue urbana.`])}` });
}

// ═════════ 8 · Comunidades y provincias ═════════
function chTerritorios() {
  const rows = COMMS.map(c => ({ name: c.name, ...R.ccaa[c.code] })).filter(x => x.k);
  const head = `<thead><tr><th class="l">Territorio</th><th>Secc.</th><th>Comp.</th><th>${dot(GC.PP)}PP</th><th>Δ</th><th>${dot(GC.VOX)}VOX</th><th>Δ</th><th>${dot(GC.PSOE)}PSOE</th><th>Δ</th><th class="sep">Partic. Δ</th><th>r renta-PP</th><th>Brecha PP</th><th>PP 1.º</th><th>→PP</th><th>PP→</th></tr></thead>`;
  const tr = x => `<tr><td class="l">${esc(x.name)}</td><td>${fmt(x.k)}</td><td>${pct(x.kc / x.k * 100, 0)}</td><td class="b">${pct(x.pp)}</td><td class="${cls(x.dpp)}">${pp(x.dpp)}</td><td>${pct(x.vox)}</td><td class="${cls(x.dvox)}">${pp(x.dvox)}</td><td>${pct(x.psoe)}</td><td class="${cls(x.dpsoe)}">${pp(x.dpsoe)}</td><td class="sep ${cls(x.dpart)}">${pp(x.dpart)}</td><td>${rr(x.r_pp)}</td><td>${pp(x.pp_gap)}</td><td>${pct(x.pp_first, 0)}</td><td class="pos">${x.to_pp}</td><td class="neg">${x.from_pp}</td></tr>`;
  page({ anchor: "territorios", label: "8 · Comunidades y provincias", region: "8 · Territorios", chapter: "Comunidades y provincias comparadas", chapterSmall: "Capítulo 8",
    kicker: "Indicadores por sección agregados por comunidad", title: "Las comunidades, sección a sección",
    lead: "Voto y variación en las secciones comparables; «r renta-PP» es la correlación entre renta y voto al PP entre las secciones de la comunidad; «brecha PP», la diferencia entre el 20 % más rico y el 20 % más pobre; «PP 1.º», el % de secciones donde gana; «→PP» y «PP→», secciones que gana y pierde frente a 2023.",
    body: `<table class="dense terr">${head}<tbody>${rows.sort((a, b) => b.census - a.census).map(tr).join("")}</tbody></table>
    <div class="two" style="margin-top:4mm"><div><h3>Variación del PP (pts)</h3>${hbars(rows.sort((a, b) => (b.dpp || 0) - (a.dpp || 0)).map(x => ({ label: x.name.replace("Comunidad ", "C. ").replace("Principado de ", "").replace("Región de ", "").replace("Ciudad Autónoma de ", "").replace("Comunidad Foral de ", ""), value: x.dpp, color: (x.dpp || 0) >= 0 ? GC.PP : C.coral })), { fmt: v => pp(v), lab: 96 })}</div>
      <div><h3>Variación de VOX (pts)</h3>${hbars(rows.sort((a, b) => (b.dvox || 0) - (a.dvox || 0)).map(x => ({ label: x.name.replace("Comunidad ", "C. ").replace("Principado de ", "").replace("Región de ", "").replace("Ciudad Autónoma de ", "").replace("Comunidad Foral de ", ""), value: x.dvox, color: GC.VOX })), { fmt: v => pp(v), lab: 96 })}</div></div>` });
  const provs = Object.entries(R.prov).map(([p, x]) => ({ name: PROV[p], p, ...x })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const half = Math.ceil(provs.length / 2);
  [provs.slice(0, half), provs.slice(half)].forEach((part, i) => page({ anchor: i ? "territorios-prov2" : "territorios-prov", region: "8 · Territorios", kicker: `Provincias (${i + 1} de 2)`, title: i ? "Las provincias, sección a sección (continuación)" : "Las provincias, sección a sección",
    body: `<table class="dense terr">${head}<tbody>${part.map(tr).join("")}</tbody></table>
    ${i ? list([
      (() => { const s = provs.filter(x => x.r_pp != null).sort((a, b) => b.r_pp - a.r_pp); return `La renta explica más el voto al PP en ${esc(s[0].name)} (r = ${rr(s[0].r_pp)}), ${esc(s[1].name)} (${rr(s[1].r_pp)}) y ${esc(s[2].name)} (${rr(s[2].r_pp)}); menos en ${esc(s[s.length - 1].name)} (${rr(s[s.length - 1].r_pp)}) y ${esc(s[s.length - 2].name)} (${rr(s[s.length - 2].r_pp)}).`; })(),
      (() => { const s = provs.filter(x => x.dpp != null).sort((a, b) => b.dpp - a.dpp); return `El PP crece más en ${esc(s[0].name)} (${ppu(s[0].dpp)}), ${esc(s[1].name)} (${ppu(s[1].dpp)}) y ${esc(s[2].name)} (${ppu(s[2].dpp)}), y cae más en ${esc(s[s.length - 1].name)} (${ppu(s[s.length - 1].dpp)}) y ${esc(s[s.length - 2].name)} (${ppu(s[s.length - 2].dpp)}).`; })(),
      (() => { const s = provs.slice().sort((a, b) => (b.to_pp - b.from_pp) - (a.to_pp - a.from_pp)); return `Mayor saldo de secciones ganadas por el PP: ${esc(s[0].name)} (${s[0].to_pp - s[0].from_pp}), ${esc(s[1].name)} (${s[1].to_pp - s[1].from_pp}) y ${esc(s[2].name)} (${s[2].to_pp - s[2].from_pp}).`; })(),
      NOVOX23.length ? `<b>${NOVOX23.map(p => esc(PROV[p])).join(" y ")} no es comparable en VOX ni en PP.</b> VOX no tuvo votos allí en julio de 2023 (resultados oficiales por mesa), así que su subida de ${ppa(R.prov[NOVOX23[0]].dvox)} y la bajada del PP (${ppu(R.prov[NOVOX23[0]].dpp)}) reflejan sobre todo su regreso a la papeleta. Lo mismo vale para la media de Canarias.` : null]) : ""}` }));
}

// ═════════ 9 · El PP a fondo ═════════
function chPP() {
  const P = R.pp, M = P.model;
  const FL = { renta_log: "Renta por persona (log.)", edad_media: "Edad media", pct_65mas: "% de 65 y más años", pct_espanola: "% población española", tam_hogar: "Tamaño medio del hogar", pct_unipersonales: "% hogares unipersonales" };
  page({ anchor: "pp", label: "9 · El PP a fondo", region: "9 · El PP", chapter: "El Partido Popular a fondo", chapterSmall: "Capítulo 9",
    kicker: "Dónde están los votos del PP", title: "El mapa social del voto popular",
    body: `<div class="two"><div><h3>Votos del PP por decil de renta (% de sus votos)</h3>${groupedBars(decLabels, [{ color: C.grey, values: P.by_dec_votes.map(d => d.pc23) }, { color: GC.PP, values: P.by_dec_votes.map(d => d.pc) }], { h: 170, step: 2 })}${legend([[C.grey, "2023"], [GC.PP, "2026"]])}</div>
      <div><h3>Votos del PP por tamaño de municipio</h3><table class="dense"><thead><tr><th class="l">Municipio</th><th>2023</th><th>2026</th></tr></thead><tbody>${P.by_urb_votes.map(u => `<tr><td class="l">${esc(u.label)}</td><td>${pct(u.pc23)}</td><td class="b">${pct(u.pc)}</td></tr>`).join("")}</tbody></table>
      <h3>Bastiones y desiertos (secciones comparables)</h3><table class="dense"><thead><tr><th class="l"></th><th>2023</th><th>2026</th></tr></thead><tbody>
        <tr><td class="l">PP por encima del 50 %</td><td>${fmt(P.bastions.gt50_23)}</td><td class="b">${fmt(P.bastions.gt50_cmp)}</td></tr>
        <tr><td class="l">PP por debajo del 15 %</td><td>${fmt(P.bastions.lt15_23)}</td><td class="b">${fmt(P.bastions.lt15_cmp)}</td></tr></tbody></table></div></div>
    ${list([
      `El decil más rico concentra el ${pct(P.by_dec_votes[9].pc)} de los votos del PP; los deciles 7 a 10 ganan peso en su electorado frente a 2023 y los cuatro más pobres lo pierden.`,
      `El PP tiene menos bastiones (secciones por encima del 50 %: de ${fmt(P.bastions.gt50_23)} a ${fmt(P.bastions.gt50_cmp)}) pero también menos desiertos (por debajo del 15 %: de ${fmt(P.bastions.lt15_23)} a ${fmt(P.bastions.lt15_cmp)}): su voto es más homogéneo que en 2023.`,
      `El voto rural pesa menos: los pueblos de menos de 2.000 habitantes pasan de aportar el ${pct(P.by_urb_votes[0].pc23)} al ${pct(P.by_urb_votes[0].pc)} de sus votos.`])}` });

  page({ anchor: "pp-modelo", region: "9 · El PP", kicker: "Qué explica el voto al PP", title: "Un modelo del voto popular por sección",
    lead: `Regresión del porcentaje de voto al PP en 2026 en ${fmt(M.n)} secciones sobre seis indicadores del INE, el tamaño del municipio y la provincia (efectos fijos), ponderada por el censo. Los coeficientes indican cuántos puntos cambia el voto al PP cuando el indicador sube una desviación típica, con todo lo demás igual.`,
    body: `<div class="two"><div><h3>Efecto de cada indicador (pts por desviación típica)</h3>${hbars(Object.entries(M.coef).map(([k, v]) => ({ label: FL[k], value: v, color: v >= 0 ? GC.PP : C.coral })).sort((a, b) => b.value - a.value), { fmt: v => pp(v, 2), lab: 112, rh: 16 })}
      <h3>Tamaño del municipio (frente a &lt; 2.000 hab.)</h3><table class="dense"><tbody>${Object.entries(M.urb).map(([k, v]) => `<tr><td class="l">${esc(R.urban.find(u => u.k === k).label)}</td><td class="${cls(v)}">${ppu(v, 2)}</td></tr>`).join("")}</tbody></table></div>
      <div><div class="tiles" style="grid-template-columns:1fr 1fr"><div><small>R² del modelo</small><b>${dec(M.r2, 2)}</b><span>explica el ${pct(M.r2 * 100, 0)} de la variación</span></div><div><small>Solo la provincia</small><b>${dec(M.r2_prov_only, 2)}</b><span>${pct(M.r2_prov_only * 100, 0)} de la variación</span></div></div>
      ${list([
        `<b>La renta es el factor decisivo:</b> a igualdad del resto, un barrio una desviación típica más rico vota ${ppa(M.coef.renta_log)} más al PP.`,
        `<b>Los hogares grandes y el envejecimiento</b> también empujan al PP (${pp(M.coef.tam_hogar)} y ${pp(M.coef.pct_65mas)}), lo mismo que los hogares unipersonales (${pp(M.coef.pct_unipersonales)}), típicos de los centros urbanos.`,
        `A igual renta y edad, <b>el peso de la población extranjera resta poco</b> (${pp(M.coef.pct_espanola)} por desviación del % de españoles: el signo negativo indica que, con todo lo demás igual, el PP no gana por haber más españoles).`,
        `<b>Conocer el barrio añade ${dec((M.r2 - M.r2_prov_only) * 100, 0)} puntos de capacidad explicativa</b> a conocer solo la provincia: el voto al PP es tanto social como territorial.`])}</div></div>` });

  const C2 = P.corr_change, V = P.vox_competition;
  page({ anchor: "pp-cambio", region: "9 · El PP", kicker: "Qué explica el cambio del PP frente a 2023", title: "Dónde crece y dónde cae el PP",
    body: `<div class="tiles"><div><small>Secciones donde sube</small><b>${fmt(P.dpp_dist.up)}</b><span>${pct(P.dpp_dist.up_c / CMP.census * 100)} del censo (más de 0,5 pts)</span></div>
      <div><small>Estables</small><b>${fmt(P.dpp_dist.flat)}</b><span>±0,5 pts</span></div>
      <div><small>Donde baja</small><b>${fmt(P.dpp_dist.down)}</b><span>${pct(P.dpp_dist.down_c / CMP.census * 100)} del censo</span></div>
      <div><small>PP baja y VOX sube</small><b>${fmt(V.pp_down_vox_up)}</b><span>más de 1 pt cada uno</span></div></div>
    <div class="two"><div><h3>Correlación con la variación del PP</h3>${hbars([["Variación de VOX", C2.dVOX], ["Variación del PSOE", C2.dPSOE], ["Renta por persona", C2.renta_persona], ["Variación de la participación", C2.dpart], ["% población española", C2.pct_espanola], ["Edad media", C2.edad_media], ["% de 65 y más", C2.pct_65mas]].map(([l, v]) => ({ label: l, value: v, color: v >= 0 ? GC.PP : C.coral })), { fmt: v => rr(v), lab: 118, rh: 15 })}</div>
      <div><h3>Cambio de primera fuerza por tipo de barrio</h3><table class="dense"><thead><tr><th class="l">Tipo</th><th>Gana el PP</th><th>Pierde el PP</th><th>Saldo</th><th>Δ PP</th></tr></thead><tbody>
        ${R.types.map(t => { const f = P.flips_by_type[t.k] || { to: 0, from: 0 }; return `<tr><td class="l">${esc(t.label)}</td><td class="pos">${f.to}</td><td class="neg">${f.from}</td><td class="b ${cls(f.to - f.from)}">${pp(f.to - f.from, 0)}</td><td class="${cls(P.by_type_change[t.k])}">${pp(P.by_type_change[t.k])}</td></tr>`; }).join("")}</tbody></table></div></div>
    ${list([
      `<b>El rival directo del PP es VOX:</b> la variación de ambos está inversamente relacionada (r = ${rr(V.r)}). En ${fmt(V.pp_down_vox_up)} secciones el PP cede más de un punto mientras VOX gana más de uno; solo en ${fmt(V.pp_up_vox_down)} ocurre lo contrario. En ${fmt(V.both_up)} suben los dos, a costa del PSOE.`,
      `<b>El PP crece donde hay más renta</b> (r = ${rr(C2.renta_persona)}) y casi no se ve afectado por la edad o el origen de la población.`,
      `<b>Saldo de secciones:</b> el PP gana sobre todo en la periferia popular y los barrios de renta media, arrebatándoselas al PSOE, y solo pierde terreno neto en el rural envejecido y en los barrios de inmigración.`])}` });

  const S = P.swing, F = P.fragile;
  page({ anchor: "pp-bisagra", region: "9 · El PP", kicker: "Secciones bisagra", title: "Dónde puede crecer y dónde puede perder",
    lead: "Secciones bisagra: el PP es segundo a menos de 5 puntos del primero. Secciones frágiles: el PP gana por menos de 5 puntos.",
    body: `<div class="tiles"><div><small>Secciones bisagra</small><b>${fmt(S.n)}</b><span>${fmt(S.census)} electores</span></div>
      <div><small>Votos para darles la vuelta</small><b>${fmt(S.votes_needed)}</b><span>suma de las diferencias</span></div>
      <div><small>Secciones frágiles</small><b>${fmt(F.n)}</b><span>${fmt(F.census)} electores</span></div>
      <div><small>Rival en las bisagra</small><b>PSOE</b><span>${pct(S.vs.PSOE / S.n * 100, 0)} de los casos</span></div></div>
    <div class="two"><div><h3>Provincias con más secciones bisagra</h3>${hbars(S.by_prov.map(([n, v]) => ({ label: n, value: v, color: GC.PP })), { fmt: v => fmt(v), lab: 100 })}</div>
      <div><h3>Bisagra por tipo de barrio y rival</h3><table class="dense"><thead><tr><th class="l">Tipo</th><th>Secciones</th></tr></thead><tbody>${R.types.map(t => `<tr><td class="l">${esc(t.label)}</td><td>${fmt(S.by_type[t.k] || 0)}</td></tr>`).join("")}</tbody></table>
      <table class="dense" style="margin-top:3mm"><thead><tr><th class="l">Rival</th><th>Bisagra</th><th>Frágiles</th></tr></thead><tbody>${["PSOE", "VOX", "NAC", "SUMAR"].map(g => `<tr><td class="l">${dot(GC[g])}${GL[g]}</td><td>${fmt(S.vs[g])}</td><td>${fmt(F.vs[g])}</td></tr>`).join("")}</tbody></table></div></div>
    ${list([
      `Con ${fmt(S.votes_needed)} votos bien repartidos el PP sería primera fuerza en ${fmt(S.n)} secciones más; casi todas se las disputa al PSOE y están en la periferia popular, los barrios de renta media y los de inmigración.`,
      `Las ${fmt(F.n)} secciones frágiles son también, sobre todo, frente al PSOE (${fmt(F.vs.PSOE)}), pero ya hay ${fmt(F.vs.VOX)} donde el riesgo es VOX.`])}` });

  const otab = (arr, lab) => `<table class="dense"><thead><tr><th class="l">${lab}</th><th class="l">Provincia</th><th>Censo</th><th>PP real</th><th>Esperado</th><th>Dif.</th><th>Renta</th></tr></thead><tbody>
    ${arr.map(x => `<tr><td class="l">${esc(x.muni)}${x.barrio ? ` · <span class="mut">${esc(x.barrio)}</span>` : ""}${dag(x.id)}</td><td class="l">${esc(x.prov)}</td><td>${fmt(x.c)}</td><td class="b">${pct(x.pp)}</td><td>${pct(x.pred)}</td><td class="${cls(x.res)} b">${pp(x.res)}</td><td>${fmt(x.renta)}</td></tr>`).join("")}</tbody></table>`;
  page({ anchor: "pp-atipicos", region: "9 · El PP", kicker: "Secciones atípicas", title: "Donde el PP vota más o menos de lo que su perfil predice",
    lead: "Diferencia entre el voto real al PP y el que predice el modelo por el perfil de la sección y su provincia. Solo secciones de más de 500 electores. Algunos atípicos son residencias, cuarteles o enclaves con un voto muy particular. † Sección con una mesa a revisar en el escrutinio general (capítulo 11): su resultado puede cambiar.",
    body: `<h3>Por encima de lo esperado</h3>${otab(P.over.slice(0, 13), "Municipio · barrio")}<h3>Por debajo de lo esperado</h3>${otab(P.under.slice(0, 13), "Municipio · barrio")}
    <p class="note">Los atípicos positivos son la señal de un voto personal o local (alcaldes, implantación del partido); los negativos, de candidaturas locales fuertes o de comunidades muy concretas. Son los mejores puntos de partida para estudiar qué funciona y qué no.</p>` });

  const provs = Object.entries(P.res_prov).map(([p, x]) => ({ p, name: PROV[p], ...x })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const half = Math.ceil(provs.length / 2);
  [provs.slice(0, half), provs.slice(half)].forEach((part, i) => page({ anchor: i ? "pp-provincias2" : "pp-provincias", region: "9 · El PP", kicker: `Atípicos por provincia (${i + 1} de 2)`,
    title: i ? "La sección que más destaca, provincia a provincia (cont.)" : "La sección que más destaca, provincia a provincia",
    lead: i ? "" : "Para cada provincia, la sección de más de 500 electores que más supera y la que más se queda por debajo del voto al PP esperado por su perfil sociodemográfico (diferencia en puntos).",
    body: `<table class="dense pv"><thead><tr><th class="l">Provincia</th><th class="l">Más por encima</th><th>Dif.</th><th class="l">Más por debajo</th><th>Dif.</th></tr></thead><tbody>
      ${part.map(x => { const o = x.over[0], u = x.under[0]; const nm = y => y ? esc(y.muni) + (y.barrio ? " · " + esc(y.barrio) : " · sec. " + y.id.slice(5, 7) + "-" + y.id.slice(7)) : "—";
        return `<tr><td class="l b">${esc(x.name)}</td><td class="l">${nm(o)}</td><td class="pos">${o ? pp(o.res) : "—"}</td><td class="l">${nm(u)}</td><td class="neg">${u ? pp(u.res) : "—"}</td></tr>`; }).join("")}</tbody></table>` }));

  // Conclusiones para el PP
  const T = R.types, typ = k => T.find(t => t.k === k);
  page({ anchor: "pp-claves", region: "9 · El PP", kicker: "Conclusiones para el PP", title: "Siete claves para el Partido Popular",
    body: list([
      `<b>Consolidar el voto de renta media-alta.</b> Es donde el PP crece (${pp(dsh(R.renta_dec[7].cmp, "PP"))} a ${pp(dsh(D10.cmp, "PP"))} pts en D8-D10) y de donde sale una parte creciente de sus votos. Es un electorado fiel y que participa (${pct(D10.all.part)}).`,
      `<b>Recuperar los barrios populares, donde VOX le gana terreno.</b> En la periferia popular el PP retrocede ${ppa(dsh(typ("popular").cmp, "PP"))} y VOX llega al ${pct(sh(typ("popular").all, "VOX"))}; son además el ${pct(typ("popular").pc)} del censo y la mayor bolsa de secciones bisagra (${fmt(P.swing.by_type.popular)}).`,
      `<b>Frenar la erosión rural.</b> El PP pierde ${ppa(dsh(R.urban[0].cmp, "PP"))} en los pueblos de menos de 2.000 habitantes y ${ppa(dsh(typ("rural_env").cmp, "PP"))} en el rural envejecido, donde aún es primera fuerza con holgura.`,
      `<b>Competir con VOX, no solo con el PSOE.</b> Las secciones donde el PP cae coinciden con las que sube VOX (r = ${rr(V.r)}). En ${fmt(F.vs.VOX)} secciones donde el PP gana, VOX ya está a menos de 5 puntos.`,
      `<b>Las ${fmt(S.n)} secciones bisagra son la reserva de crecimiento inmediato:</b> ${fmt(S.votes_needed)} votos separan al PP de ser primera fuerza en ellas, concentradas en ${esc(joinY(S.by_prov.slice(0, 4).map(x => x[0])))}.`,
      `<b>La nueva participación no es suya.</b> Donde más sube la participación el PP mejora poco (${ppu(dsh(R.dpart_q[4].cmp, "PP"))}); de los abstencionistas de 2023 que esta vez votaron, la mayoría eligió al PSOE o a VOX (capítulo 12). Movilizar sin un mensaje propio para esos barrios favorece a los demás.`,
      `<b>Aprender de los atípicos.</b> Las secciones y provincias donde el PP rinde por encima de su sociología (entre las capitales, ${esc(Object.values(R.capitals).filter(x => x.mean_res != null).sort((a, b) => b.mean_res - a.mean_res).slice(0, 3).map(x => x.name + " (" + pp(x.mean_res) + ")").join(", "))}) señalan implantación local y liderazgos que funcionan.`]) });
}

// ═════════ 10 · Capitales ═════════
function chCapitales() {
  const caps = Object.entries(R.capitals).map(([code, x]) => ({ code, ...x })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const half = Math.ceil(caps.length / 2);
  [caps.slice(0, half), caps.slice(half)].forEach((part, i) => page({ anchor: i ? "capitales2" : "capitales", label: i ? null : "10 · Las 52 capitales", region: "10 · Capitales",
    chapter: i ? null : "Las 52 capitales de provincia", chapterSmall: "Capítulo 10", kicker: `Comparación de las capitales (${i + 1} de 2)`, title: i ? "Las capitales comparadas (cont.)" : "Las capitales comparadas",
    lead: i ? "" : "En las fichas, † indica una sección con una mesa a revisar en el escrutinio general (capítulo 11). PP y variación, correlación renta-voto al PP entre sus secciones, voto al PP en el tercio de renta más bajo y más alto, y desvío medio frente a lo que predice su sociología.",
    body: `<table class="dense pv"><thead><tr><th class="l">Capital</th><th>Secc.</th><th>${dot(GC.PP)}PP</th><th>Δ</th><th>${dot(GC.PSOE)}PSOE</th><th>${dot(GC.VOX)}VOX</th><th>Δ VOX</th><th>r renta-PP</th><th>PP renta baja</th><th>PP renta alta</th><th>Desvío</th><th>→PP</th><th>PP→</th></tr></thead><tbody>
      ${part.map(x => `<tr><td class="l b"><a href="#cap${x.code}" style="color:inherit;text-decoration:none">${esc(x.name)}</a></td><td>${fmt(x.k)}</td><td class="b">${pct(x.pp)}</td><td class="${cls(x.dpp)}">${pp(x.dpp)}</td><td>${pct(x.psoe)}</td><td>${pct(x.vox)}</td><td class="${cls(x.dvox)}">${pp(x.dvox)}</td><td>${rr(x.r_pp)}</td><td>${x.terc[0] ? pct(x.terc[0].pp) : "—"}</td><td>${x.terc[2] ? pct(x.terc[2].pp) : "—"}</td><td class="${cls(x.mean_res)}">${pp(x.mean_res)}</td><td class="pos">${x.to_pp}</td><td class="neg">${x.from_pp}</td></tr>`).join("")}</tbody></table>` }));
  caps.forEach(x => {
    const ppCol = c => { const m = x.map[c]; return m && m[0] != null ? tint(GC.PP, (m[0] - 10) / 45) : "#F1F3F5"; };
    const dCol = c => { const m = x.map[c]; return m ? divCol(m[1]) : "#F1F3F5"; };
    const unit = x.by_barrio ? "Barrio" : "Sección";
    const ut = (arr, f) => `<table class="dense rk"><tbody>${arr.map(u => { const m = /^Sección (\d\d)-(\d\d\d)$/.exec(u.name); return `<tr><td class="l">${esc(u.name)}${m ? dag(x.code + m[1] + m[2]) : ""}</td><td class="b">${f(u)}</td></tr>`; }).join("") || '<tr><td class="l mut">—</td></tr>'}</tbody></table>`;
    page({ anchor: "cap" + x.code, region: "10 · " + x.name, kicker: /Ceuta|Melilla/.test(x.name) ? "Ciudad autónoma" : `Capital de provincia · ${x.prov}`, title: `${esc(x.name)}`,
      body: `<div class="tiles"><div><small>PP 2026</small><b>${pct(x.pp)}</b><span>${ppu(x.dpp)} frente a 2023</span></div><div><small>PSOE · VOX</small><b style="font-size:13pt">${pct(x.psoe)} · ${pct(x.vox)}</b><span>VOX ${ppu(x.dvox)}</span></div>
        <div><small>PP primera fuerza</small><b>${pct(x.pp_first, 0)}</b><span>de ${fmt(x.k)} secciones · ${x.to_pp} ${x.to_pp === 1 ? "ganada" : "ganadas"}, ${x.from_pp} ${x.from_pp === 1 ? "perdida" : "perdidas"}</span></div><div><small>Renta y voto al PP</small><b>r = ${rr(x.r_pp)}</b><span>desvío medio ${ppu(x.mean_res)}</span></div></div>
      <div class="two maps2"><div><h3>Voto al PP por sección (2026)</h3>${sectionMap(x.code, ppCol, { maxh: 74, id: "a", census: x.census_by })}<div class="legend"><span>10 %</span><i class="grad" style="background:linear-gradient(90deg,${tint(GC.PP, 0)},${tint(GC.PP, 1)})"></i><span>55 %</span></div></div>
        <div><h3>Variación del PP frente a 2023 (pts)</h3>${sectionMap(x.code, dCol, { maxh: 74, id: "b", census: x.census_by })}<div class="legend">${["< −5", "−5/−2", "−2/−0,5", "±0,5", "+0,5/+2", "+2/+5", "> +5"].map((t, j) => `<span class="sw"><i style="background:${DIV[j]}"></i>${t}</span>`).join("")}</div></div></div>
      <div class="three" style="margin-top:3mm"><div><h3>Por tercio de renta</h3><table class="dense"><thead><tr><th class="l">Renta</th><th>PP</th><th>Δ</th><th>VOX</th><th>Partic.</th></tr></thead><tbody>
          ${x.terc.map((t, j) => `<tr><td class="l">${["Baja", "Media", "Alta"][j]} <span class="mut">${fmt(t.lo)}–${fmt(t.hi)}</span></td><td class="b">${pct(t.pp)}</td><td class="${cls(t.dpp)}">${pp(t.dpp)}</td><td>${pct(t.vox)}</td><td>${pct(t.part)}</td></tr>`).join("")}</tbody></table></div>
        <div><h3>${unit === "Sección" ? "Secciones" : unit + "s"} con más PP</h3>${ut(x.top, u => pct(u.pp))}<h3>${unit === "Sección" ? "Secciones" : unit + "s"} con menos PP</h3>${ut(x.bottom.filter(u => !x.top.some(t => t.name === u.name)), u => pct(u.pp))}</div>
        <div><h3>Mejor evolución del PP</h3>${ut(x.up, u => ppu(u.dpp))}<h3>Peor evolución del PP</h3>${ut(x.down, u => ppu(u.dpp))}</div></div>
      ${list([
        x.terc.length === 3 ? `El PP saca ${pct(x.terc[2].pp)} en el tercio de renta alta y ${pct(x.terc[0].pp)} en el de renta baja (${pp(x.terc[2].pp - x.terc[0].pp)} pts de diferencia); su variación es de ${ppu(x.terc[2].dpp)} y ${ppu(x.terc[0].dpp)}, respectivamente.` : null,
        NOVOX23.includes(x.prov_code || Object.keys(PROV).find(p => PROV[p] === x.prov)) ? `<b>Comparación con 2023 no homogénea:</b> VOX no tuvo votos en esta provincia en julio de 2023, así que su subida y la bajada del PP reflejan sobre todo su regreso a la papeleta.` : null,
        x.over && x.over[0] ? `Sección más por encima de lo esperado: ${x.over[0].barrio ? esc(x.over[0].barrio) + ", " : ""}sección ${x.over[0].id.slice(5, 7)}-${x.over[0].id.slice(7)}${dag(x.over[0].id)} (${pct(x.over[0].pp)} frente a ${x.over[0].pred < 0.5 ? "un voto esperado casi nulo" : pct(x.over[0].pred) + " esperado"}). Más por debajo: ${x.under[0].barrio ? esc(x.under[0].barrio) + ", " : ""}sección ${x.under[0].id.slice(5, 7)}-${x.under[0].id.slice(7)}${dag(x.under[0].id)} (${pct(x.under[0].pp)} frente a ${x.under[0].pred < 0.5 ? "un voto esperado casi nulo" : pct(x.under[0].pred)}).` : null])}` });
  });
}


// ═════════ 11 · Mesas a revisar en el escrutinio general ═════════
function chMesas() {
  if (!MA) return;
  const CS = MA.cases, SEVN = { 3: "Alta", 2: "Media", 1: "Baja" }, SEVC = { 3: C.coral, 2: C.navy, 1: C.grey };
  const nonAv = CS.filter(c => c.code !== "A4"), av = CS.filter(c => c.code === "A4");
  const cnt = sv => CS.filter(c => c.sev === sv).length;
  const nMesas = Object.values(MA.stats).reduce((a, s) => a + s.mesas, 0), nStruct = Object.values(MA.stats).reduce((a, s) => a + (s.structural || 0), 0);
  const byCode = k => CS.filter(c => c.code === k).length;
  const sevTag = c => `<span class="st" style="color:${SEVC[c.sev]}">${SEVN[c.sev]}</span>`;
  const mesaTxt = c => c.likely ? `<b>${esc(c.likely)}</b>${c.mesas.length > 1 ? ` <span class="mut">(de ${c.mesas.length})</span>` : ""}` : `<span class="mut">${esc(c.mesas.join(", "))}</span>`;
  const es = t => String(t).replace(/(\d)\.(\d)/g, "$1,$2").replace(/(^|[\s(])-(\d)/g, "$1−$2");
  const short = t => { t = es(t); return esc(t.length > 96 ? t.slice(0, 94) + "…" : t); };
  const grpJS = x => /PSOE|PSC/.test(x) ? "PSOE" : /^FA$|FRENTE AMPLIO|FRONT|SUMAR|COMPROM/i.test(x) ? "SUMAR" : /PP$|^PP/.test(x) ? "PP" : x;
  const touches = (c, s) => c.parties.some(x => [s.ultima, s.proxima].includes(x) || [grpJS(s.ultima || ""), grpJS(s.proxima || "")].includes(grpJS(x)));
  const TESTS = [["A1", "Aritmética del acta", "Candidaturas + blancos + nulos ≠ votantes, o votantes > censo."],
    ["A2", "Intercambio de votos", "Una candidatura con muchos más votos y otra con muchos menos de lo esperado por las otras mesas de la sección, en cantidades parecidas: votos anotados en la fila equivocada."],
    ["A3", "Cero sospechoso", "Un partido con al menos un 12 % en el resto de la sección y con peso en la provincia no obtiene ningún voto en una mesa de 100 o más votos válidos."],
    ["M1", "Voto muy distinto en la sección", "Más de 12 puntos de diferencia con las otras mesas de la sección y desviación tipificada > 5 (ajustada por la variabilidad normal entre mesas)."],
    ["M2", "Participación muy distinta", "Más de 15 puntos de diferencia con el resto de la sección (z > 5)."],
    ["M3", "Nulos o blancos anómalos", "Más del 5 %, más de 4 veces la mediana provincial y al menos 15."],
    ["M4", "Cambio frente a 2023 en la mesa", "La mesa cambia frente a su resultado de 2023 más de 15 puntos más que las otras mesas de su sección."],
    ["B1", "Cambio extremo (mesa única)", "Sección de una sola mesa con un cambio frente a 2023 de más de 20 puntos sobre la mediana provincial."],
    ["A4", "Avance incoherente", "El avance de las 18:00 supera la participación final de la mesa. Suele ser un error en el avance; si no, faltan votantes en el acta."]];
  const seats = Object.entries(MA.seat).map(([p, s]) => ({ p, name: MA.provinces[p], ...s, cases: CS.filter(c => c.prov === p && c.code !== "A4") }));
  const rel = seats.filter(s => s.relevant);
  const tight = seats.filter(s => s.margin && s.margin < 2500).sort((a, b) => a.margin - b.margin);

  page({ anchor: "mesas", label: "11 · Mesas a revisar en el escrutinio general", region: "11 · Mesas", chapter: "Mesas a revisar en el escrutinio general", chapterSmall: "Capítulo 11",
    kicker: "Control de calidad del recuento provisional", title: "Qué mesas conviene comprobar del 4 al 7 de diciembre",
    lead: `Se han analizado las ${fmt(nMesas)} mesas escrutadas buscando resultados incoherentes o estadísticamente improbables. La mayoría responden a errores al transcribir el acta (votos anotados en la fila de otra candidatura), que el escrutinio general puede corregir. Ninguno de estos avisos prueba una irregularidad.`,
    body: `<div class="tiles"><div><small>Mesas analizadas</small><b>${fmt(nMesas)}</b><span>todas las escrutadas</span></div>
      <div style="border-top-color:${C.coral}"><small>Casos de gravedad alta</small><b style="color:${C.coral}">${cnt(3)}</b><span>revisión prioritaria</span></div>
      <div><small>Gravedad media</small><b>${cnt(2)}</b><span>${fmt(cnt(2) - av.filter(c => c.sev === 2).length)} de resultado y ${fmt(av.filter(c => c.sev === 2).length)} de avance</span></div>
      <div><small>Gravedad baja</small><b>${cnt(1)}</b><span>aparte, ${fmt(nStruct)} diferencias descartadas porque ya existían en 2023</span></div></div>
    <table class="dense"><thead><tr><th class="l">Prueba</th><th class="l">Qué detecta</th><th>Casos</th></tr></thead><tbody>
      ${TESTS.map(([k, n, d]) => `<tr><td class="l b">${k} · ${n}</td><td class="l wrap" style="white-space:normal">${d}</td><td class="b">${byCode(k)}</td></tr>`).join("")}</tbody></table>
    ${list([
      `<b>Las actas cuadran aritméticamente:</b> en las ${fmt(nMesas)} mesas, los votos a candidaturas más blancos y nulos suman exactamente los votantes, y ninguna supera su censo. Los errores no son de suma, sino de <b>reparto entre candidaturas</b>.`,
      `<b>El patrón dominante en los casos graves es el salto de fila:</b> los votos de un partido grande aparecen en la línea de una candidatura minoritaria (PP en PACMA o en PCTE, PSOE en FO, VOX en FO) y el partido grande queda casi a cero.`,
      `<b>Cada caso agrupa los avisos de una sección</b> e indica la mesa probablemente errónea: la que tiene el cero sospechoso, la que más se aparta de su propio resultado de 2023 o, si no hay historial, la que más se aleja del resto de su municipio.`,
      rel.length ? `<b>${rel.map(s => esc(s.name)).join(" y ")}: los casos detectados podrían afectar al último escaño.</b> ${rel.map(s => `En ${esc(s.name)} el último escaño (${esc(s.ultima)}) se decide por ${fmt(s.margin)} votos frente a ${esc(s.proxima)}, y los casos que afectan a esas dos candidaturas suman ${fmt(s.votes_parties)} votos en cuestión.`).join(" ")}` : `Ningún conjunto de casos alcanza el margen de un último escaño.`])}` });

  const top = nonAv.filter(c => c.sev >= 2).slice(0, 27);
  page({ anchor: "mesas-top", region: "11 · Mesas", kicker: "Casos prioritarios en toda España", title: "Los casos que más votos ponen en cuestión",
    lead: "Casos de gravedad alta y media (sin los avances incoherentes), ordenados por gravedad y por votos en cuestión. «Mesa» es la probablemente errónea (distrito-sección-mesa).",
    body: `<table class="dense pv"><thead><tr><th>Grav.</th><th class="l">Provincia</th><th class="l">Municipio</th><th class="l">Mesa</th><th class="l">Qué ocurre</th><th>Votos</th></tr></thead><tbody>
      ${top.map(c => `<tr><td>${sevTag(c)}</td><td class="l">${esc(c.pname)}</td><td class="l">${esc(c.mname)}</td><td class="l">${mesaTxt(c)}</td><td class="l">${short(c.details[0].replace(/^[^:]+: /, ""))}</td><td class="b">${fmt(c.votes)}</td></tr>`).join("")}</tbody></table>` });

  page({ anchor: "mesas-escanos", region: "11 · Mesas", kicker: "¿Pueden cambiar un escaño?", title: "Los casos frente a los últimos escaños más ajustados",
    lead: "Provincias con el último escaño a menos de 2.500 votos. «De esas candidaturas»: votos en cuestión en los casos que afectan a las dos candidaturas que se disputan el escaño. «Margen corregido»: margen estimado si se corrigieran esos casos en la mesa probablemente errónea, con los divisores de D'Hondt de cada candidatura.",
    body: `<table class="dense"><thead><tr><th class="l">Provincia</th><th class="l">Último escaño</th><th class="l">Siguiente</th><th>Margen</th><th>Casos</th><th>De esas candidaturas</th><th>Margen corregido</th><th class="l">Valoración</th></tr></thead><tbody>
      ${tight.map(s => `<tr${s.relevant ? ' class="hl"' : ""}><td class="l b">${esc(s.name)}</td><td class="l">${esc((s.ultima || "").slice(0, 14))}</td><td class="l">${esc((s.proxima || "").slice(0, 14))}</td><td>${fmt(s.margin)}</td><td>${s.cases.length}</td><td class="b">${fmt(s.votes_parties)}</td><td class="${s.new_margin < s.margin ? "neg" : ""} b">${fmt(s.new_margin)}</td><td class="l">${s.relevant ? '<b style="color:' + C.coral + '">Prioritaria</b>' : s.new_margin < s.margin * 0.8 ? "Reduce margen" : s.votes_parties ? "No alcanza" : "Sin casos"}</td></tr>`).join("")}</tbody></table>
    ${rel.map(s => `<h3>${esc(s.name)}: casos que afectan a ${esc(s.ultima)} y ${esc(s.proxima)}</h3><table class="dense pv"><thead><tr><th>Grav.</th><th class="l">Municipio</th><th class="l">Mesa</th><th class="l">Qué ocurre</th><th>Votos</th></tr></thead><tbody>
      ${s.cases.filter(c => touches(c, s)).slice(0, 12).map(c => `<tr><td>${sevTag(c)}</td><td class="l">${esc(c.mname)}</td><td class="l">${mesaTxt(c)}</td><td class="l">${short(c.details.join(" · "))}</td><td class="b">${fmt(c.votes)}</td></tr>`).join("")}</tbody></table>`).join("")}
    ${list([
      ...rel.map(s => `<b>${esc(s.name)}:</b> los casos que afectan a ${esc(s.ultima)} y ${esc(s.proxima)} suman ${fmt(s.votes_parties)} votos en cuestión frente a un margen de ${fmt(s.margin)}, pero sus correcciones se compensan en parte: el margen estimado tras corregirlos sería de unos ${fmt(s.new_margin)} votos. Aun así, con un margen tan corto, conviene comprobar esas actas una a una.`),
      ...tight.filter(s => !s.relevant && s.new_margin < s.margin * 0.8).map(s => `<b>${esc(s.name)}:</b> corregir los casos detectados reduciría el margen de ${fmt(s.margin)} a unos ${fmt(s.new_margin)} votos, sin llegar a cambiar el escaño.`),
      `Las correcciones son estimaciones a partir de las otras mesas de cada sección: indican qué mesas mirar primero, no anticipan el resultado del escrutinio general, que además incorporará el voto exterior.`])}` });

  // Detalle provincial: bloques empaquetados en páginas
  const provs = Object.keys(MA.provinces).sort((a, b) => MA.provinces[a].localeCompare(MA.provinces[b], "es"));
  const blocks = provs.map(p => {
    const cs = CS.filter(c => c.prov === p), main = cs.filter(c => c.code !== "A4"), avp = cs.filter(c => c.code === "A4");
    const s = MA.seat[p], st = MA.stats[p];
    const shown = main.slice(0, 14);
    const head = `<div class="pblock"><div class="phead"><b>${esc(MA.provinces[p])}</b><span>${fmt(st.mesas)} mesas · <b style="color:${C.coral}">${cs.filter(c => c.sev === 3).length}</b> alta · ${cs.filter(c => c.sev === 2).length} media · ${cs.filter(c => c.sev === 1).length} baja · último escaño ${esc(s.ultima || "—")} frente a ${esc(s.proxima || "—")} por ${fmt(s.margin)} votos${s.relevant ? ' · <b style="color:' + C.coral + '">puede afectar al escaño</b>' : ""}</span></div>`;
    const body = shown.length ? `<table class="dense pv"><tbody>${shown.map(c => `<tr><td style="width:9%">${sevTag(c)}</td><td class="l" style="width:20%">${esc(c.mname)}</td><td class="l" style="width:14%">${mesaTxt(c)}</td><td class="l">${short(c.details[0].replace(/^[^:]+: /, ""))}</td><td class="b" style="width:7%">${fmt(c.votes)}</td></tr>`).join("")}</tbody></table>` : `<p class="note" style="margin:2px 0 4px">Sin casos de resultado.</p>`;
    const foot = `<p class="note" style="margin:1px 0 0">${main.length > shown.length ? `${main.length - shown.length} casos más en el anexo en Excel. ` : ""}${avp.length ? `${avp.length} ${avp.length === 1 ? "mesa" : "mesas"} con el avance de las 18:00 mayor que la participación final.` : ""}</p></div>`;
    return { rows: 2 + Math.max(1, shown.length) + 1, html: head + body + foot };
  });
  const pagesB = []; let cur = [], used = 0; const CAP = 50;
  blocks.forEach(b => { if (used + b.rows > CAP && cur.length) { pagesB.push(cur); cur = []; used = 0; } cur.push(b); used += b.rows; });
  if (cur.length) pagesB.push(cur);
  pagesB.forEach((bl, i) => page({ anchor: i ? null : "mesas-provincias", region: "11 · Mesas", kicker: `Detalle provincial (${i + 1} de ${pagesB.length})`, title: i ? "Mesas a revisar, provincia a provincia (cont.)" : "Mesas a revisar, provincia a provincia",
    lead: i ? "" : "Casos de cada provincia ordenados por gravedad y votos en cuestión (hasta 14 por provincia; la lista completa, con todos los avisos, está en el anexo en Excel). Mesa: distrito-sección-mesa probablemente errónea; entre paréntesis, cuántas mesas tiene la sección.",
    body: bl.map(b => b.html).join("") }));
}


// ═════════ 12 · Transferencias de voto ═════════
const OL = { PP: "PP", PSOE: "PSOE", VOX: "VOX", SUMAR: "Sumar / FA", SALF: "SALF", NAC: "Nacionalistas", OTROS: "Otros y blanco", ABST: "Abstención", NUEVOS: "Nuevos electores", BAJAS: "Bajas del censo" };
const OC = { ...GC, ABST: "#B8C1CC", NUEVOS: "#A9C3E3", BAJAS: "#DDE3EA", OTROS: "#9AA5B1" };
function chTransfer() {
  if (!TR) return;
  const O = TR.orig, Dd = TR.dest, N = TR.groups.nat.ES, U = TR.uncertainty;
  const rs = j => N[j].reduce((a, b) => a + b, 0), cs = k => N.reduce((a, r) => a + r[k], 0);
  const pc = (M, j, k) => { const t = M[j].reduce((a, b) => a + b, 0); return t ? M[j][k] / t * 100 : null; };
  const oi = x => O.indexOf(x), di = x => Dd.indexOf(x);
  const f = (a, b, M) => pc(M || N, oi(a), di(b));
  const heat = v => v == null ? "#fff" : `rgba(14,42,71,${Math.min(0.85, v / 100 * 0.95 + (v > 2 ? 0.05 : 0))})`;
  const nSec = Object.values(TR.prov).reduce((a, p) => a + p.n, 0);
  const keyFlows = [["PSOE", "PP"], ["PSOE", "VOX"], ["PSOE", "ABST"], ["PP", "VOX"], ["VOX", "PP"], ["ABST", "PP"], ["ABST", "PSOE"], ["ABST", "VOX"], ["NUEVOS", "PP"], ["NUEVOS", "VOX"]];
  const kfHead = keyFlows.map(([a, b]) => `<th>${a === "ABST" ? "Abst." : a === "NUEVOS" ? "Nuevos" : a}→${b === "ABST" ? "Abst." : b}</th>`).join("");
  const kfRow = M => keyFlows.map(([a, b]) => `<td>${dec(f(a, b, M), 1)}</td>`).join("");

  page({ anchor: "transferencias", label: "12 · Transferencias de voto 2023 → 2026", region: "12 · Transferencias", chapter: "Transferencias de voto 2023 → 2026", chapterSmall: "Capítulo 12",
    kicker: "Estimación sobre las secciones comparables", title: "De dónde viene y a dónde va cada voto",
    lead: `Estimación de cuántos votantes de cada opción de julio de 2023 eligieron cada opción en 2026, a partir de los resultados de las ${fmt(NAT.n_cmp)} secciones censales comparables. Cada fila suma 100: es el destino en 2026 de los electores de esa opción en 2023. Censo de residentes; «abstención» incluye los votos nulos.`,
    body: `<table class="dense mtx"><thead><tr><th class="l">2023 ↓ · 2026 →</th>${Dd.map(d => `<th>${esc(OL[d].replace(" y blanco", "").replace(" del censo", ""))}</th>`).join("")}<th class="sep">Electores 2023</th></tr></thead><tbody>
      ${O.map((o, j) => `<tr><td class="l b">${dot(OC[o])}${esc(OL[o])}</td>${Dd.map((d, k) => { const v = pc(N, j, k); return `<td style="background:${heat(v)};color:${v > 45 ? "#fff" : C.ink}">${dec(v, 1)}</td>`; }).join("")}<td class="sep">${fmt(rs(j))}</td></tr>`).join("")}
      <tr class="hl"><td class="l">Electores 2026</td>${Dd.map((d, k) => `<td>${fmt(cs(k) / 1000)}</td>`).join("")}<td class="sep">miles</td></tr></tbody></table>
    <div class="tiles" style="margin-top:4mm">
      <div><small>PP retiene</small><b>${pct(f("PP", "PP"), 1)}</b><span>de sus votantes de 2023</span></div>
      <div><small>PSOE retiene</small><b>${pct(f("PSOE", "PSOE"), 1)}</b><span>de sus votantes de 2023</span></div>
      <div><small>PSOE → PP</small><b>${pct(f("PSOE", "PP"), 1)}</b><span>de los votantes del PSOE de 2023</span></div>
      <div><small>Abstención → PSOE</small><b>${pct(f("ABST", "PSOE"), 1)}</b><span>${pct(f("ABST", "VOX"), 1)} a VOX y ${pct(f("ABST", "PP"), 1)} al PP</span></div></div>
    ${list([
      `<b>El PP conserva casi todo su voto</b> (${pct(f("PP", "PP"), 1)}) y lo que pierde va sobre todo a VOX (${pct(f("PP", "VOX"), 1)}) y a la abstención (${pct(f("PP", "ABST"), 1)}).`,
      `<b>El PSOE es el gran exportador:</b> retiene el ${pct(f("PSOE", "PSOE"), 1)} y cede un ${pct(f("PSOE", "PP"), 1)} al PP, un ${pct(f("PSOE", "VOX"), 1)} a VOX y un ${pct(f("PSOE", "NAC"), 1)} a los nacionalistas; lo compensa en parte con antiguos abstencionistas (${pct(f("ABST", "PSOE"), 1)} de la abstención de 2023).`,
      `<b>El voto de Sumar se dispersa:</b> solo el ${pct(f("SUMAR", "SUMAR"), 1)} sigue con Frente Amplio y sus confluencias; un ${pct(f("SUMAR", "NAC"), 1)} va a formaciones nacionalistas y regionalistas (Adelante Andalucía incluida), un ${pct(f("SUMAR", "PSOE"), 1)} al PSOE y un ${pct(f("SUMAR", "OTROS"), 1)} a Podemos y otros.`,
      `<b>VOX crece desde la abstención:</b> el ${pct(f("ABST", "VOX"), 1)} de quienes no votaron en 2023 le vota ahora, y es junto al PP la opción preferida de los nuevos electores (${pct(f("NUEVOS", "VOX"), 1)} frente a ${pct(f("NUEVOS", "PP"), 1)}).`])}
    <p class="note">Es una estimación a partir de resultados agregados, no una medición de personas. Los flujos pequeños, los de «otros» y los de los nuevos electores son los más inciertos (± 2-4 puntos).</p>` });

  // flujos en votos para el PP y composición de cada electorado
  const pp = di("PP"), ppo = oi("PP");
  const inflow = O.map((o, j) => j === ppo ? null : { o, v: N[j][pp] }).filter(Boolean).sort((a, b) => b.v - a.v);
  const outflow = Dd.map((d, k) => k === pp ? null : { d, v: N[ppo][k] }).filter(Boolean).sort((a, b) => b.v - a.v);
  const comp = d => { const k = di(d), t = cs(k); return O.map((o, j) => ({ o, v: N[j][k] / t * 100 })).filter(x => x.v >= 0.5).sort((a, b) => b.v - a.v); };
  const dest = o => { const j = oi(o), t = rs(j); return Dd.map((d, k) => ({ d, v: N[j][k] / t * 100 })).filter(x => x.v >= 0.5).sort((a, b) => b.v - a.v); };
  const stack = (parts, colorOf, labOf) => `<div class="stk">${parts.map(x => `<i style="width:${x.v}%;background:${colorOf(x)}" title="${esc(labOf(x))}">${x.v >= 7 ? `<span>${esc(labOf(x))} ${dec(x.v, 0)}</span>` : ""}</i>`).join("")}</div>`;
  page({ anchor: "transferencias-flujos", region: "12 · Transferencias", kicker: "Composición de cada electorado", title: "Quién vota hoy a cada partido y adónde fueron sus votantes",
    body: `<div class="two"><div><h3>Electorado de 2026 según su opción en 2023 (%)</h3>
      ${["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC"].map(d => `<div class="stkrow"><b>${esc(OL[d])}</b>${stack(comp(d), x => OC[x.o], x => OL[x.o].split(" ")[0])}</div>`).join("")}</div>
      <div><h3>Destino en 2026 de los votantes de 2023 (%)</h3>
      ${["PP", "PSOE", "VOX", "SUMAR", "ABST", "NUEVOS"].map(o => `<div class="stkrow"><b>${esc(OL[o])}</b>${stack(dest(o), x => OC[x.d], x => OL[x.d].split(" ")[0])}</div>`).join("")}</div></div>
    ${legend(["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS", "ABST", "NUEVOS"].map(k => [OC[k], OL[k]]))}
    <div class="two" style="margin-top:4mm"><div><h3>El PP: votos que llegan (miles)</h3>${hbars(inflow.map(x => ({ label: OL[x.o], value: x.v / 1000, color: OC[x.o] })), { fmt: v => dec(v, 0), lab: 100 })}</div>
      <div><h3>El PP: votos que se van (miles)</h3>${hbars(outflow.map(x => ({ label: OL[x.d], value: x.v / 1000, color: OC[x.d] })), { fmt: v => dec(v, 0), lab: 100 })}</div></div>
    ${list([
      `El PP suma ${fmt(inflow.reduce((a, x) => a + x.v, 0))} votos nuevos en estas secciones y pierde ${fmt(outflow.filter(x => x.d !== "BAJAS").reduce((a, x) => a + x.v, 0))} (más ${fmt(N[ppo][di("BAJAS")])} bajas del censo). Su principal fuente es el PSOE (${fmt(N[oi("PSOE")][pp])}), seguida de los nuevos electores, la abstención de 2023 y «otros» (voto en blanco y pequeñas candidaturas de 2023; es el flujo más incierto de la estimación).`,
      `Con VOX el intercambio es casi un empate: ${fmt(N[oi("VOX")][pp])} votantes de VOX de 2023 votan ahora al PP y ${fmt(N[ppo][di("VOX")])} hacen el camino contrario. El crecimiento de VOX no sale del PP, sino de la abstención (${fmt(N[oi("ABST")][di("VOX")])}), del PSOE (${fmt(N[oi("PSOE")][di("VOX")])}) y de los nuevos electores (${fmt(N[oi("NUEVOS")][di("VOX")])}).`,
      `El ${pct(comp("PP").find(x => x.o === "PP").v, 0)} del electorado del PP de 2026 ya le votó en 2023; en VOX esa fidelidad baja al ${pct(comp("VOX").find(x => x.o === "VOX").v, 0)}: el ${pct(100 - comp("VOX").find(x => x.o === "VOX").v, 0)} de sus votantes no le votó en 2023, un electorado más reciente y más volátil.`])}` });

  // por renta, tipo y tamaño
  const G = TR.groups;
  const TL = { rural_env: "Rural envejecido", rural: "Rural y pueblos", muy_acomodado: "Urbano muy acomodado", acomodado: "Urbano acomodado", medio_alto: "Urbano medio-alto", joven: "Barrio joven y familiar", medio: "Urbano medio", inmigracion: "Barrio de inmigración", popular: "Periferia popular" };
  const UL = { rural: "< 2.000 hab.", semi: "2.000-10.000", urb_peq: "10.000-50.000", urb_med: "50.000-250.000", urb_gr: "> 250.000" };
  page({ anchor: "transferencias-perfil", region: "12 · Transferencias", kicker: "Transferencias según el perfil del barrio", title: "Los flujos cambian con la renta y el tipo de barrio",
    lead: "Porcentaje de los electores de cada opción de 2023 que van a cada destino, en los barrios de cada grupo. Por ejemplo, «PSOE→PP» es el % de votantes del PSOE de 2023 que votan al PP en 2026.",
    body: `<h3>Por decil de renta (D1 más pobre, D10 más rico)</h3><table class="dense"><thead><tr><th class="l">Decil</th>${kfHead}</tr></thead><tbody>
      ${Array.from({ length: 10 }, (_, i) => `<tr><td class="l b">D${i + 1}</td>${kfRow(G.dec[String(i + 1)])}</tr>`).join("")}</tbody></table>
    ${lineChart([{ label: "PSOE→PP", color: GC.PP, values: Array.from({ length: 10 }, (_, i) => f("PSOE", "PP", G.dec[String(i + 1)])) },
      { label: "PSOE→VOX", color: GC.VOX, values: Array.from({ length: 10 }, (_, i) => f("PSOE", "VOX", G.dec[String(i + 1)])) },
      { label: "Abst.→VOX", color: "#2E7D32", values: Array.from({ length: 10 }, (_, i) => f("ABST", "VOX", G.dec[String(i + 1)])) },
      { label: "PP→VOX", color: "#7CB342", values: Array.from({ length: 10 }, (_, i) => f("PP", "VOX", G.dec[String(i + 1)])), dash: true }], { xlabels: decLabels, unit: "%", min: 0, max: 15, step: 5, h: 140 })}
    <h3>Por tipo de barrio</h3><table class="dense"><thead><tr><th class="l">Tipo</th>${kfHead}</tr></thead><tbody>
      ${Object.keys(TL).filter(k => G.typ[k]).map(k => `<tr><td class="l">${TL[k]}</td>${kfRow(G.typ[k])}</tr>`).join("")}</tbody></table>

    ${list([
      `<b>El trasvase PSOE → PP es de clase media y alta:</b> ${pct(f("PSOE", "PP", G.dec["10"]), 1)} en el decil más rico frente a ${pct(f("PSOE", "PP", G.dec["1"]), 1)} en el más pobre; el PSOE → VOX va del ${pct(f("PSOE", "VOX", G.dec["1"]), 1)} en D1 al ${pct(f("PSOE", "VOX", G.dec["10"]), 1)} en D10.`,
      `<b>La abstención de los barrios pobres despierta hacia VOX:</b> ${pct(f("ABST", "VOX", G.dec["1"]), 1)} en D1 frente a ${pct(f("ABST", "VOX", G.dec["10"]), 1)} en D10.`,
      (() => { const TYN = { rural_env: "el rural envejecido", rural: "el rural y los pueblos", muy_acomodado: "los barrios muy acomodados", acomodado: "los barrios acomodados", medio_alto: "el urbano medio-alto", joven: "los barrios jóvenes", medio: "el urbano medio", inmigracion: "los barrios de inmigración", popular: "la periferia popular" };
        const a = Object.keys(TYN).filter(k => G.typ[k]).map(k => [k, f("PP", "VOX", G.typ[k])]).sort((x, y) => y[1] - x[1]), l = a[a.length - 1];
        return `<b>Las fugas del PP a VOX son mayores en ${TYN[a[0][0]]}</b> (${pct(a[0][1], 1)}) y en ${TYN[a[1][0]]} (${pct(a[1][1], 1)}); las menores, en ${TYN[l[0]]} (${pct(l[1], 1)}).`; })()])}` });

  const cm = COMMS.filter(c => G.ccaa[c.code] && !/Ceuta|Melilla/.test(c.name));
  page({ anchor: "transferencias-ccaa", region: "12 · Transferencias", kicker: "Comparación entre comunidades", title: "Los flujos, comunidad a comunidad",
    lead: "Porcentaje de los electores de cada opción de 2023 que van a cada destino en 2026.",
    body: `<table class="dense terr kf"><thead><tr><th class="l">Comunidad</th><th>PP retiene</th><th>PSOE retiene</th>${kfHead}</tr></thead><tbody>
      ${cm.map(c => { const M = G.ccaa[c.code]; return `<tr><td class="l">${esc(c.name)}</td><td class="b">${dec(f("PP", "PP", M), 1)}</td><td class="b">${dec(f("PSOE", "PSOE", M), 1)}</td>${kfRow(M)}</tr>`; }).join("")}</tbody></table>
    ${(() => { const rows = cm.map(c => ({ n: c.name, v: f("PSOE", "PP", G.ccaa[c.code]), w: f("PP", "VOX", G.ccaa[c.code]) })).filter(x => x.v != null);
      const ok = rows.filter(x => !/Ceuta|Melilla/.test(x.n)), a = ok.slice().sort((x, y) => y.v - x.v), b = ok.slice().sort((x, y) => y.w - x.w);
      return list([`El paso del PSOE al PP es mayor en ${esc(a[0].n)} (${pct(a[0].v, 1)}), ${esc(a[1].n)} (${pct(a[1].v, 1)}) y ${esc(a[2].n)} (${pct(a[2].v, 1)}).`,
        `Las fugas del PP a VOX son mayores en ${esc(b[0].n)} (${pct(b[0].w, 1)}), ${esc(b[1].n)} (${pct(b[1].w, 1)}) y ${esc(b[2].n)} (${pct(b[2].w, 1)}).`,
        NOVOX23.length ? `<b>Canarias es un caso aparte.</b> En ${NOVOX23.map(p => esc(PROV[p])).join(" y ")} VOX no tuvo votos en julio de 2023: buena parte del paso del PP a VOX que aparece allí es voto de VOX que en 2023 fue al PP y ahora vuelve a su partido.` : null,
        `Ceuta y Melilla no entran en esta comparación: con tan pocas secciones y cambios de participación tan grandes, la estimación no es fiable. Melilla se analiza mesa a mesa en el capítulo 15.`]); })()}` });

  const pv = Object.entries(TR.prov).map(([p, x]) => ({ p, ...x })).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const half = Math.ceil(pv.length / 2);
  [pv.slice(0, half), pv.slice(half)].forEach((part, i) => page({ anchor: i ? "transferencias-prov2" : "transferencias-prov", region: "12 · Transferencias", kicker: `Provincias (${i + 1} de 2)`,
    title: i ? "Los flujos, provincia a provincia (cont.)" : "Los flujos, provincia a provincia",
    lead: i ? "" : "Porcentaje de los electores de cada opción de 2023 que van a cada destino en 2026.",
    body: `<table class="dense terr kf"><thead><tr><th class="l">Provincia</th><th>Secc.</th><th>PP ret.</th><th>PSOE ret.</th>${kfHead}</tr></thead><tbody>
      ${part.map(x => x.p === "51" || x.p === "52" ? `<tr><td class="l">${esc(x.name)} *</td><td>${fmt(x.n)}</td><td class="mut" colspan="${2 + keyFlows.length}" style="text-align:left">estimación no fiable</td></tr>`
        : `<tr><td class="l">${esc(x.name)}${NOVOX23.includes(x.p) ? " †" : ""}</td><td>${fmt(x.n)}</td><td class="b">${dec(f("PP", "PP", x.M), 1)}</td><td class="b">${dec(f("PSOE", "PSOE", x.M), 1)}</td>${kfRow(x.M)}</tr>`).join("")}</tbody></table>
    ${i ? `<p class="note">* Ceuta y Melilla: pocas secciones y cambios de participación extremos; no se usan sus flujos. † VOX no tuvo votos en esta provincia en 2023. En Soria y Teruel, con pocas secciones, los flujos son orientativos.</p>` : ""}` }));
}

// ═════════ 13 · Secciones prioritarias ═════════
function chPriority() {
  if (!PRI) return;
  const T = PRI.totals, A = PRI.actions, rows = PRI.rows;
  const TL = { rural_env: "Rural envejecido", rural: "Rural y pueblos", muy_acomodado: "Urbano muy acomodado", acomodado: "Urbano acomodado", medio_alto: "Urbano medio-alto", joven: "Barrio joven y familiar", medio: "Urbano medio", inmigracion: "Barrio de inmigración", popular: "Periferia popular" };
  const AC = { recuperar_vox: GC.VOX, movilizar: C.teal, disputar_psoe: GC.PSOE, ampliar: GC.PP, defender: C.navy };
  const AS = { recuperar_vox: "Recuperar", movilizar: "Movilizar", disputar_psoe: "Disputar al PSOE", ampliar: "Ampliar", defender: "Defender" };
  const tag = a => `<span class="st" style="color:${AC[a]}">${AS[a]}</span>`;
  const name = r => esc(r.muni) + (r.barrio ? ` · <span class="mut">${esc(r.barrio)}</span>` : "");
  const seats = Object.entries(PRI.seat).map(([p, s]) => ({ name: PROV[p], ...s }));
  page({ anchor: "prioridad", label: "13 · Secciones prioritarias para el trabajo de campo", region: "13 · Prioridad", chapter: "Secciones prioritarias para el trabajo de campo", chapterSmall: "Capítulo 13",
    kicker: "Dónde puede ganar más votos el PP", title: `Una lista ordenada de las ${fmt(ALL.k)} secciones`,
    lead: `Cada sección recibe una estimación de «votos potenciales» para el PP: el voto propio que se fue a VOX, SALF o la abstención, los votos que le faltan para llegar a lo que predice el perfil del barrio, el votante del PSOE que ya está pasando al PP y la abstención afín. La lista da más peso a las provincias con el último escaño en juego y a las secciones bisagra.`,
    body: `<div class="tiles"><div><small>Prioridad A</small><b>1.000</b><span>secciones · ${fmt(T.census_A)} electores</span></div>
      <div><small>Votos potenciales en A</small><b>${fmt(T.pot_A)}</b><span>${fmt(T.pot_A / 1000)} por sección de media</span></div>
      <div><small>Prioridad A + B</small><b>4.000</b><span>${fmt(T.census_AB)} electores</span></div>
      <div><small>Votos potenciales en A + B</small><b>${fmt(T.pot_AB)}</b><span>de ${fmt(T.pot)} en toda España</span></div></div>
    <div class="two"><div><h3>Acción recomendada en las secciones A y B</h3>${hbars(Object.keys(A).map(a => ({ label: AS[a], value: T.actions_AB[a], color: AC[a] })).sort((x, y) => y.value - x.value), { fmt: v => fmt(v), lab: 100 })}
      <table class="dense" style="margin-top:2mm"><tbody>${Object.entries(A).map(([k, v]) => `<tr><td class="l">${tag(k)}</td><td class="l wrap" style="white-space:normal">${esc(v)}</td></tr>`).join("")}</tbody></table></div>
      <div><h3>Secciones A y B por tipo de barrio</h3>${hbars(Object.entries(T.typ_AB).filter(([k]) => TL[k]).map(([k, v]) => ({ label: TL[k], value: v, color: GC.PP })).sort((x, y) => y.value - x.value), { fmt: v => fmt(v), lab: 110 })}
      <h3>Provincias con el último escaño en juego para el PP</h3><table class="dense"><thead><tr><th class="l">Provincia</th><th class="l">Escaño</th><th>Margen</th><th>Secc. A</th></tr></thead><tbody>
        ${seats.map(s => `<tr><td class="l">${esc(s.name)}</td><td class="l">${s.pp_holds ? "PP lo defiende de " + esc(s.proxima) : "PP a " + fmt(s.margin) + " de " + esc(s.ultima)}</td><td>${fmt(s.margin)}</td><td>${fmt(PRI.summary[Object.keys(PROV).find(p => PROV[p] === s.name)].A)}</td></tr>`).join("")}</tbody></table></div></div>
    ${list([
      `Las 1.000 secciones de prioridad A reúnen ${fmt(T.census_A)} electores (el ${pct(T.census_A / ALL.census * 100, 1)} del censo) y ${fmt(T.pot_A)} votos potenciales: concentrar ahí el esfuerzo rinde unos ${dec(T.pot_A / T.census_A * 1000, 0)} votos potenciales por cada 1.000 electores, frente a ${dec(T.pot / ALL.census * 1000, 0)} de media.`,
      `Con la participación en máximos, las bolsas que pesan son la persuasión, no la movilización: el votante transversal del PSOE (${fmt(T.trans)} votos potenciales en toda España), la recuperación del voto propio que se fue (${fmt(T.rec)}) y la brecha con el perfil (${fmt(T.gap)}); la abstención afín apenas suma ${fmt(T.aff)}.`,
      `<b>Tres cautelas ya aplicadas a la lista.</b> ${NOVOX23.length ? `En ${NOVOX23.map(p => esc(PROV[p])).join(" y ")}, donde VOX no tuvo votos en 2023, el voto que pasa del PP a VOX cuenta mucho menos: es voto de VOX que vuelve a su partido. ` : ""}En Ceuta y Melilla solo cuentan el perfil del barrio y la abstención afín, porque sus transferencias no son fiables.${PRI.review ? ` Y las ${fmt(PRI.review)} secciones con una mesa a revisar (capítulo 11) quedan fuera hasta que el escrutinio general confirme su resultado.` : ""}`])}` });

  const top = rows.slice(0, 30);
  page({ anchor: "prioridad-top", region: "13 · Prioridad", kicker: "Las 30 primeras de España", title: "Las secciones con más prioridad",
    body: `<table class="dense pv"><thead><tr><th>#</th><th class="l">Provincia</th><th class="l">Municipio · barrio</th><th>Secc.</th><th>Censo</th><th>PP</th><th>Esperado</th><th>Δ 2023</th><th>Votos pot.</th><th class="l">Acción</th></tr></thead><tbody>
      ${top.map(r => `<tr><td>${r.rank}</td><td class="l">${esc(r.pname)}</td><td class="l">${name(r)}</td><td>${r.sec}</td><td>${fmt(r.census)}</td><td>${pct(r.pp)}</td><td>${pct(r.pred)}</td><td class="${cls(r.dpp)}">${pp(r.dpp)}</td><td class="b">${fmt(r.pot)}</td><td class="l">${tag(r.action)}</td></tr>`).join("")}</tbody></table>
    <p class="note">«Esperado»: voto al PP que predice el perfil del barrio. La lista completa está en el anexo en Excel.</p>` });

  const sm = Object.entries(PRI.summary).map(([p, x]) => ({ p, ...x })).sort((a, b) => b.pot_AB - a.pot_AB);
  page({ anchor: "prioridad-provincias", region: "13 · Prioridad", kicker: "Resumen provincial", title: "Dónde está el potencial, provincia a provincia",
    body: `<table class="dense terr tiny"><thead><tr><th class="l">Provincia</th><th>A</th><th>B</th><th>Votos pot. A+B</th><th>Votos pot. totales</th>${Object.keys(A).map(a => `<th>${AS[a]}</th>`).join("")}<th class="l">Escaño en juego</th></tr></thead><tbody>
      ${sm.map(x => `<tr><td class="l b">${esc(x.name)}</td><td>${x.A}</td><td>${x.B}</td><td class="b">${fmt(x.pot_AB)}</td><td>${fmt(x.pot)}</td>${Object.keys(A).map(a => `<td>${x.actions[a] || ""}</td>`).join("")}<td class="l">${x.seat ? (x.seat.pp_holds ? "Defender (" + fmt(x.seat.margin) + ")" : "A " + fmt(x.seat.margin) + " votos") : ""}</td></tr>`).join("")}</tbody></table>` });

  const provs = Object.keys(PRI.summary).sort((a, b) => PROV[a].localeCompare(PROV[b], "es"));
  const byId = {}; rows.forEach(r => { byId[r.id] = r; });
  const blocks = provs.map(p => {
    const x = PRI.summary[p], lst = x.top.slice(0, 8).map(id => byId[id]);
    return { rows: 2 + lst.length, html: `<div class="pblock"><div class="phead"><b>${esc(x.name)}</b><span>${x.A} ${x.A === 1 ? "sección" : "secciones"} A · ${x.B} B · ${fmt(x.pot_AB)} votos potenciales en A+B${x.seat ? ` · <b style="color:${C.coral}">último escaño en juego (${fmt(x.seat.margin)} votos)</b>` : ""}</span></div>
      <table class="dense pv"><tbody>${lst.map(r => `<tr><td style="width:4%">${r.rank_prov}</td><td class="l" style="width:34%">${name(r)}</td><td style="width:8%">${r.sec}</td><td style="width:8%">${fmt(r.census)}</td><td style="width:8%">${pct(r.pp)}</td><td style="width:8%" class="${cls(r.dpp)}">${pp(r.dpp)}</td><td class="b" style="width:7%">${fmt(r.pot)}</td><td class="l">${tag(r.action)}</td></tr>`).join("")}</tbody></table></div>` };
  });
  const pagesB = []; let cur = [], used = 0; const CAP = 46;
  blocks.forEach(b => { if (used + b.rows > CAP && cur.length) { pagesB.push(cur); cur = []; used = 0; } cur.push(b); used += b.rows; });
  if (cur.length) pagesB.push(cur);
  pagesB.forEach((bl, i) => page({ anchor: i ? null : "prioridad-detalle", region: "13 · Prioridad", kicker: `Detalle provincial (${i + 1} de ${pagesB.length})`, title: i ? "Las 8 primeras secciones de cada provincia (cont.)" : "Las 8 primeras secciones de cada provincia",
    lead: i ? "" : "Columnas: rango provincial, municipio y barrio, sección (distrito-sección), censo, voto al PP en 2026, variación frente a 2023, votos potenciales y acción recomendada.",
    body: bl.map(b => b.html).join("") }));
}


// ═════════ 14 · Del barrio al escaño ═════════
function provMap(fill) {
  const g = JSON.parse(fs.readFileSync(path.join(ROOT, "elecciones/static/elecciones/data/provinces.geojson"), "utf8"));
  const shift = f => ["35", "38"].includes(f.properties.code);
  const tr = (c, f) => shift(f) ? [c[0] + 4.3, c[1] + 6.9] : c;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  g.features.forEach(f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).forEach(pp => pp.forEach(r => r.forEach(c0 => { const c = tr(c0, f); x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }))));
  const cos = Math.cos(40 * Math.PI / 180), k = 100, W = (x1 - x0) * cos * k, H = (y1 - y0) * k;
  const P = (c0, f) => { const c = tr(c0, f); return ((c[0] - x0) * cos * k).toFixed(1) + "," + ((y1 - c[1]) * k).toFixed(1); };
  let o = "";
  g.features.forEach(f => { const d = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).map(pp => pp.map(r => "M" + r.map(c => P(c, f)).join("L") + "Z").join("")).join("");
    o += `<path d="${d}" fill="${fill(f.properties.code)}" stroke="#fff" stroke-width="0.6"/>`; });
  const a = P([-18.4, 29.6], { properties: { code: "35" } }).split(","), b = P([-13.2, 27.5], { properties: { code: "35" } }).split(",");
  o += `<rect x="${a[0]}" y="${a[1]}" width="${b[0] - a[0]}" height="${b[1] - a[1]}" fill="none" stroke="#8A97A6" stroke-width="0.8"/>`;
  return `<svg viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" width="100%" xmlns="http://www.w3.org/2000/svg">${o}</svg>`;
}
function chEscanos() {
  if (!ESC) return;
  const B = ESC.base, SC = ESC.scen, PV = ESC.prov, POT = ESC.pot;
  const BL = { DER: "Derecha", IZQ: "Izquierda", NACI: "Nac. izquierda", NACD: "Nac. centro-derecha", OTR: "Otros" };
  const BC = { DER: "#1F6FB2", IZQ: "#E3001B", NACI: "#F5A623", NACD: "#00B3A4", OTR: "#9AA5B1" };
  const thr = ESC.swing_threshold;
  const dS = (v, b) => { const d = v - b; return d ? `<span class="${d > 0 ? "pos" : "neg"}">${d > 0 ? "+" : "−"}${Math.abs(d)}</span>` : `<span class="mut">=</span>`; };
  page({ anchor: "escanos", label: "14 · Del barrio al escaño", region: "14 · Escaños", chapter: "Del barrio al escaño", chapterSmall: "Capítulo 14",
    kicker: "Escenarios de escaños por bloques", title: "Qué mueve escaños cuando la participación ya está en máximos",
    lead: `Simulaciones de «qué pasaría si» sobre el recuento provisional: se mueven votos sección a sección y se reparten de nuevo los escaños de cada provincia. La base reproduce los 350 escaños oficiales. Con un ${pct(ALL.part)} de participación queda poco por movilizar: el margen para crecer está en cómo se reparte el voto. No incluye el voto exterior.`,
    body: `<div class="tiles"><div><small>Derecha (PP + VOX + SALF)</small><b>${B.blocs.DER}</b><span>${B.blocs.DER - 176 >= 0 ? "+" : ""}${B.blocs.DER - 176} sobre la mayoría absoluta</span></div>
      <div><small>Izquierda + nacionalistas</small><b>${B.blocs.IZQ + B.blocs.NACI + B.blocs.NACD}</b><span>izquierda ${B.blocs.IZQ} · nac. ${B.blocs.NACI + B.blocs.NACD}</span></div>
      <div><small>La mayoría cae si la derecha cede</small><b>${thr != null ? dec(thr, 1) + " pts" : "—"}</b><span>de voto válido a la izquierda en cada provincia</span></div>
      <div><small>PP solo</small><b>${B.party.PP}</b><span>a ${176 - B.party.PP} de la mayoría absoluta</span></div></div>
    <h3>Margen de la mayoría: escaños de cada bloque si la derecha cede votos a la izquierda</h3>
    ${lineChart([{ label: "Derecha", color: BC.DER, values: ESC.swing.map(x => x.der) }, { label: "Izquierda + nac.", color: BC.IZQ, values: ESC.swing.map(x => x.izq + x.naci + x.nacd) },
      { label: "176", color: "#8A97A6", values: ESC.swing.map(() => 176), dash: true }], { xlabels: ESC.swing.map(x => (x.x > 0 ? "+" : "") + dec(x.x, 1).replace(",0", "")), min: 140, max: 210, step: 10, h: 170, xtitle: "Puntos de voto válido que la derecha cede a la izquierda (negativo: los gana)" })}
    <table class="dense"><thead><tr><th>Puntos</th><th>Derecha</th><th>PP</th><th>VOX</th><th>Izquierda</th><th>PSOE</th><th>Nac.</th><th class="l">Provincias donde la derecha pierde escaño</th></tr></thead><tbody>
      ${ESC.swing.filter(x => x.x >= 0 && x.x <= 4).map(x => `<tr${x.x === thr ? ' class="hl"' : ""}><td>${x.x > 0 ? "+" : ""}${dec(x.x, 1)}</td><td class="b">${x.der}</td><td>${x.pp}</td><td>${x.vox}</td><td>${x.izq}</td><td>${x.psoe}</td><td>${x.naci + x.nacd}</td><td class="l" style="white-space:normal;font-size:7pt">${esc(x.lost.slice(0, 12).join(", "))}${x.lost.length > 12 ? "…" : ""}</td></tr>`).join("")}</tbody></table>
    ${list([
      thr != null ? `<b>La mayoría de la derecha resiste hasta un traslado de ${dec(thr - 0.5, 1)} puntos</b> y se pierde con ${dec(thr, 1)}: es un colchón ${thr <= 2 ? "estrecho" : "razonable"}, unos ${fmt(Math.round(thr / 100 * Object.values(ALL.votes).reduce((a, b) => a + b, 0) / 10000) * 10000)} votos en toda España.` : "La mayoría de la derecha resiste todos los traslados simulados.",
      `Los primeros escaños que caen son los de las provincias con el último escaño más ajustado; la tabla muestra el orden.`])}` });

  const es2 = t => String(t).replace(/(\d)\.(\d)/g, "$1,$2").replace(/(^|[\s(])-(\d)/g, "$1−$2").replace(/\b(\d)(\d{3})\b/g, (m, a, b) => +m >= 2015 && +m <= 2030 ? m : a + "." + b);
  const rows = SC.map(r => `<tr><td class="l" style="white-space:normal">${esc(r.title)}<br><span class="mut">${esc(r.key === "defensa" ? `${es2(r.variant)} frágiles comparables (de ${fmt(R.pp.fragile.n)})` : r.variant === r.title || r.title.toLowerCase().endsWith(r.variant.toLowerCase()) ? "" : es2(r.variant))}</span></td><td>${r.party.PP || 0} ${dS(r.party.PP || 0, B.party.PP)}</td><td>${r.party.VOX || 0} ${dS(r.party.VOX || 0, B.party.VOX)}</td><td>${r.party.SALF || 0}</td><td>${r.party.PSOE || 0} ${dS(r.party.PSOE || 0, B.party.PSOE)}</td><td>${r.party.SUMAR || 0} ${dS(r.party.SUMAR || 0, B.party.SUMAR || 0)}</td><td class="b sep">${r.blocs.DER} ${dS(r.blocs.DER, B.blocs.DER)}</td><td>${r.blocs.IZQ} ${dS(r.blocs.IZQ, B.blocs.IZQ)}</td><td>${r.blocs.NACI + r.blocs.NACD}</td><td class="l" style="white-space:normal;font-size:6.8pt">${esc(r.changes.slice(0, 5).map(c => c.name + " (" + Object.entries(c.diff).map(([k, v]) => (GL[k] || k) + " " + (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v)).join(", ") + ")").join("; "))}${r.changes.length > 5 ? "…" : ""}</td></tr>`);
  const head = `<thead><tr><th class="l">Escenario</th><th>PP</th><th>VOX</th><th>SALF</th><th>PSOE</th><th>Sumar/FA</th><th class="sep">Derecha</th><th>Izq.</th><th>Nac.</th><th class="l">Provincias que cambian</th></tr></thead>`;
  const baseRow = `<tr class="hl"><td class="l">Base: recuento provisional</td><td>${B.party.PP}</td><td>${B.party.VOX}</td><td>${B.party.SALF || 0}</td><td>${B.party.PSOE}</td><td>${B.party.SUMAR || 0}</td><td class="sep">${B.blocs.DER}</td><td>${B.blocs.IZQ}</td><td>${B.blocs.NACI + B.blocs.NACD}</td><td></td></tr>`;
  const find = (k, v) => SC.find(r => r.key === k && (!v || r.variant.startsWith(v)));
  const P23 = find("part23", "participación"), U1 = find("unidad", "suma"), D7 = find("defensa"), PV50 = find("pp_vox", "50"), PV100 = find("pp_vox", "100"), S3 = find("salf", "vuelve"), S3pp = find("salf", "todo al PP"), T2 = find("psoe_pp", "+2"), C25 = find("campo", "secciones A y B, conversión 25");
  const half = Math.ceil(rows.length / 2);
  page({ anchor: "escanos-escenarios", region: "14 · Escaños", kicker: "Los escenarios, uno a uno", title: "Qué gana y qué arriesga el PP en cada escenario",
    lead: "Escaños de cada partido y bloque, y diferencia con la base. «Provincias que cambian»: dónde y para quién. Algunas intensidades dan el mismo reparto porque los votos movidos no llegan a cambiar el siguiente escaño.",
    body: `<table class="dense pv">${head}<tbody>${baseRow}${rows.slice(0, half).join("")}</tbody></table>` });
  page({ anchor: "escanos-escenarios2", region: "14 · Escaños", kicker: "Los escenarios, uno a uno (cont.)", title: "Qué gana y qué arriesga el PP en cada escenario (cont.)",
    body: `<table class="dense pv">${head}<tbody>${baseRow}${rows.slice(half).join("")}</tbody></table>
    ${list([
      PV50 ? `<b>Recuperar votos de VOX da escaños al PP, pero casi no al bloque:</b> con la mitad de su fuga a VOX, el PP pasa a ${PV50.party.PP} (${dS(PV50.party.PP, B.party.PP)}) y la derecha queda en ${PV50.blocs.DER}${PV100 ? `; con toda, ${PV100.party.PP} y ${PV100.blocs.DER}` : ""}.` : null,
      S3 ? `<b>El voto de SALF apenas cambia el reparto:</b> si volviera a su origen, la derecha tendría ${S3.blocs.DER} (${dS(S3.blocs.DER, B.blocs.DER)})${S3pp ? `; si fuera todo al PP, ${S3pp.blocs.DER} y el PP ${S3pp.party.PP}` : ""}.` : null,
      T2 ? `<b>El votante transversal del PSOE es la palanca que suma al bloque:</b> dos puntos más de trasvase PSOE → PP dan al PP ${T2.party.PP} (${dS(T2.party.PP, B.party.PP)}) y a la derecha ${T2.blocs.DER} (${dS(T2.blocs.DER, B.blocs.DER)}).` : null,
      P23 ? `<b>Si la participación volviera a la de 2023</b> (${pct(P23.turnout_after)} frente a ${pct(P23.turnout_before)}), la derecha quedaría en ${P23.blocs.DER} (${dS(P23.blocs.DER, B.blocs.DER)}), el PP en ${P23.party.PP} y VOX en ${P23.party.VOX}: la movilización de 2026 sumó votos sobre todo a VOX y al PSOE, aunque el PSOE pierde cuota donde más sube la participación porque allí también pierde más votantes propios (capítulo 4).` : null,
      U1 ? `<b>La unidad de la izquierda alternativa apenas mueve el tablero:</b> con una sola lista, la izquierda tendría ${U1.blocs.IZQ} (${dS(U1.blocs.IZQ, B.blocs.IZQ)}) y la derecha ${U1.blocs.DER} (${dS(U1.blocs.DER, B.blocs.DER)}); ${U1.changes.length ? "solo cambia " + U1.changes.map(c => c.name).join(", ") + ", y el escaño se reparte dentro de la propia izquierda" : "no cambia ninguna provincia"}.` : null,
      D7 ? `<b>Defensa:</b> si VOX gana 2 puntos al PP en sus secciones frágiles, el PP sigue en ${D7.party.PP} (${dS(D7.party.PP, B.party.PP)}) y la derecha en ${D7.blocs.DER}.` : null,
      C25 ? `<b>Trabajo de campo:</b> convertir un 25 % de los votos potenciales de las secciones A y B lleva al PP a ${C25.party.PP} (${dS(C25.party.PP, B.party.PP)}) con unos ${fmt(C25.moved)} votos movidos.` : null])}` });

  if (P23) page({ anchor: "escanos-participacion", region: "14 · Escaños", kicker: "La participación, en detalle", title: "¿Qué pasa si la participación vuelve a la de 2023?",
    lead: "Cada sección vuelve a su participación de julio de 2023. Los votantes que se pierden son los que en 2026 llegaron desde la abstención o como nuevos electores, no una parte proporcional de cada partido.",
    body: `<div class="tiles"><div><small>Participación 2026</small><b>${pct(P23.turnout_before)}</b><span>residentes</span></div><div><small>Con la de 2023</small><b>${pct(P23.turnout_after)}</b><span>${fmt(P23.removed)} votantes menos</span></div>
      <div><small>Derecha</small><b>${P23.blocs.DER}</b><span>${dS(P23.blocs.DER, B.blocs.DER)} escaños</span></div><div><small>Izquierda + nac.</small><b>${P23.blocs.IZQ + P23.blocs.NACI + P23.blocs.NACD}</b><span>${dS(P23.blocs.IZQ + P23.blocs.NACI + P23.blocs.NACD, B.blocs.IZQ + B.blocs.NACI + B.blocs.NACD)} escaños</span></div></div>
    <div class="two"><div><h3>Votos que se pierden, por partido (miles)</h3>${hbars(Object.entries(P23.removed_by).map(([k, v]) => ({ label: OL[k] || k, value: v / 1000, color: OC[k] || C.grey })).sort((a, b) => b.value - a.value), { fmt: v => dec(v, 0), lab: 90 })}</div>
      <div><h3>Escaños que cambian</h3><table class="dense"><tbody>${P23.changes.map(c => `<tr><td class="l">${esc(c.name)}</td><td class="l">${Object.entries(c.diff).map(([k, v]) => `${esc(GL[k] || k)} ${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`).join(" · ")}</td></tr>`).join("") || '<tr><td class="l mut">Ninguno</td></tr>'}</tbody></table></div></div>
    ${list([`De los ${fmt(P23.removed)} votantes que dejarían de votar, ${fmt(P23.removed_by.VOX || 0)} serían de VOX, ${fmt(P23.removed_by.PSOE || 0)} del PSOE y ${fmt(P23.removed_by.PP || 0)} del PP: la movilización excepcional de 2026 sostiene sobre todo a VOX y al PSOE (el resto hasta el total son votos en blanco).`,
      `Para el PP es el escenario más favorable: su electorado es el más fiel y el que menos depende de la nueva participación.`,
      `<b>Cautela:</b> es el escenario más sensible a la estimación de las transferencias, porque depende de cuántos antiguos abstencionistas votaron a cada partido (el flujo abstención → PSOE, por ejemplo, tiene un margen de ±1 punto, unos 80.000 votos). La dirección del resultado es robusta; su tamaño exacto, no.`])}` });

  // coste del siguiente escaño
  const prov = Object.entries(PV).map(([p, x]) => ({ p, ...x, pot: POT[p] || {} }));
  const minCost = x => Math.min(...[x.pp_from_vox, x.pp_from_psoe].filter(v => v != null));
  const col = v => v == null || !isFinite(v) ? "#EEF1F4" : v < 1000 ? "#0B4F8A" : v < 3000 ? "#2F78B5" : v < 7000 ? "#74A9D6" : v < 15000 ? "#B8D3EC" : "#E6EEF6";
  const reach = x => { const c = minCost(x), pt = (x.pot.AB || 0); return !isFinite(c) ? "—" : c <= pt * 0.25 ? "<b style=\"color:" + C.green + "\">Al alcance</b>" : c <= pt * 0.5 ? "Exigente" : "Difícil"; };
  const byName = prov.slice().sort((a, b) => a.name.localeCompare(b.name, "es"));
  page({ anchor: "escanos-coste", region: "14 · Escaños", kicker: "Coste del siguiente escaño del PP", title: "Dónde está el siguiente diputado más barato",
    lead: "Votos mínimos que el PP tendría que sumar para ganar un escaño más en cada provincia, según de dónde salgan: de VOX (no cambia el bloque), del PSOE (suma al bloque) o de la abstención.",
    body: `<div class="sx" style="grid-template-columns:82mm 1fr"><div>${provMap(c => PV[c] ? col(minCost(PV[c])) : "#eee")}
      <div class="legend">${[["< 1.000", "#0B4F8A"], ["1.000-3.000", "#2F78B5"], ["3.000-7.000", "#74A9D6"], ["7.000-15.000", "#B8D3EC"], ["> 15.000", "#E6EEF6"]].map(([t, c]) => `<span class="sw"><i style="background:${c}"></i>${t}</span>`).join("")}</div></div>
      <div><h3>Los 15 escaños más baratos para el PP</h3><table class="dense"><thead><tr><th class="l">Provincia</th><th>Esc. PP</th><th>De VOX</th><th>Del PSOE</th><th>Pot. A+B</th><th class="l">Valoración</th></tr></thead><tbody>
      ${prov.slice().sort((a, b) => minCost(a) - minCost(b)).slice(0, 15).map(x => `<tr><td class="l b">${esc(x.name)}</td><td>${x.pp_seats}</td><td>${fmt(x.pp_from_vox)}</td><td>${fmt(x.pp_from_psoe)}</td><td>${fmt(x.pot.AB)}</td><td class="l">${reach(x)}</td></tr>`).join("")}</tbody></table></div></div>
    ${list([`Sacar votos a VOX suele ser más barato para ganar un escaño del PP, pero solo redistribuye dentro del bloque; sacarlos al PSOE suele costar bastante más y es lo único que suma escaños a la mayoría.`,
      `La tabla completa de las 52 provincias, con el riesgo de perder el último escaño, está en las páginas siguientes y en el anexo en Excel.`])}` });
  const hp = Math.ceil(byName.length / 2);
  [byName.slice(0, hp), byName.slice(hp)].forEach((part, i) => page({ anchor: i ? "escanos-coste-prov2" : "escanos-coste-prov", region: "14 · Escaños", kicker: `Coste y riesgo por provincia (${i + 1} de 2)`,
    title: i ? "Ganar y perder un escaño, provincia a provincia (cont.)" : "Ganar y perder un escaño, provincia a provincia",
    lead: i ? "" : "Votos mínimos para que el PP gane un escaño más según su origen; para que la derecha gane uno (votos del PSOE al PP); y para que el PP pierda uno si cede votos a VOX o al PSOE.",
    body: `<table class="dense terr"><thead><tr><th class="l">Provincia</th><th>Esc.</th><th>PP</th><th>Der.</th><th>PP+1 de VOX</th><th>PP+1 del PSOE</th><th>PP+1 abstención</th><th>Der.+1</th><th>PP−1 a VOX</th><th>PP−1 al PSOE</th><th>Pot. A+B</th><th class="l">Valoración</th></tr></thead><tbody>
      ${part.map(x => `<tr><td class="l b">${esc(x.name)}</td><td>${x.seats}</td><td>${x.pp_seats}</td><td>${x.der_seats}</td><td>${fmt(x.pp_from_vox)}</td><td>${fmt(x.pp_from_psoe)}</td><td>${fmt(x.pp_from_abst)}</td><td>${fmt(x.der_from_psoe)}</td><td class="${(x.pp_risk_vox || 1e9) < 2000 ? "neg b" : ""}">${fmt(x.pp_risk_vox)}</td><td class="${(x.pp_risk_psoe || 1e9) < 2000 ? "neg b" : ""}">${fmt(x.pp_risk_psoe)}</td><td>${fmt(x.pot.AB)}</td><td class="l">${reach(x)}</td></tr>`).join("")}</tbody></table>
    ${i ? `<p class="note">En rojo, los escaños del PP que se perderían con menos de 2.000 votos. «—»: no hay escaño que ganar o perder por esa vía en esa provincia.</p>` : ""}` }));

  // curvas de rendimiento
  const C1 = ESC.curve_pp_psoe, C2 = ESC.curve_pp_vox, C3 = ESC.curve_der_psoe;
  const cv = (pts, color, label) => ({ label, color, values: pts.map(x => x.cum / 1000) });
  const n = Math.max(C1.length, C2.length, C3.length);
  const pad = a => a.concat(Array(n - a.length).fill(null));
  page({ anchor: "escanos-curvas", region: "14 · Escaños", kicker: "Curvas de rendimiento", title: "Cuántos votos cuestan 5, 10 o 15 escaños más",
    lead: "Escaños añadidos de uno en uno, siempre por la provincia donde el siguiente es más barato. Tres curvas: el PP sacando votos del PSOE, el PP sacando votos de VOX, y la derecha en su conjunto (votos del PSOE al PP).",
    body: `${lineChart([{ label: "PP desde el PSOE", color: GC.PSOE, values: pad(C1.map(x => x.cum / 1000)) }, { label: "PP desde VOX", color: GC.VOX, values: pad(C2.map(x => x.cum / 1000)) }, { label: "Derecha", color: GC.PP, values: pad(C3.map(x => x.cum / 1000)), dash: true }],
      { xlabels: Array.from({ length: n }, (_, i) => "+" + (i + 1)), unit: "k", min: 0, step: 20, h: 190, xtitle: "Escaños añadidos" })}
    <table class="dense pv"><thead><tr><th>#</th><th class="l">PP desde el PSOE</th><th>Votos</th><th>Acum.</th><th class="l sep">PP desde VOX</th><th>Votos</th><th>Acum.</th><th class="l sep">Derecha</th><th>Votos</th><th>Acum.</th></tr></thead><tbody>
      ${Array.from({ length: n }, (_, i) => `<tr><td>${i + 1}</td>${[C1, C2, C3].map((c, j) => c[i] ? `<td class="l${j ? " sep" : ""}">${esc(c[i].name)}</td><td>${fmt(c[i].cost)}</td><td class="b">${fmt(c[i].cum)}</td>` : `<td class="${j ? "sep" : ""}"></td><td></td><td></td>`).join("")}</tr>`).join("")}</tbody></table>
    ${list([C1.length >= 5 ? `Los cinco primeros escaños del PP desde el PSOE cuestan ${fmt(C1[4].cum)} votos bien colocados; diez, ${C1[9] ? fmt(C1[9].cum) : "—"}.` : null,
      C2.length >= 5 ? `Desde VOX, cinco escaños cuestan ${fmt(C2[4].cum)} votos, pero no amplían la mayoría del bloque.` : null])}` });

  // fichas de los escaños más baratos
  if (PRI) {
    const byId = {}; PRI.rows.forEach(r => { byId[r.id] = r; });
    const cheap = prov.slice().sort((a, b) => minCost(a) - minCost(b)).slice(0, 10);
    const AS = { recuperar_vox: "Recuperar", movilizar: "Movilizar", disputar_psoe: "Disputar al PSOE", ampliar: "Ampliar", defender: "Defender" };
    const AC = { recuperar_vox: GC.VOX, movilizar: C.teal, disputar_psoe: GC.PSOE, ampliar: GC.PP, defender: C.navy };
    const blocks = cheap.map(x => {
      const fromVox = (x.pp_from_vox || 1e9) <= (x.pp_from_psoe || 1e9);
      const want = fromVox ? ["recuperar_vox", "ampliar"] : ["disputar_psoe", "ampliar"];
      const secs = PRI.rows.filter(r => r.prov === x.p && r.tier && want.includes(r.action)).slice(0, 6);
      return `<div class="pblock"><div class="phead"><b>${esc(x.name)}</b><span>PP ${x.pp_seats} de ${x.seats} · siguiente escaño: ${fmt(minCost(x))} votos ${fromVox ? "de VOX" : "del PSOE"} · potencial A+B ${fmt(x.pot.AB)} · ${reach(x)}</span></div>
        <table class="dense pv"><tbody>${secs.map(r => `<tr><td style="width:8%">${r.tier}</td><td class="l" style="width:40%">${esc(r.muni)}${r.barrio ? ` · <span class="mut">${esc(r.barrio)}</span>` : ""}</td><td style="width:9%">${r.sec}</td><td style="width:9%">${fmt(r.census)}</td><td style="width:9%">${pct(r.pp)}</td><td class="b" style="width:8%">${fmt(r.pot)}</td><td class="l"><span class="st" style="color:${AC[r.action]}">${AS[r.action]}</span></td></tr>`).join("") || '<tr><td class="l mut">Sin secciones prioritarias de ese tipo</td></tr>'}</tbody></table></div>`;
    });
    const h2 = Math.ceil(blocks.length / 2);
    [blocks.slice(0, h2), blocks.slice(h2)].forEach((bl, i) => page({ anchor: i ? null : "escanos-fichas", region: "14 · Escaños", kicker: `Del escaño al barrio (${i + 1} de 2)`, title: i ? "Las secciones de los escaños más baratos (cont.)" : "Las secciones de los escaños más baratos",
      lead: i ? "" : "Para los diez escaños más baratos del PP, las secciones prioritarias de la provincia que mejor encajan con la vía más barata (recuperar o ampliar si los votos salen de VOX; disputar al PSOE o ampliar si salen del PSOE). Columnas: prioridad, municipio y barrio, sección, censo, voto al PP, votos potenciales y acción.",
      body: bl.join("") }));
  }
}

// ═════════ 15 · Melilla, mesa a mesa ═════════
function scatter(pts, o) {
  // pts: [{x, y, color, label}] · o: {xl, yl, fx, fy, fit, h}
  const W = 270, H = o.h || 170, l = 34, r = 8, t = 8, b = 26;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const pad = (a, z) => { const s = (z - a) || 1; return [a - s * 0.06, z + s * 0.06]; };
  const [x0, x1] = pad(Math.min(...xs), Math.max(...xs)), [y0, y1] = pad(Math.min(...ys, o.y0 != null ? o.y0 : Infinity), Math.max(...ys));
  const X = v => l + (v - x0) / (x1 - x0) * (W - l - r), Y = v => H - b - (v - y0) / (y1 - y0) * (H - t - b);
  const fx = o.fx || (v => dec(v, 0)), fy = o.fy || (v => dec(v, 0));
  let s = "";
  for (let i = 0; i <= 4; i++) {
    const yv = y0 + (y1 - y0) * i / 4, xv = x0 + (x1 - x0) * i / 4;
    s += `<line x1="${l}" x2="${W - r}" y1="${Y(yv)}" y2="${Y(yv)}" stroke="#E6EAEF" stroke-width=".6"/><text x="${l - 3}" y="${Y(yv) + 2.5}" text-anchor="end" font-size="6.6" fill="#7A8796">${fy(yv)}</text>`;
    s += `<text x="${X(xv)}" y="${H - b + 9}" text-anchor="middle" font-size="6.6" fill="#7A8796">${fx(xv)}</text>`;
  }
  if (y0 < 0 && y1 > 0) s += `<line x1="${l}" x2="${W - r}" y1="${Y(0)}" y2="${Y(0)}" stroke="#8A97A6" stroke-width=".7"/>`;
  if (o.fit !== false && pts.length > 3) {
    const mx = xs.reduce((a, v) => a + v, 0) / xs.length, my = ys.reduce((a, v) => a + v, 0) / ys.length;
    const k = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / (pts.reduce((a, p) => a + (p.x - mx) ** 2, 0) || 1);
    s += `<line x1="${X(x0)}" y1="${Y(my + k * (x0 - mx))}" x2="${X(x1)}" y2="${Y(my + k * (x1 - mx))}" stroke="#3D4B5C" stroke-width=".8" stroke-dasharray="3 2"/>`;
  }
  pts.forEach(p => { s += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="${p.r || 2.6}" fill="${p.color || C.teal}" fill-opacity=".8" stroke="#fff" stroke-width=".5"/>`;
    if (p.label) s += `<text x="${(X(p.x) + 4).toFixed(1)}" y="${(Y(p.y) + 2.2).toFixed(1)}" font-size="6" fill="#3D4B5C">${esc(p.label)}</text>`; });
  s += `<text x="${(l + W - r) / 2}" y="${H - 3}" text-anchor="middle" font-size="7" fill="#4A5868">${esc(o.xl || "")}</text>`;
  s += `<text x="8" y="${(t + H - b) / 2}" text-anchor="middle" font-size="7" fill="#4A5868" transform="rotate(-90 8 ${(t + H - b) / 2})">${esc(o.yl || "")}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter,Arial">${s}</svg>`;
}
function gbars(cats, series, o) {
  // barras verticales agrupadas para media página, con el valor encima
  o = o || {}; const W = 270, H = o.h || 130, l = 6, r = 4, t = 12, b = 16;
  const mx = Math.max(...series.flatMap(x => x.values)) * 1.08, gw = (W - l - r) / cats.length, bw = Math.min(11, (gw - 4) / series.length);
  let s = `<line x1="${l}" x2="${W - r}" y1="${H - b}" y2="${H - b}" stroke="#8A97A6" stroke-width=".7"/>`;
  cats.forEach((c, i) => { const x0 = l + i * gw + (gw - bw * series.length) / 2;
    series.forEach((se, j) => { const v = se.values[i], h = v / mx * (H - t - b);
      s += `<rect x="${(x0 + j * bw).toFixed(1)}" y="${(H - b - h).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${h.toFixed(1)}" fill="${se.color}" rx="1"/>`;
      if (o.labels !== false && (series.length < 3 || j !== 1)) s += `<text x="${(x0 + j * bw + (bw - 1) / 2).toFixed(1)}" y="${(H - b - h - 2).toFixed(1)}" text-anchor="middle" font-size="5.6" fill="#3D4B5C">${dec(v, 0)}</text>`; });
    s += `<text x="${(l + i * gw + gw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="7" fill="#4A5868">${esc(c)}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter,Arial">${s}</svg>`;
}
function melMap(fill, o) {
  o = o || {};
  const feats = geo("52").features;
  let X0 = 1e9, X1 = -1e9, Y0 = 1e9, Y1 = -1e9;
  const rings = f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates);
  feats.forEach(f => rings(f).forEach(p => p.forEach(r => r.forEach(c => { X0 = Math.min(X0, c[0]); X1 = Math.max(X1, c[0]); Y0 = Math.min(Y0, c[1]); Y1 = Math.max(Y1, c[1]); }))));
  const cos = Math.cos((Y0 + Y1) / 2 * Math.PI / 180), k = 4000;
  const W = (X1 - X0) * cos * k, H = (Y1 - Y0) * k;
  const P = c => [((c[0] - X0) * cos * k), ((Y1 - c[1]) * k)];
  let s = "";
  feats.forEach(f => { const d = rings(f).map(p => p.map(r => "M" + r.map(c => P(c).map(v => v.toFixed(1)).join(",")).join("L") + "Z").join("")).join("");
    s += `<path d="${d}" fill="${fill(f.properties.c)}" stroke="#fff" stroke-width="${W / 420}" fill-rule="evenodd"/>`; });
  if (o.labels) feats.forEach(f => { const r = rings(f).map(p => p[0]).sort((a, b) => b.length - a.length)[0]; let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length - 1; i++) { const [x0, y0] = P(r[i]), [x1, y1] = P(r[i + 1]), g = x0 * y1 - x1 * y0; a += g; cx += (x0 + x1) * g; cy += (y0 + y1) * g; }
    const c = f.properties.c; s += `<text x="${(cx / (3 * a)).toFixed(1)}" y="${(cy / (3 * a) + W / 160).toFixed(1)}" text-anchor="middle" font-size="${W / 50}" font-family="Inter,Arial" font-weight="600" fill="${o.labelColor ? o.labelColor(c) : "#1C2B3A"}">${+c.slice(5, 7)}·${c.slice(8)}</text>`; });
  (o.points || []).forEach(p => { const [x, y] = P([p.lon, p.lat]); s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${W / 150}" fill="${p.color}" stroke="#fff" stroke-width="${W / 900}"/>`; });
  return `<svg viewBox="0 0 ${W.toFixed(0)} ${H.toFixed(0)}" width="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" style="max-height:${o.maxh || 78}mm;display:block;margin:0 auto">${s}</svg>`;
}
const seqCol = (v, lo, hi, hex) => v == null ? "#F1F3F5" : tint(hex, (v - lo) / (hi - lo));
function chMelilla() {
  const M = MEL, T26 = M.totals["2026"], T23 = M.totals["2023"], rows = M.rows, ms = M.mesas;
  const val26 = T26.v - T26.n, val23 = T23.v - T23.n;
  const unitOf = c => (c === "5200108001" || c === "5200108002") ? "5200108001+002" : c;
  const byId = {}; rows.forEach(r => { byId[r.id] = r; });
  const R_ = c => byId[unitOf(c)];
  const hi = r => r.dist === "04" || r.dist === "05";
  const sum = (a, f) => a.reduce((t, x) => t + (f(x) || 0), 0);
  const g = (o, k) => (o && o[k]) || 0;
  const vt = (y, k) => g(M.totals[y].g, k);
  const dPsoe = vt("2026", "PSOE") - vt("2023", "PSOE"), dVot = T26.v - T23.v;
  const lost = vt("2023", "CPM") + vt("2023", "SUMAR") + Math.max(0, vt("2023", "OTROS") - vt("2026", "OTROS")) + Math.max(0, vt("2023", "VOX") - vt("2026", "VOX"));
  const minNew = dPsoe - lost;
  const H = rows.filter(hi), O = rows.filter(r => !hi(r));
  const agg = a => { const c = sum(a, r => r.c), v = sum(a, r => r.v), pc = sum(a, r => r.pc), pv = sum(a, r => r.pv); const V = k => sum(a, r => g(r.votes, k)), PV = k => sum(a, r => g(r.pvotes, k));
    return { c, v, pc, pv, part: v / c * 100, ppart: pv / pc * 100, V, PV }; };
  const AH = agg(H), AO = agg(O);
  const short = t => t.replace(/^Barrio (de la |de los |del |de )?/, "").replace(/^Calle (de |del |de la )?/, "c/ ").replace(/^Avenida (de |del |de la )?/, "av. ").replace(/^Carretera (de |del )?/, "ctra. ");
  const secName = r => { const t = r.barrio ? short(r.barrio.split(" / ")[0]) : (r.calle ? short(r.calle.split(" / ")[0]) : "—"); return t.length > 22 ? t.slice(0, 21) + "…" : t; };
  const dC = { "01": "#8E7CC3", "02": "#5AA7C9", "03": "#E0A100", "04": "#E4572E", "05": "#B2182B", "06": "#2E9E6B", "07": "#1F6FB2", "08": "#0E2A47" };
  const dLegend = legend(Object.keys(dC).map(d => [dC[d], "Distrito " + +d]));
  const REG = BOOK ? "15 · Melilla" : "Melilla";
  const bloc23 = r => g(r.psh, "PSOE") + g(r.psh, "CPM") + g(r.psh, "SUMAR");
  const ec = M.extra_cor;

  // 1 · resumen
  const candRows = [["PSOE", "PSOE"], ["PP", "PP"], ["VOX", "VOX"], ["CPM", "Coalición por Melilla"], ["SUMAR", "Sumar"], ["SALF", "SALF"], ["OTROS", "Otras candidaturas"]];
  page({ anchor: "melilla", label: "15 · Melilla, mesa a mesa", region: REG, chapter: "Melilla, mesa a mesa", chapterSmall: BOOK ? "Capítulo 15" : "Informe postelectoral 29N · Análisis territorial",
    kicker: "Qué ha pasado en Melilla", title: "El PSOE triplica sus votos y la participación sube 21 puntos",
    lead: `Melilla es la circunscripción donde más cambia el resultado frente a julio de 2023. Este capítulo recorre sus ${ms.length} mesas, ${rows.length + 1} secciones y 8 distritos censales, comprueba censos y participación hora a hora, y cruza el cambio con todos los indicadores del INE por sección y con los servicios de cada barrio.`,
    body: `<div class="tiles"><div style="border-top-color:${GC.PSOE}"><small>PSOE</small><b>${fmt(vt("2026", "PSOE"))}</b><span>votos · ${fmt(vt("2023", "PSOE"))} en 2023 (×${dec(vt("2026", "PSOE") / vt("2023", "PSOE"), 1)})</span></div>
      <div><small>Participación</small><b>${pct(T26.part)}</b><span>${pct(T23.part)} en 2023${M.hist["2019"] ? " · " + pct(M.hist["2019"][2] / 100) + " en nov. 2019" : ""}</span></div>
      <div style="border-top-color:${GC.PP}"><small>PP</small><b>${fmt(vt("2026", "PP"))}</b><span>votos · ${fmt(vt("2023", "PP"))} en 2023 (${pp((vt("2026", "PP") / vt("2023", "PP") - 1) * 100)} %)</span></div>
      <div><small>Votantes</small><b>+${fmt(dVot)}</b><span>${fmt(T26.v)} frente a ${fmt(T23.v)}</span></div></div>
    <div class="two" style="grid-template-columns:1.15fr 1fr;gap:6mm"><div><h3>Votos por candidatura</h3><table class="dense"><thead><tr><th class="l">Candidatura</th><th>2023</th><th>%</th><th>2026</th><th>%</th><th>Δ votos</th><th>Δ pts</th></tr></thead><tbody>
      ${candRows.map(([k, n]) => { const a = vt("2023", k), b = vt("2026", k); return `<tr><td class="l">${dot(GC[k] || (k === "CPM" ? "#00897B" : "#9AA5B1"))}${n}</td><td>${a ? fmt(a) : "—"}</td><td>${a ? pct(a / val23 * 100) : "—"}</td><td class="b">${b ? fmt(b) : "<span class=\"mut\">no concurre</span>"}</td><td class="b">${b ? pct(b / val26 * 100) : "—"}</td><td class="${cls(b - a)}">${b - a > 0 ? "+" : ""}${fmt(b - a)}</td><td class="${cls(b / val26 - a / val23)}">${pp(b / val26 * 100 - a / val23 * 100)}</td></tr>`; }).join("")}
      <tr class="hl"><td class="l">Votantes</td><td>${fmt(T23.v)}</td><td>${pct(T23.part)}</td><td>${fmt(T26.v)}</td><td>${pct(T26.part)}</td><td class="pos">+${fmt(dVot)}</td><td class="pos">${pp(T26.part - T23.part)}</td></tr>
      <tr><td class="l">Censo (residentes)</td><td>${fmt(T23.c)}</td><td></td><td>${fmt(T26.c)}</td><td></td><td>+${fmt(T26.c - T23.c)}</td><td>${pp((T26.c / T23.c - 1) * 100)} %</td></tr></tbody></table>
      <p class="note">«Otras» en 2023: PACMA, Por un Mundo Más Justo y Recortes Cero; en 2026, Frente Obrero. Porcentajes sobre voto válido. Sin voto CERA.</p></div>
      <div><h3>Dónde se concentra el cambio</h3><table class="dense pv"><thead><tr><th class="l">Zona</th><th>Censo</th><th>Partic. 23</th><th>Partic. 26</th><th>Votos PSOE 23</th><th>Votos PSOE 26</th><th>Δ</th></tr></thead><tbody>
      ${[["Distritos 4 y 5", AH], ["Resto", AO]].map(([n, a]) => `<tr><td class="l b">${n}</td><td>${fmt(a.c)}</td><td>${pct(a.ppart)}</td><td class="b">${pct(a.part)}</td><td>${fmt(a.PV("PSOE"))}</td><td class="b">${fmt(a.V("PSOE"))}</td><td class="pos">+${fmt(a.V("PSOE") - a.PV("PSOE"))}</td></tr>`).join("")}</tbody></table>
      ${list([
        `<b>Dos Melillas:</b> los distritos 4 y 5 tienen el ${pct(AH.c / T26.c * 100, 0)} del censo y aportan el ${pct((AH.V("PSOE") - AH.PV("PSOE")) / dPsoe * 100, 0)} de los votos que gana el PSOE; su participación se duplica (${pct(AH.ppart, 0)} → ${pct(AH.part, 0)}).`,
        `<b>En el resto también sube:</b> ${pp(AO.part - AO.ppart)} puntos de participación y el PSOE pasa de ${fmt(AO.PV("PSOE"))} a ${fmt(AO.V("PSOE"))} votos, pero el PP sigue por delante (${fmt(AO.V("PP"))}).`,
        `<b>Cambia la oferta:</b> Coalición por Melilla (${fmt(vt("2023", "CPM"))} votos en 2023, hasta el 30 % en la Cañada de Hidum) y Sumar (${fmt(vt("2023", "SUMAR"))}) no concurren en 2026.`])}</div></div>
    ${list([
      `<b>Lo que dicen los datos:</b> la subida es generalizada en las ${ms.filter(m => m.dist === "04" || m.dist === "05").length} mesas de los distritos 4 y 5, no cosa de unas pocas; llega durante la jornada y no en el voto tardío o por correo; el censo es coherente con la población; y sigue casi al milímetro el mapa del paro, la pobreza y la abstención de 2023.`,
      `<b>Lo que no pueden decir:</b> por qué se movilizó ese electorado. Los datos describen el dónde y el cuándo; el porqué exige información que no está en el recuento.`])}` });

  // 2 · mapas
  const dPs = c => { const r = R_(c); return r ? r.d.PSOE : null; }, dPa = c => { const r = R_(c); return r ? r.d_part : null; };
  const win = (o) => Object.entries(o).filter(([k]) => k !== "OTROS").sort((a, b) => b[1] - a[1])[0][0];
  const wc = k => GC[k] || "#00897B";
  page({ anchor: "melilla-mapas", region: REG, kicker: "El mapa del cambio", title: "Dónde sube el PSOE y dónde sube la participación",
    lead: "Cada polígono es una sección censal. El mapa del PSOE y el de la participación casi coinciden: el PSOE sube donde sube la participación. Los números son distrito·sección (5·06 es la sección 006 del distrito 5).",
    body: `<div class="sx maps2" style="grid-template-columns:1.5fr 1fr;gap:6mm"><div><h3>Variación del PSOE frente a 2023 (puntos)</h3>${melMap(c => seqCol(dPs(c), 5, 50, GC.PSOE), { maxh: 150, labels: true, labelColor: c => (dPs(c) || 0) > 30 ? "#fff" : "#1C2B3A" })}<div class="legend"><span>+5</span><i class="grad" style="background:linear-gradient(90deg,${tint(GC.PSOE, 0)},${tint(GC.PSOE, 1)})"></i><span>+50 pts</span></div></div>
      <div><h3>Variación de la participación (pts)</h3>${melMap(c => seqCol(dPa(c), 8, 38, C.navy), { maxh: 62 })}<div class="legend"><span>+8</span><i class="grad" style="background:linear-gradient(90deg,${tint(C.navy, 0)},${tint(C.navy, 1)})"></i><span>+38 pts</span></div>
      <h3 style="margin-top:3mm">Primera fuerza en 2023</h3>${melMap(c => { const r = R_(c); return r ? tint(wc(win(r.pvotes)), 0.75) : "#eee"; }, { maxh: 44 })}
      <h3 style="margin-top:3mm">Primera fuerza en 2026</h3>${melMap(c => { const r = R_(c); return r ? tint(wc(win(r.votes)), 0.75) : "#eee"; }, { maxh: 44 })}</div></div>
    ${legend([[tint(GC.PP, 0.75), "PP"], [tint(GC.PSOE, 0.75), "PSOE"]])}
    ${list([`El PSOE era primera fuerza en ${rows.filter(r => win(r.pvotes) === "PSOE").length} de las ${rows.length} secciones de este capítulo (las 44 de la ciudad, con la 08-001 y la 08-002 unidas) en 2023 y lo es en ${rows.filter(r => win(r.votes) === "PSOE").length} en 2026; el PP pasa de ${rows.filter(r => win(r.pvotes) === "PP").length} a ${rows.filter(r => win(r.votes) === "PP").length}.`,
      `La correlación entre la subida de la participación y la del PSOE por sección es de ${rr(ec.dpart_dpsoe)}; la de la abstención de 2023 con la subida del PSOE, de ${rr(ec.abst23_dpsoe)}: el PSOE crece donde menos se votó en 2023.`])}` });

  // 3 · distritos
  const DS = M.dists;
  page({ anchor: "melilla-distritos", region: REG, kicker: "Los ocho distritos censales", title: "Distrito a distrito",
    lead: "Los distritos del INE solo tienen número; los barrios son los que OpenStreetMap sitúa en cada uno (la lista no es exhaustiva). «Bloque 2023» suma PSOE, Coalición por Melilla y Sumar, las tres candidaturas cuyo espacio ocupa el PSOE en 2026.",
    body: `<table class="dense pv"><thead><tr><th>Dist.</th><th class="l">Barrios (OSM)</th><th>Secc.</th><th>Censo</th><th>Δ censo</th><th>Partic. 23</th><th>Partic. 26</th><th>Δ</th><th>${dot(GC.PSOE)}PSOE 23</th><th>CpM 23</th><th>Bloque 23</th><th>${dot(GC.PSOE)}PSOE 26</th><th>${dot(GC.PP)}PP 23</th><th>${dot(GC.PP)}PP 26</th><th>${dot(GC.VOX)}VOX 26</th></tr></thead><tbody>
      ${DS.map(d => `<tr${d.dist === "04" || d.dist === "05" ? ' class="hl"' : ""}><td class="b">${+d.dist}</td><td class="l" style="white-space:normal;font-size:6.8pt">${esc(d.barrios.map(b => b.replace(/^Barrio (de la |de los |del |de )?/, "")).join(", ") || "—")}</td><td>${d.n}</td><td>${fmt(d.c)}</td><td>${pp((d.c / d.pc - 1) * 100)} %</td><td>${pct(d.ppart)}</td><td class="b">${pct(d.part)}</td><td class="pos">${pp(d.part - d.ppart)}</td><td>${pct(d.psh.PSOE)}</td><td>${pct(d.psh.CPM)}</td><td>${pct(d.psh.PSOE + d.psh.CPM + d.psh.SUMAR)}</td><td class="b">${pct(d.sh.PSOE)}</td><td>${pct(d.psh.PP)}</td><td class="b">${pct(d.sh.PP)}</td><td>${pct(d.sh.VOX)}</td></tr>`).join("")}</tbody></table>
    <div class="two" style="margin-top:4mm"><div><h3>Participación: 2023 y 2026</h3>${gbars(DS.map(d => "D" + +d.dist), [{ name: "2023", color: "#B8C1CC", values: DS.map(d => d.ppart) }, { name: "2026", color: C.navy, values: DS.map(d => d.part) }], { h: 120 })}${legend([["#B8C1CC", "Julio 2023"], [C.navy, "2026"]])}</div>
      <div><h3>PSOE: bloque de 2023 y voto de 2026 (%)</h3>${gbars(DS.map(d => "D" + +d.dist), [{ name: "PSOE 2023", color: "#F4B6BD", values: DS.map(d => d.psh.PSOE) }, { name: "Bloque 2023", color: "#C98A92", values: DS.map(d => d.psh.PSOE + d.psh.CPM + d.psh.SUMAR) }, { name: "PSOE 2026", color: GC.PSOE, values: DS.map(d => d.sh.PSOE) }], { h: 120 })}${legend([["#F4B6BD", "PSOE 2023"], ["#C98A92", "PSOE + CpM + Sumar 2023"], [GC.PSOE, "PSOE 2026"]])}</div></div>
    <h3 style="margin-top:3mm">Perfil social de cada distrito (INE)</h3>
    <table class="dense pv"><thead><tr><th>Dist.</th><th>Población</th><th>Renta/persona 2024</th><th>Δ 2022-24</th><th>% bajo 60 % mediana</th><th>% renta de otras prestaciones</th><th>% por desempleo</th><th>Gini</th><th>% española</th><th>% menores 18</th><th>Paro 2021</th><th>Nacidos fuera 2021</th><th>Estudios sup. 2021</th></tr></thead><tbody>
      ${DS.map(d => `<tr${d.dist === "04" || d.dist === "05" ? ' class="hl"' : ""}><td class="b">${+d.dist}</td><td>${fmt(d.x.poblacion)}</td><td class="b">${eur(d.x.renta_persona)}</td><td>${pp((d.x.renta_persona / d.x.renta_persona_22 - 1) * 100)} %</td><td>${pct(d.x.bajo_60med)}</td><td>${pct(d.x.f_otras_prest)}</td><td>${pct(d.x.f_desempleo)}</td><td>${dec(d.x.gini, 1)}</td><td>${pct(d.x.espanola)}</td><td>${pct(d.x.menores18)}</td><td>${pct(d.x.c21_paro)}</td><td>${pct(d.x.c21_nacidos_ext)}</td><td>${pct(d.x.c21_est_sup)}</td></tr>`).join("")}</tbody></table>
    ${list([`Los distritos 4 y 5 tienen menos de la mitad de renta por persona que el resto (${eur(DS[4].x.renta_persona)} en el 5 frente a ${eur(DS[5].x.renta_persona)} en el 6), más del doble de paro y más de la mitad de su población bajo el umbral de riesgo de pobreza.`,
      `Aun con la subida, los distritos 4 y 5 siguen votando menos que el resto (${pct(AH.part, 0)} frente a ${pct(AO.part, 0)}): la brecha de participación se reduce de ${dec(AO.ppart - AH.ppart, 0)} a ${dec(AO.part - AH.part, 0)} puntos, no se invierte.`])}` });

  // 4 · de dónde salen los votos
  const scat1 = rows.map(r => ({ x: r.d_voters, y: r.d_votes.PSOE, color: dC[r.dist] }));
  page({ anchor: "melilla-origen", region: REG, kicker: "De dónde salen los votos del PSOE", title: `Al menos ${fmt(minNew)} votos nuevos vienen de quien no votó en 2023`,
    lead: "Con los resultados agregados no se puede saber qué hizo cada votante, pero sí acotarlo con una cuenta sencilla y con lo que ocurre sección a sección.",
    body: `<div class="two"><div><h3>La cuenta</h3><table class="dense"><tbody>
      <tr><td class="l">Votos que gana el PSOE</td><td class="b">+${fmt(dPsoe)}</td></tr>
      <tr><td class="l">Coalición por Melilla en 2023 (no concurre)</td><td>${fmt(vt("2023", "CPM"))}</td></tr>
      <tr><td class="l">Sumar en 2023 (no concurre)</td><td>${fmt(vt("2023", "SUMAR"))}</td></tr>
      <tr><td class="l">Votos que pierden VOX y otras listas</td><td>${fmt(lost - vt("2023", "CPM") - vt("2023", "SUMAR"))}</td></tr>
      <tr class="hl"><td class="l b">Mínimo que tiene que venir de nuevos votantes</td><td class="b">${fmt(minNew)} (${pct(minNew / dPsoe * 100, 0)})</td></tr>
      <tr><td class="l">Votantes más que en 2023</td><td>+${fmt(dVot)}</td></tr>
      <tr><td class="l">Votos que gana el PP</td><td>+${fmt(vt("2026", "PP") - vt("2023", "PP"))}</td></tr></tbody></table>
      <p class="note">El mínimo supone que todo el voto de CpM, Sumar y el que pierden VOX y las listas menores fue al PSOE, y que nadie pasó del PP al PSOE. Si hubo trasvases cruzados, la cifra real de nuevos votantes del PSOE sería mayor.</p>
      ${list([`Por cada 100 votantes más que tiene una sección, el PSOE gana ${dec(M.slope_psoe * 100, 0)} votos y el PP ${dec(M.slope_pp * 100, 0)}: los nuevos votantes van al PSOE y, además, el PSOE absorbe voto que en 2023 fue a otras listas.`,
        `En las secciones de los distritos 4 y 5 el PP pierde votos en términos absolutos (${fmt(AH.PV("PP"))} → ${fmt(AH.V("PP"))}) pese a que vota el doble de gente; en el resto gana ${fmt(AO.V("PP") - AO.PV("PP"))}.`,
        `La subida del PSOE sigue al voto de Coalición por Melilla en 2023 (r = ${rr(ec.cpm23_dpsoe)}) y, sobre todo, a la abstención de 2023 (r = ${rr(ec.abst23_dpsoe)}).`])}</div>
      <div><h3>Votantes nuevos y votos nuevos del PSOE, por sección</h3>${scatter(scat1, { xl: "Votantes más que en 2023", yl: "Votos más del PSOE", h: 190, y0: 0, fx: v => fmt(v), fy: v => fmt(v) })}${dLegend}
      <h3 style="margin-top:3mm">El bloque de 2023 predice el PSOE de 2026</h3>${scatter(rows.map(r => ({ x: bloc23(r), y: r.sh.PSOE, color: dC[r.dist] })), { xl: "PSOE + CpM + Sumar en 2023 (%)", yl: "PSOE 2026 (%)", h: 170 })}
      <p class="note">r = ${rr(ec.bloc23_psoe26)}. El orden de las secciones no cambia: las más socialistas de 2026 ya eran las de más voto al bloque en 2023; lo que cambia es la escala.</p></div></div>
    <p class="note">En Melilla no se usan las transferencias del capítulo 12: con tan pocas secciones y un cambio tan uniforme, esa estimación no es fiable. Por eso aquí se dan mínimos contables.</p>` });

  // 5 · secciones
  const P1 = v => v == null ? "—" : dec(v, 1), P0 = v => v == null ? "—" : dec(v, 0);
  const secTable = part => `<table class="dense pv tiny nw mel"><thead><tr><th class="l">Sección</th><th class="l">Barrio o calle</th><th>Censo</th><th>Δ %</th><th>Part. 23</th><th>Part. 26</th><th>Δ</th><th>PSOE 23</th><th>CpM 23</th><th>PSOE 26</th><th>Δ</th><th>Votos PSOE</th><th>PP 23</th><th>PP 26</th><th>Votos PP</th><th>VOX 26</th></tr></thead><tbody>
    ${part.map(r => `<tr${hi(r) ? ' class="hl"' : ""}><td class="l b">${esc(r.label)}</td><td class="l">${esc(secName(r))}</td><td>${fmt(r.c)}</td><td class="${Math.abs(r.d_censo) > 8 ? "b" : ""}">${pp(r.d_censo)}</td><td>${P1(r.ppart)}</td><td class="b">${P1(r.part)}</td><td class="pos">${pp(r.d_part)}</td><td>${P1(r.psh.PSOE)}</td><td>${P1(r.psh.CPM)}</td><td class="b" style="background:${tint(GC.PSOE, (r.sh.PSOE - 20) / 110)}">${P1(r.sh.PSOE)}</td><td class="pos">${pp(r.d.PSOE)}</td><td>${fmt(g(r.pvotes, "PSOE"))}→${fmt(g(r.votes, "PSOE"))}</td><td>${P1(r.psh.PP)}</td><td class="b">${P1(r.sh.PP)}</td><td class="${cls(g(r.votes, "PP") - g(r.pvotes, "PP"))}">${fmt(g(r.pvotes, "PP"))}→${fmt(g(r.votes, "PP"))}</td><td>${P1(r.sh.VOX)}</td></tr>`).join("")}</tbody></table>`;
  page({ anchor: "melilla-secciones", region: REG, kicker: "Las secciones censales", title: "Sección a sección",
    lead: "Las secciones 08-001 y 08-002 cambiaron de límites entre 2023 y 2026 y se comparan juntas. Resaltadas, las de los distritos 4 y 5. «Barrio o calle»: barrio de OpenStreetMap o, si no lo tiene, la calle del centro de la sección. Participación y voto, en %; «Votos»: de 2023 a 2026.",
    body: secTable(rows) + `<p class="note">En ${rows.filter(r => r.sh.PSOE > 90).length} secciones el PSOE supera el 90 % del voto válido (05-002, 05-003 y 05-006); en 2023 el bloque PSOE + CpM + Sumar ya sumaba allí entre el ${pct(Math.min(...rows.filter(r => r.sh.PSOE > 90).map(bloc23)), 0)} y el ${pct(Math.max(...rows.filter(r => r.sh.PSOE > 90).map(bloc23)), 0)}.</p>` });

  // 6-7 · mesa a mesa
  const flagMark = m => m.flags.length ? `<span class="st" style="color:${C.coral}">${m.flags.length}</span>` : "";
  const mesaTable = part => `<table class="dense pv tiny nw mel"><thead><tr><th class="l">Mesa</th><th>Censo</th><th>Δ %</th><th>Part. 23</th><th>Part. 26</th><th>Δ</th><th>14 h</th><th>18 h</th><th>Tardío 26</th><th>Tardío 23</th><th>PSOE 23</th><th>PSOE 26</th><th>Δ</th><th>PP 23</th><th>PP 26</th><th>VOX 26</th><th>Nulos</th><th>Blancos</th><th>Aviso</th></tr></thead><tbody>
    ${part.map(m => { const p = m.p; return `<tr${m.dist === "04" || m.dist === "05" ? ' class="hl"' : ""}><td class="l b">${m.dist}-${m.sec}-${m.mesa}</td><td>${fmt(m.c)}</td><td class="${p && Math.abs(m.d_censo) > 8 ? "b" : ""}">${p ? pp(m.d_censo) : "—"}</td><td>${p ? P1(p.part) : "—"}</td><td class="b">${P1(m.part)}</td><td class="pos">${p ? pp(m.d_part) : "—"}</td><td>${P0(m.a14)}</td><td>${m.bad_av ? "<span class=\"neg\">" + P0(m.bad_av) + "*</span>" : P0(m.a18)}</td><td>${P0(m.late)}</td><td>${p ? P0(p.late) : "—"}</td><td>${p ? P1(p.sh.PSOE) : "—"}</td><td class="b" style="background:${tint(GC.PSOE, (m.sh.PSOE - 20) / 110)}">${P1(m.sh.PSOE)}</td><td class="pos">${p ? pp(m.d_psoe) : "—"}</td><td>${p ? P1(p.sh.PP) : "—"}</td><td class="b">${P1(m.sh.PP)}</td><td>${P1(m.sh.VOX)}</td><td>${m.n}</td><td>${m.b}</td><td>${flagMark(m)}</td></tr>`; }).join("")}</tbody></table>`;
  const mh = Math.ceil(ms.length / 2);
  page({ anchor: "melilla-mesas", region: REG, kicker: `Las ${ms.length} mesas (1 de 2)`, title: "Mesa a mesa: censo, participación y voto",
    lead: "«Tardío»: parte de los votantes de la mesa que no estaba contada en el avance de las 18:00 (voto de las dos últimas horas y voto por correo, que se introduce en la urna al cierre). «Aviso»: número de comprobaciones que la mesa no pasa (detalle más adelante). Participación, avances y voto, en %. Sin pareja en 2023 (—): la mesa cambió de letra o de censo. * Avance erróneo.",
    body: mesaTable(ms.slice(0, mh)) });
  page({ anchor: "melilla-mesas2", region: REG, kicker: `Las ${ms.length} mesas (2 de 2)`, title: "Mesa a mesa: censo, participación y voto (cont.)", body: mesaTable(ms.slice(mh)) +
    `<p class="note">Todas las mesas están escrutadas y en todas cuadran votantes, votos a candidaturas, blancos y nulos. Datos completos en el anexo en Excel.</p>` });

  // 8 · censo
  const cM = ms.filter(m => m.p && Math.abs(m.d_censo) > 8).sort((a, b) => b.d_censo - a.d_censo);
  const corOf = k => M.corr.find(c => c.k === k) || {};
  const ratio = rows.map(r => r.x.censo_adultos_esp).filter(v => v != null).sort((a, b) => a - b);
  const medR = ratio[Math.floor(ratio.length / 2)];
  page({ anchor: "melilla-censo", region: REG, kicker: "Comprobación 1 · El censo electoral", title: "El censo crece un 3,6 % y es coherente con la población",
    lead: "¿Ha crecido el censo de forma anómala donde más sube el PSOE? Se compara el censo de cada mesa y sección con el de 2023, con la evolución de la población (INE) y con los adultos de nacionalidad española que el INE estima en cada sección.",
    body: `<div class="tiles"><div><small>Censo 2026</small><b>${fmt(T26.c)}</b><span>${pp((T26.c / T23.c - 1) * 100)} % frente a 2023 (+${fmt(T26.c - T23.c)})</span></div>
      <div><small>Distritos 4 y 5</small><b>${pp((AH.c / AH.pc - 1) * 100)} %</b><span>${fmt(AH.pc)} → ${fmt(AH.c)} electores</span></div>
      <div><small>Resto</small><b>${pp((AO.c / AO.pc - 1) * 100)} %</b><span>${fmt(AO.pc)} → ${fmt(AO.c)} electores</span></div>
      <div><small>Censo / adultos españoles</small><b>${dec(medR, 2)}</b><span>mediana de las secciones (de ${dec(ratio[0], 2)} a ${dec(ratio[ratio.length - 1], 2)})</span></div></div>
    <div class="two"><div><h3>Variación del censo y subida del PSOE, por sección</h3>${scatter(rows.map(r => ({ x: r.d_censo, y: r.d.PSOE, color: dC[r.dist] })), { xl: "Variación del censo 2023-2026 (%)", yl: "Δ PSOE (pts)", h: 170, fx: v => dec(v, 0) })}
      <p class="note">r = ${rr(corOf("d_censo").r_psoe)}: el censo no crece más donde más sube el PSOE.</p>
      <h3>Electores por adulto español estimado y subida del PSOE</h3>${scatter(rows.map(r => ({ x: r.x.censo_adultos_esp, y: r.d.PSOE, color: dC[r.dist] })), { xl: "Censo electoral 2026 / adultos españoles (INE 2024)", yl: "Δ PSOE (pts)", h: 170, fx: v => dec(v, 2) })}${dLegend}
      <p class="note">r = ${rr(corOf("censo_adultos_esp").r_psoe)}. Un cociente cercano a 1 indica que hay tantos electores como adultos españoles residentes. El más alto es el de la sección 05-008 (${dec(byId["5200105008"].x.censo_adultos_esp, 2)}), cuyo censo, sin embargo, baja frente a 2023 (${pp(byId["5200105008"].d_censo)} %).</p></div>
      <div><h3>Mesas cuyo censo cambia más de un 8 %</h3><table class="dense tiny"><thead><tr><th class="l">Mesa</th><th>Censo 23</th><th>Censo 26</th><th>Δ %</th><th>Δ sección</th><th>Δ PSOE</th></tr></thead><tbody>
      ${cM.map(m => `<tr><td class="l b">${m.dist}-${m.sec}-${m.mesa}</td><td>${fmt(m.p.c)}</td><td>${fmt(m.c)}</td><td class="b">${pp(m.d_censo)}</td><td>${pp(R_(m.cusec).d_censo)}</td><td>${pp(m.d_psoe)}</td></tr>`).join("")}</tbody></table>
      <p class="note">Cuando la mesa cambia mucho y su sección poco, es un reparto distinto de los electores entre las mesas de la sección (por apellidos), no electores nuevos.</p>
      ${list([`<b>No hay señal de censo anómalo.</b> El censo crece ${pp((AH.c / AH.pc - 1) * 100)} % en los distritos 4 y 5 y ${pp((AO.c / AO.pc - 1) * 100)} % en el resto, en línea con una población joven (un 27 % de menores de 18 años en esos distritos) que va cumpliendo la mayoría de edad.`,
        `<b>El distrito 3 es el que más crece</b> (${pp((DS[2].c / DS[2].pc - 1) * 100)} %, de ${fmt(DS[2].pc)} a ${fmt(DS[2].c)} electores en sus dos secciones); su cociente de electores por adulto español sigue en torno a 1.`,
        `Los ${fmt(dVot)} votantes nuevos no salen del censo nuevo (+${fmt(T26.c - T23.c)}): son, sobre todo, electores que ya estaban en el censo de 2023 y no votaron.`])}</div></div>` });

  // 9 · participación por horas
  const L = M.late;
  const lm = ms.filter(m => m.late != null);
  page({ anchor: "melilla-horas", region: REG, kicker: "Comprobación 2 · La participación hora a hora", title: "El voto llega durante la jornada, no al final",
    lead: "El voto por correo se introduce en la urna al cierre, así que no aparece en los avances de las 14:00 y las 18:00. Si la subida viniera del voto por correo, se concentraría entre el avance de las 18:00 y el cierre. Ocurre lo contrario.",
    body: `<table class="dense pv"><thead><tr><th>Dist.</th><th>14 h · 2023</th><th>14 h · 2026</th><th>18 h · 2023</th><th>18 h · 2026</th><th>Final 2023</th><th>Final 2026</th><th class="sep">Voto tardío 2023</th><th>Voto tardío 2026</th><th>Δ</th></tr></thead><tbody>
      ${L.map(l => `<tr${l.dist === "04" || l.dist === "05" ? ' class="hl"' : ""}><td class="b">${+l.dist}</td><td>${pct(l.p_a14)}</td><td class="b">${pct(l.a14)}</td><td>${pct(l.p_a18)}</td><td class="b">${pct(l.a18)}</td><td>${pct(l.p_fin)}</td><td class="b">${pct(l.fin)}</td><td class="sep">${pct(l.p_late)}</td><td class="b">${pct(l.late)}</td><td class="neg">${pp(l.late - l.p_late)}</td></tr>`).join("")}</tbody></table>
    <p class="note">Avances: % del censo que había votado a esa hora. Voto tardío: % de los votantes finales que no estaba contado a las 18:00.</p>
    <div class="two" style="margin-top:2mm"><div><h3>Participación a las 18:00 por distrito</h3>${gbars(L.map(l => "D" + +l.dist), [{ name: "2023", color: "#B8C1CC", values: L.map(l => l.p_a18) }, { name: "2026", color: C.navy, values: L.map(l => l.a18) }], { h: 120 })}${legend([["#B8C1CC", "Julio 2023"], [C.navy, "2026"]])}</div>
      <div><h3>Voto tardío y voto al PSOE, por mesa (2026)</h3>${scatter(lm.map(m => ({ x: m.late, y: m.sh.PSOE, color: dC[m.dist] })), { xl: "Voto tardío de la mesa (% de sus votantes)", yl: "PSOE 2026 (%)", h: 170 })}${dLegend}</div></div>
    ${list([`<b>A las 18:00 el distrito 5 ya había votado más que en todo el día de 2023:</b> ${pct(L[4].a18)} frente a un ${pct(L[4].p_fin)} final entonces. A las 14:00 llevaba ${pct(L[4].a14)}, más del doble que en 2023 a esa hora (${pct(L[4].p_a14)}).`,
      `<b>El voto tardío baja en todos los distritos:</b> en 2023 (julio, con un voto por correo récord en toda España) entre el ${pct(Math.min(...L.map(l => l.p_late)), 0)} y el ${pct(Math.max(...L.map(l => l.p_late)), 0)} de los votantes no estaba contado a las 18:00; en 2026, entre el ${pct(Math.min(...L.map(l => l.late)), 0)} y el ${pct(Math.max(...L.map(l => l.late)), 0)}. En los distritos 4 y 5 (${pct(L[3].late, 0)} y ${pct(L[4].late, 0)}) está en la misma franja que en el resto.`,
      `<b>No hay relación apreciable entre voto tardío y voto al PSOE:</b> r = ${rr(M.late_corr.r_late_psoe26)} entre las ${lm.length} mesas con avance válido; tampoco entre lo que cambia el voto tardío y lo que sube el PSOE (r = ${rr(M.late_corr.r_dlate_dpsoe)}).`,
      `<b>Límite:</b> el recuento no separa el voto por correo del presencial. El número oficial de votos por correo de cada mesa consta en las actas de sesión y en la Junta Electoral; es la comprobación directa que falta.`])}` });

  // 9 bis · participación y voto al PSOE, mesa a mesa
  if (M.part_psoe) {
    const Q = M.part_psoe, tc = Q.tercios, ctxR = Q.context.rank, melPos = ctxR.findIndex(x => x[0] === "Melilla") + 1;
    const lab = o => `${o.dist}-${o.sec}-${o.mesa}`, outIds = new Set(Q.outliers.map(o => o.id));
    const pts = ms.filter(m => m.p).map(m => ({ x: m.d_part, y: m.d_psoe, color: dC[m.dist], label: outIds.has(m.id) && m.d_psoe > m.d_part ? `${m.dist}-${m.sec}-${m.mesa}` : "" }));
    const pts2 = ms.filter(m => m.p).map(m => ({ x: 100 - m.p.part, y: m.d_psoe, color: dC[m.dist] }));
    const pv = v => v < 0.001 ? "p < 0,001" : "p = " + dec(v, 2);
    const nota = { "05008-B": "Los Pinares; ya en revisión de actas", "05008-A": "Misma sección; ya en revisión de actas",
      "05002-U": "94 % al PSOE; ya en la lista de más del 90 %", "05005-B": "El PSOE sube menos de lo esperado" };
    page({ anchor: "melilla-part-psoe", region: REG, kicker: "Comprobación 3 · Participación y voto al PSOE, mesa a mesa",
      title: "El PSOE sube donde sube la participación, y lo explica la abstención de 2023",
      lead: `¿Va ligado el voto al PSOE a la participación de cada mesa? Se comprueba en las ${Q.n_cmp} mesas que se pueden comparar con julio de 2023, de cuatro maneras: en nivel, en cambio, descontando cuánto se abstuvo cada mesa en 2023 y comparando solo mesas de una misma sección.`,
      body: `<div class="two"><div><h3>Subida de la participación y del PSOE, por mesa</h3>${scatter(pts, { xl: "Δ participación 2023→2026 (puntos)", yl: "Δ PSOE (puntos)", h: 140 })}
        <h3>Abstención de 2023 y subida del PSOE, por mesa</h3>${scatter(pts2, { xl: "Abstención de la mesa en julio de 2023 (%)", yl: "Δ PSOE (puntos)", h: 132 })}${dLegend}</div>
      <div><h3>Cuatro pruebas</h3><table class="dense tiny"><thead><tr><th class="l">Relación</th><th>r</th><th class="l">Lectura</th></tr></thead><tbody>
        <tr><td class="l" style="white-space:normal">Nivel: participación y % del PSOE en 2026 (${Q.n} mesas)</td><td class="b">${rr(Q.level26.r)}</td><td class="l" style="white-space:normal">Inversa: las mesas más socialistas siguen votando menos (2023: ${rr(Q.level23.r)})</td></tr>
        <tr class="hl"><td class="l" style="white-space:normal">Cambio: Δ participación y Δ PSOE</td><td class="b">${rr(Q.change.r)}</td><td class="l" style="white-space:normal">Muy fuerte (${pv(Q.change.p)}). Cada punto de participación, ${dec(Q.change.slope, 1)} puntos de PSOE</td></tr>
        <tr><td class="l" style="white-space:normal">Igual, descontada la abstención de 2023</td><td class="b">${rr(Q.abst.partial)}</td><td class="l" style="white-space:normal">Desaparece (${pv(Q.abst.partial_p)})</td></tr>
        <tr><td class="l" style="white-space:normal">Entre mesas de una misma sección (${Q.intra.n} mesas, ${Q.intra.secs} secciones)</td><td class="b">${rr(Q.intra.r)}</td><td class="l" style="white-space:normal">Moderada (${pv(Q.intra.p)}); descontada la abstención de 2023, ${rr(Q.intra.partial)}</td></tr></tbody></table>
        <p class="note">r: correlación de Pearson entre mesas. Valores p por permutación. La abstención de 2023 va con la subida de la participación (r = ${rr(Q.abst.r_dpart)}) y con la del PSOE (r = ${rr(Q.abst.r_dpsoe)}).</p>
        <h3>Las mesas por tercios de subida de la participación</h3><table class="dense tiny"><thead><tr><th class="l">Tercio</th><th>Δ partic.</th><th>Partic. 23→26</th><th>PSOE 23→26</th><th>Votantes</th><th>PSOE</th><th>PP</th><th>VOX</th></tr></thead><tbody>
        ${tc.map((t, i) => `<tr${i === 2 ? ' class="hl"' : ""}><td class="l b">${["Sube menos", "Intermedio", "Sube más"][i]}</td><td>${dec(t.lo, 0)}–${dec(t.hi, 0)}</td><td>${pct(t.part23, 0)} → ${pct(t.part26, 0)}</td><td>${pct(t.psoe23, 0)} → ${pct(t.psoe26, 0)}</td><td>${(t.dv > 0 ? "+" : "") + fmt(t.dv)}</td><td class="b">${(t.d.PSOE > 0 ? "+" : "") + fmt(t.d.PSOE)}</td><td>${(t.d.PP > 0 ? "+" : "−") + fmt(Math.abs(t.d.PP))}</td><td>${(t.d.VOX > 0 ? "+" : "−") + fmt(Math.abs(t.d.VOX))}</td></tr>`).join("")}</tbody></table>
        <p class="note">${tc[0].n} mesas por tercio. Votantes, PSOE, PP y VOX: diferencia de votos 2023→2026.</p>
        <h3>Mesas que se apartan de la relación</h3><table class="dense tiny"><thead><tr><th class="l">Mesa</th><th>Δ partic.</th><th>Δ PSOE</th><th>Esperado</th><th>Desvío</th><th class="l">Nota</th></tr></thead><tbody>
        ${Q.outliers.map(o => `<tr><td class="l b">${lab(o)}</td><td>${pp(o.d_part, 0)}</td><td>${pp(o.d_psoe, 0)}</td><td>${pp(o.exp, 0)}</td><td class="b ${cls(o.res)}">${pp(o.res, 0)}</td><td class="l" style="white-space:normal">${esc(nota[o.id] || "")}</td></tr>`).join("")}</tbody></table>
        <p class="note">Esperado: según la recta del primer gráfico. Desvío de más de ${dec(2 * Q.mad, 0)} puntos (2 desviaciones robustas).</p></div></div>
      ${list([`<b>Sí hay correlación, y es la más fuerte de España:</b> donde más sube la participación, más sube el PSOE (r = ${rr(Q.change.r)}). En votos, por cada 100 votantes más el PSOE gana ${dec(Q.votes.PSOE * 100, 0)} y el PP pierde ${dec(-Q.votes.PP * 100, 0)}: los nuevos votantes van al PSOE, que además absorbe voto de otras listas de 2023. Por sección, la relación es de ${rr(ctxR[0][1])} en Melilla, ${rr(ctxR[1][1])} en Ceuta y ${rr(Q.context.es)} en el conjunto de España: Melilla es la ${melPos}.ª de 52.`,
        `<b>No son mesas con participación desbordada:</b> las ${Q.psoe85.n} mesas con más del 85 % al PSOE, todas en los distritos 4 y 5, votan entre el ${pct(Q.psoe85.part_min, 0)} y el ${pct(Q.psoe85.part_max, 0)}, por debajo del ${pct(Q.psoe85.city, 1)} de la ciudad. En las diez que más votan, el PSOE no pasa del ${pct(Q.psoe85.top10_part.psoe_max, 0)}.`,
        `<b>Lo explica la abstención de 2023:</b> las mesas que menos votaron en julio de 2023 son las que más recuperan participación y donde más sube el PSOE. Descontado eso, la relación desaparece (r = ${rr(Q.abst.partial)}), también entre mesas de una misma sección, que se reparten por apellidos (r = ${rr(Q.intra.partial)}).`,
        `<b>Una mesa se sale de la pauta:</b> la 05-008-B (Los Pinares), donde el PSOE sube ${pp(Q.outliers[0].d_psoe, 0)} puntos, ${dec(Q.outliers[0].res, 0)} más de lo que da su subida de participación. Ya está en la revisión de actas. Es una correlación entre mesas: no dice qué votó cada persona ni prueba irregularidades.`])}` });
  }

  // 10 · mesas a revisar
  const FM = ms.filter(m => m.flags.some(f => f[0] !== "censo"));
  const un = ms.filter(m => m.sh.PSOE >= 90).sort((a, b) => b.sh.PSOE - a.sh.PSOE);
  const intra = M.intra.slice().sort((a, b) => (b.gap26 - b.gap23) - (a.gap26 - a.gap23)).slice(0, 8);
  const resTop = rows.slice().sort((a, b) => Math.abs(b.res_z) - Math.abs(a.res_z)).slice(0, 6);
  page({ anchor: "melilla-avisos", region: REG, kicker: "Comprobación 4 · Mesas y secciones que se salen de la pauta", title: "Una subida uniforme, con pocas mesas discordantes",
    lead: "Si la subida fuera un error o una anomalía de mesas concretas, se vería en mesas que se apartan de sus vecinas. Se compara cada mesa con las de su distrito, con las otras mesas de su misma sección y con lo que predice el perfil social de su sección.",
    body: `<div class="two"><div><h3>Mesas que no pasan alguna comprobación</h3><table class="dense tiny"><thead><tr><th class="l">Mesa</th><th>Partic.</th><th>PSOE</th><th class="l">Motivo</th></tr></thead><tbody>
      ${FM.map(m => `<tr><td class="l b">${m.dist}-${m.sec}-${m.mesa}</td><td>${pct(m.part)}</td><td>${pct(m.sh.PSOE)}</td><td class="l" style="white-space:normal">${esc(m.flags.filter(f => f[0] !== "censo").map(f => f[1]).join("; "))}</td></tr>`).join("") || '<tr><td class="l mut" colspan="4">Ninguna</td></tr>'}</tbody></table>
      <p class="note">Los criterios de aviso están en la metodología. Los cambios de censo se tratan en la página anterior.</p>
      <h3>Mesas de una misma sección que más se separan</h3><table class="dense tiny"><thead><tr><th class="l">Sección</th><th class="l">PSOE 2023 por mesa</th><th class="l">PSOE 2026 por mesa</th><th>Dif. 23</th><th>Dif. 26</th></tr></thead><tbody>
      ${intra.map(x => `<tr><td class="l b">${x.sec}</td><td class="l">${x.psoe23.map(v => dec(v, 0)).join(" · ")}</td><td class="l">${x.psoe26.map(v => dec(v, 0)).join(" · ")}</td><td>${dec(x.gap23, 0)}</td><td class="b">${dec(x.gap26, 0)}</td></tr>`).join("")}</tbody></table>
      <p class="note">Las mesas de una sección se reparten por apellidos. Que se separen más que en 2023 (07-006, 08-004) indica que el voto se ha diferenciado por origen dentro de la sección, o un posible error de transcripción que conviene mirar en el acta.</p></div>
      <div><h3>Mesas con más del 90 % al PSOE</h3><table class="dense tiny"><thead><tr><th class="l">Mesa</th><th>Votantes</th><th>PSOE</th><th>PP</th><th>VOX</th><th>Nulos</th><th>Bloque 2023</th><th>Partic. 23→26</th></tr></thead><tbody>
      ${un.map(m => `<tr><td class="l b">${m.dist}-${m.sec}-${m.mesa}</td><td>${fmt(m.v)}</td><td class="b">${pct(m.sh.PSOE)}</td><td>${g(m.g, "PP")}</td><td>${g(m.g, "VOX")}</td><td>${m.n}</td><td>${m.p ? pct(m.p.sh.PSOE + m.p.sh.CPM + m.p.sh.SUMAR) : "—"}</td><td>${m.p ? pct(m.p.part, 0) + " → " : ""}${pct(m.part, 0)}</td></tr>`).join("")}</tbody></table>
      <p class="note">PP y VOX, en votos. En estas mesas el PP baja también en votos absolutos.</p>
      <h3>Secciones que más se apartan de lo que predice su perfil</h3><table class="dense tiny"><thead><tr><th class="l">Sección</th><th class="l">Barrio o calle</th><th>Δ PSOE</th><th>Esperado</th><th>Desvío</th></tr></thead><tbody>
      ${resTop.map(r => `<tr><td class="l b">${r.label}</td><td class="l" style="white-space:normal">${esc(secName(r))}</td><td>${pp(r.d.PSOE)}</td><td>${pp(r.d.PSOE - r.res_psoe)}</td><td class="b ${cls(r.res_psoe)}">${pp(r.res_psoe)}</td></tr>`).join("")}</tbody></table>
      <p class="note">Esperado: lo que predicen el paro y los nacidos en el extranjero de la sección (Censo 2021). La sección 05-008 (Los Pinares) es la única que se aparta con claridad: sube ${pp(byId["5200105008"].d.PSOE)} puntos, ${dec(byId["5200105008"].res_psoe, 0)} más de lo esperado.</p></div></div>
    ${list([`<b>La pauta es de distrito, no de mesa:</b> en los distritos 4 y 5 las ${ms.filter(m => (m.dist === "04" || m.dist === "05") && m.p).length} mesas comparables suben entre ${pp(Math.min(...ms.filter(m => (m.dist === "04" || m.dist === "05") && m.p).map(m => m.d_part)), 0)} y ${pp(Math.max(...ms.filter(m => (m.dist === "04" || m.dist === "05") && m.p).map(m => m.d_part)), 0)} puntos de participación. Ninguna se queda atrás ni se dispara sola.`,
      `<b>A revisar en el escrutinio general</b> (con un criterio más estricto que el del capítulo 11, pensado solo para Melilla): 08-011-A (el PSOE sube ${pp(ms.find(m => m.id === "08011-A").d_psoe)} puntos, más del doble que su distrito), 08-004-B y 07-006-A (se separan de las otras mesas de su sección) y 03-001-U (31 % de voto tardío). En 05-003-B y 08-008-A el avance de las 18:00 supera la participación final: es un error del dato del avance, no del escrutinio.`,
      `Ninguno de estos avisos prueba una irregularidad: señalan dónde mirar el acta.`])}` });

  // 11 · INE correlaciones
  const CR = M.corr;
  const bar = v => { const w = Math.abs(v || 0) * 46; return `<svg width="80" height="8" viewBox="0 0 100 9"><line x1="50" x2="50" y1="0" y2="9" stroke="#8A97A6" stroke-width=".6"/><rect x="${v >= 0 ? 50 : 50 - w}" y="1.5" width="${w}" height="6" fill="${v >= 0 ? GC.PSOE : GC.PP}" rx="1"/></svg>`; };
  const fv = (c, v) => c.fmt === "€" ? eur(v) : c.fmt === "%" ? pct(v) : dec(v, 2);
  page({ anchor: "melilla-ine", region: REG, kicker: "Indicadores del INE por sección", title: "La subida sigue el mapa del paro y la pobreza",
    lead: `Correlación entre cada indicador y lo que cambian el PSOE, la participación y el PP en las ${rows.length} secciones comparables. Atlas de Distribución de Renta de los Hogares 2024 y Censo de Población y Viviendas 2021 (el más reciente con estudios, actividad y vivienda por sección).`,
    body: `<table class="dense pv tiny nw"><thead><tr><th class="l">Indicador</th><th class="l">Fuente</th><th>Distritos 4-5</th><th>Resto</th><th>r Δ PSOE</th><th></th><th>r Δ partic.</th><th>r Δ PP</th><th>r PSOE 26</th></tr></thead><tbody>
      ${CR.map(c => `<tr><td class="l">${esc(c.label)}</td><td class="l mut">${esc(c.src)}</td><td>${fv(c, c.hi)}</td><td>${fv(c, c.rest)}</td><td class="b">${rr(c.r_psoe)}</td><td>${bar(c.r_psoe)}</td><td>${rr(c.r_part)}</td><td>${rr(c.r_pp)}</td><td>${rr(c.r_psoe26)}</td></tr>`).join("")}</tbody></table>
    <p class="note">Con tan pocas secciones, las correlaciones bajas no son concluyentes. «Distritos 4-5» y «Resto»: media de sus secciones. Datos del Censo 2021 provisionales según el INE.</p>
    ${list([`<b>Lo que más explica:</b> el riesgo de pobreza (r = ${rr(corOf("bajo_60med").r_psoe)}), el peso de las prestaciones por desempleo en la renta (${rr(corOf("f_desempleo").r_psoe)}), los hogares de cinco o más personas (${rr(corOf("c21_hogares5").r_psoe)}) y la tasa de paro (${rr(corOf("c21_paro").r_psoe)}).`,
      `<b>La nacionalidad dice menos que el lugar de nacimiento.</b> El % de población española (${rr(corOf("espanola").r_psoe)}) dice mucho menos que el % de nacidos en el extranjero (${rr(corOf("c21_nacidos_ext").r_psoe)}), porque en esos barrios la mayoría de los vecinos nacidos fuera tiene nacionalidad española.`,
      `<b>No es el censo ni la población:</b> la variación del censo (${rr(corOf("d_censo").r_psoe)}) y la de la población (${rr(corOf("d_poblacion").r_psoe)}) no guardan relación con la subida.`])}` });

  // 12 · INE gráficos
  const sc = (k, xl, fx) => scatter(rows.map(r => ({ x: r.x[k], y: r.d.PSOE, color: dC[r.dist] })), { xl, yl: "Δ PSOE (pts)", h: 150, fx });
  const mdl = ks => (M.models.find(m => m.vars.join() === ks.join()) || {}).r2;
  page({ anchor: "melilla-ine2", region: REG, kicker: "Indicadores del INE por sección", title: "Cuatro variables, la misma historia",
    lead: "Cada punto es una sección; el color, su distrito. En vertical, lo que sube el PSOE frente a 2023.",
    body: `<div class="two"><div><h3>Tasa de paro (Censo 2021)</h3>${sc("c21_paro", "Tasa de paro (%)")}</div><div><h3>Riesgo de pobreza (ADRH 2024)</h3>${sc("bajo_60med", "% bajo el 60 % de la mediana")}</div></div>
    <div class="two"><div><h3>Nacidos en el extranjero (Censo 2021)</h3>${sc("c21_nacidos_ext", "% nacidos en el extranjero")}</div><div><h3>Renta por persona (ADRH 2024)</h3>${sc("renta_persona", "Renta neta media por persona (€)", v => fmt(v))}</div></div>${dLegend}
    <div class="two" style="margin-top:3mm"><div><h3>Cuánto de la subida explica cada indicador</h3><table class="dense"><thead><tr><th class="l">Variables</th><th>R²</th></tr></thead><tbody>
      ${[[["c21_paro"], "Tasa de paro"], [["renta_persona"], "Renta por persona"], [["c21_nacidos_ext"], "Nacidos en el extranjero"], [["c21_paro", "c21_nacidos_ext"], "Paro + nacidos en el extranjero"], [["f_otras_prest", "c21_nacidos_ext"], "Otras prestaciones + nacidos en el extranjero"]].map(([ks, n]) => `<tr><td class="l">${n}</td><td class="b">${pct(mdl(ks) * 100, 0)}</td></tr>`).join("")}
      <tr class="hl"><td class="l">Abstención de 2023 (para comparar)</td><td class="b">${pct(ec.abst23_dpsoe ** 2 * 100, 0)}</td></tr></tbody></table></div>
      <div>${list([`Dos variables del INE (paro y nacidos en el extranjero) explican el ${pct(mdl(["c21_paro", "c21_nacidos_ext"]) * 100, 0)} de las diferencias entre secciones en la subida del PSOE.`,
        `La abstención de 2023 explica aún más (${pct(ec.abst23_dpsoe ** 2 * 100, 0)}): la subida es, ante todo, la vuelta a las urnas de los barrios que menos votaron en 2023.`,
        `<b>Cautela:</b> son relaciones entre barrios, no entre personas. Que el PSOE suba más en las secciones con más paro no dice quién, dentro de ellas, cambió su voto.`])}</div></div>` });

  // 13 · perfil por sección
  const PK = [["renta_persona", "Renta/pers.", "€", 1], ["bajo_60med", "% bajo 60 % med.", "%", -1], ["f_otras_prest", "% otras prest.", "%", -1], ["f_desempleo", "% desempleo", "%", -1], ["gini", "Gini", "n", 0], ["menores18", "% <18", "%", 0], ["mayores65", "% 65+", "%", 0], ["tam_hogar", "Tam. hogar", "n", 0], ["espanola", "% española", "%", 0],
    ["c21_nacidos_ext", "% nac. fuera", "%", 0], ["c21_paro", "Paro", "%", -1], ["c21_empleo", "Empleo", "%", 1], ["c21_est_sup", "% est. sup.", "%", 1], ["c21_alquiler", "% alquiler", "%", 0], ["c21_hogares5", "% hog. 5+", "%", 0]];
  const rng = {}; PK.forEach(([k]) => { const v = rows.map(r => r.x[k]).filter(x => x != null); rng[k] = [Math.min(...v), Math.max(...v)]; });
  const heat = (k, v) => v == null ? "" : `background:${tint("#5B6B7C", (v - rng[k][0]) / ((rng[k][1] - rng[k][0]) || 1) * 0.55)}`;
  const pf = (f, v) => f === "€" ? fmt(v) : f === "%" ? dec(v, 1) : dec(v, f === "n" && v > 10 ? 1 : 2);
  page({ anchor: "melilla-perfil", region: REG, kicker: "Indicadores del INE por sección", title: "El perfil de cada sección",
    lead: "Indicadores del Atlas de renta 2024 (nueve primeras columnas) y del Censo 2021 (seis últimas). Cuanto más oscura la celda, más alto el valor dentro de Melilla.",
    body: `<table class="dense pv tiny"><thead><tr><th class="l">Sección</th><th>Δ PSOE</th>${PK.map(([, n]) => `<th>${n}</th>`).join("")}</tr></thead><tbody>
      ${rows.map(r => `<tr><td class="l b">${r.label}</td><td class="b pos">${pp(r.d.PSOE)}</td>${PK.map(([k, , f]) => `<td style="${heat(k, r.x[k])}">${pf(f, r.x[k])}</td>`).join("")}</tr>`).join("")}</tbody></table>
    <p class="note">Renta en euros; el resto, en % salvo Gini y tamaño del hogar. Sección 08-001+002: media ponderada por población de las dos. Todas las variables, en el anexo en Excel.</p>` });

  // 14 · servicios
  const PCOL = { educacion: "#1F6FB2", sanidad: "#2E9E6B", social: "#E0A100", culto_musulman: "#00897B", culto_otros: "#8E7CC3", admin: "#0E2A47", deporte: "#9AA5B1", cultura: "#C2185B", comercio: "#E4572E", hosteleria: "#6D4C41" };
  const POI = M.poi, catLab = Object.fromEntries(M.poi_cats);
  const pts = M.poi_points.filter(p => p.cat !== "deporte" && p.cat !== "comercio" && p.cat !== "hosteleria").map(p => ({ ...p, color: PCOL[p.cat] }));
  const nb = {}; M.poi_notable.forEach(n => { if (n.name && !/^(military|hospital)$/.test(n.name)) (nb[n.sec] = nb[n.sec] || new Set()).add(n.name.replace(/"/g, "")); });
  const notRows = Object.entries(nb).map(([c, s]) => ({ c, r: R_(c), names: [...s] })).filter(x => x.r).sort((a, b) => b.r.d.PSOE - a.r.d.PSOE);
  page({ anchor: "melilla-servicios", region: REG, kicker: "Servicios y centros de cada sección", title: "Los servicios no explican el voto",
    lead: `Se han situado en su sección los ${fmt(M.poi_points.length)} servicios, centros y comercios que OpenStreetMap tiene registrados en Melilla, en diez categorías, y se ha comprobado si las secciones con más centros de cada tipo se comportan de forma distinta, antes y después de descontar su perfil social.`,
    body: `<div class="sx" style="grid-template-columns:74mm minmax(0,1fr);gap:6mm"><div><h3>Centros públicos, sociales y de culto</h3>${melMap(c => seqCol(dPs(c), 5, 50, GC.PSOE), { maxh: 76, points: pts })}
      <div class="legend" style="flex-wrap:wrap">${["educacion", "sanidad", "social", "culto_musulman", "culto_otros", "admin", "cultura"].map(k => `<span class="sw"><i style="background:${PCOL[k]};border-radius:50%"></i>${esc(catLab[k])}</span>`).join("")}</div>
      <p class="note">Fondo: subida del PSOE. No se dibujan comercio, hostelería ni instalaciones deportivas.</p></div>
      <div><table class="dense pv tiny"><thead><tr><th class="l">Categoría</th><th>Centros</th><th>Secc.</th><th>Δ PSOE con</th><th>Δ PSOE sin</th><th>r</th><th>r parcial</th></tr></thead><tbody>
      ${POI.map(p => `<tr><td class="l">${dot(PCOL[p.k])}${esc(p.label)}</td><td>${p.n}</td><td>${p.secs}</td><td>${pp(p.with)}</td><td>${pp(p.without)}</td><td>${rr(p.r_psoe)}</td><td class="b">${rr(p.rp_psoe)}</td></tr>`).join("")}</tbody></table>
      <p class="note">«Δ PSOE con / sin»: subida media en las secciones con y sin algún centro de ese tipo. «r parcial»: relación que queda tras descontar el perfil social del barrio.</p>
      ${list([`<b>Ninguna categoría tiene efecto propio.</b> Las secciones con más servicios suben menos, pero porque los servicios están en el centro, que es más rico; al descontar el perfil social, ninguna correlación pasa de ±0,30.`,
        `<b>Mezquitas:</b> OSM solo recoge ${POI.find(p => p.k === "culto_musulman").n}; las secciones que tienen una no suben más que las demás (r parcial ${rr(POI.find(p => p.k === "culto_musulman").rp_psoe)}).`,
        `<b>Cuarteles:</b> la sección 05-008 (Los Pinares), la que más se aparta de lo esperado, incluye el acuartelamiento del Tercio Gran Capitán. Es un dato a tener en cuenta, no una explicación.`,
        `<b>CETI:</b> está en la sección 08-011 (${pp(byId["5200108011"].d.PSOE)} puntos, ${dec(byId["5200108011"].res_psoe, 0)} más de lo esperado). Sus residentes no tienen derecho de voto en unas generales, así que no puede ser un efecto directo.`])}</div></div>
    <h3 style="margin-top:2mm">Centros destacados por sección</h3><table class="dense tiny"><thead><tr><th class="l">Sección</th><th>Δ PSOE</th><th class="l">Centros (OpenStreetMap)</th></tr></thead><tbody>
      ${notRows.slice(0, 6).map(x => `<tr><td class="l b">${x.c.slice(5, 7)}-${x.c.slice(7)}</td><td>${pp(x.r.d.PSOE)}</td><td class="l" style="white-space:normal">${esc(x.names.slice(0, 4).join(" · "))}</td></tr>`).join("")}</tbody></table>
    <p class="note"><b>Límites:</b> la cobertura de OpenStreetMap es incompleta (faltan mezquitas, asociaciones y casi todo el comercio de barrio) y el recuento no indica en qué colegio vota cada mesa. Con ${rows.length} secciones el análisis es orientativo. © colaboradores de OpenStreetMap (ODbL), datos de ${esc((M.poi_meta.date || "").slice(0, 10).split("-").reverse().join("-"))}.</p>` });

  // 15 · conclusiones
  page({ anchor: "melilla-conclusiones", region: REG, kicker: "Conclusiones", title: "Qué explica la subida y qué queda por comprobar",
    lead: "Seis explicaciones posibles, con la evidencia que tiene cada una en los datos del recuento, del INE y de OpenStreetMap.",
    body: `<table class="dense pv"><thead><tr><th class="l" style="width:34mm">Explicación</th><th class="l">Qué dicen los datos</th><th style="width:22mm">Evidencia</th></tr></thead><tbody>
      <tr><td class="l b" style="white-space:normal">Vuelta a las urnas de los barrios que no votaron en 2023</td><td class="l" style="white-space:normal">Los distritos 4 y 5 pasan del ${pct(AH.ppart, 0)} al ${pct(AH.part, 0)} de participación. La abstención de 2023 explica el ${pct(ec.abst23_dpsoe ** 2 * 100, 0)} de la subida del PSOE por sección. Al menos ${fmt(minNew)} de sus ${fmt(dPsoe)} votos nuevos vienen de quien no votó entonces. En 2023 Melilla votó ${dec(M.hist["2019"] ? M.hist["2019"][2] / 100 - T23.part : 0, 0)} puntos menos que en noviembre de 2019.</td><td><span class="st" style="color:${C.green}">Fuerte</span></td></tr>
      <tr><td class="l b" style="white-space:normal">Recomposición de candidaturas</td><td class="l" style="white-space:normal">Coalición por Melilla y Sumar (${fmt(vt("2023", "CPM") + vt("2023", "SUMAR"))} votos en 2023) no concurren. El PSOE de 2026 reproduce el mapa del bloque de 2023 (r = ${rr(ec.bloc23_psoe26)}). Explica una parte menor: como mucho ${pct((vt("2023", "CPM") + vt("2023", "SUMAR")) / dPsoe * 100, 0)} de la ganancia.</td><td><span class="st" style="color:${C.green}">Fuerte</span>, parcial</td></tr>
      <tr><td class="l b" style="white-space:normal">Crecimiento o alteración del censo</td><td class="l" style="white-space:normal">El censo crece ${pp((T26.c / T23.c - 1) * 100)} % y no más donde más sube el PSOE (r = ${rr(corOf("d_censo").r_psoe)}). Hay tantos electores como adultos españoles estima el INE (cociente ${dec(medR, 2)}).</td><td><span class="st" style="color:#9AA5B1">Descartada</span></td></tr>
      <tr><td class="l b" style="white-space:normal">Concentración en el voto tardío o por correo</td><td class="l" style="white-space:normal">A las 18:00 el distrito 5 ya superaba toda su participación de 2023. El voto tardío baja del ${pct(L[4].p_late, 0)} al ${pct(L[4].late, 0)} de los votantes y no guarda relación con el voto al PSOE (r = ${rr(M.late_corr.r_late_psoe26)}). Falta el dato oficial de voto por correo por mesa.</td><td><span class="st" style="color:#E0A100">Sin indicios</span></td></tr>
      <tr><td class="l b" style="white-space:normal">Errores de mesas concretas</td><td class="l" style="white-space:normal">Todas las mesas cuadran y la subida es uniforme en las ${ms.filter(m => m.dist === "04" || m.dist === "05").length} mesas de los distritos 4 y 5. Solo ${FM.length} mesas de ${ms.length} se apartan de su entorno en el resultado, casi todas fuera de esos distritos.</td><td><span class="st" style="color:#9AA5B1">Descartada</span></td></tr>
      <tr><td class="l b" style="white-space:normal">Efecto de servicios o centros concretos</td><td class="l" style="white-space:normal">Ninguna categoría de servicios tiene relación con la subida una vez descontado el perfil social. Cobertura de datos incompleta.</td><td><span class="st" style="color:#9AA5B1">Sin efecto</span></td></tr></tbody></table>
    <div class="two" style="margin-top:4mm"><div><h3>Lo esencial</h3>${list([
      `La subida del PSOE en Melilla es <b>una movilización masiva y homogénea de los barrios más pobres</b>, que en 2023 apenas votaron, sumada a la desaparición de Coalición por Melilla y Sumar de la papeleta.`,
      `Es <b>estadísticamente excepcional</b> (la mayor subida de participación de las 52 circunscripciones: ${pp(M.context.prov_rank[0][1])} puntos, por delante de ${esc(M.context.prov_rank[1][0])}, ${pp(M.context.prov_rank[1][1])}; ${M.context.big_mel} de las ${M.context.big_mel + M.context.big_rest} secciones de España donde sube más de 25 puntos están aquí), pero <b>internamente coherente</b>: mismo patrón en todas las mesas, a todas las horas y en línea con el perfil social de cada sección.`,
      `Para el PP el dato relevante es doble: <b>gana ${fmt(vt("2026", "PP") - vt("2023", "PP"))} votos</b> y mejora en los distritos donde ya ganaba, pero <b>su techo no alcanza</b> si los distritos 4 y 5 votan al 60 %: allí pierde votos en términos absolutos.`])}</div>
      <div><h3>Qué comprobar en el escrutinio general y después</h3>${list([
        `<b>Voto por correo por mesa</b> (actas de sesión y Junta Electoral de Zona): es la única comprobación directa que el recuento provisional no permite.`,
        `<b>Actas de las mesas señaladas:</b> 08-011-A, 08-004-B, 07-006-A y 03-001-U.`,
        `<b>Generales de noviembre de 2019 por mesa</b> (Infoelectoral, fichero 02201911_MESA): permitiría saber si 2026 es una vuelta a la participación de 2019 en esos barrios o algo nuevo, y cuánto voto de Coalición por Melilla había entonces.`,
        `<b>Altas en el censo del distrito 3</b> (${pp((DS[2].c / DS[2].pc - 1) * 100)} %), el único que crece claramente por encima de la media, y la sección 05-008, la que más se aparta de su perfil.`])}</div></div>
    <p class="note">Este capítulo describe pautas estadísticas de resultados agregados. No atribuye conductas a personas ni acredita irregularidad alguna; las mesas señaladas son puntos de comprobación del escrutinio general.</p>` });
  // revisión de actas (solo en el informe suelto de Melilla)
  if (ONLY_MEL) {
    const mid_ = m => `${m.dist}-${m.sec}-${m.mesa}`, withF = c => ms.filter(m => m.flags.some(f => f[0] === c));
    const why = (c, m) => m.flags.find(f => f[0] === c)[1].replace(/^Δ PSOE \+/, "el PSOE sube ").replace(/^Δ participación \+/, "la participación sube ").replace(/ frente a \+/, " puntos, frente a ");
    const cap1 = t => t.charAt(0).toUpperCase() + t.slice(1);
    const s58 = ms.filter(m => m.cusec === "5200105008");
    const PR = [
      ["Alta", withF("psoe"), a => a.map(m => why("psoe", m)).join("; "), "Cotejar el acta de escrutinio con el dato provisional, candidatura a candidatura, y comprobar que los votantes coinciden con las papeletas contadas."],
      ["Alta", withF("interna"), a => a.map(m => `${mid_(m)}: ${why("interna", m)}`).join("; "), "Descartar un baile de cifras entre candidaturas o entre mesas: comparar el acta con la de las otras mesas de la misma sección."],
      ["Media", withF("tardio"), a => a.map(m => why("tardio", m)).join("; "), "Número de votos por correo anotado en el acta de sesión y certificados incorporados a la urna."],
      ["Media", un, a => `Más del 90 % al PSOE (${fmt(sum(a, m => m.v))} votantes en total). Son coherentes con el voto del bloque en 2023 y no saltan como aviso estadístico, pero son las de mayor efecto si hubiera un error`, "Votantes, papeletas, nulos y voto por correo; firmas de los interventores y protestas anotadas."],
      ["Media", s58, () => `Sección 05-008 (Pinares): el PSOE sube ${pp(byId["5200105008"].d.PSOE)} puntos, ${dec(byId["5200105008"].res_psoe, 0)} más de lo que predice su perfil${M.part_psoe ? "; la mesa B es la que más se aparta de la relación entre participación y PSOE" : ""}`, "Acta de sus mesas y, después, altas y bajas del censo de la sección."],
      ["Baja", withF("avance"), () => "El avance de las 18:00 supera la participación final: error en el dato del avance, no del escrutinio", "Confirmar que los votantes del acta coinciden con el recuento. Sin efecto en el resultado."],
      ["Baja", withF("part"), a => a.map(m => `${mid_(m)}: ${why("part", m)}`).join("; "), "Comprobar la suma del acta. Sin otro indicio."]].filter(x => x[1].length);
    const col = { Alta: C.coral, Media: "#E0A100", Baja: "#9AA5B1" };
    const hiSet = [...withF("psoe"), ...withF("interna")], margin = vt("2026", "PSOE") - vt("2026", "PP");
    page({ anchor: "melilla-actas", region: REG, kicker: "Revisión de actas · Acciones", title: "Qué revisar en el escrutinio general y en qué orden",
      lead: `El análisis no encuentra indicios de irregularidad en Melilla. La revisión de actas sirve para cerrar las tres comprobaciones que el recuento provisional no permite: la transcripción de las actas en las mesas que se apartan de su entorno, el voto por correo de cada mesa y las altas del censo.`,
      body: `<h3>Mesas a revisar, por orden de prioridad</h3><table class="dense pv"><thead><tr><th style="width:15mm">Prioridad</th><th class="l" style="width:33mm">Mesas</th><th class="l">Por qué</th><th class="l" style="width:62mm">Qué comprobar en el acta</th></tr></thead><tbody>
        ${PR.map(x => `<tr><td><span class="st" style="color:${col[x[0]]}">${x[0]}</span></td><td class="l b" style="white-space:normal">${x[1].map(mid_).join(", ")}</td><td class="l" style="white-space:normal">${esc(cap1(x[2](x[1])))}.</td><td class="l" style="white-space:normal">${x[3]}</td></tr>`).join("")}</tbody></table>
      <p class="note">Mesa: distrito-sección-mesa. Criterios de la comprobación 3 de este informe.</p>
      <div class="two" style="margin-top:2mm;gap:7mm"><div><h3>Antes y durante el escrutinio general (4 a 7 de diciembre)</h3>${list([
          `<b>Reunir las copias de las actas</b> de escrutinio y de sesión que conservan interventores y apoderados de las ${ms.length} mesas, empezando por las de la tabla.`,
          `<b>Cotejar acta y dato provisional</b> en las ${hiSet.length} mesas de prioridad alta y anotar cualquier diferencia de votos por candidatura.`,
          `<b>Tomar nota del voto por correo de cada mesa,</b> que figura en el acta de sesión: al menos en las ${ms.filter(m => m.dist === "04" || m.dist === "05").length} mesas de los distritos 4 y 5 y en la 03-001-U. Es la única comprobación directa que falta.`,
          `<b>Tener presente el marco legal.</b> En el escrutinio general la Junta Electoral no anula actas ni votos: verifica el recuento y la suma (artículo 106 de la LOREG). Las reclamaciones solo pueden referirse a incidencias recogidas en las actas y se presentan en el plazo de un día (artículo 108). Conviene confirmarlo con la Asesoría Jurídica.`])}</div>
        <div><h3>Después del escrutinio</h3>${list([
          `<b>Pedir a la Oficina del Censo Electoral las altas y bajas de 2023 a 2026</b> del distrito 3 (${pp((DS[2].c / DS[2].pc - 1) * 100)} %), el único que crece claramente por encima de la media, y de la sección 05-008.`,
          `<b>Reconstruir el voto por correo por mesa</b> (solicitudes y votos emitidos) y compararlo con julio de 2023 y noviembre de 2019.`,
          `<b>Incorporar las mesas de noviembre de 2019</b> para saber si 2026 es una vuelta a la participación de entonces en los distritos 4 y 5 o algo nuevo.`,
          `<b>Actualizar este informe con el resultado definitivo</b> y completarlo con trabajo cualitativo en los barrios que más cambian.`])}</div></div>
      <p class="key" style="margin:3mm 0 2mm">El PSOE aventaja al PP en ${fmt(margin)} votos. Las ${hiSet.length} mesas de prioridad alta suman ${fmt(sum(hiSet, m => m.v))} votantes: la revisión no puede cambiar el escaño, pero sí dar certeza sobre el dato y sobre lo que queda por explicar.</p>
      <p class="note">Las mesas señaladas son puntos de comprobación. Ninguna acredita una irregularidad ni atribuye conductas a personas.</p>` });
  }
}
// ═════════ 16 · Diez acciones ═════════
function accionesData() {
  const typ = k => R.types.find(t => t.k === k), qe = R.q_edad_media.rows;
  const N = TR ? TR.groups.nat.ES : null, O = TR ? TR.orig : [], Dd = TR ? TR.dest : [];
  const f = (a, b, M) => { M = M || N; return M[O.indexOf(a)][Dd.indexOf(b)] / M[O.indexOf(a)].reduce((x, y) => x + y, 0) * 100; };
  const seats = PRI ? Object.entries(PRI.seat).map(([p, x]) => ({ name: PROV[p], ...x })).sort((x, y) => x.margin - y.margin) : [];
  const hi = MA ? MA.cases.filter(c => c.sev === 3).length : 0, mid = MA ? MA.cases.filter(c => c.sev === 2).length : 0;
  const rel = MA ? Object.entries(MA.seat).filter(([, x]) => x.relevant).map(([p]) => MA.provinces[p]) : [];
  const AH = MEL ? MEL.context : null;
  const A = [
    ["Cerrar el recuento: seguir las mesas señaladas y actualizar el informe",
      `Hay ${fmt(hi)} casos de gravedad alta y ${fmt(mid)} de gravedad media en el recuento provisional${rel.length ? `; en ${rel.map(esc).join(" y ")} podrían afectar al último escaño` : ""}. Además, ${PRI && PRI.review ? fmt(PRI.review) + " secciones están fuera de la lista de prioridades hasta que se confirmen" : "las cifras son provisionales"}.`,
      `Entregar la lista del capítulo 11 a los representantes en las juntas electorales, registrar qué se corrige y rehacer el informe con el resultado definitivo y el voto exterior.`,
      `Diciembre de 2026 (escrutinio general) y enero de 2027 (edición definitiva).`],
    ["Estudio específico de Melilla y Ceuta",
      `La participación sube ${ppa(MEL ? MEL.totals["2026"].part - MEL.totals["2023"].part : R.prov["52"].dpart)} en Melilla y ${ppa(R.prov["51"].dpart)} en Ceuta: son las dos mayores subidas de España. En Melilla el cambio se concentra en los distritos 4 y 5 y se explica por la vuelta a las urnas de barrios que no votaron en 2023; en Ceuta no se ha estudiado.`,
      `Pedir el voto por correo por mesa y las altas y bajas del censo, incorporar las mesas de 2019, repetir en Ceuta el análisis del capítulo 15 y completarlo con trabajo cualitativo en los barrios que más cambian.`,
      `Primer trimestre de 2027.`],
    ["Contrastar las transferencias con una encuesta postelectoral",
      `Las transferencias del capítulo 12 son una estimación a partir de resultados por sección${TR ? ` (error del ${dec(TR.hete_nat, 1)}${NB}%)` : ""}. De ellas dependen las prioridades y los escenarios, y dos resultados piden contraste: el paso PSOE → PP${N ? ` (${pct(f("PSOE", "PP"))})` : ""} y el destino de los antiguos abstencionistas.`,
      `Cruzar con el recuerdo de voto de las encuestas postelectorales que se publiquen y encargar una propia con muestra reforzada en barrios populares y en las provincias con escaños ajustados.`,
      `Primer trimestre de 2027.`],
    ["Piloto de campo con grupo de control en las secciones A",
      `${PRI ? `Las 1.000 secciones A reúnen ${fmt(PRI.totals.pot_A)} votos potenciales, pero es una estimación: no se sabe cuántos se convierten con trabajo real.` : "Los votos potenciales son una estimación."} El capítulo 14 prueba conversiones del 10 al 50${NB}% que nadie ha medido.`,
      `Elegir pares de secciones A parecidas, trabajar una de cada par (presencia, puerta a puerta, mensaje local) y comparar su resultado en las elecciones municipales y autonómicas de mayo de 2027.`,
      `Diseño en enero de 2027; medición en mayo de 2027.`],
    ["Conocer al votante que pasa del PSOE al PP",
      `Es la entrada que amplía la mayoría con más seguridad. ${TR && TR.groups.dec ? `Es un trasvase de clase media y alta: ${pct(f("PSOE", "PP", TR.groups.dec["10"]))} en el decil más rico frente a ${pct(f("PSOE", "PP", TR.groups.dec["1"]))} en el más pobre.` : ""}${PRI ? ` En la lista de prioridades hay ${fmt(PRI.totals.actions_AB.disputar_psoe)} secciones A y B con la acción «disputar al PSOE».` : ""}`,
      `Estudio cualitativo (grupos y entrevistas) en esas secciones: quién es, por qué cambió, qué le haría volver atrás y qué mensaje lo consolida.`,
      `Segundo trimestre de 2027.`],
    ["Un plan propio para los barrios populares",
      `En el decil más pobre el PP tiene el ${pct(sh(D1.all, "PP"))} y baja ${ppa(dsh(D1.cmp, "PP"))}, mientras VOX sube ${ppa(dsh(D1.cmp, "VOX"))}. En la periferia popular el PSOE pierde ${ppa(dsh(typ("popular").cmp, "PSOE"))} y ese voto no llega al PP.`,
      `Seleccionar veinte barrios de periferia popular de distintas ciudades, estudiar qué pide ese votante (vivienda, empleo, seguridad, servicios) y probar mensajes y portavoces antes de extenderlo.`,
      `Primer semestre de 2027.`],
    ["Observatorio de los escaños ajustados",
      (() => { const w = seatsWin().slice(0, 6), r = seatsRisk(); return w.length ? `Un escaño más cuesta menos de ${fmt(Math.ceil(w[w.length - 1].cost / 100) * 100)} votos en ${joinY(w.map(x => esc(x.name)))} (capítulo 14).${r.length ? ` Y el PP puede perder ${r.length === 1 ? "el de" : "los de"} ${joinY(r.map(x => esc(x.name)))} con menos de 2.000 votos.` : ""}` : "Varias provincias se deciden por pocos votos."; })(),
      `Ficha trimestral por provincia con sus secciones prioritarias, la evolución del censo y las encuestas disponibles, y un responsable territorial para cada una.`,
      `Arranque en febrero de 2027; revisión trimestral.`],
    ["Reconstruir una serie comparable en Canarias",
      `${NOVOX23.length ? `En ${NOVOX23.map(p => esc(PROV[p])).join(" y ")} VOX no tuvo votos en julio de 2023, así que la comparación con 2026 mezcla dos cosas: lo que cambia y lo que simplemente vuelve.` : "La comparación con 2023 no es homogénea en todas las provincias."} ${seats.find(x => /Tenerife/.test(x.name)) ? `Y allí el PP está a ${fmt(seats.find(x => /Tenerife/.test(x.name)).margin)} votos de un escaño.` : ""}`,
      `Rehacer el análisis de la provincia tomando como referencia las generales de 2019 y las autonómicas de 2023, y revisar con ese criterio sus secciones prioritarias.`,
      `Primer trimestre de 2027.`],
    ["Jóvenes y nuevos electores",
      `${N ? `Entre los nuevos electores, PP (${pct(f("NUEVOS", "PP"))}) y VOX (${pct(f("NUEVOS", "VOX"))}) están casi igualados. ` : ""}En el quinto de barrios más jóvenes VOX llega al ${pct(sh(qe[0].all, "VOX"))} y el PP se queda en el ${pct(sh(qe[0].all, "PP"))}.`,
      `Seguir cada año las altas del censo por sección, estudiar el voto joven con encuesta específica y actualizar los indicadores cuando el INE publique nuevos datos de renta por sección.`,
      `Encuesta en el segundo trimestre de 2027; actualización cuando se publiquen los datos.`],
    ["Convertir el informe en una herramienta de uso diario",
      `El informe es una foto de ${fmt(ALL.k)} secciones. Su valor está en poder consultarlo por provincia, municipio y barrio, y en repetirlo en cada elección.`,
      `Llevar a la aplicación las fichas de sección (2023 y 2026, con 2019 cuando se incorpore), la lista de prioridades y el coste de cada escaño; y repetir el análisis con las municipales y autonómicas de mayo de 2027.`,
      `Primera versión en marzo de 2027; actualización tras mayo de 2027.`],
  ];
  return A;
}
function chAcciones() {
  const A = accionesData();
  const block = (x, i) => `<div class="act"><div class="an">${String(i + 1).padStart(2, "0")}</div><div><h4>${x[0]}</h4><p><small>Por qué</small>${x[1]}</p><p><small>Qué hacer</small>${x[2]}</p><p><small>Cuándo</small>${x[3]}</p></div></div>`;
  page({ anchor: "acciones", label: "16 · Diez acciones para 2027", region: "16 · Acciones", chapter: "Diez acciones para 2027", chapterSmall: "Capítulo 16",
    kicker: "Para seguir investigando y para poner en marcha", title: "Cinco acciones para cerrar lo que queda abierto",
    lead: "Cada acción parte de un dato del informe, dice qué habría que hacer y propone un plazo. Las cinco primeras cierran lo que queda abierto; las cinco siguientes preparan el próximo ciclo.",
    body: A.slice(0, 5).map(block).join("") });
  page({ region: "16 · Acciones", kicker: "Para seguir investigando y para poner en marcha", title: "Cinco acciones para preparar el próximo ciclo",
    body: A.slice(5).map((x, i) => block(x, i + 5)).join("") + `<p class="key" style="margin-top:6mm">Tres de las diez tienen fecha fija: el escrutinio general de diciembre, el diseño del piloto en enero y las elecciones de mayo de 2027, que son la primera ocasión de comprobar si las prioridades de este informe funcionan.</p>` });
}

function coverMel() {
  const [n, ...r] = AUTHOR ? AUTHOR.split(/\s+[-–—]\s+/) : [];
  const T26 = MEL.totals["2026"], T23 = MEL.totals["2023"];
  return `<section class="page cover"><div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>ANÁLISIS TERRITORIAL</span></div>
  <div class="c-mid"><div class="c-kicker">Mesas, secciones, distritos y barrios frente a julio de 2023</div><h1>Melilla,<br>mesa a mesa</h1>
  <div class="c-sub">Qué ha pasado en las ${MEL.mesas.length} mesas de Melilla: censos, participación hora a hora, voto por barrios, indicadores del INE por sección y servicios de cada zona, con el foco en la subida del PSOE.</div>
  <div class="c-parties"><div style="border-top-color:${GC.PSOE}"><b>PSOE</b><span>${fmt(T26.g.PSOE)}</span><small>votos (${fmt(T23.g.PSOE)} en 2023)</small></div><div style="border-top-color:${GC.PP}"><b>PP</b><span>${fmt(T26.g.PP)}</span><small>votos (${fmt(T23.g.PP)} en 2023)</small></div>
    <div style="border-top-color:#A9C3E3"><b>Participación</b><span>${pct(T26.part, 1)}</span><small>${pct(T23.part, 1)} en 2023</small></div><div style="border-top-color:#A9C3E3"><b>Votantes</b><span>+${fmt(T26.v - T23.v)}</span><small>más que en 2023</small></div></div></div>
  <div>${n ? `<div class="c-author"><small>Elaborado por</small><b>${esc(n)}</b>${r.length ? `<span>${esc(r.join(" - "))}</span>` : ""}</div>` : ""}<div class="c-bot"><div><small>Mesas y secciones</small>${MEL.mesas.length} mesas · 44 secciones · 8 distritos</div><div><small>Resultados</small>Ministerio del Interior (2026 provisional y 2023)</div><div><small>Contexto</small>INE (ADRH 2024, Censo 2021) y OpenStreetMap</div></div></div></section>`;
}

// ═════════ Versión ejecutiva (--ejecutivo): portada a media página y seis páginas ═════════
const REF = {};   // capítulo → página del informe completo (se calcula montando antes el informe entero)
let BOOKPAGES = 0;
const rf = (...ns) => `<p class="rf">Informe completo: ${ns.map(n => `capítulo ${n}${REF[n] ? ` (pág. ${REF[n]})` : ""}`).join(" · ")}</p>`;
function coverHalf(o) {
  const im = foto(o.foto), fm = FMETA[o.foto];
  return `<section class="page hc">${im ? `<img class="hph" src="${im}" alt="" style="object-position:${o.pos || "50% 50%"}">` : ""}<div class="hsh"></div>
  <div class="hc-top"><span>Elecciones generales</span><span>29 de noviembre de 2026</span></div>
  <div class="hc-mid"><div class="hc-k">${esc(o.kicker)}</div><h1>${o.title}</h1><div class="hc-s">${o.sub}</div>
  ${o.tiles ? `<div class="hc-t">${o.tiles.map(t => `<div><b>${t[0]}</b><span>${t[1]}</span></div>`).join("")}</div>` : ""}</div>
  <div class="hc-bot"><div class="hc-cred">${esc(o.credit || "")}${fm ? `<br>Fotografía: Partido Popular · «${esc(fm.title.replace(/\.$/, ""))}», ${fm.date.split("-").reverse().join("-")}` : (o.fotoCredit ? "<br>" + esc(o.fotoCredit) : "")}</div>${ppLogo(11)}</div></section>`;
}
function xpage(o) {
  PAGES.push({ anchor: o.anchor, kind: "page", title: plain(o.title), html: `<section class="page ex" id="${o.anchor}"><header><span>${TITLE} · ${SUBTITLE}</span><span class="hr">Versión ejecutiva</span></header>
  <div class="kicker">${esc(o.kicker)}</div><h2>${o.title}</h2>${o.lead ? `<p class="lead">${o.lead}</p>` : ""}${o.body}
  <footer><span>${esc(FOOT)}</span><span>@@PN@@</span></footer></section>` });
}
function chEjecutivo() {
  const typ = k => R.types.find(t => t.k === k), P = R.pp, urb = R.urban, B = ESC.base, thr = ESC.swing_threshold;
  const N = TR.groups.nat.ES, O = TR.orig, Dd = TR.dest;
  const f = (a, b, M) => { M = M || N; return M[O.indexOf(a)][Dd.indexOf(b)] / M[O.indexOf(a)].reduce((x, y) => x + y, 0) * 100; }, nv = (a, b) => N[O.indexOf(a)][Dd.indexOf(b)];
  const flipsTo = Object.entries(NAT.flips).filter(([k]) => k.endsWith(">PP")).reduce((x, [, v]) => x + v, 0);
  const flipsFrom = Object.entries(NAT.flips).filter(([k]) => k.startsWith("PP>")).reduce((x, [, v]) => x + v, 0);
  const qe = R.q_edad_media.rows, mid = R.renta_dec.slice(1, 9).map(d => sh(d.all, "PP"));
  const firstDec = R.renta_dec.filter(d => ["PSOE", "VOX", "SUMAR", "NAC"].every(k => sh(d.all, "PP") > sh(d.all, k))).length;
  const win = seatsWin().slice(0, 6), risk = seatsRisk();
  const cc = n => { const e = Object.entries(R.ccaa).find(([c]) => CCAA[c] && CCAA[c].name.includes(n)); return e ? { ...e[1], name: CCAA[e[0]].name } : null; };
  const caps = Object.values(R.capitals), cap = n => caps.find(x => x.name.startsWith(n));
  const short = n => n.replace("Comunidad Foral de ", "").replace("Comunidad de ", "").replace("Ciudad Autónoma de ", "").replace("Principado de ", "").replace("Región de ", "").replace("Comunitat Valenciana", "C. Valenciana");
  const OL = { PP: "PP", PSOE: "PSOE", VOX: "VOX", SUMAR: "Sumar", NAC: "Nacionalistas", OTROS: "Otros", ABST: "Abstención", NUEVOS: "Nuevos electores" };
  const DL = { PP: "PP", PSOE: "PSOE", VOX: "VOX", SUMAR: "Sumar / FA", SALF: "SALF", NAC: "Nacionalistas", OTROS: "Otros", ABST: "Abstención", BAJAS: "Bajas del censo" };
  const find = (k, v) => ESC.scen.find(r => r.key === k && (!v || r.variant.startsWith(v)));
  const dS = (v, b) => { const d = v - b; return d ? `${d > 0 ? "+" : "−"}${Math.abs(d)}` : "="; };
  const hiM = MA.cases.filter(c => c.sev === 3).length, midM = MA.cases.filter(c => c.sev === 2).length;
  const relM = Object.entries(MA.seat).filter(([, x]) => x.relevant).map(([p, x]) => ({ name: MA.provinces[p], ...x }));

  // 1 · lo esencial
  const seatBar = (() => {
    const W = 560, bw = W / 350, segs = [["PSOE", "PSOE", GC.PSOE], ["SUMAR", "Sumar / FA", GC.SUMAR], ["ERC", "ERC", "#F5A623"], ["BILDU", "EH Bildu", "#F7B84B"], ["ADELANTE", "Adelante", "#F9C970"], ["BNG", "BNG", "#FBD993"], ["JUNTS", "Junts", "#00B3A4"], ["PNV", "PNV", "#4CC9BE"], ["CC", "CC", "#8EDDD5"], ["VOX", "VOX", GC.VOX], ["PP", "PP", GC.PP]];
    let x = 0, o = "";
    segs.forEach(([k, n, c]) => { const v = B.party[k] || 0, w = v * bw; if (!v) return;
      o += `<rect x="${x}" y="20" width="${Math.max(0.5, w - 0.6)}" height="24" fill="${c}"/>`;
      if (v >= 11) o += `<text x="${x + w / 2}" y="36" text-anchor="middle" font-size="9" font-weight="700" fill="#fff">${v}</text>`;
      if (v >= 40) o += `<text x="${x + w / 2}" y="55" text-anchor="middle" font-size="8" fill="#3D4B5C">${n}</text>`;
      x += w; });
    const bl = [["Izquierda", B.blocs.IZQ, 0], ["Nacionalistas", B.blocs.NACI + B.blocs.NACD, B.blocs.IZQ], ["Derecha", B.blocs.DER, 350 - B.blocs.DER]];
    bl.forEach(([n, v, st]) => { o += `<line x1="${st * bw + 1}" x2="${(st + v) * bw - 1}" y1="14" y2="14" stroke="#8A97A6"/><text x="${(st + v / 2) * bw}" y="9" text-anchor="middle" font-size="8.5" font-weight="700" fill="${C.navy}">${n} · ${v}</text>`; });
    o += `<line x1="${W / 2}" x2="${W / 2}" y1="16" y2="48" stroke="${C.navy}" stroke-width="1.2" stroke-dasharray="3 2"/><text x="${W / 2}" y="66" text-anchor="middle" font-size="7.5" fill="${C.navy}">mayoría absoluta: 176</text>`;
    return `<svg viewBox="0 0 ${W} 70" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Inter,Arial">${o}</svg><p class="note" style="margin-top:0">Entre el PSOE y VOX, de izquierda a derecha: ${segs.filter(([k]) => B.party[k] && B.party[k] < 40).map(([k, n]) => `${n} ${B.party[k]}`).join(" · ")}.</p>`;
  })();
  xpage({ anchor: "x1", kicker: "Lo esencial", title: `El PP gana con ${B.party.PP} escaños y la derecha suma ${B.blocs.DER}`,
    lead: `Las conclusiones del informe postelectoral completo${BOOKPAGES ? ` (${BOOKPAGES} páginas)` : ""} en seis páginas. Recuento provisional, sin voto exterior; las variaciones son frente a julio de 2023 en las secciones comparables. Cada bloque indica el capítulo y la página del informe completo donde está el detalle.`,
    body: `<div class="tiles"><div><small>PP</small><b>${pct(sh(ALL, "PP"))}</b><span>${B.party.PP} escaños · ${ppu(dsh(CMP, "PP"))}</span></div>
      <div><small>PSOE</small><b>${pct(sh(ALL, "PSOE"))}</b><span>${B.party.PSOE} escaños · ${ppu(dsh(CMP, "PSOE"))}</span></div>
      <div><small>VOX</small><b>${pct(sh(ALL, "VOX"))}</b><span>${B.party.VOX} escaños · ${ppu(dsh(CMP, "VOX"))}</span></div>
      <div><small>Participación</small><b>${pct(ALL.part)}</b><span>${pct(CMP.part23)} en julio de 2023</span></div></div>
    <h3>Los 350 escaños del Congreso</h3>${seatBar}
    <h3 style="margin-top:4mm">Qué ha pasado</h3>
    ${list([
      `<b>La derecha tiene mayoría, pero no holgada.</b> PP (${B.party.PP}) y VOX (${B.party.VOX}) suman ${B.blocs.DER} escaños, ${B.blocs.DER - 176} más de los 176 necesarios. La mayoría se pierde si cede ${dec(thr, 1)} puntos de voto a la izquierda en cada provincia.`,
      `<b>El PP conserva a los suyos y crece por el centro.</b> Retiene el ${pct(f("PP", "PP"))} de sus votantes de 2023 (el PSOE, el ${pct(f("PSOE", "PSOE"))}) y recibe ${fmt(nv("PSOE", "PP"))} votos del PSOE, su principal entrada.`,
      `<b>Gana, pero no crece en cuota.</b> Baja ${ppa(dsh(CMP, "PP"))} mientras VOX sube ${ppa(dsh(CMP, "VOX"))} y el PSOE cae ${ppa(dsh(CMP, "PSOE"))}. El crecimiento en voto de la derecha lo aporta VOX.`,
      `<b>La participación sube ${ppa(CMP.part - CMP.part23)}, sobre todo en los barrios pobres, y no beneficia al PP.</b> De quienes no votaron en 2023 y ahora sí, el PP capta el ${pct(f("ABST", "PP"))}; el PSOE, el ${pct(f("ABST", "PSOE"))}, y VOX, el ${pct(f("ABST", "VOX"))}.`,
      `<b>El PP gana ${fmt(flipsTo)} secciones y pierde ${fmt(flipsFrom)}.</b> Es primera fuerza en ${fmt(NAT.first26cmp.PP)} de las ${fmt(NAT.n_cmp)} secciones comparables (${fmt(NAT.first23.PP)} en 2023).`])}
    ${rf(1, 4, 12, 14)}
    <div class="two xsw" style="margin-top:4mm"><div><h3 style="color:${BLUE}">Lo mejor del resultado</h3>${list([
        `<b>El electorado más fiel:</b> repite el ${pct(f("PP", "PP"))} de sus votantes.`,
        `<b>Saldo positivo con VOX:</b> recibe ${fmt(nv("VOX", "PP"))} votos y cede ${fmt(nv("PP", "VOX"))}.`,
        `<b>Primera fuerza en ${firstDec} de los 10 deciles de renta</b> y ${pct(sh(D10.all, "PP"))} en el más rico.`,
        `<b>Avanza donde menos tenía:</b> Catalunya (${ppu(cc("Catalunya").dpp)}) y País Vasco (${ppu(cc("País Vasco").dpp)}).`,
        `<b>Escaños al alcance:</b> ${win.length} provincias a menos de ${fmt(Math.ceil(win[win.length - 1].cost / 100) * 100)} votos de un diputado más.`])}</div>
      <div><h3 style="color:${C.coral}">Aspectos a mejorar</h3>${list([
        `<b>Barrios populares:</b> ${pct(sh(D1.all, "PP"))} en el decil más pobre, y baja ${ppa(dsh(D1.cmp, "PP"))}.`,
        `<b>Jóvenes:</b> VOX llega al ${pct(sh(qe[0].all, "VOX"))} en los barrios más jóvenes.`,
        `<b>Pueblos:</b> pierde ${ppa(dsh(urb[0].cmp, "PP"))} en los municipios de menos de 2.000 habitantes.`,
        `<b>VOX le disputa su terreno:</b> está a menos de 5 puntos en ${fmt(P.fragile.vs.VOX)} secciones que gana el PP.`,
        `<b>Escaños en riesgo:</b> ${joinY(risk.map(x => esc(x.name)))}, a menos de 2.000 votos.`])}</div></div>
    <p class="key" style="margin-top:5mm">Con la participación en máximos, cada voto nuevo hay que ganárselo a otro partido: la prioridad para 2027 es persuadir, no movilizar.</p>` });

  // 2 · perfil del votante
  xpage({ anchor: "x2", kicker: "El votante del Partido Popular", title: "Gana donde hay renta y edad; le cuesta en los barrios populares y jóvenes",
    lead: `El perfil se describe por barrios, no por personas: cada sección censal se clasifica por la renta, la edad y el origen de sus vecinos (INE) y se cruza con su voto.`,
    body: `<div class="two" style="grid-template-columns:1.25fr 1fr;gap:7mm"><div><h3>Voto según la renta del barrio (deciles, de más pobre a más rico)</h3>
      ${lineChart([{ label: "PP", color: GC.PP, values: R.renta_dec.map(d => sh(d.all, "PP")) }, { label: "PSOE", color: GC.PSOE, values: R.renta_dec.map(d => sh(d.all, "PSOE")) }, { label: "VOX", color: GC.VOX, values: R.renta_dec.map(d => sh(d.all, "VOX")) }], { xlabels: decLabels, unit: "%", min: 10, max: 45, h: 250 })}
      ${rf(1, 2)}</div>
      <div>${list([
        `<b>Un salto en lo alto de la escala.</b> ${pct(sh(D10.all, "PP"))} en el 10${NB}% de barrios más ricos, entre el ${Math.floor(Math.min(...mid))} y el ${Math.ceil(Math.max(...mid))}${NB}% en los ocho deciles centrales y ${pct(sh(D1.all, "PP"))} en el más pobre.`,
        `<b>Más voto donde hay más edad.</b> ${pct(sh(qe[4].all, "PP"))} en el quinto de barrios más envejecidos; ${pct(sh(qe[0].all, "PP"))} en el más joven, donde VOX alcanza el ${pct(sh(qe[0].all, "VOX"))}.`,
        `<b>Mejora donde ya era fuerte.</b> Sube ${ppa(dsh(D10.cmp, "PP"))} en el decil más rico y baja ${ppa(dsh(D1.cmp, "PP"))} en el más pobre.`,
        `<b>Ciudad frente a pueblo.</b> Gana ${ppa(dsh(urb[4].cmp, "PP"))} en las ciudades de más de 250.000 habitantes y pierde ${ppa(dsh(urb[0].cmp, "PP"))} en los municipios de menos de 2.000.`])}</div></div>
    <h3 style="margin-top:4mm">Nueve tipos de barrio</h3>
    ${catTable(R.types.map(t => ({ ...t, hl: t.k === "popular" })), { first: "Tipo de barrio", parties: ["PP", "VOX", "PSOE"], extra: [["% censo", r => pct(r.pc)]] })}
    ${rf(6, 7)}
    <div class="two" style="margin-top:3mm"><div><h3 style="color:${BLUE}">Dónde es más fuerte</h3>${list([
        `<b>Rural envejecido (${pct(sh(typ("rural_env").all, "PP"))}) y urbano muy acomodado (${pct(sh(typ("muy_acomodado").all, "PP"))}):</b> sus dos bases. En la primera, sin embargo, pierde ${ppa(dsh(typ("rural_env").cmp, "PP"))}.`,
        `<b>Un voto previsible.</b> El perfil del barrio y la provincia explican el ${Math.round(P.model.r2 * 100)}${NB}% del voto al PP: se sabe dónde debería estar más alto y no lo está.`])}</div>
      <div><h3 style="color:${C.coral}">Dónde no llega</h3>${list([
        `<b>Periferia popular (${pct(sh(typ("popular").all, "PP"))}):</b> el PSOE pierde ${ppa(dsh(typ("popular").cmp, "PSOE"))} y ese voto lo recoge VOX (${ppu(dsh(typ("popular").cmp, "VOX"))}), no el PP (${ppu(dsh(typ("popular").cmp, "PP"))}).`,
        `<b>Barrios de inmigración (${pct(sh(typ("inmigracion").all, "PP"))}) y barrios jóvenes:</b> VOX sube ${ppa(dsh(typ("inmigracion").cmp, "VOX"))} y ${ppa(dsh(typ("joven").cmp, "VOX"))}, aunque su avance no depende de cuánta inmigración hay.`])}</div></div>
    ${rf(3, 9)}` });

  // 3 · movimientos del voto
  const potRows = [["Votantes del PSOE donde el paso al PP ya se produce", PRI.totals.trans], ["Distancia con lo que predice el perfil del barrio", PRI.totals.gap], ["Voto propio de 2023 que se fue", PRI.totals.rec], ["Abstención afín", PRI.totals.aff]];
  xpage({ anchor: "x3", kicker: "De dónde vienen y adónde van los votos", title: "El PP crece por el centro y compite con VOX por abajo",
    lead: `Estimación de las transferencias de voto entre julio de 2023 y 2026 a partir de los resultados sección a sección (error de ajuste del ${dec(TR.hete_nat, 1)}${NB}%). Son órdenes de magnitud, no recuentos.`,
    body: `<div class="two" style="gap:7mm"><div><h3>Qué hicieron en 2026 los votantes del PP de 2023</h3>
      <table class="dense"><thead><tr><th class="l">Destino en 2026</th><th>%</th><th>Votos</th></tr></thead><tbody>
      ${Dd.map(d => [d, f("PP", d), nv("PP", d)]).filter(x => x[1] >= 0.15).sort((a, b) => b[1] - a[1]).map(x => `<tr${x[0] === "PP" ? ' class="hl"' : ""}><td class="l">${DL[x[0]]}</td><td class="b">${pct(x[1])}</td><td>${fmt(x[2])}</td></tr>`).join("")}</tbody></table></div>
      <div><h3>De dónde llegan votos nuevos al PP</h3>
      <table class="dense"><thead><tr><th class="l">Origen en 2023</th><th>% que pasa al PP</th><th>Votos</th></tr></thead><tbody>
      ${O.filter(o => o !== "PP").map(o => [o, f(o, "PP"), nv(o, "PP")]).sort((a, b) => b[2] - a[2]).map(x => `<tr${x[0] === "PSOE" ? ' class="hl"' : ""}><td class="l">${OL[x[0]]}</td><td class="b">${pct(x[1])}</td><td>${fmt(x[2])}</td></tr>`).join("")}</tbody></table></div></div>
    ${rf(12)}
    <div class="two" style="grid-template-columns:1.2fr 1fr;gap:7mm;margin-top:3mm"><div><h3>Variación del voto por decil de renta (puntos)</h3>
      ${groupedBars(decLabels, [{ color: GC.PP, values: R.renta_dec.map(d => dsh(d.cmp, "PP")) }, { color: GC.VOX, values: R.renta_dec.map(d => dsh(d.cmp, "VOX")) }, { color: GC.PSOE, values: R.renta_dec.map(d => dsh(d.cmp, "PSOE")) }], { h: 200 })}
      ${legend([[GC.PP, "PP"], [GC.VOX, "VOX"], [GC.PSOE, "PSOE"]])}</div>
      <div>${list([
        `<b>El votante que llega del PSOE es de clase media y alta:</b> pasa al PP el ${pct(f("PSOE", "PP", TR.groups.dec["10"]))} del voto socialista en el decil más rico y el ${pct(f("PSOE", "PP", TR.groups.dec["1"]))} en el más pobre.`,
        `<b>Donde el PP cae, sube VOX</b> (correlación ${dec(P.vox_competition.r, 2)} entre secciones): ocurre en ${fmt(P.vox_competition.pp_down_vox_up)} secciones.`,
        `<b>Entre los nuevos electores</b> PP (${pct(f("NUEVOS", "PP"))}) y VOX (${pct(f("NUEVOS", "VOX"))}) están casi igualados.`])}</div></div>
    ${rf(1, 9, 12)}
    <h3 style="margin-top:3mm">Dónde está el crecimiento: ${fmt(PRI.totals.pot)} votos potenciales estimados</h3>
    <div class="two" style="grid-template-columns:1fr 1fr;gap:7mm"><div><table class="dense"><thead><tr><th class="l">Origen del voto potencial</th><th>Votos</th><th>%</th></tr></thead><tbody>
      ${potRows.map((x, i) => `<tr${i === 0 ? ' class="hl"' : ""}><td class="l" style="white-space:normal">${x[0]}</td><td class="b">${fmt(x[1])}</td><td>${pct(x[1] / PRI.totals.pot * 100, 0)}</td></tr>`).join("")}</tbody></table></div>
      <div>${list([
        `<b>${fmt(P.swing.n)} secciones bisagra:</b> el PP es segundo a menos de 5 puntos; ${fmt(P.swing.votes_needed)} votos lo harían primero en todas. Casi todas se las disputa al PSOE (${fmt(P.swing.vs.PSOE)}).`,
        `<b>${fmt(P.fragile.n)} secciones frágiles:</b> gana por menos de 5 puntos; en ${fmt(P.fragile.vs.VOX)} el segundo es VOX.`,
        `<b>Las 1.000 secciones de prioridad A</b> reúnen ${fmt(PRI.totals.pot_A)} votos potenciales con el ${pct(PRI.totals.census_A / ALL.census * 100)} del censo.`])}</div></div>
    ${rf(9, 13)}` });

  // 4 · territorios
  const ccRows = Object.entries(R.ccaa).filter(([c]) => CCAA[c]).map(([c, x]) => ({ label: short(CCAA[c].name), value: x.dpp, color: x.dpp >= 0 ? BLUE : C.coral })).sort((a, b) => b.value - a.value);
  const capUp = caps.filter(x => x.dpp != null).sort((a, b) => b.dpp - a.dpp).slice(0, 7), capDn = caps.filter(x => x.dpp != null).sort((a, b) => a.dpp - b.dpp).slice(0, 7);
  const capT = a => `<table class="dense"><thead><tr><th class="l">Capital</th><th>PP</th><th>Δ PP</th><th>Δ VOX</th></tr></thead><tbody>${a.map(x => `<tr><td class="l">${esc(x.name)}</td><td class="b">${pct(x.pp)}</td><td class="${cls(x.dpp)}">${pp(x.dpp)}</td><td class="${cls(x.dvox)}">${pp(x.dvox)}</td></tr>`).join("")}</tbody></table>`;
  const rio = cc("Rioja"), nav = cc("Navarra"), and = cc("Andaluc"), can = cc("Canarias"), cat = cc("Catalunya"), pv = cc("País Vasco"), gal = cc("Galicia"), mad = cc("Madrid"), ceu = cc("Ceuta");
  const overCaps = caps.filter(x => x.mean_res != null).sort((a, b) => b.mean_res - a.mean_res).slice(0, 3);
  xpage({ anchor: "x4", kicker: "Territorios", title: "Avanza en Catalunya y el País Vasco; retrocede en La Rioja, Navarra y Andalucía",
    lead: `Variación del voto al PP frente a julio de 2023 en las secciones comparables de cada comunidad, y los casos que más se apartan de la pauta general.`,
    body: `<div class="two" style="grid-template-columns:1fr 1.25fr;gap:7mm"><div><h3>Variación del PP por comunidad (puntos)</h3>${hbars(ccRows, { fmt: v => pp(v), lab: 86, rh: 13.5 })}${rf(8)}</div>
      <div><h3>Lo más llamativo</h3>${list([
        `<b>La Rioja, la mayor caída entre las comunidades (${ppu(rio.dpp)}).</b> VOX sube ${ppa(rio.dvox)} y el PP pierde ${fmt(rio.from_pp)} secciones y gana ${fmt(rio.to_pp)}. En Logroño baja ${ppa(cap("Logroño").dpp)}.`,
        `<b>Navarra: ${fmt(nav.from_pp)} secciones perdidas y ninguna ganada</b> (${ppu(nav.dpp)}), con el PSOE subiendo ${ppa(nav.dpsoe)}.`,
        `<b>Andalucía pierde voto y gana mapa.</b> El PP baja ${ppa(and.dpp)}, pero el PSOE cae ${ppa(and.dpsoe)}: el PP pasa a ser primera fuerza en ${fmt(and.to_pp)} secciones y deja de serlo en ${fmt(and.from_pp)}.`,
        `<b>Catalunya (${ppu(cat.dpp)}) y País Vasco (${ppu(pv.dpp)}) son sus mayores subidas</b> entre las comunidades. ${joinY(overCaps.map(x => `${esc(x.name)} (${pp(x.mean_res)})`))} rinden por encima de lo que predice su perfil social.`,
        `<b>Canarias: VOX sube ${ppa(can.dvox)}, pero el dato engaña.</b> En Santa Cruz de Tenerife VOX no tuvo votos en julio de 2023 y parte de esa subida es voto que vuelve a su partido.`,
        `<b>Galicia vota al PP sin distinción de renta</b> (correlación ${dec(gal.r_pp, 2)}; gana el ${pct(gal.pp_first, 0)} de las secciones). En Madrid ocurre lo contrario: ${dec(mad.pp_gap, 1)} puntos entre el quinto de barrios más ricos y el más pobre.`,
        `<b>Ceuta y Melilla, en direcciones opuestas.</b> En Ceuta el PP sube ${ppa(ceu.dpp)}; en Melilla baja ${ppa(R.prov["52"].dpp)} porque el PSOE pasa de ${fmt(MEL.totals["2023"].g.PSOE)} a ${fmt(MEL.totals["2026"].g.PSOE)} votos al volver a votar los barrios que se abstuvieron en 2023. Son las dos mayores subidas de participación de España (${ppu(R.prov["51"].dpart)} y ${ppu(MEL.totals["2026"].part - MEL.totals["2023"].part)}).`])}
      ${rf(8, 10, 15)}</div></div>
    <div class="two" style="gap:7mm;margin-top:3mm"><div><h3 style="color:${BLUE}">Capitales donde más sube el PP</h3>${capT(capUp)}</div><div><h3 style="color:${C.coral}">Capitales donde más baja</h3>${capT(capDn)}</div></div>
    <p class="note">Puntos frente a julio de 2023. En Santa Cruz de Tenerife la variación de VOX no es comparable (sin votos en 2023). El informe completo tiene una ficha de cada capital, con su mapa por secciones.</p>${rf(10)}` });

  // 5 · escaños, mesas y Melilla
  const PV50 = find("pp_vox", "50"), T2 = find("psoe_pp", "+2"), P23 = find("part23", "participación"), C25 = find("campo", "secciones A y B, conversión 25");
  const T26 = MEL.totals["2026"], T23 = MEL.totals["2023"];
  xpage({ anchor: "x5", kicker: "Escaños, mesas y Melilla", title: `Una mayoría de ${B.blocs.DER - 176} escaños y ${["cero", "una", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"][win.length + risk.length] || win.length + risk.length} provincias que la deciden`,
    lead: `Los escaños se han simulado moviendo votos sección a sección y repartiendo de nuevo con la ley D'Hondt. La base reproduce los 350 escaños del recuento provisional.`,
    body: `<div class="tiles"><div><small>Derecha (PP + VOX)</small><b>${B.blocs.DER}</b><span>+${B.blocs.DER - 176} sobre la mayoría absoluta</span></div>
      <div><small>La mayoría cae si cede</small><b>${dec(thr, 1)} pts</b><span>de voto a la izquierda en cada provincia</span></div>
      <div><small>Escaños a menos de ${fmt(Math.ceil(win[win.length - 1].cost / 100) * 100)} votos</small><b>${win.length}</b><span>que el PP puede ganar</span></div>
      <div><small>Escaños en riesgo</small><b>${risk.length}</b><span>a menos de 2.000 votos</span></div></div>
    <div class="two" style="gap:7mm"><div><h3 style="color:${BLUE}">Los escaños más baratos de ganar</h3><table class="dense"><thead><tr><th class="l">Provincia</th><th>Votos que hay que mover</th><th class="l">Desde</th></tr></thead><tbody>
      ${win.map(x => `<tr><td class="l b">${esc(x.name)}</td><td class="b">${fmt(x.cost)}</td><td class="l">${x.cost === x.pp_from_vox ? "VOX" : "PSOE"}</td></tr>`).join("")}</tbody></table>
      <h3 style="color:${C.coral};margin-top:3mm">Los escaños que hay que proteger</h3><table class="dense"><thead><tr><th class="l">Provincia</th><th>Votos que lo harían perder</th><th class="l">Frente a</th></tr></thead><tbody>
      ${risk.map(x => `<tr><td class="l b">${esc(x.name)}</td><td class="b">${fmt(x.risk)}</td><td class="l">${x.toPsoe ? "PSOE" : "VOX"}</td></tr>`).join("")}</tbody></table>${rf(14)}</div>
      <div><h3>Qué mueve escaños</h3>${list([
        T2 ? `<b>El voto que llega del PSOE amplía la mayoría:</b> dos puntos más de trasvase dan al PP ${T2.party.PP} escaños (${dS(T2.party.PP, B.party.PP)}) y a la derecha ${T2.blocs.DER} (${dS(T2.blocs.DER, B.blocs.DER)}).` : null,
        PV50 ? `<b>Recuperar voto de VOX mueve escaños dentro del bloque:</b> con la mitad de lo que se fue, el PP tendría ${PV50.party.PP} (${dS(PV50.party.PP, B.party.PP)}) y la derecha ${PV50.blocs.DER} (${dS(PV50.blocs.DER, B.blocs.DER)}).` : null,
        C25 ? `<b>El trabajo de campo puede valer ${C25.party.PP - B.party.PP} escaños:</b> convertir una cuarta parte del voto potencial de las secciones A y B (unos ${fmt(C25.moved)} votos) lleva al PP a ${C25.party.PP}.` : null,
        P23 ? `<b>La participación no es una palanca disponible:</b> con la de 2023 el PP tendría ${P23.party.PP}, pero ese electorado ya ha votado y no lo ha hecho por el PP.` : null])}</div></div>
    <div class="two" style="gap:7mm;margin-top:3mm"><div><h3>Mesas a revisar en el escrutinio general</h3>${list([
        `<b>${fmt(hiM)} casos de gravedad alta y ${fmt(midM)} de gravedad media</b> entre las ${fmt(Object.values(MA.stats).reduce((a, x) => a + x.mesas, 0))} mesas analizadas. Son puntos de control: ninguno prueba una irregularidad.`,
        relM.length ? `<b>Solo ${relM.length === 1 ? "en " + esc(relM[0].name) + " podrían" : "en " + joinY(relM.map(x => esc(x.name))) + " podrían"} afectar al último escaño</b>${relM.length === 1 ? `, que se decide por ${fmt(relM[0].margin)} votos entre ${esc(relM[0].ultima)} y ${esc(relM[0].proxima === "FA" ? "Sumar / FA" : relM[0].proxima)}` : ""}.` : null])}${rf(11)}</div>
      <div><h3>Melilla, el mayor cambio de España</h3>${list([
        `<b>El PSOE pasa de ${fmt(T23.g.PSOE)} a ${fmt(T26.g.PSOE)} votos</b> y la participación, del ${pct(T23.part)} al ${pct(T26.part)}. El PP gana ${fmt(T26.g.PP - T23.g.PP)} votos y aun así queda ${fmt(T26.g.PSOE - T26.g.PP)} por detrás.`,
        `<b>La explicación está en los barrios que no votaron en 2023</b> (distritos 4 y 5), no en mesas concretas: ni el censo, ni el voto tardío, ni las mesas señalan una anomalía. Queda por comprobar el voto por correo por mesa.`])}${rf(15)}</div></div>` });

  // 6 · acciones
  const A = accionesData();
  xpage({ anchor: "x6", kicker: "Propuestas", title: "Diez acciones para 2027",
    lead: `Cada acción parte de un dato del informe. Las cinco primeras cierran lo que queda abierto; las cinco siguientes preparan el próximo ciclo. El capítulo 16 del informe completo${REF[16] ? ` (pág. ${REF[16]})` : ""} detalla el dato que justifica cada una.`,
    body: `<div class="xact">${A.map((x, i) => `<div><div class="an">${String(i + 1).padStart(2, "0")}</div><div><h4>${x[0]}</h4><p>${x[2]}</p><p class="when">${x[3]}</p></div></div>`).join("")}</div>
    <p class="key" style="margin:3mm 0 3mm">Tres tienen fecha fija: el escrutinio general de diciembre, el diseño del piloto en enero y las elecciones de mayo de 2027, la primera ocasión de comprobar si las prioridades de este informe funcionan.</p>
    <p class="note">Recuento provisional, sin voto exterior. Las transferencias, los votos potenciales y los escenarios de escaños son estimaciones, no recuentos. Las mesas señaladas no prueban irregularidad alguna. Las relaciones se refieren a barrios, no a personas.</p>` });
}

function method() {
  page({ anchor: "metodo", label: "Metodología", region: "Metodología", kicker: "Metodología y fuentes", title: "Cómo se ha hecho este informe", body: `<div class="txt">
    <h3>Resultados</h3><p>2026: recuento provisional por mesa de la API de descargas para medios del Ministerio del Interior (ficheros /mesas/getEscrutinio y /mesas/getAvances), sumado por sección censal. Julio de 2023: resultados por mesa publicados en Infoelectoral (fichero 02202307_MESA). Solo residentes en España (sin voto CERA) en los dos años; porcentajes sobre voto válido.</p>
    <h3>Secciones comparables</h3><p>Una sección se compara con 2023 si conserva su código y su censo cambia entre un −15 % y un +20 %: ${fmt(NAT.n_cmp)} de ${fmt(ALL.k)} secciones, el ${pct(CMP.census / ALL.census * 100)} del censo. Las secciones nuevas, divididas, fusionadas o con cambios de censo mayores se descartan de las comparaciones, porque no se puede saber con certeza qué ha pasado con ellas.</p>
    <h3>Candidaturas</h3><p>PP incluye UPN (2023) y UPN-PP (2026); PSOE, sus federaciones (PSC, PSdeG, PSE-EE…); Sumar / FA agrupa Sumar y sus confluencias en 2023 y Frente Amplio y las suyas en 2026 (incluido Compromís). «Nacionalistas» suma ERC, Junts, EH Bildu, PNV, BNG, CC y Adelante Andalucía.</p>
    <h3>Indicadores del INE</h3><p>Atlas de Distribución de Renta de los Hogares por sección censal: 2024 para el análisis de 2026 y 2022 para el de 2023, los años más próximos publicados. El INE acota los valores extremos de renta por sección (5.828 € y 40.089 € por persona en 2024): las secciones por debajo o por encima figuran con ese límite, por lo que en los barrios más ricos la renta real puede ser mayor. Deciles, quintiles y tercios se calculan con el mismo número de electores en cada grupo.</p>
    <h3>Tamaño del municipio</h3><p>Padrón municipal a 1 de enero de 2025. Rural: menos de 10.000 habitantes en las comparaciones por comunidad.</p>
    <h3>Tipología</h3><p>Rural envejecido: municipio de menos de 10.000 habitantes y edad media de 48 años o más; rural y pueblos: el resto de municipios de menos de 10.000. En municipios mayores (con deciles de renta nacionales, salvo en la provincia de Madrid, que usa los suyos): barrio de inmigración (menos del 78 % de población española y renta hasta el decil 7), urbano muy acomodado (decil 10), urbano acomodado (decil 9), barrio joven y familiar (21 % o más de menores y edad media menor de 41, decil 4 o superior), urbano medio-alto (deciles 7-8), urbano medio (deciles 4-6) y periferia popular (deciles 1-3).</p>
    <h3>Modelo del voto al PP</h3><p>Mínimos cuadrados ponderados por el censo con los seis indicadores (estandarizados), el tamaño del municipio y efectos fijos de provincia. El «esperado» de cada sección es la predicción del modelo; el desvío, la diferencia con el voto real.</p></div>` });
  page({ anchor: "metodo2", region: "Metodología", kicker: "Metodología y fuentes (cont.)", title: "Cómo se ha hecho este informe (cont.)", body: `<div class="txt">
    <h3>Transferencias de voto</h3><p>Inferencia ecológica con el método lphom (Romero y Pavía): en cada provincia, programación lineal que busca la matriz de transferencias que mejor reproduce, sección a sección, el resultado de 2026 a partir del de 2023, con filas que suman 1 y minimizando el error absoluto; después, ajuste proporcional iterativo de esa matriz a los totales de cada sección para poder agregarla por renta, tipo de barrio o territorio. «Nuevos electores» y «bajas» recogen la variación del censo de cada sección. La precisión se resume más abajo.</p>
    <h3>Secciones prioritarias</h3><p>Votos potenciales del PP en cada sección: la mitad de sus votantes de 2023 que se fueron a VOX, SALF o la abstención (estimados); la mitad de la diferencia entre el voto esperado por el perfil y el real (un 20 % si el PP no ha perdido frente a 2023 y un 10 % si la diferencia supera los 18 puntos: brechas estructurales), con un máximo del 15 % de los votos válidos; la mitad del voto del PSOE de 2026 multiplicado por la tasa de paso PSOE → PP estimada en la sección (votante transversal); y un 3 % de la abstención afín (abstención por voto esperado al PP), un peso bajo porque la participación de 2026 está en máximos. Puntuación: votos potenciales × 1,3 en las provincias donde el PP disputa el último escaño por menos de 3.000 votos y × 1,2 en las secciones bisagra. A: las 1.000 primeras; B: las 3.000 siguientes; C: el resto con al menos 40 votos potenciales.</p>
    ${MEL ? `<h3>Melilla, mesa a mesa</h3><p>Mesas de 2026 emparejadas con su mesa de julio de 2023 (misma letra y censo que cambia menos de un 15-20 %); las secciones 08-001 y 08-002, que cambiaron de límites, se comparan juntas. Voto tardío: votantes al cierre que no estaban contados en el avance de las 18:00 (voto de 18 a 20 h y voto por correo). INE: todas las tablas del Atlas de Distribución de Renta de los Hogares por sección y distrito (2022 y 2024) y los indicadores del Censo de Población y Viviendas 2021 por sección (provisionales). Adultos españoles estimados: población × % española × (1 − % menores de 18). Barrios y servicios: OpenStreetMap, con cobertura incompleta. Avisos de mesa: más de 3 desviaciones robustas (mediana y MAD) respecto a su distrito. No se usa la matriz de transferencias, que en Melilla no es fiable.</p>` : ""}
</div>` });
  page({ anchor: "metodo3", region: "Metodología", kicker: "Metodología y fuentes (cont.)", title: "Cómo se ha hecho este informe (cont.)", body: `<div class="txt">
    <h3>Mesas a revisar</h3><p>Pruebas sobre cada mesa: intercambio de votos entre candidaturas (una lista minoritaria con muchos más votos de los esperados y una grande casi a cero), diferencias de más de 12 puntos con las otras mesas de la sección y desviación tipificada mayor de 5, nulos o blancos por encima del 5 % y de cuatro veces la mediana provincial, cambios frente a 2023 de más de 15 puntos respecto a las otras mesas, y avance de las 18:00 mayor que la participación final. «Margen corregido»: margen del último escaño si se corrigieran los casos, con los divisores de D'Hondt.</p>
    <h3>Transferencias: precisión</h3><p>Error de ajuste nacional: ${TR ? dec(TR.hete_nat, 1) : "—"} % de electores mal asignados (lo habitual es entre un 3 y un 8 %). Ceuta y Melilla se excluyen de las comparaciones por su error o por dar resultados inverosímiles. En las provincias donde VOX no tuvo votos en 2023${NOVOX23.length ? " (" + NOVOX23.map(p => PROV[p]).join(", ") + ")" : ""}, el paso del PP a VOX es en buena parte voto que vuelve a su partido y pesa un 15 % en lugar de un 50 % en los votos potenciales; la brecha con el perfil se trata allí como estructural.</p>
    <h3>Escenarios de escaños</h3><p>Se mueven votos dentro de cada sección con las transferencias estimadas, se suman por provincia y se reparten con D'Hondt y barrera del 3 %. «Al alcance»: el coste más barato de un escaño es menor que una cuarta parte de los votos potenciales de las secciones A y B de la provincia; «exigente», menor que la mitad; «difícil», el resto.</p>
    <h3>Barrios</h3><p>En las capitales, el barrio procede de OpenStreetMap (© colaboradores de OpenStreetMap, ODbL) y es aproximado donde OSM no tiene sus límites; donde no hay barrios fiables se muestran secciones (distrito-sección).</p>
    <h3>Cautela</h3><p>Todas las relaciones son entre territorios, no entre personas: que un barrio rico vote más al PP no significa que cada persona rica lo haga (falacia ecológica).</p></div>` });
}

function cover() {
  const im = foto("portada");
  return `<section class="page cv">${im ? `<img src="${im}" alt="" style="opacity:${COVER_OPACITY}">` : ""}<div class="shade"></div>
  <div class="cv-top"><span>Elecciones generales</span><span>29 de noviembre de 2026</span></div>
  <div class="cv-mid"><div class="cv-k">Informe postelectoral</div><div class="cv-n">29N</div><div class="cv-s">${esc(SUBTITLE)}</div></div>
  <div class="cv-logo">${ppLogo(13)}</div></section>`;
}
function colophon() {
  const mesas = MA ? Object.values(MA.stats).reduce((a, x) => a + x.mesas, 0) : null;
  const row = (k, v) => `<div class="crow"><small>${k}</small><div>${v}</div></div>`;
  return `<section class="page colo"><div class="colo-top"><b>${esc(TITLE)}</b><span>${esc(SUBTITLE)}</span></div>
  <div class="colo-body"><div class="colo-org">${esc(ORG)}</div>
  ${row("Título", `${esc(TITLE)} – ${esc(SUBTITLE)}. El voto de las elecciones generales del 29 de noviembre de 2026, sección a sección y mesa a mesa.`)}
  ${CREDITS.filter(c => c[0] !== "Fotografías").map(c => row(c[0], esc(c[1]) + ".")).join("")}
  ${row("Edición", "Primera edición. Madrid, diciembre de 2026.")}
  ${row("Ámbito", `${fmt(ALL.k)} secciones censales${mesas ? `, ${fmt(mesas)} mesas electorales` : ""} y 52 circunscripciones. ${fmt(NAT.n_cmp)} secciones son comparables con julio de 2023 (${pct(CMP.census / ALL.census * 100)} del censo).`)}
  ${row("Datos electorales", "Recuento provisional del Congreso por mesa, Ministerio del Interior (29 de noviembre de 2026). Resultados definitivos de julio de 2023 por mesa, Ministerio del Interior. Solo electores residentes en España: no incluye el voto exterior (CERA).")}
  ${row("Datos sociales", "Instituto Nacional de Estadística: Atlas de Distribución de Renta de los Hogares (2022 y 2024), Padrón municipal (2025) y Censo de Población y Viviendas 2021. Barrios y servicios: OpenStreetMap (© colaboradores de OpenStreetMap, ODbL).")}
  ${row("Advertencias", "Las cifras de 2026 son provisionales y pueden cambiar con el escrutinio general. Las transferencias de voto, los votos potenciales y los escenarios de escaños son estimaciones estadísticas, no recuentos. Las mesas señaladas son puntos de control: ninguna prueba una irregularidad. Todas las relaciones se refieren a barrios, no a personas.")}
  ${row("Fotografías", esc(CREDITS[3][1]) + ".")}
  ${row("Uso", "Documento de trabajo de uso interno. No está destinado a su difusión pública.")}
  </div><div class="colo-bot"><span>${esc(ORG)}</span><span>Madrid, diciembre de 2026</span></div></section>`;
}
function coverEsc() {
  const [n, ...r] = AUTHOR ? AUTHOR.split(/\s+[-–—]\s+/) : [];
  const B = ESC.base;
  return `<section class="page cover"><div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>ANÁLISIS ESTRATÉGICO</span></div>
  <div class="c-mid"><div class="c-kicker">Escenarios de escaños por bloques</div><h1>Del barrio<br>al escaño</h1>
  <div class="c-sub">Qué escaños puede ganar o perder el PP y la mayoría de la derecha según cómo se reparta el voto, cuánto cuesta cada diputado provincia a provincia y qué secciones hay que trabajar para conseguirlo.</div>
  <div class="c-parties"><div style="border-top-color:${GC.PP}"><b>Derecha</b><span>${B.blocs.DER}</span><small>escaños (mayoría: 176)</small></div><div style="border-top-color:${GC.PP}"><b>PP</b><span>${B.party.PP}</span><small>escaños</small></div>
    <div style="border-top-color:${GC.PSOE}"><b>La mayoría cae</b><span>${ESC.swing_threshold != null ? dec(ESC.swing_threshold, 1) : "—"}</span><small>puntos cedidos a la izquierda</small></div><div style="border-top-color:#A9C3E3"><b>Escenarios</b><span>8</span><small>con varias intensidades</small></div></div></div>
  <div>${n ? `<div class="c-author"><small>Elaborado por</small><b>${esc(n)}</b>${r.length ? `<span>${esc(r.join(" - "))}</span>` : ""}</div>` : ""}<div class="c-bot"><div><small>Base</small>Recuento provisional</div><div><small>Reparto</small>D'Hondt, barrera del 3 %</div><div><small>Sin voto exterior</small>pendiente del escrutinio general</div></div></div></section>`;
}
function coverNew() {
  const [n, ...r] = AUTHOR ? AUTHOR.split(/\s+[-–—]\s+/) : [];
  const N = TR.groups.nat.ES, O = TR.orig, Dd = TR.dest, rs = j => N[j].reduce((a, b) => a + b, 0);
  const f = (a, b) => N[O.indexOf(a)][Dd.indexOf(b)] / rs(O.indexOf(a)) * 100;
  return `<section class="page cover"><div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>ANÁLISIS ESTRATÉGICO</span></div>
  <div class="c-mid"><div class="c-kicker">Transferencias de voto y prioridades de campo</div><h1>Cómo se movió<br>el voto y dónde<br>ir a buscarlo</h1>
  <div class="c-sub">Estimación de los flujos de voto entre julio de 2023 y 2026 sección a sección, y lista ordenada de las secciones censales donde el Partido Popular tiene más votos potenciales, con la acción recomendada en cada una.</div>
  <div class="c-parties"><div style="border-top-color:${GC.PP}"><b>PP retiene</b><span>${pct(f("PP", "PP"), 1)}</span><small>de sus votantes de 2023</small></div>
    <div style="border-top-color:${GC.PSOE}"><b>PSOE → PP</b><span>${pct(f("PSOE", "PP"), 1)}</span><small>de los votantes del PSOE de 2023</small></div>
    <div style="border-top-color:${GC.VOX}"><b>Abstención → VOX</b><span>${pct(f("ABST", "VOX"), 1)}</span><small>de quienes no votaron en 2023</small></div>
    <div style="border-top-color:#A9C3E3"><b>Secciones A</b><span>1.000</span><small>${fmt(PRI.totals.pot_A)} votos potenciales</small></div></div></div>
  <div>${n ? `<div class="c-author"><small>Elaborado por</small><b>${esc(n)}</b>${r.length ? `<span>${esc(r.join(" - "))}</span>` : ""}</div>` : ""}<div class="c-bot"><div><small>Secciones comparables</small>${fmt(Object.values(TR.prov).reduce((a, p) => a + p.n, 0))}</div><div><small>Error de la estimación</small>${dec(TR.hete_nat, 1)} %</div><div><small>Fuentes</small>Ministerio del Interior (2023 y 2026) · INE</div></div></div></section>`;
}
function coverMesas() {
  const [n, ...r] = AUTHOR ? AUTHOR.split(/\s+[-–—]\s+/) : [];
  const cs = MA.cases;
  return `<section class="page cover"><div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>ESCRUTINIO GENERAL</span></div>
  <div class="c-mid"><div class="c-kicker">Control de calidad del recuento provisional</div><h1>Mesas a revisar<br>en el escrutinio</h1>
  <div class="c-sub">Resultados incoherentes o estadísticamente improbables en las mesas del recuento provisional del Congreso, con la mesa probablemente errónea, los votos en cuestión y su posible efecto en los últimos escaños, provincia a provincia.</div>
  <div class="c-parties">${[[3, "Gravedad alta", C.coral], [2, "Gravedad media", "#E0A100"], [1, "Gravedad baja", "#9AA5B1"]].map(([sv, l, c]) => `<div style="border-top-color:${c}"><b>${l}</b><span>${cs.filter(x => x.sev === sv).length}</span><small>casos</small></div>`).join("")}<div style="border-top-color:#A9C3E3"><b>Provincias</b><span>${Object.values(MA.seat).filter(s => s.relevant).length}</span><small>donde puede afectar al último escaño</small></div></div></div>
  <div>${n ? `<div class="c-author"><small>Elaborado por</small><b>${esc(n)}</b>${r.length ? `<span>${esc(r.join(" - "))}</span>` : ""}</div>` : ""}<div class="c-bot"><div><small>Mesas analizadas</small>${fmt(Object.values(MA.stats).reduce((a, s) => a + s.mesas, 0))}</div><div><small>Escrutinio general</small>4 a 7 de diciembre</div><div><small>Fuentes</small>Ministerio del Interior (2026 y 2023)</div></div></div></section>`;
}
function indexPage() {   // variantes sueltas (--solo-…): índice de una página
  const L = PAGES.filter(p => p.label);
  return `<section class="page" id="indice"><header><span>${HEADER}</span><span class="hr">Índice</span></header>
    <div class="kicker">Índice</div><h2>Contenido</h2>
    <div class="ixgrid" style="grid-template-columns:1fr 1fr;column-gap:8mm">${L.map(p => `<div class="ix"><a class="ixh" href="#${p.anchor}"><span>${esc(p.label)}</span><b>@@P:${p.anchor}@@</b></a></div>`).join("")}</div>
    <footer><span>${esc(FOOT)}</span><span>@@PN@@</span></footer></section>`;
}
// Índice del informe completo: dos páginas, cada capítulo con sus apartados y su página.
function indexPages() {
  const groups = []; let g = null;
  PAGES.forEach(p => {
    if (p.kind === "open" || p.label) { g = { n: p.n, title: p.kind === "open" ? p.title : p.label, anchor: p.anchor, subs: [], caps: /^Las 52 capitales/.test(p.title || "") }; groups.push(g); if (p.kind === "open") return; }
    if (!g || /^cap\d+$/.test(p.anchor) || /\(cont\.\)/.test(p.title)) return;
    const t = p.title.replace(/\s*\(\d+ de \d+\)$/, "");
    if (p.label && p.kind !== "open") return;
    if (!g.subs.some(x => x.t === t)) g.subs.push({ t, a: p.anchor });
  });
  const block = x => `<div class="ic"><a class="ich" href="#${x.anchor}"><i>${x.n != null ? String(x.n).padStart(2, "0") : ""}</i><span>${esc(x.title)}</span><b>@@P:${x.anchor}@@</b></a>
    ${x.subs.map(u => `<a class="ics" href="#${u.a}"><span>${esc(u.t)}</span><b>@@P:${u.a}@@</b></a>`).join("")}
    ${x.caps ? `<div class="icc">${Object.entries(R.capitals).sort((a, b) => a[1].name.localeCompare(b[1].name, "es")).map(([c, v]) => `<a href="#cap${c}">${esc(v.name)} <b>@@P:cap${c}@@</b></a>`).join("")}</div>` : ""}</div>`;
  const cut = groups.findIndex(x => x.caps), A = groups.slice(0, cut < 0 ? Math.ceil(groups.length / 2) : cut + 1), B = groups.slice(A.length);
  const pg = (list, first) => `<section class="page"${first ? ' id="indice"' : ""}><header><span>${HEADER}</span><span class="hr">Índice</span></header>
    <div class="kicker">${first ? "Índice" : "Índice (continuación)"}</div><h2>${first ? "Contenido" : "Contenido"}</h2>
    <div class="icols">${list.map(block).join("")}</div>
    <footer><span>${esc(FOOT)}</span><span>@@PN@@</span></footer></section>`;
  return [pg(A, true), pg(B, false)];
}

const extra = `
.matrix{width:100%;border-collapse:separate;border-spacing:3px}.matrix th{border:none;font-size:7.6pt;color:${C.navy}}
.terr td{padding:2.2px 2.6px;font-size:7.2pt}.terr th{padding:3px 2.6px;font-size:6.2pt}
.pv td{padding:2px 3px;font-size:7.2pt;line-height:1.25}.pv td.l{white-space:normal}.pv th{padding:3px 3px}
.rk td{padding:1.6px 3px;font-size:7.3pt}.rk td.l{white-space:normal}
.maps2 svg{display:block;margin:0 auto}
.mel td{padding:1.5px 2px!important;font-size:6.6pt!important}.mel th{padding:2px 2px!important;font-size:5.6pt!important;letter-spacing:0!important}
.kf td{padding:2px 2px;font-size:6.9pt}.kf th{padding:3px 2px;font-size:5.6pt;letter-spacing:0}
.nw td,.nw th{white-space:nowrap!important}.nw td.w{white-space:normal!important}
.three h3{margin-top:4px}
.tiny td{padding:1.3px 2.4px!important;font-size:6.9pt!important}.tiny th{padding:2px 2.4px!important}
.mtx td{padding:3.4px 3px;font-size:7.8pt;text-align:center}.mtx th{text-align:center;font-size:6.4pt}.mtx td.l{text-align:left}
.stkrow{display:grid;grid-template-columns:24mm 1fr;align-items:center;gap:2mm;margin:2.2mm 0}.stkrow b{font-size:7.8pt;color:${C.navy}}
.stk{display:flex;height:6.4mm;border-radius:2px;overflow:hidden}.stk i{display:flex;align-items:center;justify-content:center;font-style:normal}
.stk i span{font-size:6.4pt;color:#fff;font-weight:600;white-space:nowrap;overflow:hidden;text-shadow:0 0 2px rgba(0,0,0,.35)}
.st{display:inline-block;font-size:6.6pt;font-weight:700;color:#fff;padding:1px 5px;border-radius:2px;text-transform:uppercase;letter-spacing:.03em}
.pblock{margin-bottom:3.2mm}.phead{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1.5px solid ${C.navy};padding-bottom:2px;margin-bottom:1px}
.phead b{font-size:9.5pt;color:${C.navy}}.phead span{font-size:7.2pt;color:#4A5868}
/* ── Diseño final: tipografía de palo, azul ${BLUE}, sin tarjetas ── */
h2{font-family:Inter,"Helvetica Neue",Arial,sans-serif;font-weight:800;font-size:18.5pt;letter-spacing:-.018em;line-height:1.14;color:${C.navy};margin:3px 0 8px}
.kicker{color:${BLUE};font-size:7.4pt;letter-spacing:.13em}
h3{font-size:7.8pt;letter-spacing:.06em;color:${C.navy}}
header{border-bottom:0;padding-bottom:0;margin-bottom:8mm;font-size:6.8pt}header .hr{color:${BLUE}}
footer{border-top:0;font-size:6.8pt}footer a{color:${C.grey}}
.lead{color:#3F4C5A}
th{border-bottom:1px solid ${C.navy}}tr.hl td{border-bottom:1px solid ${C.navy};background:${C.soft}}
.tiles{gap:0;border-top:1.5px solid ${C.navy};border-bottom:1px solid ${C.line};padding:8px 0 7px;margin:3px 0 11px}
.tiles div{border:0!important;border-left:1px solid ${C.line}!important;border-radius:0;padding:0 11px}.tiles div:first-child{border-left:0!important;padding-left:0}
.tiles small{letter-spacing:.06em}.tiles b{font-family:Inter,Arial,sans-serif;font-weight:800;font-size:17pt;letter-spacing:-.02em;color:${BLUE}}
.keys li{padding:5px 0;border-bottom:1px solid ${C.line}}.keys li:before{display:none}.keys li>b:first-child{color:${BLUE}}
.st{display:inline;background:none!important;padding:0;border-radius:0;font-size:6.8pt;font-weight:800;letter-spacing:.04em}
.stk{border-radius:0}.dot{border-radius:0;width:7px;height:7px}.bar i{border-radius:0}.sq{border-radius:0}
.chap{border-left:0;padding:0;margin:-2mm 0 6mm}.chap small{color:${BLUE};font-weight:700}.chap h1{font-family:Inter,Arial,sans-serif;font-weight:800;font-size:25pt;letter-spacing:-.02em}
.cover{background:${BLUE}}.cover:before,.cover:after{display:none}.cover h1{font-family:Inter,Arial,sans-serif;font-weight:800;letter-spacing:-.025em}
.c-kicker{color:#fff;opacity:.8}.c-parties span{font-family:Inter,Arial,sans-serif;font-weight:800}.c-author{border-left:0;padding-left:0}
/* idea destacada: una frase, sin caja */
.key{font-size:11.2pt;line-height:1.38;font-weight:600;color:${BLUE};margin:1mm 0 5mm;max-width:172mm}.key b{font-weight:800}
.hi{background:linear-gradient(transparent 58%,#D5E2F3 58%);font-weight:600}
/* portada */
.cv{padding:0;background:#0C2547;color:#fff}.cv img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:49% 50%;opacity:.75}
.cv .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(12,37,71,.5) 0,rgba(12,37,71,0) 16%,rgba(12,37,71,0) 50%,rgba(12,37,71,.55) 74%,rgba(8,24,48,.9) 100%)}
.cv>div{position:absolute;left:17mm;right:17mm;z-index:2}
.cv-top{top:15mm;display:flex;justify-content:space-between;font-size:8pt;letter-spacing:.2em;text-transform:uppercase;font-weight:600}
.cv-mid{bottom:44mm}.cv-k{font-size:25pt;font-weight:300;letter-spacing:-.01em;line-height:1}
.cv-n{font-size:118pt;font-weight:800;letter-spacing:-.055em;line-height:.92;margin:2mm 0 3mm -1.5mm}
.cv-s{display:inline-block;font-size:27pt;font-weight:800;letter-spacing:-.02em;line-height:1;background:${BLUE};padding:3.2mm 4.5mm 3.6mm}
.cv-logo{bottom:15mm;display:flex;justify-content:flex-end}
.pplogo{position:relative;flex:none}.cv .pplogo img,.pplogo img{position:absolute;inset:auto;left:0;top:0;width:auto;object-fit:contain;opacity:1;display:block}.pplogo i{position:absolute;top:0;width:.32mm;background:#fff}
.pplogo span{position:absolute;font-family:"PPLogo",Inter,Arial,sans-serif;font-weight:700;line-height:1;letter-spacing:-.025em;color:#fff;white-space:nowrap}
.colo-org{font-size:15pt;font-weight:800;letter-spacing:-.015em;color:${BLUE};margin-bottom:6mm}
.cv-bot{bottom:14mm;display:flex;justify-content:space-between;gap:6mm;border-top:1px solid rgba(255,255,255,.55);padding-top:3mm;font-size:9.4pt;font-weight:600;white-space:nowrap}
.cv-bot small{display:inline-block;font-size:6.4pt;letter-spacing:.16em;text-transform:uppercase;font-weight:500;opacity:.75;margin-right:2.2mm}
/* página de créditos */
.colo{padding:20mm 20mm 16mm 62mm}.colo-top{position:absolute;left:20mm;top:20mm;width:34mm;font-size:8pt;line-height:1.3;color:${C.grey}}.colo-top b{display:block;color:${BLUE};font-weight:800}
.colo-body{position:absolute;left:62mm;right:24mm;bottom:38mm}.crow{display:grid;grid-template-columns:30mm 1fr;gap:4mm;padding:2.6mm 0;border-top:1px solid ${C.line};font-size:8.2pt;line-height:1.45;color:#34414F}
.crow small{font-size:6.6pt;letter-spacing:.12em;text-transform:uppercase;color:${BLUE};font-weight:700;padding-top:.6mm}
.colo-bot{position:absolute;left:20mm;right:24mm;bottom:16mm;display:flex;justify-content:space-between;border-top:1.5px solid ${C.navy};padding-top:2.5mm;font-size:7.4pt;font-weight:600;color:${C.navy}}
/* apertura de capítulo */
.open{padding:0}.open .ph{display:block;width:100%;height:148mm;object-fit:cover;background:${BLUE}}
.open .ob{padding:11mm 17mm 0}.open .num{font-size:60pt;font-weight:800;line-height:.9;letter-spacing:-.05em;color:${BLUE}}
.open h1{font-size:29pt;font-weight:800;letter-spacing:-.025em;line-height:1.06;color:${C.navy};margin:4mm 0 5mm;max-width:165mm}
.open .stand{font-size:12.4pt;line-height:1.42;color:#34414F;max-width:158mm}
.open footer{left:17mm;right:17mm}
/* índice */
.icols{column-count:2;column-gap:9mm;margin-top:3mm}.ic{break-inside:avoid;margin-bottom:3.4mm;border-top:1px solid ${C.navy};padding-top:1.4mm}
.ich,.ics{display:flex;align-items:baseline;gap:2mm;text-decoration:none}.ich{font-size:9pt;font-weight:800;color:${C.navy};margin-bottom:.6mm}.ich i{font-style:normal;color:${BLUE};min-width:5.5mm}
.ich span,.ics span{flex:1}.ich b{color:${BLUE}}.ics{font-size:7.3pt;line-height:1.5;color:#3F4C5A;padding-left:7.5mm}.ics b{font-weight:500;color:${C.grey}}
.icc{column-count:3;column-gap:4mm;font-size:6.9pt;line-height:1.5;padding:1mm 0 0 7.5mm}.icc a{display:flex;justify-content:space-between;text-decoration:none;color:#3F4C5A}.icc b{font-weight:500;color:${C.grey}}
/* acciones */
.act{display:grid;grid-template-columns:17mm 1fr;gap:1mm;padding:3.6mm 0 3.2mm;border-top:1px solid ${C.navy}}.act .an{font-size:25pt;font-weight:800;letter-spacing:-.04em;line-height:.95;color:${BLUE}}
.act h4{font-size:10.6pt;font-weight:800;letter-spacing:-.01em;color:${C.navy};margin-bottom:1.2mm}.act p{font-size:8.5pt;line-height:1.42;color:#34414F;margin-bottom:1.1mm}
.act p small{font-size:6.4pt;letter-spacing:.11em;text-transform:uppercase;font-weight:700;color:${BLUE};margin-right:1.6mm}
/* resumen ejecutivo */
/* portada a media página y versión ejecutiva */
.hc{padding:0;background:${BLUE};color:#fff}.hc .hph{position:absolute;left:0;top:0;width:100%;height:150mm;object-fit:cover}
.hc .hsh{position:absolute;left:0;top:0;width:100%;height:150mm;background:linear-gradient(180deg,rgba(12,37,71,.55) 0,rgba(12,37,71,0) 24%,rgba(12,37,71,0) 80%,rgba(33,89,158,.6) 100%)}
.hc>div{position:absolute;left:17mm;right:17mm}.hc-top{top:13mm;display:flex;justify-content:space-between;font-size:8pt;letter-spacing:.2em;text-transform:uppercase;font-weight:600}
.hc-mid{top:162mm}.hc-k{font-size:8.6pt;letter-spacing:.2em;text-transform:uppercase;font-weight:600;opacity:.85}
.hc h1{font-family:Inter,Arial,sans-serif;font-size:38pt;font-weight:800;letter-spacing:-.03em;line-height:1.02;margin:3mm 0 4.5mm;color:#fff}
.hc-s{font-size:11.5pt;line-height:1.42;max-width:150mm;opacity:.95}
.hc-t{display:grid;grid-template-columns:repeat(4,1fr);margin-top:8mm;border-top:1px solid rgba(255,255,255,.55);padding-top:3mm}
.hc-t div{padding:0 3mm;border-left:1px solid rgba(255,255,255,.3)}.hc-t div:first-child{padding-left:0;border-left:0}
.hc-t b{display:block;font-size:20pt;font-weight:800;letter-spacing:-.02em;line-height:1.1}.hc-t span{display:block;font-size:7.4pt;line-height:1.3;opacity:.85;margin-top:.6mm}
.hc-bot{bottom:13mm;display:flex;justify-content:space-between;align-items:flex-end}.hc-cred{font-size:6.6pt;line-height:1.5;opacity:.8;max-width:100mm}
.rf{font-size:6.6pt;color:${BLUE};font-weight:600;letter-spacing:.02em;margin:1.2mm 0 0}
.ex h3{margin:0 0 1.5mm}.ex .lead{margin-bottom:4mm}.ex .keys li{font-size:9.1pt;line-height:1.42;padding:5px 0}.ex .dense td{padding-top:4.2px;padding-bottom:4.2px;font-size:8.3pt}.ex .rf{margin-bottom:1mm}
.xact{display:grid;grid-template-columns:1fr 1fr;column-gap:8mm;grid-auto-flow:column;grid-template-rows:repeat(5,auto)}
.xact>div{display:grid;grid-template-columns:11mm 1fr;padding:3.1mm 0 2.6mm;border-top:1px solid ${C.navy}}
.xact .an{font-size:17pt;font-weight:800;color:${BLUE};letter-spacing:-.04em;line-height:1}
.xact h4{font-size:9.4pt;font-weight:800;color:${C.navy};margin-bottom:1mm;line-height:1.2}
.xact p{font-size:8.2pt;line-height:1.38;color:#34414F;margin-bottom:.8mm}.xact .when{font-size:7pt;color:${BLUE};font-weight:700}
.rs h3{margin:5mm 0 1.5mm;color:${BLUE}}.rs p{font-size:9.1pt;line-height:1.46;color:#2B3744;margin-bottom:2mm}.rs{column-count:2;column-gap:9mm}.rs h3:first-child{margin-top:0}.rs h3{break-after:avoid}
`;

(async () => {
  fillOpen();
  let xfront = null;
  if (EXEC) {   // se monta antes el informe completo para conocer la página de cada capítulo
    resumen(); chRenta(); chEdad(); chOrigen(); chPart(); chCambio(); chTipos(); chUrbano(); chTerritorios(); chPP(); chCapitales(); chMesas(); chTransfer(); chPriority(); chEscanos(); chMelilla(); chAcciones(); method();
    const book = [cover(), colophon(), ...indexPages(), ...PAGES.map(p => p.html)];
    BOOKPAGES = book.length;
    PAGES.forEach(p => { if (p.kind === "open" && p.n) REF[p.n] = book.indexOf(p.html) + 1; });
    PAGES.length = 0; CHAP = null;
    chEjecutivo();
    const N = TR.groups.nat.ES, i = TR.orig.indexOf("PP");
    xfront = [coverHalf({ foto: "portada", pos: String(opt("portada-pos", "50% 30%")), kicker: "Versión ejecutiva", title: `${esc(TITLE)}<br>${esc(SUBTITLE)}`,
      sub: "Las conclusiones del informe completo en seis páginas: el resultado, el perfil del votante del Partido Popular, los territorios y diez acciones para 2027.",
      tiles: [[String(ESC.base.party.PP), "escaños del PP, primera fuerza"], [String(ESC.base.blocs.DER), "escaños de la derecha"], [pct(N[i][TR.dest.indexOf("PP")] / N[i].reduce((a, b) => a + b, 0) * 100), "de sus votantes de 2023 repite"], [pct(ALL.part), "de participación"]],
      credit: `${ORG} · Documento de uso interno · Diciembre de 2026`, fotoCredit: "Fotografía: Partido Popular" })];
  } else
  if (ONLY_MEL) { chMelilla(); PAGES.forEach(p => { p.html = p.html.replace(/Este capítulo/g, "Este informe").replace(/este capítulo/g, "este informe").replace(/capítulo (\d+)(?! del informe)/g, "capítulo $1 del informe completo").replace(/están en la metodología\./g, "están en la metodología del informe completo."); }); } else if (ONLY_MESAS) { chMesas(); } else if (ONLY_ESC) { chEscanos(); } else if (ONLY_NEW) { chTransfer(); chPriority(); chEscanos(); } else { resumen(); chRenta(); chEdad(); chOrigen(); chPart(); chCambio(); chTipos(); chUrbano(); chTerritorios(); chPP(); chCapitales(); chMesas(); chTransfer(); chPriority(); chEscanos(); if (MEL) chMelilla(); chAcciones(); method(); }
  const T26m = MEL ? MEL.totals["2026"] : null, T23m = MEL ? MEL.totals["2023"] : null;
  const front = xfront ? xfront : ONLY_MEL ? [coverHalf({ foto: "melilla", pos: "50% 62%", kicker: `${TITLE} · Análisis territorial`, title: "Melilla,<br>mesa a mesa",
      sub: `Qué ha pasado en las ${MEL.mesas.length} mesas de Melilla frente a julio de 2023: censo, participación hora a hora, voto por barrios e indicadores del INE, con las acciones para la revisión de actas.`,
      tiles: [[fmt(T26m.g.PSOE), `votos del PSOE (${fmt(T23m.g.PSOE)} en 2023)`], [fmt(T26m.g.PP), `votos del PP (${fmt(T23m.g.PP)} en 2023)`], [pct(T26m.part), `de participación (${pct(T23m.part)} en 2023)`], ["+" + fmt(T26m.v - T23m.v), "votantes más que en 2023"]],
      credit: `${ORG} · Documento de uso interno · Diciembre de 2026` })] : ONLY_MESAS ? [coverMesas()] : ONLY_ESC ? [coverEsc()] : ONLY_NEW ? [coverNew(), indexPage()] : [cover(), colophon(), ...indexPages()];
  const all = [...front, ...PAGES.map(p => p.html)];
  const pageOf = {}; all.forEach((h, i) => { const m = h.match(/^<section class="[^"]*" id="([^"]+)"/); if (m && !pageOf[m[1]]) pageOf[m[1]] = i + 1; });
  const n = all.length;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${EXEC ? `${TITLE} – ${SUBTITLE} · Versión ejecutiva` : BOOK ? `${TITLE} – ${SUBTITLE}` : ONLY_MEL ? `${TITLE} · Melilla, mesa a mesa` : "El voto, barrio a barrio · Generales 29N 2026"}</title><style>${LOGOFONT}${BASECSS}${extra}</style></head><body>${all.map((h, i) => h.replace(/@@PN@@/g, String(i + 1))).join("")}</body></html>`
    .replace(/@@P:([\w-]+)@@/g, (x, a) => pageOf[a] || "");
  const { chromium } = require("playwright");
  const browser = await chromium.launch(), pg = await browser.newPage();
  await pg.setContent(html, { waitUntil: "load", timeout: 0 });
  await pg.pdf({ path: OUT, format: "A4", printBackground: true, preferCSSPageSize: true, outline: true, tagged: true, timeout: 0 });
  if (opt("png", false)) {
    await pg.setViewportSize({ width: 794, height: 1123 });
    const k = await pg.locator(".page").count(), dir = String(opt("png"));
    for (let i = 0; i < k; i++) await pg.locator(".page").nth(i).screenshot({ path: `${dir}-p${String(i + 1).padStart(3, "0")}.png` });
  }
  await browser.close();
  console.log(`${OUT} · ${n} páginas`);
})().catch(e => { console.error(e); process.exit(1); });
