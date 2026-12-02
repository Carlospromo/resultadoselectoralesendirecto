/* ============================================================
   Mesas y secciones censales (Congreso 2026)
   Recuento mesa a mesa del Ministerio del Interior, sumado por
   sección censal y cruzado con los indicadores del INE (Atlas de
   Distribución de Renta de los Hogares). Datos desde nuestro
   servidor: /api/mesas/<prov>/<muni>.
   ============================================================ */

(function () {
    "use strict";

    var CFG = JSON.parse(document.getElementById("app-config").textContent);
    var $ = function (s) { return document.querySelector(s); };
    var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
    function fmt(n) { return n != null ? Number(n).toLocaleString("es-ES") : "—"; }
    function num(v, d) { return v != null ? Number(v).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—"; }
    function pct100(v) { return v != null ? num(v / 100, 2) : "—"; }      // centésimas → "12,34"
    function share(a, b) { return b > 0 ? Math.round(a / b * 10000) : null; }   // en centésimas

    var root = $("#sec-secciones");
    if (!root) return;

    var INE_FIELDS = {
        renta_persona: { label: "Renta/persona (€)", short: "Renta/pers.", dec: 0 },
        renta_mediana_uc: { label: "Mediana renta por unidad de consumo (€)", short: "Mediana UC", dec: 0 },
        edad_media: { label: "Edad media", short: "Edad media", dec: 1 },
        pct_65mas: { label: "% de 65 y más años", short: "% ≥65", dec: 1 },
        pct_espanola: { label: "% población española", short: "% españoles", dec: 1 },
        pct_unipersonales: { label: "% hogares unipersonales", short: "% unipers.", dec: 1 },
    };
    var TABLE_INE = ["renta_persona", "edad_media", "pct_65mas", "pct_espanola"];

    var st = {
        provinces: [], munis: {}, data: null, prov: null, muni: null,
        map: null, layer: null, geo: {}, selected: null, started: false,
        sort: { col: "census", asc: false }, mesaSort: { col: "id", asc: true },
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

    // ── Selectores ──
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

    // ── Cálculos por sección ──
    function partyOrder(data) {
        var tot = data.parties.map(function () { return 0; });
        data.sections.forEach(function (s) { Object.keys(s.votes).forEach(function (i) { tot[i] += s.votes[i]; }); });
        return tot.map(function (v, i) { return { i: i, v: v }; }).sort(function (a, b) { return b.v - a.v; });
    }

    function rowFor(s, top) {
        var valid = s.voters - s.null;
        var best = null;
        Object.keys(s.votes).forEach(function (i) { if (!best || s.votes[i] > s.votes[best]) best = i; });
        var sorted = Object.keys(s.votes).map(function (i) { return s.votes[i]; }).sort(function (a, b) { return b - a; });
        var r = {
            key: s.cusec, code: s.district + "-" + s.section, mesas: s.mesas, census: s.census,
            voters: s.voters, valid: valid,
            part: share(s.voters, s.census),
            a0: s.avances ? s.avances[0] : null, a1: s.avances ? s.avances[1] : null,
            winner: best != null ? +best : null,
            margin: sorted.length > 1 ? share(sorted[0] - sorted[1], valid) : (sorted.length ? 10000 : null),
            ine: s.ine || {}, sv: s.votes,
        };
        top.forEach(function (p) { r["p" + p.i] = share(s.votes[p.i] || 0, valid); });
        TABLE_INE.concat(Object.keys(INE_FIELDS)).forEach(function (k) { r[k] = s.ine ? s.ine[k] : null; });
        return r;
    }

    // ── Tablas ──
    function drawTable(sel, cols, rows, sort, rowAttrs) {
        var thead = $(sel + " thead"), tbody = $(sel + " tbody");
        function paint() {
            rows.sort(function (a, b) {
                var va = a[sort.col], vb = b[sort.col];
                if (va == null) return 1;
                if (vb == null) return -1;
                var r = typeof va === "string" ? va.localeCompare(vb, "es") : va - vb;
                return sort.asc ? r : -r;
            });
            thead.innerHTML = "<tr>" + cols.map(function (c) {
                var arrow = sort.col === c.id ? (sort.asc ? " ▲" : " ▼") : "";
                return '<th data-sort="' + c.id + '" title="' + esc(c.title || c.label) + '" style="cursor:pointer;' + (c.left ? "text-align:left" : "") + '">' + c.label + arrow + "</th>";
            }).join("") + "</tr>";
            tbody.innerHTML = rows.map(function (r) {
                return "<tr" + (rowAttrs ? rowAttrs(r) : "") + ">" + cols.map(function (c) { return c.html(r); }).join("") + "</tr>";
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

    function renderSections() {
        var d = st.data, top = st.top.slice(0, 6);
        var rows = d.sections.map(function (s) { return rowFor(s, top); });
        st.rows = {};
        rows.forEach(function (r) { st.rows[r.key] = r; });
        var cols = [
            { id: "code", label: "Sección", title: "Distrito-sección", left: true, html: function (r) { return td(esc(r.code), "text-align:left"); } },
            { id: "mesas", label: "Mesas", html: function (r) { return td(fmt(r.mesas)); } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "part", label: "Partic. %", title: "Participación del recuento provisional", html: function (r) { return td(pct100(r.part)); } },
            { id: "a0", label: (CFG.avance_labels || [])[0] || "Av. 1", title: "Participación en el primer avance", html: function (r) { return td(pct100(r.a0)); } },
            { id: "a1", label: (CFG.avance_labels || [])[1] || "Av. 2", title: "Participación en el segundo avance", html: function (r) { return td(pct100(r.a1)); } },
            { id: "winnerName", label: "1.ª fuerza", left: true, html: function (r) {
                var p = r.winner != null ? d.parties[r.winner] : null;
                return td(p ? dot(p.color) + esc(p.siglas) : "—", "text-align:left;white-space:nowrap");
            } },
            { id: "margin", label: "Ventaja", title: "Ventaja sobre la segunda fuerza (puntos)", html: function (r) { return td(pct100(r.margin)); } },
        ];
        rows.forEach(function (r) { r.winnerName = r.winner != null ? d.parties[r.winner].siglas : null; });
        top.forEach(function (p) {
            var party = d.parties[p.i];
            cols.push({ id: "p" + p.i, label: dot(party.color) + esc(party.siglas) + " %", title: "% de voto válido a " + party.siglas,
                html: function (r) { return td(pct100(r["p" + p.i])); } });
        });
        TABLE_INE.forEach(function (k) {
            cols.push({ id: k, label: esc(INE_FIELDS[k].short), title: INE_FIELDS[k].label + " (INE)",
                html: function (r) { return td(r[k] != null ? num(r[k], INE_FIELDS[k].dec) : "—"); } });
        });
        drawTable("#sc-table", cols, rows, st.sort, function (r) {
            return ' data-key="' + r.key + '"' + (r.key === st.selected ? ' class="an-selected"' : "");
        });
        $("#sc-count").textContent = "(" + fmt(rows.length) + ")";
    }

    function renderMesas() {
        var d = st.data, top = st.top.slice(0, 6);
        var list = d.mesas.filter(function (m) { return !st.selected || m.cusec === st.selected; });
        var title = st.selected ? "Mesas de la sección " + st.rows[st.selected].code : "Mesas del municipio";
        $("#sc-mesas-title").innerHTML = esc(title) + ' <small>(' + fmt(list.length) + (st.selected ? "" : " · pulsa una sección para filtrar") + ")</small>";
        var rows = list.map(function (m) {
            var valid = m.voters - m.null;
            var r = { id: m.id, census: m.census, voters: m.voters, part: share(m.voters, m.census),
                a0: m.avances ? m.avances[0] : null, a1: m.avances ? m.avances[1] : null,
                blank: share(m.blank, valid), nul: share(m.null, m.voters) };
            top.forEach(function (p) { r["p" + p.i] = share(m.votes[p.i] || 0, valid); });
            return r;
        });
        var cols = [
            { id: "id", label: "Mesa", title: "Distrito-sección-mesa", left: true, html: function (r) { return td(esc(r.id), "text-align:left"); } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "voters", label: "Votantes", html: function (r) { return td(fmt(r.voters)); } },
            { id: "part", label: "Partic. %", html: function (r) { return td(pct100(r.part)); } },
            { id: "a0", label: (CFG.avance_labels || [])[0] || "Av. 1", html: function (r) { return td(pct100(r.a0)); } },
            { id: "a1", label: (CFG.avance_labels || [])[1] || "Av. 2", html: function (r) { return td(pct100(r.a1)); } },
            { id: "blank", label: "Blanco %", title: "% de voto en blanco sobre voto válido", html: function (r) { return td(pct100(r.blank)); } },
            { id: "nul", label: "Nulo %", title: "% de voto nulo sobre votantes", html: function (r) { return td(pct100(r.nul)); } },
        ];
        top.forEach(function (p) {
            var party = d.parties[p.i];
            cols.push({ id: "p" + p.i, label: dot(party.color) + esc(party.siglas) + " %", html: function (r) { return td(pct100(r["p" + p.i])); } });
        });
        if (!rows.length) { message("#sc-mesas", "Sin mesas"); return; }
        drawTable("#sc-mesas", cols, rows, st.mesaSort);
    }

    function renderSummary() {
        var d = st.data, s = d.summary, ineM = d.ine_municipality || {};
        var name = ($("#sc-muni").selectedOptions[0] || {}).textContent || "";
        var valid = d.sections.reduce(function (a, x) { return a + x.voters - x.null; }, 0);
        var lead = st.top[0] ? d.parties[st.top[0].i] : null;
        var withIne = d.sections.filter(function (x) { return x.ine; }).length;
        $("#sc-summary").innerHTML = "<strong>" + esc(name) + "</strong>: " + fmt(s.mesas) + " mesas en " + fmt(s.sections) +
            " secciones censales. " + (lead ? "Primera fuerza: " + dot(lead.color) + "<strong>" + esc(lead.siglas) + "</strong> con el " +
            pct100(share(st.top[0].v, valid)) + " % del voto válido. " : "") +
            "Indicadores del INE disponibles en " + fmt(withIne) + " de " + fmt(d.sections.length) + " secciones.";
        var meta = d.ine || {}, yr = (meta.year || {});
        var kpis = [
            ["Censo", fmt(s.census)],
            ["Votantes", fmt(s.voters)],
            ["Participación", pct100(share(s.voters, s.census)) + " %"],
            ["Renta neta media por persona" + (yr.renta_persona ? " (" + yr.renta_persona + ")" : ""), ineM.renta_persona != null ? num(ineM.renta_persona, 0) + " €" : "—"],
            ["Edad media" + (yr.edad_media ? " (" + yr.edad_media + ")" : ""), ineM.edad_media != null ? num(ineM.edad_media, 1) : "—"],
            ["Población española" + (yr.pct_espanola ? " (" + yr.pct_espanola + ")" : ""), ineM.pct_espanola != null ? num(ineM.pct_espanola, 1) + " %" : "—"],
        ];
        $("#sc-kpis").innerHTML = kpis.map(function (k) {
            return '<div class="sc-kpi"><span>' + esc(k[0]) + "</span><strong>" + esc(k[1]) + "</strong></div>";
        }).join("");
        if (meta.source) $("#sc-ine-src").textContent = meta.source + (yr.renta_persona ? " (datos de " + yr.renta_persona + ")" : "");
    }

    // ── Mapa ──
    function initMap() {
        if (st.map) return;
        var touch = window.matchMedia("(max-width: 760px) and (pointer: coarse)").matches;
        st.map = L.map("sc-map", { center: [40.4, -3.7], zoom: 11, dragging: !touch, tap: !touch });
        var token = CFG.mapbox_token || "";
        if (token) {
            L.tileLayer("https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=" + encodeURIComponent(token), {
                maxZoom: 18, attribution: '© <a href="https://www.mapbox.com/">Mapbox</a> © <a href="https://www.openstreetmap.org/">OSM</a> · INE',
            }).addTo(st.map);
        } else {
            L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
                maxZoom: 18, attribution: "© CARTO © OSM · INE",
            }).addTo(st.map);
        }
    }

    var RAMP = ["#0d2b36", "#12485a", "#17657d", "#1f84a0", "#2ea3bf", "#4dc9e6", "#9be6f5"];

    function metricValue(r, metric, party) {
        if (!r) return null;
        if (metric === "participation") return r.part;
        if (metric === "party") return share(r.sv[party] || 0, r.valid);
        return r[metric];
    }

    function quantiles(values) {
        var v = values.filter(function (x) { return x != null; }).sort(function (a, b) { return a - b; });
        if (!v.length) return null;
        var q = [];
        for (var i = 1; i < RAMP.length; i++) q.push(v[Math.floor(i / RAMP.length * (v.length - 1))]);
        return { breaks: q, min: v[0], max: v[v.length - 1] };
    }

    function colorFor(v, scale) {
        if (v == null || !scale) return "#2a3440";
        for (var i = 0; i < scale.breaks.length; i++) if (v <= scale.breaks[i]) return RAMP[i];
        return RAMP[RAMP.length - 1];
    }

    function fmtMetric(v, metric) {
        if (v == null) return "—";
        if (metric === "participation" || metric === "party") return pct100(v) + " %";
        var f = INE_FIELDS[metric];
        return num(v, f ? f.dec : 0) + (metric.indexOf("renta") === 0 ? " €" : metric.indexOf("pct") === 0 ? " %" : "");
    }

    function renderMap(fit) {
        var d = st.data, geo = st.geo[st.prov];
        if (!d || !geo || !st.map) return;
        var metric = $("#sc-metric").value, party = +$("#sc-party").value;
        var feats = geo.features.filter(function (f) { return f.properties.c.slice(0, 5) === st.muni; });
        var scale = null;
        if (metric !== "winner") scale = quantiles(feats.map(function (f) { return metricValue(st.rows[f.properties.c], metric, party); }));
        if (st.layer) st.map.removeLayer(st.layer);
        st.layer = L.geoJSON({ type: "FeatureCollection", features: feats }, {
            style: function (f) {
                var r = st.rows[f.properties.c], fill;
                if (metric === "winner") {
                    var p = r && r.winner != null ? d.parties[r.winner] : null;
                    fill = p ? p.color : "#2a3440";
                    var op = r && r.margin != null ? Math.min(0.9, 0.35 + r.margin / 10000 * 1.6) : 0.25;
                    return { color: "#0A0F14", weight: f.properties.c === st.selected ? 3 : 0.6, fillColor: fill, fillOpacity: op };
                }
                fill = colorFor(metricValue(r, metric, party), scale);
                return { color: "#0A0F14", weight: f.properties.c === st.selected ? 3 : 0.6, fillColor: fill, fillOpacity: 0.85 };
            },
            onEachFeature: function (f, layer) {
                var r = st.rows[f.properties.c];
                var html = "<strong>Sección " + esc(r ? r.code : f.properties.c.slice(5)) + "</strong>";
                if (r) {
                    var p = r.winner != null ? d.parties[r.winner] : null;
                    html += "<br>Mesas: " + r.mesas + " · Censo: " + fmt(r.census) + "<br>Participación: " + pct100(r.part) + " %" +
                        (p ? "<br>1.ª fuerza: " + esc(p.siglas) + " (ventaja " + pct100(r.margin) + " pts)" : "");
                    if (metric !== "winner" && metric !== "participation") html += "<br>" + esc($("#sc-metric").selectedOptions[0].textContent) +
                        (metric === "party" ? " " + esc(d.parties[party].siglas) : "") + ": " + fmtMetric(metricValue(r, metric, party), metric);
                } else {
                    html += "<br>Sin mesas en el fichero";
                }
                layer.bindTooltip(html, { sticky: true });
                layer.on("click", function () { select(f.properties.c, false); });
            },
        }).addTo(st.map);
        if (fit && feats.length) st.map.fitBounds(st.layer.getBounds(), { padding: [10, 10] });
        renderLegend(metric, scale, party);
    }

    function renderLegend(metric, scale, party) {
        var d = st.data, el = $("#sc-legend");
        if (metric === "winner") {
            var seen = {};
            Object.keys(st.rows).forEach(function (k) { var w = st.rows[k].winner; if (w != null) seen[w] = (seen[w] || 0) + 1; });
            el.innerHTML = '<span class="map-legend-title">Primera fuerza por sección</span>' + Object.keys(seen)
                .sort(function (a, b) { return seen[b] - seen[a]; }).map(function (i) {
                    return '<span class="map-legend-item"><span class="map-legend-dot" style="background:' + esc(d.parties[i].color) + '"></span>' +
                        esc(d.parties[i].siglas) + " (" + seen[i] + ")</span>";
                }).join("") + '<span class="map-legend-item" style="color:var(--text-muted)">Más intenso = más ventaja</span>';
            return;
        }
        if (!scale) { el.innerHTML = '<span class="map-legend-title">Sin datos para esta magnitud</span>'; return; }
        var title = $("#sc-metric").selectedOptions[0].textContent + (metric === "party" ? " · " + d.parties[party].siglas : "");
        var prev = scale.min;
        el.innerHTML = '<span class="map-legend-title">' + esc(title) + " (septiles)</span>" + RAMP.map(function (c, i) {
            var hi = i < scale.breaks.length ? scale.breaks[i] : scale.max;
            var txt = fmtMetric(prev, metric) + " – " + fmtMetric(hi, metric);
            prev = hi;
            return '<span class="map-legend-item"><span class="map-legend-dot" style="background:' + c + '"></span>' + esc(txt) + "</span>";
        }).join("");
    }

    // ── Interacción ──
    function select(cusec, fromTable) {
        st.selected = st.selected === cusec ? null : cusec;
        renderSections();
        renderMesas();
        if (st.layer) st.layer.setStyle(st.layer.options.style);
        if (st.selected && !fromTable) {
            var tr = $('#sc-table tr[data-key="' + cusec + '"]');
            if (tr) tr.scrollIntoView({ block: "nearest" });
        }
        if (st.selected && fromTable && st.layer) {
            st.layer.eachLayer(function (l) { if (l.feature.properties.c === cusec) st.map.fitBounds(l.getBounds(), { maxZoom: 15 }); });
        }
    }

    function fillParties() {
        var d = st.data;
        $("#sc-party").innerHTML = st.top.map(function (p) {
            return '<option value="' + p.i + '">' + esc(d.parties[p.i].siglas) + "</option>";
        }).join("");
    }

    function loadMuni(muni, fit) {
        st.muni = muni;
        st.selected = null;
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
            st.top = partyOrder(st.data);
            fillParties();
            renderSections();
            renderMesas();
            renderSummary();
            initMap();
            st.map.invalidateSize();
            renderMap(fit !== false);
        }).catch(function (e) {
            $("#sc-summary").textContent = e.message || "No se pudieron cargar las mesas.";
            message("#sc-table", "Sin datos");
            $("#sc-kpis").innerHTML = "";
        });
    }

    function changeProvince(prov, preferredMuni) {
        st.prov = prov;
        return fillMunis(prov, preferredMuni).then(function (muni) { if (muni) return loadMuni(muni); });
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

    $("#sc-province").addEventListener("change", function () { changeProvince(this.value); });
    $("#sc-muni").addEventListener("change", function () { loadMuni(this.value); });
    $("#sc-metric").addEventListener("change", function () {
        $("#sc-party").style.display = this.value === "party" ? "" : "none";
        renderMap(false);
    });
    $("#sc-party").addEventListener("change", function () { renderMap(false); });
    $("#sc-table tbody").addEventListener("click", function (ev) {
        var tr = ev.target.closest("tr[data-key]");
        if (tr) select(tr.getAttribute("data-key"), true);
    });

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
