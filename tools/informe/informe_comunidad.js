#!/usr/bin/env node
/* Informe de una comunidad municipio a municipio (uso interno, no se sirve en la web).

     python tools/informe/datos_comunidad.py 28 padron.csv comunidad.json
     node tools/informe/informe_comunidad.js --datos comunidad.json --modo resumen --out informe.pdf
       --modo resumen   (≤ 10 páginas, municipios de más de --umbral habitantes, por defecto 20.000)
       --modo adaptado  (estructura del informe original: rankings de --lista municipios)
       --lista nombres.json (códigos INE de los municipios del informe original, clave "orig")
       --autor "Nombre - Cargo"   --png
*/
"use strict";
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true); };
const D = JSON.parse(fs.readFileSync(String(opt("datos")), "utf8"));
const MODE = String(opt("modo", "resumen"));
const OUT = String(opt("out", "informe-comunidad.pdf"));
const AUTHOR = opt("autor", null) ? String(opt("autor")) : "";
const UMBRAL = Number(opt("umbral", 20000));
const ROOT = path.resolve(__dirname, "..", "..");
const geoM = JSON.parse(fs.readFileSync(path.join(ROOT, "elecciones/static/elecciones/data/municipalities", D.prov + ".geojson"), "utf8"));
const geoD = fs.existsSync(path.join(ROOT, "elecciones/static/elecciones/data/districts", D.prov + ".geojson"))
  ? JSON.parse(fs.readFileSync(path.join(ROOT, "elecciones/static/elecciones/data/districts", D.prov + ".geojson"), "utf8")) : null;

// ── formato ──
const NB = " ";
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n0 = n => Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const sgn = n => n > 0.0049 ? "+" : n < -0.0049 ? "−" : "";
const fmt = n => n == null ? "—" : (n < 0 ? "−" : "") + n0(n);
const dfmt = n => n == null ? "—" : sgn(n) + n0(n);
const pct = v => v == null ? "—" : v.toFixed(2).replace(".", ",") + NB + "%";
const pp = v => v == null ? "—" : sgn(v) + Math.abs(v).toFixed(2).replace(".", ",") + NB + "pp";
const cls = v => v == null ? "" : v > 0.0049 ? "pos" : v < -0.0049 ? "neg" : "";
const C = { navy: "#0E2A47", ink: "#1C2B3A", teal: "#0FA3B1", coral: "#E4572E", green: "#2E9E6B", grey: "#8A97A6", line: "#DDE3EA", soft: "#F4F6F9" };
const DIV = ["#C8452B", "#F0A58F", "#D9DEE5", "#8FD3C8", "#14897A"];
function tint(hex, t) { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return "rgb(" + c.map(x => Math.round(255 + (x - 255) * (0.1 + 0.9 * Math.max(0, Math.min(1, t))))).join(",") + ")"; }
const divColor = (d, s) => DIV[d < -3 * s ? 0 : d < -s ? 1 : d <= s ? 2 : d <= 3 * s ? 3 : 4];

// ── datos ──
const PARTIES = [["PP", "PP"], ["PSOE", "PSOE"], ["VOX", "VOX"], ["SUMAR", "FA"]];
const LABEL = { PP: "PP", PSOE: "PSOE", VOX: "VOX", SUMAR: "FA" };
const LONG = { PP: "Partido Popular", PSOE: "PSOE", VOX: "VOX", SUMAR: "Frente Amplio (Sumar en 2023)" };
const valid = r => r.total_voters - r.nulos;
const votes = (r, k) => (r && r.parties[k] ? r.parties[k].votes : 0);
const share = (r, k) => r && valid(r) ? votes(r, k) / valid(r) * 100 : null;
const winner = r => Object.entries(r.parties).sort((a, b) => b[1].votes - a[1].votes)[0][0];
const COLOR = {};
Object.values(D.munis).forEach(m => Object.entries(m.cur.parties).forEach(([k, p]) => { COLOR[k] = COLOR[k] || p.color; }));
const col = k => COLOR[k] || C.grey;

const M = Object.entries(D.munis).map(([code, m]) => {
  const o = { code, name: m.name, pob: m.pob, conc: m.concejales, mun: m.municipales, c: m.cur, p: m.prev,
    part: m.cur.participation_pct / 100, part23: m.prev.participation_pct / 100, w26: winner(m.cur), w23: winner(m.prev) };
  o.dpart = o.part - o.part23;
  PARTIES.forEach(([k]) => { o["v_" + k] = votes(m.cur, k); o["v23_" + k] = votes(m.prev, k); o["s_" + k] = share(m.cur, k); o["s23_" + k] = share(m.prev, k); o["d_" + k] = o["s_" + k] - o["s23_" + k]; });
  o.der = o.s_PP + o.s_VOX; o.der23 = o.s23_PP + o.s23_VOX; o.dder = o.der - o.der23;
  o.izq = o.s_PSOE + o.s_SUMAR; o.izq23 = o.s23_PSOE + o.s23_SUMAR; o.dizq = o.izq - o.izq23;
  o.vizq = o.v_PSOE + o.v_SUMAR;
  return o;
});
const byCode = Object.fromEntries(M.map(m => [m.code, m]));
// Totales de la comunidad: suma de municipios (censo de residentes en los dos años)
function sumUp(key) {
  const t = { census: 0, voters: 0, nulos: 0, parties: {} };
  Object.values(D.munis).forEach(m => { const r = m[key]; t.census += r.census; t.voters += r.total_voters; t.nulos += r.nulos;
    Object.entries(r.parties).forEach(([k, p]) => { t.parties[k] = (t.parties[k] || 0) + p.votes; }); });
  t.valid = t.voters - t.nulos; t.part = t.voters / t.census * 100;
  return t;
}
const T26 = sumUp("cur"), T23 = sumUp("prev");
const tsh = (T, k) => (T.parties[k] || 0) / T.valid * 100;
const wins = (field) => { const c = {}; M.forEach(m => { c[m[field]] = (c[m[field]] || 0) + 1; }); return c; };
const W26 = wins("w26"), W23 = wins("w23");
const anyMuni = Object.values(D.munis)[0].cur;
const stamp = (() => { const t = anyMuni.timestamp || ""; return t.length === 10 ? `${t.substr(4, 2)}/${t.substr(2, 2)}/20${t.substr(0, 2)} a las ${t.substr(6, 2)}:${t.substr(8, 2)}` : ""; })();
const REGION = String(opt("region", "Comunidad de Madrid"));

// ── mapas ──
function projector(features) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  const cos = Math.cos(40.4 * Math.PI / 180), k = 1000;
  features.forEach(f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)
    .forEach(p => p.forEach(r => r.forEach(c => { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); }))));
  return { X: c => (c[0] - x0) * cos * k, Y: c => (y1 - c[1]) * k, W: (x1 - x0) * cos * k, H: (y1 - y0) * k };
}
const dPath = (g, pr) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates).map(p => p.map(r => "M" + r.map(c => pr.X(c).toFixed(1) + "," + pr.Y(c).toFixed(1)).join("L") + "Z").join("")).join("");
function mapSVG(geo, fill, opts) {
  opts = opts || {};
  const pr = projector(geo.features), sw = opts.stroke || 0.35;
  let out = "";
  geo.features.forEach(f => { out += `<path d="${dPath(f.geometry, pr)}" fill="${fill(f.properties.district || f.properties.code)}" stroke="#fff" stroke-width="${sw}" fill-rule="evenodd"/>`; });
  (opts.outline || []).forEach(code => { const f = geo.features.find(x => x.properties.code === code); if (f) out += `<path d="${dPath(f.geometry, pr)}" fill="none" stroke="${C.navy}" stroke-width="1.4"/>`; });
  (opts.labels || []).forEach(l => { out += `<text x="${pr.X(l.at).toFixed(1)}" y="${pr.Y(l.at).toFixed(1)}" class="ml" text-anchor="middle">${esc(l.t)}</text>`; });
  return `<svg viewBox="-3 -3 ${(pr.W + 6).toFixed(0)} ${(pr.H + 6).toFixed(0)}" width="100%" xmlns="http://www.w3.org/2000/svg">${out}</svg>`;
}
function bar(d, scale) {
  if (d == null) return "";
  const w = Math.min(50, Math.abs(d) / scale * 50);
  return `<div class="bar"><i style="${d >= 0 ? "left:50%" : "right:50%"};width:${w.toFixed(1)}%;background:${d >= 0 ? C.green : C.coral}"></i></div>`;
}
const legendSeq = (k, lo, hi) => `<div class="legend"><span>${pct(lo)}</span><i class="grad" style="background:linear-gradient(90deg,${tint(col(k), 0)},${tint(col(k), 1)})"></i><span>${pct(hi)}</span></div>`;
const legendDiv = s => `<div class="legend">${[`< −${3 * s}`, `−${3 * s} a −${s}`, `±${s}`, `+${s} a +${3 * s}`, `> +${3 * s}`].map((t, j) => `<span class="sw"><i style="background:${DIV[j]}"></i>${t}</span>`).join("")}<span>pp</span></div>`;
const legendWin = keys => `<div class="legend">${keys.map(k => `<span class="sw"><i style="background:${col(k)}"></i>${esc(LABEL[k] || k)}</span>`).join("")}</div>`;

// ── páginas ──
const HEADER = MODE === "resumen" ? `${REGION} · Generales 29N 2026` : `Análisis electoral · ${REGION} · 2026`;
const page = (kicker, heading, body, lead, color) => `<section class="page"><header><span>${esc(HEADER)}</span><span>Recuento provisional frente a 2023</span></header>
  <div class="kicker">${esc(kicker)}</div><h2>${color ? `<i class="sq" style="background:${color}"></i>` : ""}${heading}</h2>${lead ? `<p class="lead">${lead}</p>` : ""}${body}
  <footer><span>resultadoselectoralesendirecto.es · Datos provisionales de 2026 · Fuente: Ministerio del Interior</span><span>@@PN@@</span></footer></section>`;
const author = () => AUTHOR ? (() => { const [n, ...r] = AUTHOR.split(/\s+[-–—]\s+/); return `<div class="c-author"><small>Elaborado por</small><b>${esc(n)}</b>${r.length ? `<span>${esc(r.join(" - "))}</span>` : ""}</div>`; })() : "";
function cover(title, sub) {
  return `<section class="page cover"><div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>${esc(REGION.toUpperCase())}</span></div>
  <div class="c-mid"><div class="c-kicker">Informe de resultados</div><h1>${title}</h1><div class="c-sub">${sub}</div>
    <div class="c-parties">${PARTIES.map(([k, l]) => { const s = tsh(T26, k), d = s - tsh(T23, k); return `<div style="border-top-color:${col(k)}"><b>${esc(l)}</b><span>${pct(s)}</span><small>${fmt(T26.parties[k])} votos · ${pp(d)}</small></div>`; }).join("")}</div></div>
  <div>${author()}<div class="c-bot"><div><small>Escrutado</small>${pct(anyMuni.scrutiny_pct / 100)}</div><div><small>Participación</small>${pct(T26.part)}</div><div><small>Envío oficial</small>#${D.envio}${stamp ? " · " + stamp : ""}</div></div></div></section>`;
}
const sortBy = (arr, f, asc) => arr.slice().sort((a, b) => asc ? f(a) - f(b) : f(b) - f(a));
const list = (rows) => `<ul class="keys">${rows.map(r => `<li>${r}</li>`).join("")}</ul>`;
const nm = m => esc(m.name);
const names = arr => arr.map(nm).join(", ").replace(/, ([^,]*)$/, " y $1");

// ════════════════ MODO RESUMEN (≤ 10 páginas) ════════════════
function resumen() {
  const S = sortBy(M.filter(m => m.pob > UMBRAL), m => m.pob);
  const N = S.length, umb = fmt(UMBRAL);
  const pages = [cover(`${esc(REGION)},<br>municipio a municipio`, `Recuento provisional de 2026 frente a 2023 en los ${M.length} municipios, con foco en los ${N} de más de ${umb} habitantes.`)];

  // 1 · Lo esencial
  const changed = M.filter(m => m.w26 !== m.w23);
  const up = k => S.filter(m => m["d_" + k] > 0).length;
  const capital = byCode[D.prov + "079"];
  const restT = (() => { const t = { valid: T26.valid - valid(capital.c), p: {} }; PARTIES.forEach(([k]) => { t.p[k] = (T26.parties[k] - capital["v_" + k]) / t.valid * 100; }); return t; })();
  const derMaj = S.filter(m => m.der > 50).length, derMaj23 = S.filter(m => m.der23 > 50).length;
  const izqWins = S.filter(m => m.izq > m.der);
  const topPart = sortBy(S, m => m.dpart).slice(0, 5), topVox = sortBy(S, m => m.d_VOX).slice(0, 5);
  const overlap = topVox.filter(m => topPart.includes(m));
  const keys = [
    `El PP gana en <b>${W26.PP || 0}</b> de los ${M.length} municipios (${W23.PP || 0} en 2023); el PSOE, en ${W26.PSOE || 0} (${W23.PSOE || 0}); el FA, en ${W26.SUMAR || 0}. ${changed.length ? `Cambian de primera fuerza ${changed.length}: ${changed.slice(0, 8).map(m => `${nm(m)} (${LABEL[m.w23] || m.w23}→${LABEL[m.w26] || m.w26})`).join(", ")}${changed.length > 8 ? "…" : ""}.` : ""}`,
    `La participación sube <b>${pp(T26.part - T23.part)}</b> (${pct(T26.part)}) y crece en todos los municipios de más de ${umb} habitantes; donde más, ${names(topPart.slice(0, 3))}.`,
    `VOX es el que más avanza: <b>${pp(tsh(T26, "VOX") - tsh(T23, "VOX"))}</b> y sube en ${up("VOX")} de los ${N} grandes municipios.${overlap.length >= 2 ? ` Sus mayores subidas (${names(overlap)}) coinciden con los municipios donde más crece la participación.` : ""}`,
    `El PP gana ${dfmt(T26.parties.PP - T23.parties.PP)} votos, pero su porcentaje queda prácticamente igual (${pp(tsh(T26, "PP") - tsh(T23, "PP"))}): sube en ${up("PP")} de los ${N} y baja en el resto.`,
    `El PSOE cae <b>${pp(tsh(T26, "PSOE") - tsh(T23, "PSOE"))}</b> y baja en ${N - up("PSOE")} de los ${N}; el FA pierde ${pp(tsh(T26, "SUMAR") - tsh(T23, "SUMAR"))} respecto a Sumar y retrocede en ${N - up("SUMAR")} de los ${N}.`,
    `PP y VOX suman más del 50 % en <b>${derMaj}</b> de los ${N} grandes municipios (${derMaj23} en 2023). ${izqWins.length ? `PSOE y FA solo superan a PP+VOX en ${names(izqWins)}.` : "PSOE y FA no superan a PP+VOX en ninguno de ellos."}`,
    `La capital pesa: Madrid aporta el ${pct(valid(capital.c) / T26.valid * 100).replace(NB + "%", "")} % del voto. Fuera de la capital el PP obtiene ${pct(restT.p.PP)} y VOX ${pct(restT.p.VOX)}, frente a ${pct(capital.s_PP)} y ${pct(capital.s_VOX)} en Madrid.`,
  ];
  const others = Object.entries(T26.parties).filter(([k]) => !LABEL[k]).sort((a, b) => b[1] - a[1]).slice(0, 2);
  const totRows = PARTIES.map(([k, l]) => ({ k, l, v: T26.parties[k], v23: T23.parties[k], s: tsh(T26, k), s23: tsh(T23, k) }))
    .concat(others.map(([k, v]) => ({ k, l: D.munis[D.prov + "079"].cur.parties[k] ? D.munis[D.prov + "079"].cur.parties[k].siglas : k, v, v23: T23.parties[k] || null, s: v / T26.valid * 100, s23: T23.parties[k] ? T23.parties[k] / T23.valid * 100 : null })));
  pages.push(page("01 · Lo esencial", `El resultado en la ${esc(REGION)}`, `
    <div class="tiles">${[["Participación", pct(T26.part), pp(T26.part - T23.part)], ["Votantes", fmt(T26.voters), dfmt(T26.voters - T23.voters)], ["Municipios PP", W26.PP + " de " + M.length, (W26.PP - W23.PP >= 0 ? "+" : "−") + Math.abs(W26.PP - W23.PP) + " vs 2023"], ["Municipios PSOE", W26.PSOE + " de " + M.length, (W26.PSOE - W23.PSOE >= 0 ? "+" : "−") + Math.abs(W26.PSOE - W23.PSOE) + " vs 2023"]].map(t => `<div><small>${t[0]}</small><b>${t[1]}</b><span>${t[2]}</span></div>`).join("")}</div>
    <table class="wide"><thead><tr><th class="l">Candidatura</th><th>Votos 2026</th><th>Votos 2023</th><th>Diferencia</th><th class="sep">% válido 2026</th><th>% 2023</th><th>Diferencia</th><th class="sep">Municipios 2026</th><th>2023</th></tr></thead><tbody>
    ${totRows.map(r => `<tr><td class="l"><i class="dot" style="background:${col(r.k)}"></i><b>${esc(r.l)}</b>${r.k === "SUMAR" ? ' <span class="mut">(Sumar en 2023)</span>' : ""}</td><td class="b">${fmt(r.v)}</td><td>${fmt(r.v23)}</td><td class="${cls(r.v23 == null ? null : r.v - r.v23)}">${r.v23 == null ? "—" : dfmt(r.v - r.v23)}</td><td class="b sep">${pct(r.s)}</td><td>${pct(r.s23)}</td><td class="${cls(r.s23 == null ? null : r.s - r.s23)} b">${r.s23 == null ? "—" : pp(r.s - r.s23)}</td><td class="sep">${W26[r.k] || 0}</td><td>${W23[r.k] || 0}</td></tr>`).join("")}</tbody></table>
    <h3>Claves</h3>${list(keys)}
    <p class="note">Totales: suma de los ${M.length} municipios, con el censo de residentes en España (CER) en los dos años. El recuento de 2026 aún no incluye el voto de los residentes en el extranjero (CERA), que sí está en el total oficial de 2023 (${fmt(D.total23.census)} electores), por eso no se usa ese total para comparar.</p>`));

  // 2 · El mapa
  const winKeys = [...new Set(M.flatMap(m => [m.w26, m.w23]))];
  pages.push(page("02 · Quién gana en cada municipio", "El mapa de la primera fuerza", `
    <div class="two"><div><h3>2026 (provisional)</h3>${mapSVG(geoM, c => byCode[c] ? col(byCode[c].w26) : "#eee", { outline: changed.map(m => m.code) })}</div>
    <div><h3>2023</h3>${mapSVG(geoM, c => byCode[c] ? col(byCode[c].w23) : "#eee")}</div></div>${legendWin(winKeys)}
    <h3>Los ${changed.length} municipios que cambian de primera fuerza</h3>
    <table class="dense"><thead><tr><th class="l">Municipio</th><th>Habitantes</th><th class="l">1.ª en 2023</th><th class="l">1.ª en 2026</th><th>% 2026</th><th class="l">2.ª en 2026</th><th>Ventaja</th></tr></thead><tbody>
    ${sortBy(changed, m => m.pob || 0).map(m => { const r = Object.entries(m.c.parties).sort((a, b) => b[1].votes - a[1].votes); const s1 = r[0][1].votes / valid(m.c) * 100, s2 = r[1][1].votes / valid(m.c) * 100;
      return `<tr><td class="l">${nm(m)}</td><td>${fmt(m.pob)}</td><td class="l"><i class="dot" style="background:${col(m.w23)}"></i>${esc(LABEL[m.w23] || m.w23)}</td><td class="l"><i class="dot" style="background:${col(m.w26)}"></i><b>${esc(LABEL[m.w26] || m.w26)}</b></td><td>${pct(s1)}</td><td class="l">${esc(LABEL[r[1][0]] || r[1][1].siglas)}</td><td>${pp(s1 - s2).replace("+", "")}</td></tr>`; }).join("")}</tbody></table>
    <p class="note">Municipios con el contorno marcado en el mapa de 2026: los que cambian de primera fuerza.</p>`));

  // 3-6 · Una página por candidatura
  PARTIES.forEach(([k, l], i) => {
    const rows = sortBy(S, m => m["s_" + k]);
    const vals = M.map(m => m["s_" + k]), lo = Math.min(...vals), hi = Math.max(...vals);
    const best = rows[0], worst = rows[rows.length - 1], byD = sortBy(S, m => m["d_" + k]);
    const sc = Math.max(1, ...S.map(m => Math.abs(m["d_" + k])));
    const ins = [
      `En la comunidad: <b>${fmt(T26.parties[k])}</b> votos (${dfmt(T26.parties[k] - T23.parties[k])}) y <b>${pct(tsh(T26, k))}</b> (${pp(tsh(T26, k) - tsh(T23, k))}). Primera fuerza en ${W26[k] || 0} municipios.`,
      `Mejor resultado entre los grandes: <b>${nm(best)}</b> (${pct(best["s_" + k])}); el más bajo, <b>${nm(worst)}</b> (${pct(worst["s_" + k])}).`,
      `Respecto a 2023 ${byD[0]["d_" + k] > 0 ? "sube más" : "baja menos"} en <b>${nm(byD[0])}</b> (${pp(byD[0]["d_" + k])}) y ${byD[byD.length - 1]["d_" + k] < 0 ? "cae más" : "sube menos"} en <b>${nm(byD[byD.length - 1])}</b> (${pp(byD[byD.length - 1]["d_" + k])}); ${up(k) === N ? `sube en los ${N}` : up(k) === 0 ? `baja en los ${N}` : `sube en ${up(k)} de ${N}`}.`,
    ];
    pages.push(page(`${String(i + 3).padStart(2, "0")} · ${l}`, esc(LONG[k]), `${list(ins)}
      <div class="pp"><table class="dense"><thead><tr><th class="l">Municipio</th><th>Votos 2026</th><th>Votos 2023</th><th>Dif.</th><th class="sep">% 2026</th><th>% 2023</th><th>Dif.</th><th class="barcol"></th></tr></thead><tbody>
      ${rows.map(m => `<tr><td class="l">${nm(m)}</td><td class="b">${fmt(m["v_" + k])}</td><td>${fmt(m["v23_" + k])}</td><td class="${cls(m["v_" + k] - m["v23_" + k])}">${dfmt(m["v_" + k] - m["v23_" + k])}</td><td class="b sep">${pct(m["s_" + k])}</td><td>${pct(m["s23_" + k])}</td><td class="${cls(m["d_" + k])} b">${pp(m["d_" + k])}</td><td class="barcol">${bar(m["d_" + k], sc)}</td></tr>`).join("")}
      <tr class="hl"><td class="l">${esc(REGION)}</td><td>${fmt(T26.parties[k])}</td><td>${fmt(T23.parties[k])}</td><td>${dfmt(T26.parties[k] - T23.parties[k])}</td><td class="sep">${pct(tsh(T26, k))}</td><td>${pct(tsh(T23, k))}</td><td>${pp(tsh(T26, k) - tsh(T23, k))}</td><td></td></tr></tbody></table>
      <div class="side"><h3>% de voto válido 2026</h3>${mapSVG(geoM, c => byCode[c] ? tint(col(k), (byCode[c]["s_" + k] - lo) / (hi - lo)) : "#eee")}${legendSeq(k, lo, hi)}
      <h3>Variación respecto a 2023</h3>${mapSVG(geoM, c => byCode[c] ? divColor(byCode[c]["d_" + k], 1) : "#eee")}${legendDiv(1)}<p class="note">Mapas: los ${M.length} municipios.</p></div></div>`,
      "", col(k)));
  });

  // 7 · Bloques y participación
  const sB = Math.max(1, ...S.map(m => Math.abs(m.der - m.izq)));
  pages.push(page("07 · Bloques y participación", "PP+VOX frente a PSOE+FA, y quién ha ido a votar", `
    <div class="pp wide2"><table class="dense"><thead><tr><th class="l">Municipio</th><th>PP+VOX</th><th>Dif.</th><th class="sep">PSOE+FA</th><th>Dif.</th><th class="sep">Ventaja PP+VOX</th><th class="barcol"></th><th class="sep">Part. 2026</th><th>Dif.</th></tr></thead><tbody>
    ${sortBy(S, m => m.der - m.izq).map(m => `<tr><td class="l">${nm(m)}</td><td class="b">${pct(m.der)}</td><td class="${cls(m.dder)}">${pp(m.dder)}</td><td class="b sep">${pct(m.izq)}</td><td class="${cls(m.dizq)}">${pp(m.dizq)}</td><td class="sep ${cls(m.der - m.izq)} b">${pp(m.der - m.izq).replace("pp", "")}</td><td class="barcol">${bar(m.der - m.izq, sB)}</td><td class="sep">${pct(m.part)}</td><td class="${cls(m.dpart)}">${pp(m.dpart)}</td></tr>`).join("")}</tbody></table>
    <div class="side"><h3>Ventaja de PP+VOX sobre PSOE+FA</h3>${mapSVG(geoM, c => byCode[c] ? divColor(byCode[c].der - byCode[c].izq, 8) : "#eee")}${legendDiv(8)}
    <h3>Variación de la participación</h3>${mapSVG(geoM, c => byCode[c] ? tint(C.teal, (byCode[c].dpart - 4) / 10) : "#eee")}<div class="legend"><span>+4</span><i class="grad" style="background:linear-gradient(90deg,${tint(C.teal, 0)},${tint(C.teal, 1)})"></i><span>+14 pp</span></div></div></div>
    ${list([`PP+VOX: <b>${pct(tsh(T26, "PP") + tsh(T26, "VOX"))}</b> en la comunidad (${pp(tsh(T26, "PP") + tsh(T26, "VOX") - tsh(T23, "PP") - tsh(T23, "VOX"))}); PSOE+FA: <b>${pct(tsh(T26, "PSOE") + tsh(T26, "SUMAR"))}</b> (${pp(tsh(T26, "PSOE") + tsh(T26, "SUMAR") - tsh(T23, "PSOE") - tsh(T23, "SUMAR"))}).`,
      `El bloque de PP y VOX crece en ${S.filter(m => m.dder > 0).length} de los ${N} grandes municipios; el de PSOE y FA retrocede en ${S.filter(m => m.dizq < 0).length}.`])}`,
    `Los ${N} municipios de más de ${umb} habitantes, ordenados por la ventaja del bloque PP+VOX.`));

  // 8 · Extrapolación municipal
  const maj = m => { const s = m.mun, half = m.conc / 2; const g = k => s[k] || 0;
    if (g("PP") > half) return ["PP (mayoría absoluta)", C.navy]; if (g("PSOE") > half) return ["PSOE (mayoría absoluta)", C.navy];
    if (g("PP") + g("VOX") > half) return ["PP + VOX", "#4A5868"]; if (g("PSOE") + g("SUMAR") > half) return ["PSOE + FA", "#4A5868"]; return ["Sin mayoría de bloque", C.grey]; };
  const counts = {}; S.forEach(m => { const x = maj(m)[0]; counts[x] = (counts[x] || 0) + 1; });
  pages.push(page("08 · Extrapolación a municipales", "Si las generales fueran municipales", `
    <table class="dense"><thead><tr><th class="l">Municipio</th><th>Habitantes</th><th>Concejales</th><th>PP</th><th>PSOE</th><th>VOX</th><th>FA</th><th>Otros</th><th class="l sep">Mayoría</th></tr></thead><tbody>
    ${S.map(m => { const s = m.mun, ot = Object.entries(s).filter(([k]) => !LABEL[k]).reduce((t, x) => t + x[1], 0), mj = maj(m);
      return `<tr><td class="l">${nm(m)}</td><td>${fmt(m.pob)}</td><td>${m.conc}</td>${["PP", "PSOE", "VOX", "SUMAR"].map(k => `<td class="b" style="color:${s[k] ? col(k) : C.grey}">${s[k] || "—"}</td>`).join("")}<td>${ot || "—"}</td><td class="l sep">${esc(mj[0])}</td></tr>`; }).join("")}</tbody></table>
    ${list([`Con el voto de las generales, el PP tendría mayoría absoluta en <b>${counts["PP (mayoría absoluta)"] || 0}</b> de los ${N} municipios y necesitaría a VOX en ${counts["PP + VOX"] || 0}. PSOE y FA sumarían mayoría en ${counts["PSOE + FA"] || 0}${counts["PSOE (mayoría absoluta)"] ? ` y el PSOE solo, en ${counts["PSOE (mayoría absoluta)"]}` : ""}.`])}
    <p class="note">Ejercicio ilustrativo: reparto D'Hondt con barrera del 5 % del voto válido y tamaño de corporación según la población del padrón ${D.padron} (art. 179 LOREG). En unas municipales concurren otras candidaturas (marcas locales, independientes), así que no es una previsión. «FA» representa a su espacio, que en cada municipio se presenta con su propia marca.</p>`));

  // 9 · Madrid capital por distritos
  const dist = Object.entries(D.districts).map(([k, v]) => ({ k, d: k.split("-")[1], name: v.cur.name, c: v.cur, p: v.prev })).sort((a, b) => a.d.localeCompare(b.d));
  const cap = capital;
  const dw = dist.map(x => winner(x.c));
  if (geoD && dist.length) {
    const dRow = x => { const w = winner(x.c); return `<tr><td>${+x.d}</td><td class="l">${esc(x.name)}</td><td class="l"><i class="dot" style="background:${col(w)}"></i>${esc(LABEL[w] || w)}</td>${PARTIES.map(([k]) => { const s = share(x.c, k), dd = s - share(x.p, k); return `<td class="b sep">${pct(s)}</td><td class="${cls(dd)}">${pp(dd).replace(NB + "pp", "")}</td>`; }).join("")}<td class="sep">${pct(x.c.participation_pct / 100)}</td><td class="${cls((x.c.participation_pct - x.p.participation_pct) / 100)}">${pp((x.c.participation_pct - x.p.participation_pct) / 100).replace(NB + "pp", "")}</td></tr>`; };
    const winsD = {}; dw.forEach(w => { winsD[w] = (winsD[w] || 0) + 1; });
    pages.push(page("09 · Madrid capital", "La capital, distrito a distrito", `
      <div class="sx"><div>${mapSVG(geoD, d => col(winner(dist.find(x => x.d === d).c)), { stroke: 1 })}${legendWin([...new Set(dw)])}</div>
      <div>${list([`El PP gana en <b>${winsD.PP || 0}</b> de los ${dist.length} distritos; el PSOE, en ${winsD.PSOE ? dist.filter(x => winner(x.c) === "PSOE").map(x => esc(x.name)).join(", ") : "ninguno"}.`,
        `En la ciudad: PP ${pct(cap.s_PP)} (${pp(cap.d_PP)}), PSOE ${pct(cap.s_PSOE)} (${pp(cap.d_PSOE)}), VOX ${pct(cap.s_VOX)} (${pp(cap.d_VOX)}), FA ${pct(cap.s_SUMAR)} (${pp(cap.d_SUMAR)}).`,
        `Participación del ${pct(cap.part)}, ${pp(cap.dpart)} más que en 2023.`,
        (() => { const b = sortBy(dist, x => share(x.c, "PP")); return `Mejores registros del PP: ${b.slice(0, 3).map(x => `${esc(x.name)} (${pct(share(x.c, "PP"))})`).join(", ")}.`; })()])}</div></div>
      <table class="dense dist"><thead><tr><th>N.º</th><th class="l">Distrito</th><th class="l">1.ª</th>${PARTIES.map(([, l]) => `<th class="sep">% ${l}</th><th>Dif.</th>`).join("")}<th class="sep">Part.</th><th>Dif.</th></tr></thead><tbody>${dist.map(dRow).join("")}</tbody></table>
      <p class="note">Dif.: variación en puntos respecto a 2023. El informe «Madrid por distritos» desarrolla este apartado con las mejores secciones censales de cada candidatura.</p>`));
  }
  return pages;
}

// ════════════════ MODO ADAPTADO (estructura del informe original) ════════════════
function adaptado() {
  const LIST = JSON.parse(fs.readFileSync(String(opt("lista")), "utf8")).orig;
  const titleCase = s => s.toLowerCase().split(" ").map(w => ["de", "del", "la", "el", "los"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  const SHORTN = Object.fromEntries(Object.entries(LIST).map(([s, c]) => [c, titleCase(s)]));
  const S = Object.entries(LIST).filter(([s]) => s !== "CIEMPOZUELOS").map(([, c]) => byCode[c]);
  const sn = m => esc(SHORTN[m.code] || m.name);
  const rank = (title, rows, cells, heads) => `<div><h3>${title}</h3><table class="dense rk"><thead><tr><th></th><th class="l">Municipio</th>${heads.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((m, i) => `<tr><td class="mut">${i + 1}</td><td class="l">${sn(m)}</td>${cells(m)}</tr>`).join("")}</tbody></table></div>`;
  const pages = [cover("Madrid,<br>municipio a municipio", "Balance electoral y evolución de las principales candidaturas en la Comunidad de Madrid.")];
  PARTIES.forEach(([k, l], i) => {
    const byV = sortBy(S, m => m["v_" + k]), byS = sortBy(S, m => m["s_" + k]), byD = sortBy(S, m => m["d_" + k]);
    const txt = [
      `${k === "SUMAR" ? "El FA" : `El ${l}`} vence en <b>${W26[k] || 0}</b> de los ${M.length} municipios de la ${esc(REGION)}${k === "SUMAR" && W26[k] ? `: ${M.filter(m => m.w26 === k).map(nm).join(" y ")}` : ""}.`,
      `Suma <b>${fmt(T26.parties[k])}</b> votos, el <b>${pct(tsh(T26, k))}</b>. Respecto a ${k === "SUMAR" ? "Sumar en " : "las generales de "}2023, ${dfmt(T26.parties[k] - T23.parties[k])} votos y ${pp(tsh(T26, k) - tsh(T23, k))}.`,
      `Por votos, tras Madrid destacan ${byV.slice(1, 4).map(sn).join(", ")}. Por porcentaje, ${sn(byS[0])} es su mejor municipio y ${sn(byS[byS.length - 1])} el peor.`,
      `Respecto a 2023 ${byD[0]["d_" + k] > 0 ? "donde más sube" : "donde menos baja"} es ${sn(byD[0])} (${pp(byD[0]["d_" + k])}) y ${byD[byD.length - 1]["d_" + k] < 0 ? "donde más baja" : "donde menos sube"}, ${sn(byD[byD.length - 1])} (${pp(byD[byD.length - 1]["d_" + k])}).`,
    ];
    pages.push(page(`${String(i + 1).padStart(2, "0")} · ${l}`, esc(LONG[k]), list(txt) + `<div class="three">
      ${rank("Votos 2026", byV, m => `<td class="b">${fmt(m["v_" + k])}</td>`, ["Votos"])}
      ${rank("% de voto válido", byS, m => `<td class="b">${pct(m["s_" + k])}</td>`, ["%"])}
      ${rank("Variación 2026/2023", byD, m => `<td class="${cls(m["d_" + k])} b">${pp(m["d_" + k])}</td>`, ["Dif."])}</div>`, "", col(k)));
  });
  const byDer = sortBy(S, m => m.der), byDDer = sortBy(S, m => m.dder), byIzq = sortBy(S, m => m.izq), byDIzq = sortBy(S, m => m.dizq);
  pages.push(page("05 · Bloques", "Suma PP-VOX y suma PSOE-FA", list([
    `Donde más suman PP y VOX: ${byDer.slice(0, 3).map(m => `${sn(m)} (${pct(m.der)})`).join(", ")}. Donde más crece esa suma: ${byDDer.slice(0, 2).map(m => `${sn(m)} (${pp(m.dder)})`).join(" y ")}.`,
    `Donde más suman PSOE y FA: ${byIzq.slice(0, 3).map(m => `${sn(m)} (${pct(m.izq)})`).join(", ")}.`]) + `<div class="four">
    ${rank("PP+VOX · %", byDer, m => `<td class="b">${pct(m.der)}</td>`, ["%"])}
    ${rank("PP+VOX · dif.", byDDer, m => `<td class="${cls(m.dder)} b">${pp(m.dder)}</td>`, ["pp"])}
    ${rank("PSOE+FA · votos y %", byIzq, m => `<td>${fmt(m.vizq)}</td><td class="b">${pct(m.izq)}</td>`, ["Votos", "%"])}
    ${rank("PSOE+FA · dif.", byDIzq, m => `<td class="${cls(m.dizq)} b">${pp(m.dizq)}</td>`, ["pp"])}</div>`));
  const EXT = [["ALCORCÓN", "Ganar Alcorcón"], ["COSLADA", "MM"], ["SAN FERNANDO", "MM"], ["RIVAS", "IU-MM"], ["PARLA", "MM"], ["GETAFE", "MMCCG"], ["CIEMPOZUELOS", "MM"]];
  pages.push(page("06 · Extrapolación generales a municipales", "Si las generales fueran municipales", `<div class="grid2">${EXT.map(([s, fa]) => { const m = byCode[LIST[s]]; const e = Object.entries(m.mun).sort((a, b) => b[1] - a[1]);
    return `<div class="ext"><h3>${esc(m.name)} · ${m.conc} concejales</h3><table class="dense"><thead><tr><th class="l">Candidatura</th><th>% válido</th><th>Concejales</th></tr></thead><tbody>${e.map(([k, v]) => `<tr><td class="l"><i class="dot" style="background:${col(k)}"></i>${k === "SUMAR" ? `FA <span class="mut">(sería ${esc(fa)})</span>` : esc(LABEL[k] || k)}</td><td>${pct(share(m.c, k))}</td><td class="b">${v}</td></tr>`).join("")}</tbody></table></div>`; }).join("")}</div>
    <p class="note">D'Hondt con barrera del 5 % del voto válido; tamaño de la corporación según el padrón ${D.padron} (art. 179 LOREG). Rivas-Vaciamadrid supera ya los 100.000 habitantes y pasaría de 25 a 27 concejales. Ejercicio ilustrativo: en unas municipales concurren otras candidaturas.</p>`));
  const dist = Object.entries(D.districts).map(([k, v]) => ({ d: k.split("-")[1], name: v.cur.name, c: v.cur, p: v.prev }));
  const cap = byCode[D.prov + "079"], wd = {}; dist.forEach(x => { const w = winner(x.c); wd[w] = (wd[w] || 0) + 1; });
  const drank = (t, rows, cells, heads) => `<div><h3>${t}</h3><table class="dense rk"><thead><tr><th class="l">Distrito</th>${heads.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(x => `<tr><td class="l">${esc(x.name)}</td>${cells(x)}</tr>`).join("")}</tbody></table></div>`;
  pages.push(page("07 · Distritos de Madrid", "La capital, distrito a distrito", `<div class="sx"><div>${mapSVG(geoD, d => col(winner(dist.find(x => x.d === d).c)), { stroke: 1 })}</div><div>${list([
    `El PP vence en <b>${wd.PP}</b> de los ${dist.length} distritos; el PSOE, en ${dist.filter(x => winner(x.c) === "PSOE").map(x => esc(x.name)).join(", ")}.`,
    `El PP suma ${fmt(cap.v_PP)} votos (${pct(cap.s_PP)}) frente a ${fmt(cap.v_PSOE)} del PSOE (${pct(cap.s_PSOE)}).`,
    `Participación del ${pct(cap.part)}, ${pp(cap.dpart)} más que en 2023.`])}</div></div>
    <div class="three">${drank("PP · % de voto", sortBy(dist, x => share(x.c, "PP")), x => `<td class="b">${pct(share(x.c, "PP"))}</td>`, ["%"])}
    ${drank("PP · votos", sortBy(dist, x => votes(x.c, "PP")), x => `<td class="b">${fmt(votes(x.c, "PP"))}</td>`, ["Votos"])}
    ${drank("PP · evolución", sortBy(dist, x => share(x.c, "PP") - share(x.p, "PP")), x => `<td>${pct(share(x.c, "PP"))}</td><td>${pct(share(x.p, "PP"))}</td><td class="${cls(share(x.c, "PP") - share(x.p, "PP"))} b">${pp(share(x.c, "PP") - share(x.p, "PP")).replace(NB + "pp", "")}</td>`, ["2026", "2023", "Dif."])}</div>`));
  pages.push(page("08 · Participación", "Cuánta gente ha votado", `<div class="two">
    ${rank("Participación 2026", sortBy(S, m => m.part), m => `<td class="b">${pct(m.part)}</td>`, ["%"])}
    ${rank("Incremento respecto a 2023", sortBy(S, m => m.dpart), m => `<td class="pos b">${pp(m.dpart)}</td>`, ["pp"])}</div>
    <p class="note">Participación sobre el censo de residentes en España. Totales de la comunidad: suma de municipios en los dos años (el recuento de 2026 aún no incluye el voto CERA).</p>`));
  return pages;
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

(async () => {
  const pages = MODE === "adaptado" ? adaptado() : resumen();
  let n = 1;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(REGION)} · 29N 2026</title><style>${css}</style></head><body>${pages.join("")}</body></html>`.replace(/@@PN@@/g, () => String(++n));
  const { chromium } = require("playwright");
  const browser = await chromium.launch(), pg = await browser.newPage();
  await pg.setContent(html, { waitUntil: "load" });
  await pg.pdf({ path: OUT, format: "A4", printBackground: true, preferCSSPageSize: true });
  if (opt("png", false)) {
    await pg.setViewportSize({ width: 794, height: 1123 });
    const k = await pg.locator(".page").count();
    for (let i = 0; i < k; i++) await pg.locator(".page").nth(i).screenshot({ path: OUT.replace(/\.pdf$/, "") + "-p" + (i + 1) + ".png" });
    const over = await pg.evaluate(() => [...document.querySelectorAll(".page")].map((p, i) => { const f = p.querySelector(":scope > footer"); if (!f) return null; const top = f.getBoundingClientRect().top; let max = 0; [...p.children].forEach(e => { if (e.tagName !== "FOOTER") max = Math.max(max, e.getBoundingClientRect().bottom); }); return max > top - 2 ? (i + 1) + ":" + Math.round(max - top) : null; }).filter(Boolean));
    if (over.length) console.log("DESBORDES (página:px):", over.join(" "));
  }
  await browser.close();
  console.log(`${OUT} · ${pages.length} páginas`);
})().catch(e => { console.error(e); process.exit(1); });
