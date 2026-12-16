/* ============================================================
   Mesas y secciones censales (Congreso 2026)
   Recuento mesa a mesa del Ministerio del Interior, sumado por
   sección censal y cruzado con los indicadores del INE (Atlas de
   Distribución de Renta de los Hogares, 2024). Datos desde nuestro
   servidor: /api/mesas/<prov>/<muni> y /api/mesas/<prov>/secciones.
   ============================================================ */

(function () {
    "use strict";

    var CFG = JSON.parse(document.getElementById("app-config").textContent);
    var $ = function (s) { return document.querySelector(s); };
    var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
    function fmt(n) { return n != null ? Number(n).toLocaleString("es-ES") : "—"; }
    function num(v, d) { return v != null && isFinite(v) ? Number(v).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—"; }
    function pctOf(a, b) { return b > 0 ? a / b * 100 : null; }

    var root = $("#sec-secciones");
    if (!root) return;

    // ── Indicadores del INE ──
    var IND = {
        renta_persona: { label: "Renta neta media por persona", short: "Renta/pers.", unit: "€", dec: 0, step: 1000, stepLabel: "1.000 €" },
        renta_hogar: { label: "Renta neta media por hogar", short: "Renta/hogar", unit: "€", dec: 0, step: 1000, stepLabel: "1.000 €" },
        renta_mediana_uc: { label: "Mediana de la renta por unidad de consumo", short: "Mediana UC", unit: "€", dec: 0, step: 1000, stepLabel: "1.000 €" },
        edad_media: { label: "Edad media", short: "Edad media", unit: "años", dec: 1, step: 1, stepLabel: "1 año" },
        pct_menores18: { label: "% menores de 18 años", short: "% <18", unit: "%", dec: 1, step: 1, stepLabel: "1 punto" },
        pct_65mas: { label: "% de 65 y más años", short: "% ≥65", unit: "%", dec: 1, step: 1, stepLabel: "1 punto" },
        pct_espanola: { label: "% población española", short: "% españoles", unit: "%", dec: 1, step: 1, stepLabel: "1 punto" },
        pct_unipersonales: { label: "% hogares unipersonales", short: "% unipers.", unit: "%", dec: 1, step: 1, stepLabel: "1 punto" },
        tam_hogar: { label: "Tamaño medio del hogar", short: "Tam. hogar", unit: "pers.", dec: 2, step: 0.1, stepLabel: "0,1 personas" },
    };
    var IND_KEYS = Object.keys(IND);
    // El INE recorta los valores más altos del atlas (top-coding): en 2024, 40.089 € por persona y 112.163 € por hogar.
    var TOPCODE = { renta_persona: 40089, renta_hogar: 112163 };
    function indFmt(v, k) { return (TOPCODE[k] && v >= TOPCODE[k] ? "≥ " : "") + num(v, IND[k].dec); }
    var TABLE_IND = ["renta_persona", "edad_media", "pct_65mas", "pct_espanola"];

    // ── Paletas ──
    var SEQ = ["#440154", "#46337e", "#365c8d", "#277f8e", "#1fa187", "#4ac16d", "#c6e43a"];   // viridis, 7 clases
    var DIV = ["#5e3c99", "#a497cf", "#5b6573", "#f9b55b", "#e66101"];                           // bajo ↔ alto
    var NODATA = "#2a3440";
    var MARGINS = [[0, 5, 0.32], [5, 10, 0.52], [10, 20, 0.72], [20, Infinity, 0.92]];          // ventaja (pts) → opacidad

    function hex(c) { c = c.replace("#", ""); if (c.length === 3) c = c.split("").map(function (x) { return x + x; }).join(""); return [0, 2, 4].map(function (i) { return parseInt(c.substr(i, 2), 16); }); }
    function mix(a, b, t) { var A = hex(a), B = hex(b); return "#" + A.map(function (v, i) { return Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0"); }).join(""); }
    function partyRamp(color) {
        var base = "#1f2a35";
        return [0.18, 0.32, 0.46, 0.6, 0.75, 0.9, 1].map(function (t) { return mix(base, color, t); })
            .map(function (c, i) { return i === 6 ? mix(color, "#ffffff", 0.3) : c; });
    }

    var st = {
        provinces: [], munis: {}, data: null, prov: null, muni: null,
        map: null, layer: null, legendCtl: null, geo: {}, selected: null, started: false,
        rows: {}, filtered: [], top: [],
        sort: { col: "census", asc: false }, mesaSort: { col: "id", asc: true },
        provSections: {}, chart: null,
    };

    // ── Carga de datos ──
    function getJSON(url) {
        return fetch(url).then(function (r) {
            return r.json().then(function (j) {
                if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
                return j;
            });
        });
    }

    function loadProvinces() {
        return getJSON(CFG.api_base + "/api/data").then(function (j) {
            var provs = (j.data && j.data.provinces) || {};
            st.provinces = Object.keys(provs).map(function (code) { return { code: code, name: provs[code].name }; })
                .sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });
        });
    }

    function loadMuniNames(prov) {
        if (st.munis[prov]) return Promise.resolve(st.munis[prov]);
        return getJSON(CFG.api_base + "/api/municipalities/" + prov).then(function (j) {
            var src = (j.current && j.current.municipalities) || (j.prev && j.prev.municipalities) || [];
            var names = {};
            src.forEach(function (m) { names[m.code] = { name: m.name, census: m.census }; });
            st.munis[prov] = names;
            return names;
        });
    }

    function loadGeo(prov) {
        if (st.geo[prov]) return Promise.resolve(st.geo[prov]);
        return fetch(CFG.geo_sections + prov + ".geojson").then(function (r) { return r.json(); })
            .then(function (g) { st.geo[prov] = g; return g; });
    }

    function loadProvSections(prov) {
        if (st.provSections[prov]) return Promise.resolve(st.provSections[prov]);
        return getJSON(CFG.api_base + "/api/mesas/" + prov + "/secciones").then(function (j) {
            st.provSections[prov] = j;
            return j;
        });
    }

    // ── Selectores de territorio ──
    function fillProvinces() {
        $("#sc-province").innerHTML = st.provinces.map(function (p) {
            return '<option value="' + p.code + '">' + esc(p.name) + "</option>";
        }).join("");
    }

    function fillMunis(prov, preferred) {
        return loadMuniNames(prov).then(function (names) {
            var list = Object.keys(names).map(function (c) { return { code: c, name: names[c].name, census: names[c].census || 0 }; });
            list.sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });
            var biggest = list.slice().sort(function (a, b) { return b.census - a.census; })[0];
            $("#sc-muni").innerHTML = list.map(function (m) {
                return '<option value="' + m.code + '">' + esc(m.name) + "</option>";
            }).join("");
            var pick = preferred && names[preferred] ? preferred : (biggest ? biggest.code : "");
            $("#sc-muni").value = pick;
            return pick;
        });
    }

    function initialProvince() {
        var t = new URL(window.location.href).searchParams.get("t") || "";
        if (/^p:\d\d$/.test(t)) return t.slice(2);
        return "28";
    }

    // ── Secciones: filas y filtros ──
    function partyOrder(parties, sections) {
        var tot = parties.map(function () { return 0; });
        sections.forEach(function (s) { var v = s.votes || s.sv; Object.keys(v).forEach(function (i) { tot[i] += v[i]; }); });
        return tot.map(function (v, i) { return { i: +i, v: v }; }).filter(function (x) { return x.v > 0; })
            .sort(function (a, b) { return b.v - a.v; });
    }

    function winnerOf(votes) {
        var best = null, second = 0, first = 0;
        Object.keys(votes).forEach(function (i) {
            var v = votes[i];
            if (best == null || v > first) { second = first; first = v; best = isNaN(+i) ? i : +i; }
            else if (v > second) second = v;
        });
        return { i: best, first: first, second: second };
    }

    function rowFor(s) {
        var valid = s.voters - s.null, w = winnerOf(s.votes);
        var r = {
            key: s.cusec, code: s.district + "-" + s.section, district: s.district,
            dname: s.dname || null, barrio: s.barrio || null,
            mesas: s.mesas, census: s.census, voters: s.voters, valid: valid, sv: s.votes,
            part: pctOf(s.voters, s.census),
            a0: s.avances && s.avances[0] != null ? s.avances[0] / 100 : null,
            a1: s.avances && s.avances[1] != null ? s.avances[1] / 100 : null,
            winner: w.i, winnerName: w.i != null ? st.data.parties[w.i].siglas : null,
            margin: w.i != null ? pctOf(w.first - w.second, valid) : null,
            ine: s.ine || {},
            typ: s.an ? s.an.typ : null, typ2: s.an ? s.an.typ2 : null, pred: s.an ? s.an.pred : null, res: s.an ? s.an.res : null,
            dec: s.an ? s.an.dec : null, decp: s.an ? s.an.decp : null,
        };
        IND_KEYS.forEach(function (k) { r[k] = s.ine ? s.ine[k] : null; });
        st.top.forEach(function (p) { r["p" + p.i] = pctOf(s.votes[p.i] || 0, valid); });
        // Comparación con julio de 2023 (solo secciones comparables: mismo código y censo parecido)
        r.g26 = {};
        Object.keys(s.votes).forEach(function (i) { var g = st.data.parties[i].group || "OTROS"; r.g26[g] = (r.g26[g] || 0) + s.votes[i]; });
        r.cmp = !!(s.prev && s.prev.stable);
        r.hasPrev = !!s.prev;
        if (r.cmp) {
            var pv = s.prev, valid23 = pv.voters - pv.null;
            r.part23 = pctOf(pv.voters, pv.census);
            r.dpart = r.part - r.part23;
            r.g23 = pv.groups;
            r.valid23 = valid23;
            var w23 = winnerOf(pv.groups);
            r.win23 = w23.i;
            var w26g = winnerOf(r.g26).i;
            r.flip = w23.i != null && w26g != null && w23.i !== w26g ? w26g : null;
            st.top.forEach(function (p) {
                var g = st.data.parties[p.i].group || "OTROS";
                r["d" + p.i] = sin2023(g) ? null : pctOf(r.g26[g] || 0, valid) - pctOf(pv.groups[g] || 0, valid23);
            });
        }
        return r;
    }

    /** Grupos sin votos en julio de 2023 en la provincia: su variación no es comparable. */
    function sin2023(g) { return !!(st.data && st.data.sin_2023 && st.data.sin_2023.indexOf(g) >= 0); }

    function showAvisos(extra) {
        var all = (st.avisos || []).concat(extra);
        $("#sc-aviso").innerHTML = all.map(esc).join("<br>");
        $("#sc-aviso").hidden = !all.length;
    }

    function filters() {
        return { dcens: $("#sc-dcens").value, dist: $("#sc-dist").value, barrio: $("#sc-barrio").value };
    }

    function matches(r, f, skip) {
        if (f.dcens && skip !== "dcens" && r.district !== f.dcens) return false;
        if (f.dist && skip !== "dist" && r.dname !== f.dist) return false;
        if (f.barrio && skip !== "barrio" && r.barrio !== f.barrio) return false;
        return true;
    }

    function options(sel, values, current, labelFn) {
        var uniq = {};
        values.forEach(function (v) { if (v) uniq[v] = (uniq[v] || 0) + 1; });
        var keys = Object.keys(uniq).sort(function (a, b) { return a.localeCompare(b, "es", { numeric: true }); });
        $(sel).innerHTML = '<option value="">Todos</option>' + keys.map(function (k) {
            return '<option value="' + esc(k) + '">' + esc(labelFn ? labelFn(k) : k) + " (" + uniq[k] + ")</option>";
        }).join("");
        $(sel).value = uniq[current] ? current : "";
        return keys.length;
    }

    function fillFilters() {
        var all = Object.keys(st.rows).map(function (k) { return st.rows[k]; });
        var f = filters();
        options("#sc-dcens", all.filter(function (r) { return matches(r, f, "dcens"); }).map(function (r) { return r.district; }), f.dcens,
            function (k) { return "Distrito censal " + k; });
        var hasNames = all.some(function (r) { return r.dname || r.barrio; });
        $("#sc-dist-wrap").hidden = !hasNames || !all.some(function (r) { return r.dname; });
        $("#sc-barrio-wrap").hidden = !hasNames;
        if (hasNames) {
            options("#sc-dist", all.filter(function (r) { return matches(r, f, "dist"); }).map(function (r) { return r.dname; }), f.dist);
            options("#sc-barrio", all.filter(function (r) { return matches(r, f, "barrio"); }).map(function (r) { return r.barrio; }), f.barrio);
        }
        var g = filters();
        $("#sc-clear").hidden = !(g.dcens || g.dist || g.barrio);
        st.filtered = all.filter(function (r) { return matches(r, g); });
    }

    // ── Tablas ──
    function drawTable(sel, cols, rows, sort, rowAttrs) {
        var thead = $(sel + " thead"), tbody = $(sel + " tbody");
        function paint() {
            rows.sort(function (a, b) {
                var va = a[sort.col], vb = b[sort.col];
                if (va == null) return 1;
                if (vb == null) return -1;
                var r = typeof va === "string" ? va.localeCompare(vb, "es", { numeric: true }) : va - vb;
                return sort.asc ? r : -r;
            });
            thead.innerHTML = "<tr>" + cols.map(function (c) {
                var arrow = sort.col === c.id ? (sort.asc ? " ▲" : " ▼") : "";
                return '<th data-sort="' + c.id + '"' + (c.hm ? ' class="sc-hm"' : "") + ' title="' + esc(c.title || "") + '" style="cursor:pointer;' + (c.left ? "text-align:left" : "") + '">' + c.label + arrow + "</th>";
            }).join("") + "</tr>";
            tbody.innerHTML = rows.map(function (r) {
                return "<tr" + (rowAttrs ? rowAttrs(r) : "") + ">" + cols.map(function (c) {
                    var h = c.html(r); return c.hm ? h.replace("<td", '<td class="sc-hm"') : h;   // sc-hm: se oculta en móvil
                }).join("") + "</tr>";
            }).join("");
        }
        thead.onclick = function (ev) {
            var th = ev.target.closest("th[data-sort]");
            if (!th) return;
            var col = th.getAttribute("data-sort");
            if (sort.col === col) sort.asc = !sort.asc;
            else { sort.col = col; sort.asc = typeof (rows[0] || {})[col] === "string"; }
            paint();
        };
        paint();
    }

    function message(sel, msg) {
        $(sel + " thead").innerHTML = "";
        $(sel + " tbody").innerHTML = '<tr><td style="text-align:center;color:var(--text-muted);padding:20px;">' + esc(msg) + "</td></tr>";
    }

    function td(html, style) { return "<td" + (style ? ' style="' + style + '"' : "") + ">" + html + "</td>"; }
    function dot(color) { return '<span class="party-dot" style="background:' + esc(color) + '"></span>'; }
    function p2(v) { return num(v, 2); }
    function delta(v) { return v == null ? "—" : '<span style="color:' + (v > 0.05 ? "var(--positive)" : v < -0.05 ? "var(--negative)" : "inherit") + '">' + (v > 0 ? "+" : "") + num(v, 2) + "</span>"; }
    function delta1(v) { return '<span style="color:' + (v >= 2 ? "var(--positive)" : v <= -2 ? "var(--negative)" : "inherit") + '">' + (v > 0 ? "+" : "") + num(v, 1) + "</span>"; }
    function short(s) { return s.length > 14 ? s.slice(0, 13) + "…" : s; }

    function renderSections() {
        var d = st.data, top = st.top.slice(0, 6), rows = st.filtered.slice();
        var named = rows.some(function (r) { return r.barrio || r.dname; });
        var cols = [
            { id: "code", label: "Sección", title: "Distrito censal - sección († no comparable con julio de 2023)", left: true, html: function (r) {
                return td(esc(r.code) + (r.cmp ? "" : ' <span class="sc-nc" title="' + (r.hasPrev ? "Sección modificada desde 2023 (censo muy distinto): no se compara" : "Sección nueva: sin datos de 2023") + '">†</span>'), "text-align:left;white-space:nowrap");
            } },
        ];
        if (named) {
            cols.push({ id: "barrio", label: "Barrio", left: true, title: "Barrio según OpenStreetMap",
                html: function (r) { return td(esc(r.barrio || "—"), "text-align:left;white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis"); } });
        }
        cols = cols.concat([
            { id: "mesas", label: "Mesas", hm: true, html: function (r) { return td(fmt(r.mesas)); } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "part", label: "Partic. %", title: "Participación del recuento provisional", html: function (r) { return td(p2(r.part)); } },
            { id: "a0", hm: true, label: (CFG.avance_labels || [])[0] || "Av. 1", title: "Participación en el primer avance", html: function (r) { return td(p2(r.a0)); } },
            { id: "a1", hm: true, label: (CFG.avance_labels || [])[1] || "Av. 2", title: "Participación en el segundo avance", html: function (r) { return td(p2(r.a1)); } },
            { id: "winnerName", label: "1.ª fuerza", left: true, html: function (r) {
                var p = r.winner != null ? d.parties[r.winner] : null;
                return td(p ? dot(p.color) + esc(p.siglas) : "—", "text-align:left;white-space:nowrap");
            } },
            { id: "margin", hm: true, label: "Ventaja", title: "Ventaja sobre la segunda fuerza (puntos)", html: function (r) { return td(p2(r.margin)); } },
            { id: "part23", hm: true, label: "Partic. 23", title: "Participación en julio de 2023 (secciones comparables)", html: function (r) { return td(r.cmp ? p2(r.part23) : '<span title="Sección nueva o modificada desde 2023">n. c.</span>'); } },
            { id: "dpart", label: "Δ partic.", title: "Variación de la participación frente a 2023 (puntos)", html: function (r) { return td(r.cmp ? delta(r.dpart) : "—"); } },
        ]);
        top.forEach(function (p) {
            var party = d.parties[p.i];
            cols.push({ id: "p" + p.i, label: dot(party.color) + esc(short(party.siglas)) + " %", title: "% de voto válido a " + party.siglas,
                html: function (r) { return td(p2(r["p" + p.i])); } });
        });
        top.slice(0, 4).forEach(function (p) {
            var party = d.parties[p.i];
            cols.push({ id: "d" + p.i, label: "Δ " + esc(short(groupLabel(party))), title: "Variación del voto a " + groupLabel(party) + " frente a 2023 (puntos)",
                html: function (r) { return td(r.cmp ? delta(r["d" + p.i]) : "—"); } });
        });
        TABLE_IND.forEach(function (k) {
            cols.push({ id: k, hm: true, label: esc(IND[k].short), title: IND[k].label + " (INE 2024)",
                html: function (r) { return td(r[k] == null ? "—" : indFmt(r[k], k)); } });
        });
        cols.push({ id: "typ", label: "Tipo de barrio", left: true, title: "Tipología del análisis: renta, edad, origen y tamaño del municipio",
            html: function (r) { return td(r.typ ? tipoTxt(r) : "—", "text-align:left;white-space:nowrap"); } });
        cols.push({ id: "decp", hm: true, label: "Decil prov.", title: "Decil de renta por persona dentro de la provincia (1 = 10 % de secciones más pobre)",
            html: function (r) { return td(r.decp == null ? "—" : String(r.decp)); } });
        cols.push({ id: "pred", hm: true, label: "PP esperado", title: "% de voto al PP esperado por el perfil de la sección (modelo con efectos de provincia)",
            html: function (r) { return td(r.pred == null ? "—" : num(r.pred, 1)); } });
        cols.push({ id: "res", label: "Desvío PP", title: "% PP real menos el esperado (puntos)",
            html: function (r) { return td(r.res == null ? "—" : delta1(r.res)); } });
        if (!rows.length) { message("#sc-table", "Ninguna sección cumple los filtros"); }
        else drawTable("#sc-table", cols, rows, st.sort, function (r) {
            return ' data-key="' + r.key + '"' + (r.key === st.selected ? ' class="an-selected"' : "");
        });
        $("#sc-count").textContent = "(" + fmt(rows.length) + (rows.length !== Object.keys(st.rows).length ? " de " + fmt(Object.keys(st.rows).length) : "") + ")";
    }

    function renderMesas() {
        var d = st.data, top = st.top.slice(0, 6);
        var inFilter = {};
        st.filtered.forEach(function (r) { inFilter[r.key] = true; });
        var list = d.mesas.filter(function (m) { return st.selected ? m.cusec === st.selected : inFilter[m.cusec]; });
        var title = st.selected ? "Mesas de la sección " + st.rows[st.selected].code + (st.rows[st.selected].barrio ? " · " + st.rows[st.selected].barrio : "") : "Mesas";
        $("#sc-mesas-title").innerHTML = esc(title) + " <small>(" + fmt(list.length) + (st.selected ? "" : " · pulsa una sección para ver solo sus mesas") + ")</small>";
        var rows = list.map(function (m) {
            var valid = m.voters - m.null;
            var r = { id: m.id, census: m.census, voters: m.voters, part: pctOf(m.voters, m.census),
                a0: m.avances && m.avances[0] != null ? m.avances[0] / 100 : null,
                a1: m.avances && m.avances[1] != null ? m.avances[1] / 100 : null,
                blank: pctOf(m.blank, valid), nul: pctOf(m.null, m.voters) };
            top.forEach(function (p) { r["p" + p.i] = pctOf(m.votes[p.i] || 0, valid); });
            return r;
        });
        var cols = [
            { id: "id", label: "Mesa", title: "Distrito-sección-mesa", left: true, html: function (r) { return td(esc(r.id), "text-align:left"); } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "voters", label: "Votantes", html: function (r) { return td(fmt(r.voters)); } },
            { id: "part", label: "Partic. %", html: function (r) { return td(p2(r.part)); } },
            { id: "a0", hm: true, label: (CFG.avance_labels || [])[0] || "Av. 1", html: function (r) { return td(p2(r.a0)); } },
            { id: "a1", hm: true, label: (CFG.avance_labels || [])[1] || "Av. 2", html: function (r) { return td(p2(r.a1)); } },
            { id: "blank", label: "Blanco %", title: "% de voto en blanco sobre voto válido", html: function (r) { return td(p2(r.blank)); } },
            { id: "nul", label: "Nulo %", title: "% de voto nulo sobre votantes", html: function (r) { return td(p2(r.nul)); } },
        ];
        top.forEach(function (p) {
            var party = d.parties[p.i];
            cols.push({ id: "p" + p.i, label: dot(party.color) + esc(party.siglas) + " %", html: function (r) { return td(p2(r["p" + p.i])); } });
        });
        if (!rows.length) { message("#sc-mesas", "Sin mesas"); return; }
        drawTable("#sc-mesas", cols, rows, st.mesaSort);
    }

    function weighted(rows, key, weightKey) {
        var n = 0, w = 0;
        rows.forEach(function (r) {
            var v = r[key], wt = weightKey ? (r.ine.poblacion || 0) : 1;
            if (v != null && wt > 0) { n += v * wt; w += wt; }
        });
        return w ? n / w : null;
    }

    function renderSummary() {
        var d = st.data, rows = st.filtered;
        var name = ($("#sc-muni").selectedOptions[0] || {}).textContent || "";
        var f = filters();
        var scope = [f.dist, f.barrio, f.dcens ? "distrito censal " + f.dcens : ""].filter(Boolean).join(" · ");
        var census = 0, voters = 0, nul = 0, mesas = 0, votes = {};
        rows.forEach(function (r) {
            census += r.census; voters += r.voters; nul += r.voters - r.valid; mesas += r.mesas;
            Object.keys(r.sv).forEach(function (i) { votes[i] = (votes[i] || 0) + r.sv[i]; });
        });
        var w = winnerOf(votes), valid = voters - nul;
        var lead = w.i != null ? d.parties[w.i] : null;
        var withIne = rows.filter(function (r) { return r.renta_persona != null; }).length;
        $("#sc-summary").innerHTML = "<strong>" + esc(name) + "</strong>" + (scope ? " · " + esc(scope) : "") + ": " + fmt(mesas) + " mesas en " +
            fmt(rows.length) + " secciones censales. " + (lead ? "Primera fuerza: " + dot(lead.color) + "<strong>" + esc(lead.siglas) + "</strong> con el " +
            p2(pctOf(w.first, valid)) + " % del voto válido (" + p2(pctOf(w.first - w.second, valid)) + " puntos de ventaja). " : "") +
            "Indicadores del INE en " + fmt(withIne) + " de " + fmt(rows.length) + " secciones; comparables con 2023, " +
            fmt(rows.filter(function (r) { return r.cmp; }).length) + ".";
        var kpis = [
            ["Censo", fmt(census)],
            ["Participación", p2(pctOf(voters, census)) + " %"],
            ["Renta neta media por persona", num(weighted(rows, "renta_persona", true), 0) + " €"],
            ["Edad media", num(weighted(rows, "edad_media", true), 1) + " años"],
            ["De 65 y más años", num(weighted(rows, "pct_65mas", true), 1) + " %"],
            ["Población española", num(weighted(rows, "pct_espanola", true), 1) + " %"],
        ];
        $("#sc-kpis").innerHTML = kpis.map(function (k) {
            return '<div class="sc-kpi"><span>' + esc(k[0]) + "</span><strong>" + esc(k[1]) + "</strong></div>";
        }).join("");
        var meta = d.ine || {};
        if (meta.source) $("#sc-ine-src").textContent = meta.source + " (datos de " + ((meta.year || {}).renta_persona || "2024") + ")";
        $("#sc-barrios-src").textContent = d.barrios_source ? d.barrios_source + ". Barrios y distritos asignados por la posición de cada sección; en las ciudades en las que OpenStreetMap no tiene los límites del barrio, la asignación es aproximada." : "";
    }

    // ── Mapa: clases y colores ──
    function metricValue(r, metric) {
        if (!r) return null;
        if (metric === "participation") return r.part;
        if (metric === "party") return pctOf(r.sv[+$("#sc-party").value] || 0, r.valid);
        if (metric === "dpart") return r.cmp ? r.dpart : null;
        if (metric === "dparty") {
            if (!r.cmp) return null;
            var g = st.data.parties[+$("#sc-party").value].group || "OTROS";
            if (sin2023(g)) return null;
            return pctOf(r.g26[g] || 0, r.valid) - pctOf(r.g23[g] || 0, r.valid23);
        }
        if (metric === "typ") return r.typ;
        return r[metric];
    }

    var CHANGE = ["#B2182B", "#E07B67", "#F4C5B5", "#5b6573", "#B5D9E6", "#5AA7C9", "#1F5F8B"];
    var CHANGE_CUTS = [-5, -2, -0.5, 0.5, 2, 5];
    var RES_CUTS = [-10, -5, -2, 2, 5, 10];
    var RES_NAMES = ["más de 10 pts por debajo", "5-10 pts por debajo", "2-5 pts por debajo", "lo esperado (±2)", "2-5 pts por encima", "5-10 pts por encima", "más de 10 pts por encima"];
    function changeScale(values, cuts, names) {
        var v = values.filter(function (x) { return x != null && isFinite(x); });
        if (!v.length) return null;
        cuts = cuts || CHANGE_CUTS;
        var lo = [-Infinity].concat(cuts), hi = cuts.concat([Infinity]);
        names = names || ["cae más de 5 pts", "cae 2-5 pts", "cae 0,5-2 pts", "estable (±0,5)", "sube 0,5-2 pts", "sube 2-5 pts", "sube más de 5 pts"];
        return { classes: CHANGE.map(function (c, i) { return { lo: Math.max(lo[i], Math.min.apply(null, v)), hi: Math.min(hi[i], Math.max.apply(null, v)), color: c, name: names[i], fixedHi: hi[i] }; }),
            min: Math.min.apply(null, v), max: Math.max.apply(null, v), change: true };
    }

    function metricFmt(v, metric) {
        if (v == null) return "—";
        if (metric === "participation" || metric === "party") return num(v, 2) + " %";
        if (metric === "dpart" || metric === "dparty" || metric === "res") return (v > 0 ? "+" : "") + num(v, metric === "res" ? 1 : 2) + " pts";
        if (metric === "pred") return num(v, 1) + " %";
        if (metric === "margin") return num(v, 2) + " pts";
        if (metric === "typ") return (st.data.tipos || {})[v] || v;
        var m = IND[metric];
        return indFmt(v, metric) + (m.unit === "€" ? " €" : m.unit === "%" ? " %" : "");
    }

    /** Clases para los valores de las secciones visibles. */
    function classify(values, method, palette) {
        var v = values.filter(function (x) { return x != null && isFinite(x); }).sort(function (a, b) { return a - b; });
        if (!v.length) return null;
        var min = v[0], max = v[v.length - 1], classes = [];
        if (method === "diverging") {
            var mean = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
            var sd = Math.sqrt(v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / v.length) || 1e-9;
            var cuts = [-Infinity, mean - 1.5 * sd, mean - 0.5 * sd, mean + 0.5 * sd, mean + 1.5 * sd, Infinity];
            var names = ["muy por debajo", "por debajo", "en la media", "por encima", "muy por encima"];
            for (var i = 0; i < 5; i++) classes.push({ lo: Math.max(cuts[i], min), hi: Math.min(cuts[i + 1], max), color: DIV[i], name: names[i] });
            return { classes: classes, mean: mean, sd: sd, min: min, max: max };
        }
        var k = palette.length, breaks = [];
        if (method === "equal") {
            for (var j = 1; j < k; j++) breaks.push(min + (max - min) * j / k);
        } else {
            for (var q = 1; q < k; q++) breaks.push(v[Math.min(v.length - 1, Math.round(q / k * v.length) - 1)]);
        }
        var lo = min;
        for (var c = 0; c < k; c++) {
            var hi = c < k - 1 ? breaks[c] : max;
            if (c > 0 && hi <= classes[classes.length - 1].hi && c < k - 1) continue;   // cuantiles repetidos
            classes.push({ lo: lo, hi: hi, color: palette[c] });
            lo = hi;
        }
        return { classes: classes, min: min, max: max };
    }

    function classOf(v, scale) {
        if (v == null || !scale) return null;
        if (scale.change) { for (var j = 0; j < scale.classes.length; j++) if (v < scale.classes[j].fixedHi) return j; return scale.classes.length - 1; }
        for (var i = 0; i < scale.classes.length; i++) if (v <= scale.classes[i].hi) return i;
        return scale.classes.length - 1;
    }

    function marginClass(m) {
        if (m == null) return null;
        for (var i = 0; i < MARGINS.length; i++) if (m < MARGINS[i][1]) return i;
        return MARGINS.length - 1;
    }

    function initMap() {
        if (st.map) return;
        var touch = window.matchMedia("(max-width: 760px) and (pointer: coarse)").matches;
        st.map = L.map("sc-map", { center: [40.4, -3.7], zoom: 11, dragging: !touch, tap: !touch, preferCanvas: false });
        var token = CFG.mapbox_token || "";
        if (token) {
            L.tileLayer("https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=" + encodeURIComponent(token), {
                maxZoom: 18, attribution: '© <a href="https://www.mapbox.com/">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · INE',
            }).addTo(st.map);
        } else {
            L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
                maxZoom: 18, attribution: '© CARTO © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · INE',
            }).addTo(st.map);
        }
        st.legendCtl = L.control({ position: "bottomright" });
        st.legendCtl.onAdd = function () {
            var div = L.DomUtil.create("div", "sc-map-legend");
            L.DomEvent.disableClickPropagation(div);
            L.DomEvent.disableScrollPropagation(div);
            return div;
        };
        st.legendCtl.addTo(st.map);
    }

    function styleFor(f) {
        var key = f.properties.c, r = st.rows[key], sel = key === st.selected;
        var base = { color: sel ? "#ffffff" : "#0A0F14", weight: sel ? 3 : 0.5, opacity: 1 };
        if (!r || !st.inFilter[key]) return Object.assign(base, { fillColor: "#3a4552", fillOpacity: r ? 0.12 : 0.05, weight: sel ? 3 : 0.3 });
        if (st.metric === "winner") {
            var p = r.winner != null ? st.data.parties[r.winner] : null, mc = marginClass(r.margin);
            return Object.assign(base, { fillColor: p ? p.color : NODATA, fillOpacity: mc == null ? 0.2 : MARGINS[mc][2] });
        }
        if (st.metric === "flip") {
            if (!r.cmp) return Object.assign(base, { fillColor: NODATA, fillOpacity: 0.15 });
            if (r.flip == null) return Object.assign(base, { fillColor: "#8A98A8", fillOpacity: 0.22 });
            return Object.assign(base, { fillColor: GROUP_COLORS[r.flip] || NODATA, fillOpacity: 0.9 });
        }
        if (st.metric === "typ") {
            return Object.assign(base, { fillColor: r.typ ? TIPO_COLORS[r.typ] : NODATA, fillOpacity: r.typ ? 0.85 : 0.2 });
        }
        var c = classOf(metricValue(r, st.metric), st.scale);
        return Object.assign(base, { fillColor: c == null ? NODATA : st.scale.classes[c].color, fillOpacity: c == null ? 0.35 : 0.88 });
    }

    function tooltip(key) {
        var d = st.data, r = st.rows[key];
        if (!r) return "<strong>Sección " + esc(key.slice(5, 7) + "-" + key.slice(7)) + "</strong><br>Sin mesas en el fichero";
        var p = r.winner != null ? d.parties[r.winner] : null;
        var lines = ["<strong>Sección " + esc(r.code) + "</strong>" + (r.barrio ? " · " + esc(r.barrio) : "")];
        if (r.dname) lines.push(esc(r.dname));
        lines.push("Mesas: " + r.mesas + " · Censo: " + fmt(r.census) + " · Participación: " + p2(r.part) + " %");
        if (p) lines.push("1.ª fuerza: " + dot(p.color) + esc(p.siglas) + " " + p2(pctOf(r.sv[r.winner], r.valid)) + " % (ventaja " + p2(r.margin) + " pts)");
        st.top.slice(0, 4).forEach(function (t) {
            if (t.i !== r.winner) lines.push(dot(d.parties[t.i].color) + esc(d.parties[t.i].siglas) + " " + p2(r["p" + t.i]) + " %");
        });
        if (r.cmp) {
            var g23 = r.win23 != null ? GROUP_NAMES[r.win23] : "—";
            lines.push("2023: participación " + p2(r.part23) + " % (" + (r.dpart > 0 ? "+" : "") + p2(r.dpart) + " pts) · 1.ª fuerza " + esc(g23));
        } else if (r.hasPrev) {
            lines.push("<em>Sección modificada desde 2023: no se compara</em>");
        } else {
            lines.push("<em>Sección nueva: sin datos de 2023</em>");
        }
        if (["winner", "participation", "flip", "typ", "pred", "res"].indexOf(st.metric) < 0) {
            lines.push("<strong>" + esc(metricLabel()) + ": " + metricFmt(metricValue(r, st.metric), st.metric) + "</strong>");
        }
        if (r.typ) lines.push("Tipo de barrio: " + tipoTxt(r) + (r.typ2 ? " · en la frontera con «" + esc((d.tipos || {})[r.typ2] || r.typ2) + "»" : ""));
        if (r.dec != null) lines.push("Renta: " + decilTxt(r));
        if (r.pred != null) lines.push("PP esperado por el perfil: " + num(r.pred, 1) + " % · desvío " + (r.res > 0 ? "+" : "") + num(r.res, 1) + " pts");
        if (r.renta_persona != null && st.metric.indexOf("renta") !== 0) lines.push("Renta/persona: " + indFmt(r.renta_persona, "renta_persona") + " € · Edad media: " + num(r.edad_media, 1));
        return lines.join("<br>");
    }

    var GROUP_NAMES = { PP: "PP", PSOE: "PSOE", VOX: "VOX", SUMAR: "Sumar / FA", ERC: "ERC", JUNTS: "Junts", BILDU: "EH Bildu", PNV: "PNV", BNG: "BNG", CC: "CC",
        ADELANTE: "Adelante Andalucía", SALF: "SALF", PODEMOS: "Podemos", OTROS: "Otros" };
    var GROUP_COLORS = { PP: "#1F6FB2", PSOE: "#E3001B", VOX: "#5AB52B", SUMAR: "#C2185B", ERC: "#F5A623", JUNTS: "#00B3A4", BILDU: "#00A19A", PNV: "#2E8B57",
        BNG: "#7EC8E3", CC: "#F2C200", ADELANTE: "#3BA55C", SALF: "#6D4C41", PODEMOS: "#7B3FA0", OTROS: "#9AA5B1" };
    var TIPO_COLORS = { rural_env: "#8C6D46", rural: "#C9A66B", muy_acomodado: "#2457A6", acomodado: "#4C93D6", medio_alto: "#8FC6E3", joven: "#4AC16D",
        medio: "#B5C2CF", inmigracion: "#E07B67", popular: "#B2182B" };
    var TIPO_ORDEN = ["muy_acomodado", "acomodado", "medio_alto", "medio", "joven", "popular", "inmigracion", "rural", "rural_env"];
    function tipoTxt(r) {
        var T = st.data.tipos || {};
        return esc(T[r.typ] || r.typ) + (r.typ2 ? ' <span class="sc-nc" title="Sección en la frontera: con un pequeño cambio en renta, edad o nacionalidad sería «' + esc(T[r.typ2] || r.typ2) + '»">≈</span>' : "");
    }
    function decilTxt(r) {
        if (r.dec == null) return "—";
        return st.prov === "28" ? "decil " + r.decp + " de la provincia de Madrid (" + r.dec + " de España)" : "decil " + r.dec + " de España (" + r.decp + " de la provincia)";
    }
    function groupLabel(p) { return GROUP_NAMES[p.group] || p.siglas; }

    function metricLabel() {
        var m = st.metric;
        if (m === "party") return "% voto a " + st.data.parties[+$("#sc-party").value].siglas;
        if (m === "participation") return "Participación";
        if (m === "winner") return "Partido ganador";
        if (m === "flip") return "Cambio de primera fuerza frente a 2023";
        if (m === "margin") return "Margen del ganador sobre el segundo";
        if (m === "typ") return "Tipo de barrio";
        if (m === "pred") return "Voto al PP esperado por el perfil de la sección";
        if (m === "res") return "Desvío del PP sobre lo esperado";
        if (m === "dpart") return "Variación de la participación frente a 2023";
        if (m === "dparty") return "Variación del voto a " + groupLabel(st.data.parties[+$("#sc-party").value]) + " frente a 2023";
        return IND[m].label;
    }

    function renderMap(fit) {
        var d = st.data, geo = st.geo[st.prov];
        if (!d || !geo || !st.map) return;
        st.metric = $("#sc-metric").value;
        st.inFilter = {};
        st.filtered.forEach(function (r) { st.inFilter[r.key] = true; });
        var feats = geo.features.filter(function (f) { return f.properties.c.slice(0, 5) === st.muni; });
        var conGeo = {};
        feats.forEach(function (f) { conGeo[f.properties.c] = true; });
        var sinGeo = Object.keys(st.rows).filter(function (k) { return !conGeo[k]; }).length;
        showAvisos(sinGeo ? [fmt(sinGeo) + (sinGeo === 1 ? " sección nueva no tiene" : " secciones nuevas no tienen") +
            " contorno en la cartografía del INE de 2026: está" + (sinGeo === 1 ? "" : "n") + " en la tabla pero no en el mapa."] : []);
        st.scale = null;
        if (st.metric !== "winner") {
            var method = $("#sc-class").value;
            var palette = st.metric === "party" ? partyRamp(d.parties[+$("#sc-party").value].color) : SEQ;
            var vals = st.filtered.map(function (r) { return metricValue(r, st.metric); });
            st.scale = st.metric === "flip" || st.metric === "typ" ? null
                : st.metric === "res" ? changeScale(vals, RES_CUTS, RES_NAMES)
                : (st.metric === "dpart" || st.metric === "dparty") ? changeScale(vals) : classify(vals, method, palette);
        }
        if (st.layer) st.map.removeLayer(st.layer);
        st.layer = L.geoJSON({ type: "FeatureCollection", features: feats }, {
            style: styleFor,
            onEachFeature: function (f, layer) {
                layer.bindTooltip(function () { return tooltip(f.properties.c); }, { sticky: true });
                layer.on("mouseover", function () { layer.setStyle({ weight: 2.5, color: "#ffffff" }); if (layer.bringToFront) layer.bringToFront(); });
                layer.on("mouseout", function () { layer.setStyle(styleFor(f)); });
                layer.on("click", function () { if (st.rows[f.properties.c]) select(f.properties.c, false); });
            },
        }).addTo(st.map);
        if (fit) {
            // Encuadre en el núcleo urbano: sin las secciones rurales más extensas (el 5 % más grande)
            var boxes = [];
            st.layer.eachLayer(function (l) {
                if (!st.inFilter[l.feature.properties.c]) return;
                var bb = l.getBounds();
                boxes.push({ b: bb, a: (bb.getNorth() - bb.getSouth()) * (bb.getEast() - bb.getWest()) });
            });
            boxes.sort(function (x, y) { return x.a - y.a; });
            var keep = boxes.length > 20 ? boxes.slice(0, Math.ceil(boxes.length * 0.95)) : boxes;
            var b = L.latLngBounds([]);
            keep.forEach(function (x) { b.extend(x.b); });
            if (b.isValid()) st.map.fitBounds(b, { padding: [12, 12] });
        }
        renderLegend();
    }

    function renderLegend() {
        var d = st.data, html, rows = st.filtered;
        if (st.metric === "winner") {
            var count = {};
            rows.forEach(function (r) { if (r.winner != null) count[r.winner] = (count[r.winner] || 0) + 1; });
            var keys = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; });
            html = '<div class="sc-leg-title">Partido ganador por sección <small>' + fmt(rows.length) + " secciones</small></div>" +
                '<div class="sc-leg-rows">' + keys.map(function (i) {
                    return legendRow(d.parties[i].color, esc(d.parties[i].siglas), count[i], rows.length, 0.85);
                }).join("") + "</div>" +
                '<div class="sc-leg-title sc-leg-sub">Intensidad = ventaja sobre el segundo</div><div class="sc-leg-margins">' +
                MARGINS.map(function (m) {
                    var n = rows.filter(function (r) { return marginClass(r.margin) === MARGINS.indexOf(m); }).length;
                    var label = m[1] === Infinity ? "≥ " + m[0] + " pts" : m[0] + "–" + m[1] + " pts";
                    return '<span class="sc-leg-m"><i style="background:rgba(232,237,242,' + m[2] + ')"></i>' + label + " <small>(" + n + ")</small></span>";
                }).join("") + "</div>";
        } else if (st.metric === "flip") {
            var fc = {}, same = 0, nc = 0;
            rows.forEach(function (r) { if (!r.cmp) nc++; else if (r.flip == null) same++; else fc[r.flip] = (fc[r.flip] || 0) + 1; });
            html = '<div class="sc-leg-title">Cambio de primera fuerza frente a 2023 <small>color del nuevo ganador</small></div><div class="sc-leg-rows">' +
                Object.keys(fc).sort(function (a, b) { return fc[b] - fc[a]; }).map(function (g) {
                    return legendRow(GROUP_COLORS[g], "Pasa a " + esc(GROUP_NAMES[g]), fc[g], rows.length, 0.9);
                }).join("") + legendRow("#8A98A8", "Mismo ganador que en 2023", same, rows.length, 0.5) +
                (nc ? legendRow(NODATA, "No comparable con 2023", nc, rows.length, 0.6) : "") + "</div>";
        } else if (st.metric === "typ") {
            var tc = {}, sinTipo = 0;
            rows.forEach(function (r) { if (r.typ) tc[r.typ] = (tc[r.typ] || 0) + 1; else sinTipo++; });
            var dudosos = rows.filter(function (r) { return r.typ2; }).length;
            html = '<div class="sc-leg-title">Tipo de barrio <small>describe el perfil (renta, edad, nacionalidad y tamaño del municipio); ' +
                (st.prov === "28" ? "deciles de renta de la provincia de Madrid" : "deciles de renta de España") + "</small></div><div class=\"sc-leg-rows\">" +
                TIPO_ORDEN.filter(function (k) { return tc[k]; }).map(function (k) {
                    return legendRow(TIPO_COLORS[k], esc((d.tipos || {})[k] || k), tc[k], rows.length, 0.85);
                }).join("") + (sinTipo ? legendRow(NODATA, "Sin datos del INE", sinTipo, rows.length, 0.6) : "") + "</div>" +
                (dudosos ? '<div class="sc-leg-range">≈ ' + fmt(dudosos) + " secciones en la frontera entre dos tipos (ver tabla)</div>" : "");
        } else if (!st.scale) {
            html = '<div class="sc-leg-title">' + esc(metricLabel()) + "</div><p class=\"sc-leg-empty\">Sin datos para esta magnitud en las secciones visibles.</p>";
        } else {
            var counts = st.scale.classes.map(function () { return 0; }), nodata = 0;
            rows.forEach(function (r) { var c = classOf(metricValue(r, st.metric), st.scale); if (c == null) nodata++; else counts[c]++; });
            var method = $("#sc-class").value;
            var sub = st.metric === "res" ? "% PP real menos el esperado por renta, edad, origen, hogares y tamaño del municipio, dentro de su provincia"
                : st.scale.change ? "puntos; solo secciones comparables (mismo código y censo parecido)" : method === "diverging" ? "media de las secciones " + metricFmt(st.scale.mean, st.metric) + " · cortes a ±0,5 y ±1,5 desviaciones típicas (σ = " + metricFmt(st.scale.sd, st.metric) + ")"
                : method === "equal" ? "intervalos iguales" : "septiles: cada color agrupa ~1/7 de las secciones";
            html = '<div class="sc-leg-title">' + esc(metricLabel()) + " <small>" + esc(sub) + "</small></div>" +
                '<div class="sc-leg-rows">' + st.scale.classes.map(function (c, i) {
                    var label = st.scale.change ? c.name : metricFmt(c.lo, st.metric) + " – " + metricFmt(c.hi, st.metric) + (c.name ? " · " + c.name : "");
                    return legendRow(c.color, esc(label), counts[i], rows.length, 0.88);
                }).join("") + (nodata ? legendRow(NODATA, st.scale.change && st.metric !== "res" ? "No comparable con 2023" : "Sin dato", nodata, rows.length, 0.6) : "") + "</div>" +
                '<div class="sc-leg-range">Mínimo ' + metricFmt(st.scale.min, st.metric) + " · máximo " + metricFmt(st.scale.max, st.metric) + "</div>";
        }
        $("#sc-legend").innerHTML = html;
        var ctl = st.legendCtl && st.legendCtl.getContainer();
        if (ctl) ctl.innerHTML = html;
    }

    function legendRow(color, label, n, total, opacity) {
        var w = total ? Math.max(2, Math.round(n / total * 100)) : 0;
        return '<div class="sc-leg-row"><i class="sc-leg-sw" style="background:' + esc(color) + ";opacity:" + opacity + '"></i>' +
            '<span class="sc-leg-label">' + label + '</span><span class="sc-leg-bar"><b style="width:' + w + "%;background:" + esc(color) + '"></b></span>' +
            '<span class="sc-leg-n">' + fmt(n) + "</span></div>";
    }

    // ── Correlaciones ──
    function pearson(xs, ys) {
        var n = xs.length;
        if (n < 3) return null;
        var mx = 0, my = 0, i;
        for (i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
        mx /= n; my /= n;
        var sxy = 0, sxx = 0, syy = 0;
        for (i = 0; i < n; i++) { var dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
        if (!sxx || !syy) return null;
        return { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, icpt: my - sxy / sxx * mx, n: n };
    }

    /** Ámbito de las correlaciones: secciones filtradas del municipio o toda la provincia. */
    function corrScope() {
        if ($("#sc-corr-scope").value === "province" && st.provSections[st.prov]) {
            var pd = st.provSections[st.prov];
            var secs = pd.sections.map(function (s) {
                var valid = s.voters - s.null, w = winnerOf(s.votes);
                return { key: s.cusec, code: s.cusec.slice(0, 5) + " " + s.cusec.slice(5, 7) + "-" + s.cusec.slice(7), census: s.census, voters: s.voters, valid: valid,
                    sv: s.votes, part: pctOf(s.voters, s.census), winner: w.i, ine: s.ine || {} };
            });
            return { parties: pd.parties, sections: secs, label: "toda la provincia de " + (($("#sc-province").selectedOptions[0] || {}).textContent || "") };
        }
        var f = filters(), name = ($("#sc-muni").selectedOptions[0] || {}).textContent || "";
        var scope = [f.dist, f.barrio, f.dcens ? "distrito censal " + f.dcens : ""].filter(Boolean).join(" · ");
        return { parties: st.data.parties, sections: st.filtered, label: name + (scope ? " · " + scope : "") };
    }

    function corrTargets(sc) {
        var top = partyOrder(sc.parties, sc.sections).slice(0, 7);
        var out = [{ id: "part", label: "Participación", color: "#8A98A8", value: function (s) { return s.part; } }];
        top.forEach(function (p) {
            var party = sc.parties[p.i];
            out.push({ id: "p" + p.i, label: party.siglas, color: party.color, value: function (s) { return pctOf(s.sv[p.i] || 0, s.valid); } });
        });
        return out;
    }

    function pairs(sc, ind, target) {
        var xs = [], ys = [], pts = [];
        sc.sections.forEach(function (s) {
            var x = s.ine ? s.ine[ind] : null, y = s.valid > 0 ? target.value(s) : null;
            if (x != null && y != null && isFinite(y)) { xs.push(x); ys.push(y); pts.push(s); }
        });
        return { xs: xs, ys: ys, pts: pts };
    }

    function rColor(r) {
        if (r == null) return "transparent";
        var a = Math.min(1, Math.abs(r)) * 0.85;
        return r >= 0 ? "rgba(15,163,177," + a + ")" : "rgba(228,87,46," + a + ")";
    }

    function renderCorrelations() {
        var sc = corrScope(), targets = corrTargets(sc);
        st.corr = { scope: sc, targets: targets };
        var n = sc.sections.filter(function (s) { return s.ine && s.ine.renta_persona != null; }).length;
        if (n < 10) {
            $("#sc-corr-summary").textContent = "Hacen falta al menos 10 secciones con datos del INE para calcular correlaciones (" + n + " en " + sc.label + ").";
            message("#sc-corr-table", "");
            message("#sc-q-table", "");
            if (st.chart) { st.chart.destroy(); st.chart = null; }
            return;
        }
        var head = "<tr><th style=\"text-align:left\">Indicador (INE 2024)</th>" + targets.map(function (t) {
            return '<th title="' + esc(t.label) + '">' + (t.id === "part" ? "" : dot(t.color)) + esc(short(t.label)) + "</th>";
        }).join("") + "</tr>";
        var results = {};
        var body = IND_KEYS.map(function (k) {
            return "<tr><td style=\"text-align:left;white-space:nowrap\">" + esc(IND[k].label) + "</td>" + targets.map(function (t) {
                var p = pairs(sc, k, t), res = pearson(p.xs, p.ys);
                results[k + "|" + t.id] = res;
                var r = res ? res.r : null;
                var strong = r != null && Math.abs(r) >= 0.5;
                return '<td class="sc-r" data-ind="' + k + '" data-t="' + t.id + '" title="n = ' + (res ? res.n : 0) + ' secciones" style="background:' + rColor(r) +
                    (strong ? ";font-weight:700;color:#fff" : "") + '">' + (r == null ? "—" : num(r, 2)) + "</td>";
            }).join("") + "</tr>";
        }).join("");
        $("#sc-corr-table thead").innerHTML = head;
        $("#sc-corr-table thead").onclick = null;
        $("#sc-corr-table tbody").innerHTML = body;

        // Resumen: relaciones más fuertes con la renta por persona
        var renta = targets.map(function (t) { return { t: t, res: results["renta_persona|" + t.id] }; })
            .filter(function (x) { return x.res; }).sort(function (a, b) { return b.res.r - a.res.r; });
        var txt = "En " + esc(sc.label) + " (" + fmt(n) + " secciones con datos del INE)";
        if (renta.length) {
            var hi = renta[0], lo = renta[renta.length - 1];
            txt += ", la renta por persona se asocia sobre todo al voto a " + dot(hi.t.color) + "<strong>" + esc(hi.t.label) + "</strong> (r = " + num(hi.res.r, 2) +
                "; +" + num(hi.res.slope * 1000, 2) + " puntos por cada 1.000 €)";
            if (lo !== hi && lo.res.r < 0) txt += " y, en sentido contrario, al de " + dot(lo.t.color) + "<strong>" + esc(lo.t.label) + "</strong> (r = " + num(lo.res.r, 2) +
                "; " + num(lo.res.slope * 1000, 2) + " puntos por cada 1.000 €)";
        }
        $("#sc-corr-summary").innerHTML = txt + ".";
        fillCorrSelects(targets);
        renderQuintiles();
        renderScatter();
    }

    function fillCorrSelects(targets) {
        var keepQ = $("#sc-q-ind").value || "renta_persona", keepX = $("#sc-sc-ind").value || "renta_persona", keepY = $("#sc-sc-y").value;
        var indOpts = IND_KEYS.map(function (k) { return '<option value="' + k + '">' + esc(IND[k].label.charAt(0).toLowerCase() + IND[k].label.slice(1)) + "</option>"; }).join("");
        $("#sc-q-ind").innerHTML = indOpts;
        $("#sc-sc-ind").innerHTML = indOpts;
        $("#sc-q-ind").value = keepQ;
        $("#sc-sc-ind").value = keepX;
        $("#sc-sc-y").innerHTML = targets.map(function (t) {
            return '<option value="' + t.id + '">' + esc(t.id === "part" ? "participación" : "% voto " + t.label) + "</option>";
        }).join("");
        $("#sc-sc-y").value = targets.some(function (t) { return t.id === keepY; }) ? keepY : (targets[1] || targets[0]).id;
    }

    function renderQuintiles() {
        var sc = st.corr.scope, targets = st.corr.targets, ind = $("#sc-q-ind").value || "renta_persona";
        var secs = sc.sections.filter(function (s) { return s.ine && s.ine[ind] != null && s.valid > 0; })
            .sort(function (a, b) { return a.ine[ind] - b.ine[ind]; });
        if (secs.length < 10) { message("#sc-q-table", "Pocas secciones con este indicador"); return; }
        var groups = [];
        for (var q = 0; q < 5; q++) {
            var part = secs.slice(Math.round(q * secs.length / 5), Math.round((q + 1) * secs.length / 5));
            var g = { q: q + 1, n: part.length, lo: part[0].ine[ind], hi: part[part.length - 1].ine[ind], census: 0, voters: 0, valid: 0, votes: {} };
            part.forEach(function (s) {
                g.census += s.census; g.voters += s.voters; g.valid += s.valid;
                Object.keys(s.sv).forEach(function (i) { g.votes[i] = (g.votes[i] || 0) + s.sv[i]; });
            });
            groups.push(g);
        }
        function val(g, t) { return t.id === "part" ? pctOf(g.voters, g.census) : pctOf(g.votes[t.id.slice(1)] || 0, g.valid); }
        var head = '<tr><th style="text-align:left">Quintil</th><th>Rango</th><th>Secc.</th>' + targets.map(function (t) {
            return '<th title="' + esc(t.label) + '">' + (t.id === "part" ? "" : dot(t.color)) + esc(t.id === "part" ? "Partic." : short(t.label)) + " %</th>";
        }).join("") + "</tr>";
        var rows = groups.map(function (g) {
            return '<tr><td style="text-align:left">' + (g.q === 1 ? "Q1 · más bajo" : g.q === 5 ? "Q5 · más alto" : "Q" + g.q) + "</td><td style=\"white-space:nowrap\">" +
                indFmt(g.lo, ind) + " – " + indFmt(g.hi, ind) + "</td><td>" + g.n + "</td>" +
                targets.map(function (t) {
                    var v = val(g, t), all = groups.map(function (x) { return val(x, t); });
                    var isMax = v === Math.max.apply(null, all), isMin = v === Math.min.apply(null, all);
                    return "<td" + (isMax ? ' class="sc-qmax"' : isMin ? ' class="sc-qmin"' : "") + ">" + p2(v) + "</td>";
                }).join("") + "</tr>";
        }).join("");
        var diff = '<tr class="sc-qdiff"><td style="text-align:left" colspan="3">Diferencia Q5 − Q1 (puntos)</td>' + targets.map(function (t) {
            var dlt = val(groups[4], t) - val(groups[0], t);
            return '<td style="color:' + (dlt > 0 ? "var(--positive)" : dlt < 0 ? "var(--negative)" : "inherit") + '">' + (dlt > 0 ? "+" : "") + p2(dlt) + "</td>";
        }).join("") + "</tr>";
        $("#sc-q-table thead").innerHTML = head;
        $("#sc-q-table thead").onclick = null;
        $("#sc-q-table tbody").innerHTML = rows + diff;
    }

    function renderScatter() {
        if (typeof Chart === "undefined") return;
        var sc = st.corr.scope, ind = $("#sc-sc-ind").value || "renta_persona";
        var target = st.corr.targets.filter(function (t) { return t.id === $("#sc-sc-y").value; })[0] || st.corr.targets[0];
        var p = pairs(sc, ind, target), res = pearson(p.xs, p.ys);
        var pts = p.pts.map(function (s, i) {
            var w = s.winner != null ? sc.parties[s.winner] : null;
            return { x: p.xs[i], y: p.ys[i], c: w ? w.color : "#8A98A8", label: (s.barrio ? s.barrio + " · " : "") + "Sección " + s.code };
        });
        var xmin = Math.min.apply(null, p.xs), xmax = Math.max.apply(null, p.xs);
        var line = res ? [{ x: xmin, y: res.icpt + res.slope * xmin }, { x: xmax, y: res.icpt + res.slope * xmax }] : [];
        var xlabel = IND[ind].label + (IND[ind].unit === "€" ? " (€)" : IND[ind].unit === "%" ? " (%)" : " (" + IND[ind].unit + ")");
        var ylabel = target.id === "part" ? "Participación (%)" : "% voto " + target.label;
        if (st.chart) st.chart.destroy();
        st.chart = new Chart($("#sc-scatter"), {
            type: "scatter",
            data: { datasets: [
                { data: pts, pointRadius: pts.length > 1500 ? 1.6 : 2.6, pointHoverRadius: 5, borderWidth: 0,
                  backgroundColor: pts.map(function (q) { return q.c + "bb"; }) },
                { type: "line", data: line, borderColor: "#ffffff", borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 },
            ] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                plugins: { legend: { display: false }, tooltip: {
                    filter: function (item) { return item.datasetIndex === 0; },
                    callbacks: { label: function (ctx) {
                        var q = ctx.raw;
                        return q.label + ": " + indFmt(q.x, ind) + " · " + num(q.y, 2) + " %";
                    } },
                } },
                scales: {
                    x: { title: { display: true, text: xlabel, color: "#8A98A8" }, ticks: { color: "#8A98A8" }, grid: { color: "rgba(138,152,168,0.12)" } },
                    y: { title: { display: true, text: ylabel, color: "#8A98A8" }, ticks: { color: "#8A98A8" }, grid: { color: "rgba(138,152,168,0.12)" } },
                },
            },
        });
        var note = res ? "r = " + num(res.r, 2) + " · R² = " + num(res.r * res.r, 2) + " · n = " + fmt(res.n) + " secciones. Línea de tendencia: " +
            (res.slope >= 0 ? "+" : "") + num(res.slope * IND[ind].step, 2) + " puntos por cada " + IND[ind].stepLabel + " más. Color: primera fuerza de la sección." +
            (TOPCODE[ind] ? " El INE recorta la renta más alta en " + num(TOPCODE[ind], 0) + " €: las secciones más ricas aparecen alineadas en ese valor." : "") : "Sin datos suficientes.";
        $("#sc-scatter-note").textContent = note;
    }

    function refreshCorrelations() {
        if (!st.data) return;
        if ($("#sc-corr-scope").value === "province" && !st.provSections[st.prov]) {
            $("#sc-corr-summary").textContent = "Cargando las secciones de toda la provincia…";
            loadProvSections(st.prov).then(renderCorrelations).catch(function (e) {
                $("#sc-corr-summary").textContent = e.message || "No se pudieron cargar las secciones de la provincia.";
            });
            return;
        }
        renderCorrelations();
    }

    // ── Interacción ──
    function select(cusec, fromTable) {
        st.selected = st.selected === cusec ? null : cusec;
        renderSections();
        renderMesas();
        if (st.layer) st.layer.setStyle(styleFor);
        if (st.selected && !fromTable) {
            var tr = $('#sc-table tr[data-key="' + cusec + '"]');
            if (tr) tr.scrollIntoView({ block: "nearest" });
        }
        if (st.selected && fromTable && st.layer) {
            st.layer.eachLayer(function (l) { if (l.feature.properties.c === cusec) st.map.fitBounds(l.getBounds(), { maxZoom: 15 }); });
        }
    }

    function applyFilters(fit) {
        fillFilters();
        if (st.selected && !st.filtered.some(function (r) { return r.key === st.selected; })) st.selected = null;
        renderSections();
        renderMesas();
        renderSummary();
        renderMap(fit);
        if ($("#sc-corr-scope").value === "filter") refreshCorrelations();
    }

    function fillParties() {
        var d = st.data, keep = $("#sc-party").value;
        $("#sc-party").innerHTML = st.top.map(function (p) {
            return '<option value="' + p.i + '">' + esc(d.parties[p.i].siglas) + "</option>";
        }).join("");
        if (keep && st.top.some(function (p) { return String(p.i) === keep; })) $("#sc-party").value = keep;
    }

    function loadMuni(muni) {
        st.muni = muni;
        st.selected = null;
        $("#sc-dcens").value = ""; $("#sc-dist").value = ""; $("#sc-barrio").value = "";
        $("#sc-summary").textContent = "Cargando mesas…";
        message("#sc-table", "Cargando…");
        message("#sc-mesas", "");
        return Promise.all([getJSON(CFG.api_base + "/api/mesas/" + st.prov + "/" + muni), loadGeo(st.prov)]).then(function (res) {
            if (st.muni !== muni) return;
            st.data = res[0];
            if (!st.data.sections.length) {
                $("#sc-summary").textContent = "El fichero de mesas no trae datos de este municipio.";
                message("#sc-table", "Sin secciones");
                return;
            }
            var sin = (st.data.sin_2023 || []).map(function (g) { return GROUP_NAMES[g] || g; });
            var nc = st.data.sections.filter(function (x) { return !(x.prev && x.prev.stable); }).length;
            var avisos = [];
            if (sin.length) avisos.push(sin.join(", ") + " no tuvo votos en esta provincia en julio de 2023 (su candidatura no concurrió): su variación frente a 2023 no se calcula.");
            if (nc) avisos.push(fmt(nc) + " secciones (†) son nuevas o cambiaron mucho de censo desde 2023 y no se comparan.");
            st.avisos = avisos;
            showAvisos([]);
            st.top = partyOrder(st.data.parties, st.data.sections);
            st.rows = {};
            st.data.sections.forEach(function (s) { var r = rowFor(s); st.rows[r.key] = r; });
            fillParties();
            initMap();
            st.map.invalidateSize();
            applyFilters(true);
        }).catch(function (e) {
            $("#sc-summary").textContent = e.message || "No se pudieron cargar las mesas.";
            message("#sc-table", "Sin datos");
            $("#sc-kpis").innerHTML = "";
        });
    }

    function changeProvince(prov, preferredMuni) {
        st.prov = prov;
        return fillMunis(prov, preferredMuni).then(function (muni) {
            if (muni) return loadMuni(muni).then(function () { if ($("#sc-corr-scope").value === "province") refreshCorrelations(); });
        });
    }

    function start() {
        if (st.started) return;
        st.started = true;
        loadProvinces().then(function () {
            fillProvinces();
            var prov = initialProvince();
            if (!st.provinces.some(function (p) { return p.code === prov; })) prov = st.provinces.length ? st.provinces[0].code : "28";
            $("#sc-province").value = prov;
            return changeProvince(prov);
        }).catch(function (e) {
            $("#sc-summary").textContent = "Aún no hay datos: " + (e.message || "error de conexión");
        });
    }

    function syncMapControls() {
        var m = $("#sc-metric").value;
        $("#sc-party-wrap").hidden = m !== "party" && m !== "dparty";
        $("#sc-class-wrap").hidden = ["winner", "flip", "dpart", "dparty", "typ", "res"].indexOf(m) >= 0;
    }

    $("#sc-province").addEventListener("change", function () { changeProvince(this.value); });
    $("#sc-muni").addEventListener("change", function () { loadMuni(this.value); });
    ["#sc-dcens", "#sc-dist", "#sc-barrio"].forEach(function (sel) {
        $(sel).addEventListener("change", function () { applyFilters(true); });
    });
    $("#sc-clear").addEventListener("click", function () {
        $("#sc-dcens").value = ""; $("#sc-dist").value = ""; $("#sc-barrio").value = "";
        applyFilters(true);
    });
    $("#sc-metric").addEventListener("change", function () { syncMapControls(); renderMap(false); });
    $("#sc-party").addEventListener("change", function () { renderMap(false); });
    $("#sc-class").addEventListener("change", function () { renderMap(false); });
    $("#sc-table tbody").addEventListener("click", function (ev) {
        var tr = ev.target.closest("tr[data-key]");
        if (tr) select(tr.getAttribute("data-key"), true);
    });
    $("#sc-corr-scope").addEventListener("change", refreshCorrelations);
    $("#sc-q-ind").addEventListener("change", renderQuintiles);
    $("#sc-sc-ind").addEventListener("change", renderScatter);
    $("#sc-sc-y").addEventListener("change", renderScatter);
    $("#sc-corr-table tbody").addEventListener("click", function (ev) {
        var cell = ev.target.closest("td[data-ind]");
        if (!cell) return;
        $("#sc-sc-ind").value = cell.getAttribute("data-ind");
        $("#sc-sc-y").value = cell.getAttribute("data-t");
        renderScatter();
        $("#sc-scatter").scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    syncMapControls();

    // Se carga solo cuando el panel se acerca a la pantalla (o al entrar por #sec-secciones)
    if ("IntersectionObserver" in window && window.location.hash !== "#sec-secciones") {
        var obs = new IntersectionObserver(function (entries) {
            if (entries.some(function (e) { return e.isIntersecting; })) { obs.disconnect(); start(); }
        }, { rootMargin: "400px" });
        obs.observe(root);
    } else {
        start();
    }
})();
