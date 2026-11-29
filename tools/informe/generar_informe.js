#!/usr/bin/env node
/* Informe en PDF de los avances de participación (uso interno, no se sirve en la web).

   Lee los datos de una instancia en marcha de esta web y compone un PDF A4 paginado.

     node tools/informe/generar_informe.js --base http://127.0.0.1:8000 --out informe.pdf
     opciones:  --avance 1|2   fuerza el avance (por defecto, el último con datos)
                --muestra      marca el informe como muestra con datos simulados

   Requiere Playwright con Chromium.
*/
"use strict";
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
function opt(name, def) { const i = args.indexOf("--" + name); return i < 0 ? def : (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true); }
const BASE = String(opt("base", "http://127.0.0.1:8000")).replace(/\/$/, "");
const OUT = String(opt("out", "informe-participacion.pdf"));
const DEMO = !!opt("muestra", false);
const FORCE = opt("avance", null);
const API = BASE + "/elecciones/generales-2026/api";
const ROOT = path.resolve(__dirname, "..", "..");
const CITY = { "08": "08019", "28": "28079", "29": "29067", "41": "41091", "46": "46250", "48": "48020", "50": "50297" };
const LABELS = ["14:00", "18:00"];

// ── utilidades ──
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => n == null ? "—" : Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const pct = (v, d = 2) => v == null ? "—" : (v / 100).toFixed(d).replace(".", ",") + "\u00a0%";
const pp = (v, d = 2) => v == null ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v / 100).toFixed(d).replace(".", ",") + "\u00a0pp";
const cls = v => v == null ? "" : v > 0 ? "pos" : v < 0 ? "neg" : "";
const title = s => String(s || "").toLowerCase().replace(/(^|[\s\-\/(])([a-záéíóúñü])/g, (m, a, b) => a + b.toUpperCase());
async function getJSON(url) { const r = await fetch(url); if (!r.ok) throw new Error(url + " → HTTP " + r.status); return r.json(); }

function weighted(rows, fx) {   // correlación de Pearson y pendiente, ponderadas por censo
  let sw = 0, mx = 0, my = 0;
  rows.forEach(r => { r._x = fx(r); sw += r.census; mx += r.census * r._x; my += r.census * r.diff; });
  mx /= sw; my /= sw;
  let sxx = 0, syy = 0, sxy = 0;
  rows.forEach(r => { const dx = r._x - mx, dy = r.diff - my; sxx += r.census * dx * dx; syy += r.census * dy * dy; sxy += r.census * dx * dy; });
  return sxx > 0 && syy > 0 ? { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, mx, my } : null;
}
/** Diferencial relativo: avance − (participación final 2023 × movilización media del conjunto). */
function relative(units) {
  const ok = units.filter(u => u.a > 0 && u.p23 > 0 && u.census > 0);
  let sv = 0, sp = 0;
  ok.forEach(u => { sv += u.census * u.a; sp += u.census * u.p23; });
  const ratio = sp ? sv / sp : 0;
  ok.forEach(u => { u.expected = u.p23 * ratio; u.diff = u.a - u.expected; });
  return { rows: ok, ratio };
}

// ── piezas gráficas (SVG) ──
const C = { navy: "#0E2A47", ink: "#1C2B3A", teal: "#0FA3B1", coral: "#E4572E", green: "#2E9E6B", gold: "#E0A526", grey: "#8A97A6", line: "#DDE3EA", soft: "#F4F6F9" };
const DIV = ["#C8452B", "#F0A58F", "#D9DEE5", "#8FD3C8", "#14897A"];
const divColor = d => DIV[d < -300 ? 0 : d < -100 ? 1 : d <= 100 ? 2 : d <= 300 ? 3 : 4];
function seqColor(v, lo, hi) { const t = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0.5; const a = [225, 240, 244], b = [14, 42, 71]; return "rgb(" + a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(",") + ")"; }

function mapSVG(geo, fill, w) {
  const k = 30, lon0 = -14.6, lat0 = 44.1, cos = Math.cos(40 * Math.PI / 180);
  const pt = (c, s) => (((c[0] + (s ? 4.3 : 0)) - lon0) * cos * k).toFixed(1) + "," + ((lat0 - (c[1] + (s ? 6.9 : 0))) * k).toFixed(1);
  const W = Math.round((4.6 - lon0) * cos * k), H = Math.round((lat0 - 34.2) * k);
  let out = "";
  geo.features.forEach(f => {
    const code = f.properties.code, s = code === "35" || code === "38";
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    const d = polys.map(p => p.map(r => "M" + r.map(c => pt(c, s)).join("L") + "Z").join("")).join("");
    out += `<path d="${d}" fill="${fill(code)}" fill-rule="evenodd" stroke="#fff" stroke-width="0.5"/>`;
  });
  const a = pt([-18.4, 29.6], true).split(","), b = pt([-13.2, 27.5], true).split(",");
  out += `<rect x="${a[0]}" y="${a[1]}" width="${b[0] - a[0]}" height="${b[1] - a[1]}" rx="4" fill="none" stroke="${C.grey}" stroke-dasharray="3 3" stroke-width="0.6"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="${w}" xmlns="http://www.w3.org/2000/svg">${out}</svg>`;
}

function historyChart(series, now) {
  const W = 520, H = 230, L = 46, R = 18, T = 16, B = 34, xs = [L + 30, L + (W - L - R) / 2, W - R - 30];
  const all = [].concat(...series.map(s => s.v), now).filter(v => v != null);
  const lo = Math.floor(Math.min(...all) / 500) * 500 - 300, hi = Math.ceil(Math.max(...all) / 500) * 500 + 300;
  const y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  let g = "";
  for (let v = Math.ceil(lo / 1000) * 1000; v <= hi; v += 1000) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.line}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" class="ax">${v / 100} %</text>`;
  ["14:00", "18:00", "Final"].forEach((t, i) => { g += `<text x="${xs[i]}" y="${H - 10}" text-anchor="middle" class="ax b">${t}</text>`; });
  series.forEach(s => {
    const pts = s.v.map((v, i) => v == null ? null : [xs[i], y(v)]).filter(Boolean);
    g += `<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="${s.color}" stroke-width="1.6" stroke-dasharray="${s.dash || ""}"/>`;
    pts.forEach(p => { g += `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#fff" stroke="${s.color}" stroke-width="1.6"/>`; });
  });
  const np = now.map((v, i) => v == null ? null : [xs[i], y(v)]).filter(Boolean);
  if (np.length > 1) g += `<polyline points="${np.map(p => p.join(",")).join(" ")}" fill="none" stroke="${C.coral}" stroke-width="2.6"/>`;
  np.forEach(p => { g += `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="${C.coral}" stroke="#fff" stroke-width="2"/>`; });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg">${g}</svg>`;
}

function scatter(rows, fx, color, xlabel) {
  const W = 330, H = 230, L = 40, R = 12, T = 12, B = 34;
  const xsv = rows.map(fx), ys = rows.map(r => r.diff);
  const x0 = Math.min(...xsv), x1 = Math.max(...xsv), ym = Math.max(100, ...ys.map(Math.abs)) * 1.1;
  const X = v => L + (W - L - R) * (v - x0) / ((x1 - x0) || 1), Y = v => T + (H - T - B) * (1 - (v + ym) / (2 * ym));
  const maxC = Math.max(...rows.map(r => r.census));
  let g = `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="${C.grey}" stroke-width="0.8"/>`;
  [-ym, 0, ym].forEach(v => { g += `<text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${(v / 100).toFixed(1).replace(".", ",")}</text>`; });
  [x0, x1].forEach(v => { g += `<text x="${X(v)}" y="${H - 18}" text-anchor="middle" class="ax">${(v / 100).toFixed(0)} %</text>`; });
  g += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" class="ax b">${esc(xlabel)}</text>`;
  rows.forEach(r => { g += `<circle cx="${X(fx(r)).toFixed(1)}" cy="${Y(r.diff).toFixed(1)}" r="${(2 + 7 * Math.sqrt(r.census / maxC)).toFixed(1)}" fill="${color}" fill-opacity="0.55" stroke="${color}" stroke-width="0.7"/>`; });
  const st = weighted(rows, fx);
  if (st) g += `<line x1="${X(x0)}" y1="${Y(st.my + st.slope * (x0 - st.mx))}" x2="${X(x1)}" y2="${Y(st.my + st.slope * (x1 - st.mx))}" stroke="${C.ink}" stroke-width="1.2" stroke-dasharray="5 4"/>`;
  return { svg: `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg">${g}</svg>`, r: st ? st.r : null };
}

/** Barra divergente centrada en cero; scale = valor (centésimas) que llena media barra. */
function bar(d, scale) {
  if (d == null) return "";
  const w = Math.min(50, Math.abs(d) / scale * 50);
  return `<div class="bar"><i style="${d >= 0 ? "left:50%" : "right:50%"};width:${w.toFixed(1)}%;background:${d >= 0 ? C.green : C.coral}"></i></div>`;
}

(async () => {
  const [live, prevRes, hist] = await Promise.all([getJSON(API + "/data"), getJSON(API + "/prev"), getJSON(API + "/history").catch(() => ({ data: [] }))]);
  const D = live.data, P = prevRes.data, H = prevRes.participation_history || { elections: [], national: {}, communities: {} };
  const geo = JSON.parse(fs.readFileSync(path.join(ROOT, "elecciones/static/elecciones/data/provinces.geojson"), "utf8"));
  const nat = D.national, av = nat.avances || [];
  let k = FORCE ? Number(FORCE) - 1 : (av[1] > 0 ? 1 : av[0] > 0 ? 0 : -1);
  const has = k >= 0 && av[k] > 0;
  const label = has ? "Avance de las " + LABELS[k] : "Antes del primer avance";
  const A = has ? av[k] : null;
  const now = new Date();
  const stamp = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", dateStyle: "long", timeStyle: "short" }).format(now);
  const cons = nat.constitucion || {};
  const cov = has && cons.avances && cons.avances[k] ? cons.avances[k] : null;

  // comunidades
  const comms = Object.values(D.communities).map(c => {
    const h = H.communities[c.code] || {}, a = has && c.avances ? c.avances[k] : null;
    const y23 = h["2023"] ? h["2023"][k] : null, y19 = h["2019"] ? h["2019"][k] : null;
    return { name: c.name, a: a > 0 ? a : null, y23, y19, d23: a > 0 && y23 ? a - y23 : null, d19: a > 0 && y19 ? a - y19 : null };
  });
  // provincias
  const provUnits = Object.values(D.provinces).map(p => {
    const pv = P.provinces[p.code] || {}, c = p.constitucion || {};
    return { code: p.code, name: p.name, census: p.census, a: has && p.avances ? p.avances[k] : 0,
      p23: pv.cer ? pv.cer.participation_pct : pv.participation_pct, parties: pv.parties || [],
      cover: has && c.avances && c.avances[k] && c.mesas ? c.avances[k].mesas / c.mesas * 10000 : null };
  });
  const rel = relative(provUnits), provs = rel.rows.slice().sort((a, b) => b.diff - a.diff);
  const byCode = {}; provs.forEach(p => { byCode[p.code] = p; });

  // correlaciones con el voto de 2023
  const agg = {};
  provs.forEach(p => p.parties.forEach(x => { const a = agg[x.key] || (agg[x.key] = { key: x.key, siglas: x.siglas, color: x.color, votes: 0 }); a.votes += x.votes; }));
  const tot = Object.values(agg).reduce((t, x) => t + x.votes, 0);
  const share = key => r => { const x = r.parties.find(q => q.key === key); return x ? x.pct : 0; };
  const corr = Object.values(agg).filter(x => x.votes >= tot * 0.01).sort((a, b) => b.votes - a.votes).slice(0, 10)
    .map(x => Object.assign(x, { st: provs.length > 3 ? weighted(provs, share(x.key)) : null }));

  // grandes ciudades y distritos
  const cities = [], districts = [];
  if (has) {
    for (const prov of Object.keys(CITY)) {
      let m; try { m = await getJSON(API + "/municipalities/" + prov); } catch (e) { continue; }
      if (!m.current) continue;
      const cur = m.current.municipalities.find(x => x.code === CITY[prov]), prv = (m.prev ? m.prev.municipalities : []).find(x => x.code === CITY[prov]);
      if (!cur || !cur.avances || !(cur.avances[k] > 0)) continue;
      const city = { name: title(cur.name), census: cur.census, a: cur.avances[k], p23: prv ? prv.participation_pct : null };
      city.expected = city.p23 ? city.p23 * rel.ratio : null; city.diff = city.expected ? city.a - city.expected : null;
      cities.push(city);
      const pd = {}; ((m.prev || {}).districts || []).forEach(d => { pd[d.code + "-" + d.district] = d; });
      const du = m.current.districts.filter(d => d.code === CITY[prov]).map(d => ({ name: d.name, city: city.name, census: d.census,
        a: d.avances ? d.avances[k] : 0, p23: (pd[d.code + "-" + d.district] || {}).participation_pct }));
      relative(du).rows.forEach(d => districts.push(d));   // diferencial dentro de su propia ciudad
    }
  }
  cities.sort((a, b) => (b.diff || 0) - (a.diff || 0));
  districts.sort((a, b) => b.diff - a.diff);

  // serie histórica nacional
  const colors = { "2015": C.grey, "2019": C.gold, "2023": C.teal };
  const series = H.elections.filter(e => H.national[e.id]).map(e => ({ id: e.id, label: e.label, v: H.national[e.id], color: colors[e.id] || C.grey, dash: e.id === "2015" ? "4 3" : "" }));
  const nowSeries = [av[0] > 0 ? av[0] : null, av[1] > 0 ? av[1] : null, nat.censo_escrutado > 0 && nat.scrutiny_pct >= 9900 ? nat.participation_pct : null];
  const dNat = id => has && H.national[id] ? A - H.national[id][k] : null;

  // ── páginas ──
  let pageNo = 0;
  const page = (kicker, heading, body, lead) => `<section class="page"><header><span>Avances de participación · Elecciones Generales 29N 2026</span><span>${esc(label)}</span></header>
    <div class="kicker">${esc(kicker)}</div><h2>${esc(heading)}</h2>${lead ? `<p class="lead">${lead}</p>` : ""}${body}
    <footer><span>resultadoselectoralesendirecto.es · Datos provisionales · Fuente: Ministerio del Interior</span><span>${++pageNo + 1}</span></footer>${DEMO ? '<div class="demo">MUESTRA · DATOS SIMULADOS</div>' : ""}</section>`;
  const pending = `<div class="pending">Esta página se completa con el primer avance de participación (${LABELS[0]}).</div>`;

  const cover = `<section class="page cover">${DEMO ? '<div class="demo">MUESTRA · DATOS SIMULADOS</div>' : ""}
    <div class="c-top"><span>ELECCIONES GENERALES · 29 DE NOVIEMBRE DE 2026</span><span>CONGRESO DE LOS DIPUTADOS</span></div>
    <div class="c-mid"><div class="c-kicker">Informe de participación</div><h1>${esc(label)}</h1>
      <div class="c-big">${has ? pct(A) : "—"}</div>
      <div class="c-sub">${has ? "de participación en el conjunto de España" : "Todavía no se ha publicado ningún avance de participación"}</div>
      <div class="c-tiles">${H.elections.slice().reverse().filter(e => H.national[e.id]).map(e => `<div><small>Respecto a ${esc(e.label)}</small><b class="${cls(dNat(e.id))}">${has ? pp(dNat(e.id)) : "—"}</b><span>${pct(H.national[e.id][Math.max(k, 0)])} a la misma hora</span></div>`).join("")}</div></div>
    <div class="c-bot"><div><small>Generado</small>${esc(stamp)} (hora peninsular)</div><div><small>Envío oficial</small>#${D.envio}</div>
      <div><small>Mesas que han comunicado</small>${cov && cons.mesas ? pct(cov.mesas / cons.mesas * 10000, 1) : "—"}</div></div></section>`;

  // 1 · Lo esencial
  const top = comms.filter(c => c.a).sort((a, b) => b.a - a.a), mov = comms.filter(c => c.d23 != null).sort((a, b) => b.d23 - a.d23);
  const bullets = [];
  if (has) {
    if (dNat("2023") != null) bullets.push(`La participación a las ${LABELS[k]} es del <b>${pct(A)}</b>, <b>${pp(dNat("2023"))}</b> respecto a 2023 a la misma hora (${pct(H.national["2023"][k])}).`);
    if (dNat("2019") != null) bullets.push(`Frente a noviembre de 2019 la diferencia es de <b>${pp(dNat("2019"))}</b>${dNat("2015") != null ? ` y frente a diciembre de 2015, de <b>${pp(dNat("2015"))}</b>` : ""}.`);
    if (top.length) bullets.push(`La comunidad con más participación es <b>${esc(top[0].name)}</b> (${pct(top[0].a)}) y la que menos, <b>${esc(top[top.length - 1].name)}</b> (${pct(top[top.length - 1].a)}).`);
    if (mov.length) bullets.push(`Respecto a 2023, donde más sube es <b>${esc(mov[0].name)}</b> (${pp(mov[0].d23)}) y donde más baja, <b>${esc(mov[mov.length - 1].name)}</b> (${pp(mov[mov.length - 1].d23)}).`);
    if (cov && cons.mesas) bullets.push(`El dato recoge el <b>${pct(cov.mesas / cons.mesas * 10000, 1)}</b> de las mesas, que suman el ${pct(cov.census / cons.census * 10000, 1)} del censo.`);
  } else bullets.push("Aún no hay avances de 2026. Este informe muestra la referencia de convocatorias anteriores y se completará a las 14:00 y a las 18:00.");
  const histRows = series.map(s => `<tr><td class="l"><i class="dot" style="background:${s.color}"></i>${esc(s.label)}</td><td>${pct(s.v[0])}</td><td>${pct(s.v[1])}</td><td>${pct(s.v[2])}</td></tr>`).join("") +
    `<tr class="hl"><td class="l"><i class="dot" style="background:${C.coral}"></i>29N 2026</td><td>${pct(nowSeries[0])}</td><td>${pct(nowSeries[1])}</td><td>${pct(nowSeries[2])}</td></tr>`;
  const p1 = page("01 · Lo esencial", "La participación, en una página",
    `<div class="tiles"><div><small>${esc(label)}</small><b>${has ? pct(A) : "—"}</b></div>` +
    ["2023", "2019", "2015"].filter(id => H.national[id]).map(id => `<div><small>Respecto a ${id}</small><b class="${cls(dNat(id))}">${has ? pp(dNat(id)) : "—"}</b></div>`).join("") + `</div>
    <div class="two"><div><h3>Evolución durante la jornada</h3>${historyChart(series, nowSeries)}</div>
    <div><h3>Serie histórica · España</h3><table><thead><tr><th class="l">Elecciones</th><th>14:00</th><th>18:00</th><th>Final</th></tr></thead><tbody>${histRows}</tbody></table>
    <p class="note">Sobre el censo de residentes en España (CER). Los avances no incluyen el voto por correo.</p></div></div>
    <h3>Claves</h3><ul class="keys">${bullets.map(b => `<li>${b}</li>`).join("")}</ul>`);

  // 2 · Comunidades
  const cs = comms.slice().sort((a, b) => (b.d23 == null ? -1e9 : b.d23) - (a.d23 == null ? -1e9 : a.d23));
  const cmax = Math.max(200, ...cs.map(c => Math.abs(c.d23 || 0)));
  const p2 = page("02 · Comunidades autónomas", "Dónde sube y dónde baja respecto a 2023", has ? `
    <table class="wide"><thead><tr><th class="l">Comunidad</th><th>2026</th><th>2023</th><th>Diferencia</th><th class="barcol"></th><th>2019</th><th>Dif. 2019</th></tr></thead><tbody>
    ${cs.map(c => `<tr><td class="l">${esc(c.name)}</td><td class="b">${pct(c.a)}</td><td>${pct(c.y23)}</td><td class="${cls(c.d23)} b">${pp(c.d23)}</td><td class="barcol">${bar(c.d23, cmax)}</td><td>${pct(c.y19)}</td><td class="${cls(c.d19)}">${pp(c.d19)}</td></tr>`).join("")}
    <tr class="hl"><td class="l">España</td><td class="b">${pct(A)}</td><td>${pct(H.national["2023"] ? H.national["2023"][k] : null)}</td><td class="${cls(dNat("2023"))} b">${pp(dNat("2023"))}</td><td class="barcol">${bar(dNat("2023"), cmax)}</td><td>${pct(H.national["2019"] ? H.national["2019"][k] : null)}</td><td class="${cls(dNat("2019"))}">${pp(dNat("2019"))}</td></tr>
    </tbody></table>` : pending, `Participación a las ${LABELS[Math.max(k, 0)]} comparada con la de 2023 y noviembre de 2019 a la misma hora, ordenada de mayor a menor variación.`);

  // 3 · Mapas
  const lo = Math.min(...provs.map(p => p.a)), hi = Math.max(...provs.map(p => p.a));
  const p3 = page("03 · Mapa provincial", "El nivel de participación y la movilización relativa", has && provs.length ? `
    <div class="two maps"><div><h3>Participación a las ${LABELS[k]}</h3>${mapSVG(geo, c => byCode[c] ? seqColor(byCode[c].a, lo, hi) : "#eee", "100%")}
      <div class="legend"><span>${pct(lo, 1)}</span><i class="grad"></i><span>${pct(hi, 1)}</span></div></div>
    <div><h3>Diferencial frente a lo esperado</h3>${mapSVG(geo, c => byCode[c] ? divColor(byCode[c].diff) : "#eee", "100%")}
      <div class="legend">${["< −3", "−3 a −1", "±1", "+1 a +3", "> +3"].map((t, i) => `<span class="sw"><i style="background:${DIV[i]}"></i>${t}</span>`).join("")} <span>pp</span></div></div></div>
    <div class="two"><div><h3>Se movilizan más de lo esperado</h3><table><tbody>${provs.slice(0, 8).map(p => `<tr><td class="l">${esc(p.name)}</td><td>${pct(p.a)}</td><td class="pos b">${pp(p.diff)}</td></tr>`).join("")}</tbody></table></div>
    <div><h3>Se movilizan menos de lo esperado</h3><table><tbody>${provs.slice(-8).reverse().map(p => `<tr><td class="l">${esc(p.name)}</td><td>${pct(p.a)}</td><td class="neg b">${pp(p.diff)}</td></tr>`).join("")}</tbody></table></div></div>
    <p class="note">No hay avances de 2023 por provincia. El «diferencial» compara el avance de cada provincia con el que le correspondería si se movilizara como el conjunto, según su participación final de 2023 (residentes). Mide diferencias entre provincias, no si la participación global sube o baja.</p>` : pending);

  // 4 · Provincias
  const half = Math.ceil(provs.length / 2), pmax = Math.max(200, ...provs.map(p => Math.abs(p.diff)));
  const ptable = rows => `<table class="dense"><thead><tr><th class="l">Provincia</th><th>Avance</th><th>Final 2023</th><th>Dif.</th><th class="barcol"></th><th>Mesas</th></tr></thead><tbody>${rows.map(p =>
    `<tr><td class="l">${esc(p.name)}</td><td class="b">${pct(p.a)}</td><td>${pct(p.p23)}</td><td class="${cls(p.diff)} b">${pp(p.diff)}</td><td class="barcol">${bar(p.diff, pmax)}</td><td>${p.cover == null ? "—" : pct(p.cover, 0)}</td></tr>`).join("")}</tbody></table>`;
  const p4 = page("04 · Provincias", "Las 52 circunscripciones, de más a menos movilizadas", has && provs.length ?
    `<div class="two tight">${ptable(provs.slice(0, half))}${ptable(provs.slice(half))}</div>
    <p class="note">Avance: participación a las ${LABELS[k]}. Final 2023: participación definitiva de residentes. Dif.: diferencial frente a lo esperado. Mesas: porcentaje de mesas que han comunicado el avance.</p>` : pending);

  // 5 · Voto 2023
  const sel = corr.filter(c => c.st).slice(0, 2);
  const sc = sel.map(c => Object.assign(scatter(provs, share(c.key), c.color, "% de voto a " + c.siglas + " en 2023"), { c }));
  const p5 = page("05 · Movilización y voto de 2023", "¿Dónde se vota más, quién ganó allí en 2023?", has && provs.length > 3 ? `
    <div class="two">${sc.map(s => `<div><h3>${esc(s.c.siglas)} · correlación ${s.r == null ? "—" : (s.r > 0 ? "+" : "−") + Math.abs(s.r).toFixed(2).replace(".", ",")}</h3>${s.svg}</div>`).join("")}</div>
    <h3>Correlación del diferencial con el voto de 2023, por candidatura</h3>
    <table class="wide"><thead><tr><th class="l">Candidatura (2023)</th><th>Correlación</th><th class="barcol"></th><th>pp de diferencial por cada +10 puntos de voto</th></tr></thead><tbody>
    ${corr.filter(c => c.st).sort((a, b) => b.st.r - a.st.r).map(c => `<tr><td class="l"><i class="dot" style="background:${c.color}"></i>${esc(c.siglas)}</td><td class="${cls(c.st.r)} b">${(c.st.r > 0 ? "+" : "−") + Math.abs(c.st.r).toFixed(2).replace(".", ",")}</td><td class="barcol">${bar(c.st.r * 100, 100)}</td><td>${(c.st.slope * 10 > 0 ? "+" : "−") + Math.abs(c.st.slope * 10).toFixed(2).replace(".", ",")}</td></tr>`).join("")}
    </tbody></table>
    <p class="note">Cada punto es una provincia (tamaño según censo). Correlación ponderada por censo entre el diferencial de participación y el porcentaje de voto de 2023. Es una asociación entre territorios: no indica a quién vota cada persona ni predice el resultado.</p>` : pending,
    "Relación entre el diferencial de participación de cada provincia y el voto que obtuvo allí cada candidatura en 2023.");

  // 6 · Ciudades
  const p6 = page("06 · Grandes ciudades", "Las siete capitales con dato por distrito", has && cities.length ? `
    <table class="wide"><thead><tr><th class="l">Ciudad</th><th>Censo</th><th>Avance</th><th>Final 2023</th><th>Esperado</th><th>Diferencial</th></tr></thead><tbody>
    ${cities.map(c => `<tr><td class="l">${esc(c.name)}</td><td>${fmt(c.census)}</td><td class="b">${pct(c.a)}</td><td>${pct(c.p23)}</td><td>${pct(c.expected)}</td><td class="${cls(c.diff)} b">${pp(c.diff)}</td></tr>`).join("")}</tbody></table>
    <div class="two"><div><h3>Distritos que más se movilizan</h3><table class="dense"><tbody>${districts.slice(0, 10).map(d => `<tr><td class="l">${esc(d.name)} <span class="mut">${esc(d.city)}</span></td><td>${pct(d.a)}</td><td class="pos b">${pp(d.diff)}</td></tr>`).join("")}</tbody></table></div>
    <div><h3>Distritos que menos se movilizan</h3><table class="dense"><tbody>${districts.slice(-10).reverse().map(d => `<tr><td class="l">${esc(d.name)} <span class="mut">${esc(d.city)}</span></td><td>${pct(d.a)}</td><td class="neg b">${pp(d.diff)}</td></tr>`).join("")}</tbody></table></div></div>
    <p class="note">En las ciudades el diferencial se calcula frente al conjunto de España; en los distritos, frente a su propia ciudad, para ver qué barrios tiran de la participación.</p>` : pending);

  // 7 · Metodología
  const p7 = page("07 · Metodología y fuentes", "Cómo leer este informe", `
    <div class="method"><h3>De dónde salen los datos</h3>
    <p>Los avances de 2026, la constitución de mesas y los resultados de 2023 proceden de la API de descargas para medios del Ministerio del Interior${hist.data && hist.data.length ? ` (envío #${D.envio}, ${hist.data.length} envíos registrados en la jornada)` : ""}. Son datos provisionales.</p>
    <p>Los avances de 2015, noviembre de 2019 y 2023 a las 14:00 y a las 18:00 no están en esa API: se han tomado de las tablas de Wikipedia, que citan al Ministerio del Interior. Es una fuente secundaria y conviene contrastarla. De 2015 solo hay dato nacional.</p>
    <h3>Qué censo se usa</h3>
    <p>Toda la participación se mide sobre el censo de residentes en España (CER), que es el de las mesas. Los totales de 2023 que publica la API incluyen el voto de residentes en el extranjero; para comparar lo mismo, la participación final de 2023 por provincia se ha recalculado sumando sus municipios (70,41 % en el conjunto de España).</p>
    <h3>El diferencial</h3>
    <p>Para comunidades y total nacional, la diferencia es directa: avance de 2026 menos avance de 2023 a la misma hora. Para provincias, ciudades y distritos no existe el avance de 2023, así que se estima: se compara el avance con el que correspondería si el territorio se movilizara igual que el conjunto, dada su participación final de 2023. Un valor positivo significa que se está votando más de lo esperado.</p>
    <h3>La correlación</h3>
    <p>Es una correlación de Pearson entre provincias, ponderada por censo. Describe en qué tipo de territorio hay más o menos movilización; no permite inferir el comportamiento de los votantes ni anticipar escaños.</p>
    <h3>Limitaciones</h3>
    <p>Los avances no incluyen el voto por correo. Un avance con pocas mesas comunicadas puede cambiar. Los porcentajes de la API se interpretan con dos decimales.</p></div>`);

  const css = `@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Inter,"Helvetica Neue",Arial,sans-serif;color:${C.ink};font-size:9.6pt;line-height:1.45;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .page{width:210mm;height:297mm;padding:16mm 16mm 15mm;position:relative;page-break-after:always;overflow:hidden;background:#fff}
  header{display:flex;justify-content:space-between;font-size:7.4pt;letter-spacing:.08em;text-transform:uppercase;color:${C.grey};border-bottom:1px solid ${C.line};padding-bottom:6px;margin-bottom:11mm}
  footer{position:absolute;left:16mm;right:16mm;bottom:9mm;display:flex;justify-content:space-between;font-size:7.4pt;color:${C.grey};border-top:1px solid ${C.line};padding-top:5px}
  .kicker{font-size:8pt;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:${C.teal}}
  h2{font-family:Caladea,Georgia,serif;font-size:23pt;line-height:1.12;color:${C.navy};margin:3px 0 8px;font-weight:700}
  h3{font-size:9pt;font-weight:700;color:${C.navy};margin:14px 0 6px;text-transform:uppercase;letter-spacing:.05em}
  .lead{font-size:10.6pt;color:#4A5868;margin-bottom:10px;max-width:160mm}
  table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
  th{font-size:7.2pt;text-transform:uppercase;letter-spacing:.05em;color:${C.grey};font-weight:600;text-align:right;padding:5px 6px;border-bottom:1.5px solid ${C.navy}}
  td{text-align:right;padding:5.2px 6px;border-bottom:1px solid ${C.line};white-space:nowrap}
  td.l{white-space:normal}
  .l{text-align:left}.b{font-weight:700}.pos{color:${C.green}}.neg{color:${C.coral}}.mut{color:${C.grey};font-size:8pt}
  tr.hl td{background:${C.soft};font-weight:700;border-bottom:1.5px solid ${C.navy}}
  .dense td{padding:3.4px 5px;font-size:8.4pt}.dense th{padding:4px 5px}
  .barcol{width:26%;padding-left:8px;padding-right:8px}.dense .barcol{width:22%}
  .bar{position:relative;height:8px;background:linear-gradient(90deg,transparent calc(50% - .5px),${C.grey} calc(50% - .5px),${C.grey} calc(50% + .5px),transparent calc(50% + .5px))}
  .bar i{position:absolute;top:0;height:8px;border-radius:1.5px}
  .dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;vertical-align:middle}
  .two{display:grid;grid-template-columns:1fr 1fr;gap:9mm;align-items:start}.two.tight{gap:6mm}
  .tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:4mm;margin:6px 0 4px}
  .tiles div{border:1px solid ${C.line};border-top:3px solid ${C.navy};padding:9px 10px;border-radius:3px}
  .tiles small,.c-tiles small,.c-bot small{display:block;font-size:7.2pt;text-transform:uppercase;letter-spacing:.07em;color:${C.grey};margin-bottom:3px}
  .tiles b{font-size:19pt;font-family:Caladea,Georgia,serif;color:${C.navy}}.tiles b.pos{color:${C.green}}.tiles b.neg{color:${C.coral}}
  .keys{list-style:none}.keys li{padding:6px 0 6px 16px;border-bottom:1px solid ${C.line};position:relative}.keys li:before{content:"";position:absolute;left:0;top:12px;width:7px;height:7px;background:${C.teal};border-radius:1px}
  .note{font-size:7.8pt;color:#6B7887;margin-top:8px}.ax{font-size:8px;fill:${C.grey};font-family:Inter,Arial}.ax.b{font-weight:700;fill:${C.ink}}
  .legend{display:flex;gap:8px;align-items:center;justify-content:center;font-size:7.6pt;color:#4A5868;margin-top:2px}
  .legend .grad{width:90px;height:8px;border-radius:2px;background:linear-gradient(90deg,rgb(225,240,244),rgb(14,42,71))}
  .legend .sw i{display:inline-block;width:10px;height:8px;margin-right:3px;border-radius:1px}
  .maps svg{display:block;margin:0 auto}
  .pending{margin-top:30mm;padding:14mm;text-align:center;border:1.5px dashed ${C.line};border-radius:4px;color:${C.grey};font-size:11pt}
  .method p{margin-bottom:7px;max-width:165mm}.method h3{margin-top:15px}
  .demo{position:absolute;top:44%;left:-10%;width:120%;text-align:center;transform:rotate(-24deg);font-size:34pt;font-weight:800;letter-spacing:.08em;color:rgba(228,87,46,.13);pointer-events:none;z-index:5}
  .cover{background:${C.navy};color:#fff;padding:20mm 18mm;display:flex;flex-direction:column;justify-content:space-between}
  .cover:before{content:"";position:absolute;right:-60mm;top:-40mm;width:190mm;height:190mm;border-radius:50%;background:radial-gradient(circle,rgba(15,163,177,.55),rgba(15,163,177,0) 68%)}
  .cover:after{content:"";position:absolute;left:-50mm;bottom:-70mm;width:170mm;height:170mm;border-radius:50%;background:radial-gradient(circle,rgba(228,87,46,.32),rgba(228,87,46,0) 68%)}
  .cover>*{position:relative;z-index:2}.cover .demo{color:rgba(255,255,255,.12);position:absolute}
  .c-top{display:flex;justify-content:space-between;font-size:8pt;letter-spacing:.14em;color:rgba(255,255,255,.75)}
  .c-kicker{font-size:10pt;letter-spacing:.2em;text-transform:uppercase;color:#7FE0E8;font-weight:700}
  .cover h1{font-family:Caladea,Georgia,serif;font-size:40pt;line-height:1.05;margin:8px 0 22px;font-weight:700}
  .c-big{font-family:Caladea,Georgia,serif;font-size:92pt;line-height:1;font-weight:700;letter-spacing:-.02em}
  .c-sub{font-size:13pt;color:rgba(255,255,255,.8);margin-top:6px}
  .c-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:5mm;margin-top:16mm}
  .c-tiles div{border-top:2px solid rgba(255,255,255,.35);padding-top:9px}.c-tiles small,.c-bot small{color:rgba(255,255,255,.6)}
  .c-tiles b{display:block;font-size:20pt;font-family:Caladea,Georgia,serif}.c-tiles b.pos{color:#7FE3B4}.c-tiles b.neg{color:#FF9C80}.c-tiles span{font-size:8.4pt;color:rgba(255,255,255,.7)}
  .c-bot{display:grid;grid-template-columns:2fr 1fr 1.4fr;gap:5mm;font-size:10pt;border-top:1px solid rgba(255,255,255,.25);padding-top:10px}`;

  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Informe de participación · ${esc(label)}</title><style>${css}</style></head><body>${cover}${p1}${p2}${p3}${p4}${p5}${p6}${p7}</body></html>`;
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const pg = await browser.newPage();
  await pg.setContent(html, { waitUntil: "load" });
  await pg.pdf({ path: OUT, format: "A4", printBackground: true, preferCSSPageSize: true });
  if (opt("png", false)) {   // vista previa de cada página, para revisar el diseño
    await pg.setViewportSize({ width: 794, height: 1123 });
    const n = await pg.locator(".page").count();
    for (let i = 0; i < n; i++) await pg.locator(".page").nth(i).screenshot({ path: OUT.replace(/\.pdf$/, "") + "-p" + (i + 1) + ".png" });
  }
  await browser.close();
  console.log(`${OUT} · ${label} · envío #${D.envio} · ${pageNo + 1} páginas`);
})().catch(e => { console.error(e); process.exit(1); });
