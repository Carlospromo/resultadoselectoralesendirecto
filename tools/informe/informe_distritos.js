#!/usr/bin/env node
/* Informe en PDF de resultados por distritos de una ciudad: 2026 frente a 2023
   para las candidaturas más votadas (uso interno, no se sirve en la web).

     python tools/informe/datos_ciudad.py 28 079 madrid.json
     node tools/informe/informe_distritos.js --datos madrid.json --ciudad Madrid --out madrid-distritos.pdf
     opciones: --partidos 6   --png (una imagen por página, para revisar)
*/
"use strict";
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true); };
const DATA = JSON.parse(fs.readFileSync(String(opt("datos")), "utf8"));
const CITY = String(opt("ciudad", "Madrid"));
const OUT = String(opt("out", "informe-distritos.pdf"));
const NPART = Number(opt("partidos", 6));
const ROOT = path.resolve(__dirname, "..", "..");
const geo = JSON.parse(fs.readFileSync(path.join(ROOT, "elecciones/static/elecciones/data/districts", DATA.prov + ".geojson"), "utf8"));

const NB = " ";
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => n == null ? "—" : Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const sgn = n => n > 0 ? "+" : n < 0 ? "−" : "";
const votes = n => n == null ? "—" : fmt(n);
const dvotes = n => n == null ? "—" : sgn(n) + fmt(n);
const pct = v => v == null ? "—" : (v / 100).toFixed(2).replace(".", ",") + NB + "%";
const pp = v => v == null ? "—" : sgn(v) + Math.abs(v / 100).toFixed(2).replace(".", ",") + NB + "pp";
const rel = (a, b) => b ? sgn(a - b) + Math.abs((a - b) / b * 100).toFixed(1).replace(".", ",") + NB + "%" : "—";
const cls = v => v == null ? "" : v > 0 ? "pos" : v < 0 ? "neg" : "";

const C = { navy: "#0E2A47", ink: "#1C2B3A", teal: "#0FA3B1", coral: "#E4572E", green: "#2E9E6B", grey: "#8A97A6", line: "#DDE3EA", soft: "#F4F6F9" };
const DIV = ["#C8452B", "#F0A58F", "#D9DEE5", "#8FD3C8", "#14897A"];
const divColor = d => DIV[d < -300 ? 0 : d < -100 ? 1 : d <= 100 ? 2 : d <= 300 ? 3 : 4];
function tint(hex, t) {   // del blanco (t=0) al color del partido (t=1)
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  return "rgb(" + c.map(x => Math.round(255 + (x - 255) * (0.12 + 0.88 * Math.max(0, Math.min(1, t))))).join(",") + ")";
}

const cur = DATA.cur, prev = DATA.prev, city = cur["99"], cityP = prev["99"];
const dists = Object.keys(cur).filter(k => k !== "99").sort();
const P = (set, d, key) => (set[d] && set[d].parties[key]) || null;
const valid = t => t.total_voters - t.nulos;
const parties = Object.values(city.parties).sort((a, b) => b.votes - a.votes).slice(0, NPART).map(p => {
  const old = cityP.parties[p.key];
  return { key: p.key, siglas: p.siglas, color: p.color, prevSiglas: old ? old.siglas : null, isNew: !old };
});
const stamp = (() => { const t = city.timestamp || ""; return t.length === 10 ? `${t.substr(4, 2)}/${t.substr(2, 2)}/20${t.substr(0, 2)} a las ${t.substr(6, 2)}:${t.substr(8, 2)}` : ""; })();
const winner = (set, d) => Object.values(set[d].parties).sort((a, b) => b.votes - a.votes)[0];

function mapSVG(fill, w, labels) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  const cos = Math.cos(40.4 * Math.PI / 180), k = 1500;
  const each = (g, fn) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates).forEach(p => p.forEach(r => r.forEach(fn)));
  geo.features.forEach(f => each(f.geometry, c => { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }));
  const X = c => ((c[0] - x0) * cos * k).toFixed(1), Y = c => ((y1 - c[1]) * k).toFixed(1);
  let out = "", txt = "";
  geo.features.forEach(f => {
    const d = f.properties.district;
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    out += `<path d="${polys.map(p => p.map(r => "M" + r.map(c => X(c) + "," + Y(c)).join("L") + "Z").join("")).join("")}" fill="${fill(d)}" fill-rule="evenodd" stroke="#fff" stroke-width="1.2"/>`;
    if (labels) {
      let sx = 0, sy = 0, n = 0; polys[0][0].forEach(c => { sx += +X(c); sy += +Y(c); n++; });
      txt += `<text x="${(sx / n).toFixed(1)}" y="${(sy / n + 3).toFixed(1)}" text-anchor="middle" class="ml">${+d}</text>`;
    }
  });
  return `<svg viewBox="-4 -4 ${((x1 - x0) * cos * k + 8).toFixed(0)} ${((y1 - y0) * k + 8).toFixed(0)}" width="${w}" xmlns="http://www.w3.org/2000/svg">${out}${txt}</svg>`;
}
function bar(d, scale) {
  if (d == null) return "";
  const w = Math.min(50, Math.abs(d) / scale * 50);
  return `<div class="bar"><i style="${d >= 0 ? "left:50%" : "right:50%"};width:${w.toFixed(1)}%;background:${d >= 0 ? C.green : C.coral}"></i></div>`;
}

let pageNo = 1;
const page = (kicker, heading, body, lead) => `<section class="page"><header><span>${esc(CITY)} por distritos · Elecciones Generales 29N 2026</span><span>Recuento provisional frente a 2023</span></header>
  <div class="kicker">${esc(kicker)}</div><h2>${heading}</h2>${lead ? `<p class="lead">${lead}</p>` : ""}${body}
  <footer><span>resultadoselectoralesendirecto.es · Datos provisionales de 2026 · Fuente: Ministerio del Interior</span><span>${++pageNo}</span></footer></section>`;

// ── Portada ──
const w26 = winner(cur, "99"), cover = `<section class="page cover">
  <div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>CONGRESO DE LOS DIPUTADOS</span></div>
  <div class="c-mid"><div class="c-kicker">Informe de resultados</div><h1>${esc(CITY)},<br>distrito a distrito</h1>
    <div class="c-sub">Recuento provisional de 2026 frente a los resultados de 2023 de las ${NPART} candidaturas más votadas en la ciudad, en votos y en porcentaje de voto válido.</div>
    <div class="c-parties">${parties.map(p => { const a = city.parties[p.key]; return `<div style="border-top-color:${p.color}"><b>${esc(p.siglas)}</b><span>${pct(a.pct)}</span><small>${votes(a.votes)} votos</small></div>`; }).join("")}</div></div>
  <div class="c-bot"><div><small>Escrutado en ${esc(CITY)}</small>${pct(city.scrutiny_pct)}</div><div><small>Participación</small>${pct(city.participation_pct)}</div>
    <div><small>Envío oficial</small>#${DATA.envio}${stamp ? " · " + stamp : ""}</div></div></section>`;

// ── 1 · La ciudad ──
const maxV = Math.max(...parties.map(p => Math.max(city.parties[p.key].votes, (cityP.parties[p.key] || {}).votes || 0)));
const cityRows = parties.map(p => {
  const a = city.parties[p.key], b = cityP.parties[p.key];
  return `<tr><td class="l"><i class="dot" style="background:${p.color}"></i><b>${esc(p.siglas)}</b>${b && b.siglas !== p.siglas ? ` <span class="mut">en 2023: ${esc(b.siglas)}</span>` : ""}${!b ? ' <span class="mut">no se presentó en 2023</span>' : ""}</td>
    <td class="b">${votes(a.votes)}</td><td>${votes(b && b.votes)}</td><td class="${cls(b ? a.votes - b.votes : null)} b">${b ? dvotes(a.votes - b.votes) : "—"}</td><td class="${cls(b ? a.votes - b.votes : null)}">${b ? rel(a.votes, b.votes) : "—"}</td>
    <td class="b sep">${pct(a.pct)}</td><td>${pct(b && b.pct)}</td><td class="${cls(b ? a.pct - b.pct : null)} b">${b ? pp(a.pct - b.pct) : "—"}</td></tr>
    <tr class="vis"><td colspan="8"><div class="vb"><i style="width:${(a.votes / maxV * 100).toFixed(1)}%;background:${p.color}"></i></div>${b ? `<div class="vb"><i style="width:${(b.votes / maxV * 100).toFixed(1)}%;background:${p.color};opacity:.38"></i></div>` : ""}</td></tr>`;
}).join("");
const gen = [["Censo (residentes)", city.census, cityP.census, false], ["Votantes", city.total_voters, cityP.total_voters, false], ["Voto válido", valid(city), valid(cityP), false],
  ["Votos en blanco", city.blancos, cityP.blancos, false], ["Votos nulos", city.nulos, cityP.nulos, false]];
const p1 = page("01 · La ciudad", `El resultado en ${esc(CITY)}`, `
  <table class="wide"><thead><tr><th class="l">Candidatura</th><th>Votos 2026</th><th>Votos 2023</th><th>Diferencia</th><th>Var.</th><th class="sep">% válido 2026</th><th>% válido 2023</th><th>Diferencia</th></tr></thead><tbody>${cityRows}</tbody></table>
  <p class="note">Barras: votos de 2026 (color pleno) y de 2023 (color atenuado), a la misma escala.</p>
  <div class="two" style="margin-top:8mm"><div><h3>Datos generales</h3><table><thead><tr><th class="l"></th><th>2026</th><th>2023</th><th>Diferencia</th></tr></thead><tbody>
    ${gen.map(g => `<tr><td class="l">${g[0]}</td><td class="b">${votes(g[1])}</td><td>${votes(g[2])}</td><td class="${cls(g[1] - g[2])}">${dvotes(g[1] - g[2])}</td></tr>`).join("")}
    <tr class="hl"><td class="l">Participación</td><td>${pct(city.participation_pct)}</td><td>${pct(cityP.participation_pct)}</td><td class="${cls(city.participation_pct - cityP.participation_pct)}">${pp(city.participation_pct - cityP.participation_pct)}</td></tr></tbody></table></div>
  <div><h3>Cómo leer el informe</h3><p class="txt">Los datos de 2026 son los del recuento provisional (envío #${DATA.envio}, ${pct(city.scrutiny_pct)} escrutado en la ciudad). Los de 2023 son los resultados de aquella convocatoria que sirve la misma fuente.</p>
    <p class="txt">El porcentaje es siempre sobre voto válido (votos a candidaturas más votos en blanco). «pp» son puntos porcentuales.</p>
    ${parties.some(p => p.prevSiglas && p.prevSiglas !== p.siglas) ? `<p class="txt">${parties.filter(p => p.prevSiglas && p.prevSiglas !== p.siglas).map(p => `${esc(p.siglas)} se compara con ${esc(p.prevSiglas)}`).join("; ")}, por pertenecer a la misma agrupación de candidaturas.</p>` : ""}</div></div>`,
  `Las ${NPART} candidaturas con más votos en la ciudad en 2026, comparadas con su resultado de 2023.`);

// ── 2 · Mapa de ganadores ──
const changed = dists.filter(d => winner(cur, d).key !== winner(prev, d).key);
const legend = [...new Map(dists.flatMap(d => [winner(cur, d), winner(prev, d)]).map(w => [w.key, w])).values()];
const p2 = page("02 · Quién gana en cada distrito", "El mapa de la primera fuerza", `
  <div class="two maps"><div><h3>2026 (provisional)</h3>${mapSVG(d => winner(cur, d).color, "100%", true)}</div><div><h3>2023</h3>${mapSVG(d => winner(prev, d).color, "100%", true)}</div></div>
  <div class="legend">${legend.map(w => `<span class="sw"><i style="background:${w.color}"></i>${esc(w.siglas)}</span>`).join("")}</div>
  <h3>Primera fuerza y ventaja sobre la segunda</h3>
  <table class="dense"><thead><tr><th>N.º</th><th class="l">Distrito</th><th class="l">1.ª 2026</th><th>% válido</th><th class="l">2.ª 2026</th><th>Ventaja</th><th class="l sep">1.ª 2023</th><th>% válido</th><th>Ventaja</th></tr></thead><tbody>
  ${dists.map(d => { const a = Object.values(cur[d].parties).sort((x, y) => y.votes - x.votes), b = Object.values(prev[d].parties).sort((x, y) => y.votes - x.votes);
    return `<tr${a[0].key !== b[0].key ? ' class="chg"' : ""}><td>${+d}</td><td class="l">${esc(cur[d].name)}</td><td class="l"><i class="dot" style="background:${a[0].color}"></i>${esc(a[0].siglas)}</td><td>${pct(a[0].pct)}</td><td class="l">${esc(a[1].siglas)}</td><td class="b">${pp(a[0].pct - a[1].pct).replace("+", "")}</td><td class="l sep"><i class="dot" style="background:${b[0].color}"></i>${esc(b[0].siglas)}</td><td>${pct(b[0].pct)}</td><td>${pp(b[0].pct - b[1].pct).replace("+", "")}</td></tr>`; }).join("")}
  </tbody></table>
  <p class="note">${changed.length ? `Cambia la primera fuerza en ${changed.length} distrito${changed.length > 1 ? "s" : ""} (fila resaltada): ${changed.map(d => esc(cur[d].name)).join(", ")}.` : "La primera fuerza es la misma que en 2023 en los 21 distritos."} Los números del mapa corresponden a la primera columna.</p>`);

// ── 3 · Matriz ──
const mx = `<table class="dense matrix"><thead><tr><th class="l" rowspan="2">Distrito</th>${parties.map(p => `<th colspan="2" class="ph" style="border-bottom-color:${p.color}">${esc(p.siglas)}</th>`).join("")}</tr>
  <tr>${parties.map(() => "<th>% 2026</th><th>Dif.</th>").join("")}</tr></thead><tbody>
  ${dists.concat("99").map(d => `<tr${d === "99" ? ' class="hl"' : ""}><td class="l">${d === "99" ? esc(CITY) : esc(cur[d].name)}</td>${parties.map(p => { const a = P(cur, d, p.key), b = P(prev, d, p.key); const df = a && b ? a.pct - b.pct : null;
    return `<td class="b" style="background:${d === "99" ? "" : tint(p.color, (a ? a.pct : 0) / 6000 * 0.55)}">${pct(a && a.pct)}</td><td class="${cls(df)}">${df == null ? "—" : pp(df).replace(NB + "pp", "")}</td>`; }).join("")}</tr>`).join("")}</tbody></table>`;
const p3 = page("03 · Todo de un vistazo", "Porcentaje de voto válido por distrito", mx + `<p class="note">% 2026: porcentaje de voto válido en el recuento provisional (el fondo es más intenso cuanto mayor es el porcentaje). Dif.: diferencia en puntos porcentuales respecto a 2023; «—» si la candidatura no se presentó entonces.</p>`,
  "Las seis candidaturas en los 21 distritos, con su variación respecto a 2023 en puntos porcentuales.");

// ── 4… · Una página por candidatura ──
const partyPages = parties.map((p, i) => {
  const rows = dists.map(d => { const a = P(cur, d, p.key) || { votes: 0, pct: 0 }, b = P(prev, d, p.key);
    return { d, name: cur[d].name, a, b, dv: b ? a.votes - b.votes : null, dp: b ? a.pct - b.pct : null }; });
  const a = city.parties[p.key], b = cityP.parties[p.key];
  const hi = Math.max(...rows.map(r => r.a.pct)), lo = Math.min(...rows.map(r => r.a.pct));
  const best = rows.slice().sort((x, y) => y.a.pct - x.a.pct), mov = rows.filter(r => r.dp != null).sort((x, y) => y.dp - x.dp);
  const facts = [`Mejor distrito: <b>${esc(best[0].name)}</b> (${pct(best[0].a.pct)}); el más bajo, <b>${esc(best[best.length - 1].name)}</b> (${pct(best[best.length - 1].a.pct)}).`];
  if (mov.length) facts.push(`Mejor evolución respecto a 2023: <b>${esc(mov[0].name)}</b> (${pp(mov[0].dp)}); peor evolución: <b>${esc(mov[mov.length - 1].name)}</b> (${pp(mov[mov.length - 1].dp)}).`);
  if (b) facts.push(`En el conjunto de la ciudad: ${dvotes(a.votes - b.votes)} votos (${rel(a.votes, b.votes)}) y ${pp(a.pct - b.pct)}.`);
  else facts.push("No se presentó en 2023, así que no hay comparación.");
  return page(`${String(i + 4).padStart(2, "0")} · ${p.siglas}`, `<i class="sq" style="background:${p.color}"></i>${esc(p.siglas)}${p.prevSiglas && p.prevSiglas !== p.siglas ? ` <span class="h2s">frente a ${esc(p.prevSiglas)} 2023</span>` : ""}`, `
    <div class="pp"><div><table class="dense"><thead><tr><th>N.º</th><th class="l">Distrito</th><th>Votos 2026</th><th>Votos 2023</th><th>Dif.</th><th>Var.</th><th class="sep">% 2026</th><th>% 2023</th><th>Dif.</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${+r.d}</td><td class="l">${esc(r.name)}</td><td class="b">${votes(r.a.votes)}</td><td>${votes(r.b && r.b.votes)}</td><td class="${cls(r.dv)}">${dvotes(r.dv)}</td><td class="${cls(r.dv)}">${r.b ? rel(r.a.votes, r.b.votes) : "—"}</td><td class="b sep">${pct(r.a.pct)}</td><td>${pct(r.b && r.b.pct)}</td><td class="${cls(r.dp)} b">${pp(r.dp)}</td></tr>`).join("")}
    <tr class="hl"><td></td><td class="l">${esc(CITY)}</td><td>${votes(a.votes)}</td><td>${votes(b && b.votes)}</td><td class="${cls(b ? a.votes - b.votes : null)}">${b ? dvotes(a.votes - b.votes) : "—"}</td><td>${b ? rel(a.votes, b.votes) : "—"}</td><td class="sep">${pct(a.pct)}</td><td>${pct(b && b.pct)}</td><td class="${cls(b ? a.pct - b.pct : null)}">${b ? pp(a.pct - b.pct) : "—"}</td></tr></tbody></table></div>
    <div class="side"><h3>% de voto válido 2026</h3>${mapSVG(d => tint(p.color, ((P(cur, d, p.key) || { pct: 0 }).pct - lo) / ((hi - lo) || 1)), "100%", true)}
      <div class="legend"><span>${pct(lo)}</span><i class="grad" style="background:linear-gradient(90deg,${tint(p.color, 0)},${tint(p.color, 1)})"></i><span>${pct(hi)}</span></div>
      ${b ? `<h3>Variación respecto a 2023</h3>${mapSVG(d => { const x = rows.find(r => r.d === d); return x.dp == null ? "#eee" : divColor(x.dp); }, "100%", true)}
      <div class="legend">${["< −3", "−3 a −1", "±1", "+1 a +3", "> +3"].map((t, j) => `<span class="sw"><i style="background:${DIV[j]}"></i>${t}</span>`).join("")}</div>` : ""}</div></div>
    <ul class="keys">${facts.map(f => `<li>${f}</li>`).join("")}</ul>`);
});

// ── Participación ──
const pr = dists.map(d => ({ d, name: cur[d].name, c: cur[d], p: prev[d] }));
const psc = Math.max(100, ...pr.map(r => Math.abs(r.c.participation_pct - r.p.participation_pct)));
const pPart = page(`${String(parties.length + 4).padStart(2, "0")} · Participación`, "Cuánta gente ha votado en cada distrito", `
  <table class="dense"><thead><tr><th>N.º</th><th class="l">Distrito</th><th>Censo 2026</th><th>Votantes 2026</th><th>Votantes 2023</th><th>Dif.</th><th class="sep">Part. 2026</th><th>Part. 2023</th><th>Dif.</th><th class="barcol"></th><th>Voto válido 2026</th></tr></thead><tbody>
  ${pr.map(r => `<tr><td>${+r.d}</td><td class="l">${esc(r.name)}</td><td>${votes(r.c.census)}</td><td class="b">${votes(r.c.total_voters)}</td><td>${votes(r.p.total_voters)}</td><td class="${cls(r.c.total_voters - r.p.total_voters)}">${dvotes(r.c.total_voters - r.p.total_voters)}</td><td class="b sep">${pct(r.c.participation_pct)}</td><td>${pct(r.p.participation_pct)}</td><td class="${cls(r.c.participation_pct - r.p.participation_pct)} b">${pp(r.c.participation_pct - r.p.participation_pct)}</td><td class="barcol">${bar(r.c.participation_pct - r.p.participation_pct, psc)}</td><td>${votes(valid(r.c))}</td></tr>`).join("")}
  <tr class="hl"><td></td><td class="l">${esc(CITY)}</td><td>${votes(city.census)}</td><td>${votes(city.total_voters)}</td><td>${votes(cityP.total_voters)}</td><td>${dvotes(city.total_voters - cityP.total_voters)}</td><td class="sep">${pct(city.participation_pct)}</td><td>${pct(cityP.participation_pct)}</td><td>${pp(city.participation_pct - cityP.participation_pct)}</td><td></td><td>${votes(valid(city))}</td></tr></tbody></table>
  <h3>Notas</h3><div class="txt">
  <p>Fuente: API de descargas para medios del Ministerio del Interior. 2026: recuento provisional, envío #${DATA.envio}${stamp ? " (" + stamp + ")" : ""}; puede variar en el escrutinio general. 2023: resultados de aquella convocatoria servidos por la misma fuente.</p>
  <p>Censo y participación de residentes (los distritos no incluyen el voto de residentes en el extranjero en ninguno de los dos años). Voto válido = votantes menos votos nulos. Los porcentajes de candidatura son los que publica la fuente, sobre voto válido.</p>
  <p>Las candidaturas se emparejan entre convocatorias por su agrupación oficial. Las ${NPART} del informe son las más votadas en ${esc(CITY)} en 2026${(() => { const all = Object.values(city.parties).sort((a, b) => b.votes - a.votes); const n = all[NPART]; return n ? `; la siguiente, ${esc(n.siglas)}, obtuvo ${votes(n.votes)} votos (${pct(n.pct)})` : ""; })()}.</p></div>`,
  "Votantes y participación de 2026 frente a 2023, como contexto de las variaciones de voto.");

const css = `@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,"Helvetica Neue",Arial,sans-serif;color:${C.ink};font-size:9.4pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;height:297mm;padding:15mm 14mm 15mm;position:relative;page-break-after:always;overflow:hidden;background:#fff}
header{display:flex;justify-content:space-between;font-size:7.4pt;letter-spacing:.08em;text-transform:uppercase;color:${C.grey};border-bottom:1px solid ${C.line};padding-bottom:6px;margin-bottom:9mm}
footer{position:absolute;left:14mm;right:14mm;bottom:9mm;display:flex;justify-content:space-between;font-size:7.4pt;color:${C.grey};border-top:1px solid ${C.line};padding-top:5px}
.kicker{font-size:8pt;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${C.teal}}
h2{font-family:Caladea,Georgia,serif;font-size:23pt;line-height:1.12;color:${C.navy};margin:3px 0 8px;font-weight:700}
.h2s{font-family:Inter,Arial,sans-serif;font-size:10pt;font-weight:500;color:${C.grey};margin-left:8px}.sq{display:inline-block;width:15px;height:15px;border-radius:3px;margin-right:9px}
h3{font-size:8.6pt;font-weight:700;color:${C.navy};margin:12px 0 6px;text-transform:uppercase;letter-spacing:.05em}
.lead{font-size:10.4pt;color:#4A5868;margin-bottom:9px;max-width:165mm}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{font-size:7pt;text-transform:uppercase;letter-spacing:.04em;color:${C.grey};font-weight:600;text-align:right;padding:5px 5px;border-bottom:1.5px solid ${C.navy}}
td{text-align:right;padding:5.4px 5px;border-bottom:1px solid ${C.line};white-space:nowrap}td.l,th.l{text-align:left}td.l{white-space:normal}
.b{font-weight:700}.pos{color:${C.green}}.neg{color:${C.coral}}.mut{color:${C.grey};font-size:7.8pt;font-weight:400}.sep{border-left:1px solid ${C.line};padding-left:9px}
tr.hl td{background:${C.soft};font-weight:700;border-bottom:1.5px solid ${C.navy}}tr.chg td{background:#FFF6E5}
.dense td{padding:3.9px 4px;font-size:8.3pt}.dense th{padding:4px 4px}
tr.vis td{padding:0 5px 7px;border-bottom:1px solid ${C.line}}.wide tr:not(.vis) td{border-bottom:none;padding-top:8px}
.vb{height:6px;margin-top:2px}.vb i{display:block;height:6px;border-radius:1.5px}
.barcol{width:15%;padding-left:6px;padding-right:2px}
.bar{position:relative;height:7px;background:linear-gradient(90deg,transparent calc(50% - .5px),${C.grey} calc(50% - .5px),${C.grey} calc(50% + .5px),transparent calc(50% + .5px))}.bar i{position:absolute;top:0;height:7px;border-radius:1.5px}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle}
.two{display:grid;grid-template-columns:1fr 1fr;gap:9mm;align-items:start}.maps svg{display:block;margin:0 auto;max-height:58mm}.maps h3{margin-top:2px}
.pp{display:grid;grid-template-columns:1fr 46mm;gap:5mm;align-items:start}.pp td.l{white-space:nowrap}.pp .dense td{font-size:8.2pt;padding:4.6px 3.5px}.side svg{display:block}.side h3:first-child{margin-top:0}
.matrix td{padding:4.6px 4px}.matrix th.ph{text-align:center;color:${C.navy};font-size:7.6pt;border-bottom-width:3px}.matrix td:nth-child(2n+2){border-left:1px solid ${C.line}}
.keys{list-style:none;margin-top:10px}.keys li{padding:5px 0 5px 16px;border-bottom:1px solid ${C.line};position:relative}.keys li:before{content:"";position:absolute;left:0;top:11px;width:7px;height:7px;background:${C.teal};border-radius:1px}
.note{font-size:7.8pt;color:#6B7887;margin-top:7px}.txt{font-size:9pt;color:#3D4B5C}.txt p,p.txt{margin-bottom:6px}
.legend{display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;font-size:7.4pt;color:#4A5868;margin-top:3px}
.legend .grad{width:60px;height:8px;border-radius:2px}.legend .sw i{display:inline-block;width:10px;height:8px;margin-right:3px;border-radius:1px}
.ml{font-size:9px;font-family:Inter,Arial;font-weight:700;fill:#fff;paint-order:stroke;stroke:rgba(14,42,71,.75);stroke-width:2.2px}
.cover{background:${C.navy};color:#fff;padding:20mm 18mm;display:flex;flex-direction:column;justify-content:space-between}
.cover:before{content:"";position:absolute;right:-60mm;top:-40mm;width:190mm;height:190mm;border-radius:50%;background:radial-gradient(circle,rgba(15,163,177,.55),rgba(15,163,177,0) 68%)}
.cover:after{content:"";position:absolute;left:-50mm;bottom:-70mm;width:170mm;height:170mm;border-radius:50%;background:radial-gradient(circle,rgba(228,87,46,.32),rgba(228,87,46,0) 68%)}
.cover>*{position:relative;z-index:2}.c-top{display:flex;justify-content:space-between;font-size:8pt;letter-spacing:.14em;color:rgba(255,255,255,.75)}
.c-kicker{font-size:10pt;letter-spacing:.2em;text-transform:uppercase;color:#7FE0E8;font-weight:700}
.cover h1{font-family:Caladea,Georgia,serif;font-size:50pt;line-height:1.03;margin:8px 0 16px;font-weight:700}
.c-sub{font-size:12.5pt;color:rgba(255,255,255,.82);max-width:150mm;line-height:1.4}
.c-parties{display:grid;grid-template-columns:repeat(3,1fr);gap:7mm 6mm;margin-top:16mm}
.c-parties div{border-top:4px solid #fff;padding-top:8px}.c-parties b{display:block;font-size:11pt;letter-spacing:.04em}
.c-parties span{display:block;font-family:Caladea,Georgia,serif;font-size:26pt;font-weight:700;line-height:1.15}.c-parties small{font-size:8.6pt;color:rgba(255,255,255,.72)}
.c-bot{display:grid;grid-template-columns:1fr 1fr 1.6fr;gap:5mm;font-size:10.5pt;border-top:1px solid rgba(255,255,255,.25);padding-top:10px}
.c-bot small{display:block;font-size:7.2pt;text-transform:uppercase;letter-spacing:.07em;color:rgba(255,255,255,.6);margin-bottom:3px}`;

(async () => {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(CITY)} por distritos · 29N 2026</title><style>${css}</style></head><body>${cover}${p1}${p2}${p3}${partyPages.join("")}${pPart}</body></html>`;
  const { chromium } = require("playwright");
  const browser = await chromium.launch(), pg = await browser.newPage();
  await pg.setContent(html, { waitUntil: "load" });
  await pg.pdf({ path: OUT, format: "A4", printBackground: true, preferCSSPageSize: true });
  if (opt("png", false)) {
    await pg.setViewportSize({ width: 794, height: 1123 });
    const n = await pg.locator(".page").count();
    for (let i = 0; i < n; i++) await pg.locator(".page").nth(i).screenshot({ path: OUT.replace(/\.pdf$/, "") + "-p" + (i + 1) + ".png" });
  }
  await browser.close();
  console.log(`${OUT} · ${pageNo} páginas · candidaturas: ${parties.map(p => p.siglas).join(", ")}`);
})().catch(e => { console.error(e); process.exit(1); });
