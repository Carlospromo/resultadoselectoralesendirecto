/* ============================================================
   Elecciones Generales 2026 (Congreso) – motor del panel
   Los datos llegan de nuestro servidor (/api/data, /api/prev y
   /api/municipalities/<prov>), nunca directamente de la API oficial.
   ============================================================ */

(function () {
    "use strict";

    var CFG = JSON.parse(document.getElementById("app-config").textContent);
    var Y = String(CFG.year), YP = String(CFG.prev_year);

    var state = {
        cur: null,          // datos en directo
        prev: null,         // convocatoria anterior
        envio: null,
        muni: {},           // prov -> {envio, current, prev}
        muniGeo: {},        // prov -> GeoJSON
        provinceGeo: null,
        autoRefresh: true,
        countdown: CFG.refresh_interval,
        map: null,
        geoLayer: null,
        mapViewKey: "",
        lastSeatAll: false,
    };

    // ── Utilidades ──
    var $ = function (s) { return document.querySelector(s); };
    var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
    function fmt(n) { return n != null ? Number(n).toLocaleString("es-ES") : "—"; }
    function pct(v) { return v != null ? (v / 100).toFixed(2).replace(".", ",") : "—"; }
    function sign(n) { return n > 0 ? "+" : ""; }
    function clsVar(v) { return v > 0 ? "var-positive" : v < 0 ? "var-negative" : "var-neutral"; }
    function clsDelta(v) { return v > 0 ? "kpi-delta-pos" : v < 0 ? "kpi-delta-neg" : ""; }
    function pp(diff) { return sign(diff) + (diff / 100).toFixed(2).replace(".", ",") + " pp"; }
    function dot(color) { return '<span class="party-dot" style="background:' + esc(color) + '"></span>'; }
    function hasResults(t) { return !!(t && t.parties && t.parties.length); }

    /** Territorio de un conjunto de datos. scope: "" (España), "c:08", "p:28". */
    function terr(data, scope) {
        if (!data) return null;
        if (!scope) return data.national;
        var code = scope.slice(2);
        return (scope[0] === "c" ? data.communities : data.provinces)[code] || null;
    }

    /**
     * 2023 comparable con 2026. Los totales de 2023 de la API incluyen a los residentes
     * en el extranjero (CERA); los de 2026 durante la jornada solo las mesas, es decir,
     * residentes en España. Mientras 2026 no incluya el CERA se compara con el 2023 de
     * residentes (censo, participación y abstención); el resto de campos no cambia.
     */
    function comparable(c, p) {
        if (!p || !p.cer || !c) return p;
        var mesasCensus = c.constitucion && c.constitucion.census;
        var curHasCera = mesasCensus > 0 && c.census > mesasCensus * 1.005;
        if (curHasCera) return p;
        var out = {};
        for (var k in p) out[k] = p[k];
        out.census = p.cer.census; out.total_voters = p.cer.total_voters;
        out.participation_pct = p.cer.participation_pct; out.abstention_pct = p.cer.abstention_pct;
        out.residentes = true;
        return out;
    }
    function ypLabel(p) { return YP + (p && p.residentes ? " (residentes)" : ""); }

    /** Une las candidaturas de las dos convocatorias por familia (key). */
    function mergeParties(cur, prev) {
        var rows = [], idx = {};
        (cur || []).forEach(function (p) {
            idx[p.key] = rows.length;
            rows.push({ key: p.key, siglas: p.siglas, color: p.color, prevSiglas: "",
                pctC: p.pct, votesC: p.votes, seatsC: p.seats || 0, pctP: 0, votesP: 0, seatsP: 0 });
        });
        (prev || []).forEach(function (p) {
            var r = rows[idx[p.key]];
            if (r) {
                r.pctP = p.pct; r.votesP = p.votes; r.seatsP = p.seats || 0;
                if (p.siglas !== r.siglas) r.prevSiglas = p.siglas;
            } else {
                rows.push({ key: p.key, siglas: p.siglas, color: p.color, prevSiglas: "",
                    pctC: 0, votesC: 0, seatsC: 0, pctP: p.pct, votesP: p.votes, seatsP: p.seats || 0 });
            }
        });
        return rows;
    }

    // ── Carga de datos ──
    function getJSON(path) {
        return fetch(CFG.api_base + path, { headers: { Accept: "application/json" } })
            .then(function (r) {
                return r.json().then(function (j) { return { ok: r.ok, json: j }; }, function () {
                    // respuesta que no es JSON: normalmente la plataforma mientras el servicio arranca
                    return { ok: false, json: { error: "El servidor no está disponible (HTTP " + r.status + "). Puede estar reiniciándose; se reintenta solo." } };
                });
            });
    }

    function fetchLive() {
        return getJSON("/api/data").then(function (res) {
            if (!res.ok || !res.json.data) {
                if (!state.cur) {
                    var why = (res.json.hints && res.json.hints[0]) || res.json.detail || "";
                    showStatus("waiting", (res.json.error || "Sin datos todavía") + (why ? " · " + why : ""));
                }
                return;
            }
            var d = res.json.data;
            var changed = state.envio !== d.envio || !state.cur;
            state.cur = d;
            state.stale = !!res.json.stale;
            if (changed) {
                state.envio = d.envio;
                state.muni = {};   // los municipios son de un envío concreto
            }
            $("#live-badge").style.display = d.phase === "escrutinio" ? "flex" : "none";
            updateStatus();
            if (changed) { safeRender(); fetchHistory(); }
            else if (state.histPending) fetchHistory();   // aún se están recuperando envíos antiguos
        }).catch(function (e) {
            console.error("Error de carga:", e);
            if (!state.cur) showStatus("error", "No se pudo contactar con el servidor de la web. Reintentando…");
            else showStatus("waiting", "Conexión interrumpida: se muestra el último dato recibido. Reintentando…");
        });
    }

    function fetchPrev() {
        if (state.prev || state.prevLoading) return;
        state.prevLoading = true;
        getJSON("/api/prev").then(function (res) {
            state.prevLoading = false;
            if (res.ok && res.json.data) { state.prev = res.json.data; state.partHist = res.json.participation_history || null; safeRender(); }
        }).catch(function () { state.prevLoading = false; });
    }

    /** Municipios de una provincia (se piden una vez por envío). */
    function loadMuni(prov) {
        var m = state.muni[prov];
        if (m) return m.promise;
        var entry = { data: null };
        entry.promise = getJSON("/api/municipalities/" + prov).then(function (res) {
            if (!res.ok) throw new Error(res.json.error || "sin datos");
            entry.data = res.json;
            ["current", "prev"].forEach(function (k) {
                var idx = {};
                ((res.json[k] || {}).municipalities || []).forEach(function (x) { idx[x.code] = x; });
                entry[k] = idx;
                var didx = {};
                ((res.json[k] || {}).districts || []).forEach(function (x) { didx[x.code + "-" + x.district] = x; });
                entry["d" + k] = didx;
            });
            return entry;
        }).catch(function (e) { delete state.muni[prov]; throw e; });
        state.muni[prov] = entry;
        return entry.promise;
    }

    function loadDistrictGeo(prov) {
        var key = "d" + prov;
        if (state.muniGeo[key]) return Promise.resolve(state.muniGeo[key]);
        return fetch(CFG.geo_districts + prov + ".geojson").then(function (r) { return r.json(); })
            .then(function (g) { state.muniGeo[key] = g; return g; });
    }

    /** Limita un selector de provincia a las que tienen distritos (o lo restaura). */
    function restrictToDistrictProvs(sel, on) {
        Array.prototype.forEach.call(sel.options, function (o) {
            o.hidden = o.disabled = on && o.value !== "" && CFG.district_provinces.indexOf(o.value) < 0;
        });
        if (on && CFG.district_provinces.indexOf(sel.value) < 0) sel.value = "28";
    }

    function loadMuniGeo(prov) {
        if (state.muniGeo[prov]) return Promise.resolve(state.muniGeo[prov]);
        return fetch(CFG.geo_municipalities + prov + ".geojson").then(function (r) { return r.json(); })
            .then(function (g) { state.muniGeo[prov] = g; return g; });
    }

    // ── Estado / avisos ──
    function showStatus(type, msg) {
        var el = $("#api-status");
        el.style.display = "flex";
        el.className = "api-status api-status--" + type;
        el.querySelector(".api-status-text").textContent = msg;
    }

    function updateStatus() {
        var d = state.cur;
        if (!d) return;
        if (state.stale) {
            showStatus("waiting", "Sin conexión con la fuente oficial: se muestra el último dato recibido.");
        } else if (d.phase === "previo") {
            showStatus("info", "El escrutinio aún no ha comenzado (cierre de urnas a las 20:00; resultados desde las 21:00). " +
                "Mientras tanto se muestran los avances de participación y los resultados de " + YP + ".");
        } else if (d.phase === "final") {
            showStatus("info", "Escrutinio provisional completado al 100 %.");
        } else {
            $("#api-status").style.display = "none";
        }
    }

    function safeRender() {
        try { renderAll(); } catch (e) { console.error("Error al pintar:", e); }
        // Enlaces con ancla (#sec-mapa): se recoloca una vez pintados los paneles
        if (!state.anchored && state.cur && state.prev) {
            state.anchored = true;
            var target = window.location.hash && document.getElementById(window.location.hash.slice(1));
            if (target) setTimeout(function () { target.scrollIntoView(); }, 300);
        }
    }

    function renderAll() {
        if (!state.cur) return;
        populateSelects();
        renderMeta();
        renderKPIs();
        renderJornada();
        renderMesas();
        renderAvances();
        renderAnalysis();
        renderDetail();
        renderChart();
        renderLastSeat();
        renderComparison();
        renderMap();
    }

    // ── Cabecera y KPI ──
    function renderMeta() {
        var d = state.cur, ts = d.timestamp || "";
        $("#envio-label").textContent = "Envío #" + d.envio;
        if (ts.length === 10) {
            $("#timestamp-label").textContent = ts.substr(4, 2) + "/" + ts.substr(2, 2) + " " +
                ts.substr(6, 2) + ":" + ts.substr(8, 2);
        }
    }

    function lastAvance(t) {
        var a = (t && t.avances) || [];
        for (var i = a.length - 1; i >= 0; i--) if (a[i] > 0) return { pct: a[i], label: CFG.avance_labels[i] || "" };
        return null;
    }

    function setDelta(kpiId, text, cls) {
        var box = $("#" + kpiId), el = box.querySelector(".kpi-delta");
        if (!el) { el = document.createElement("div"); box.appendChild(el); }
        el.className = "kpi-delta " + (cls || "");
        el.textContent = text;
    }

    function renderKPIs() {
        var c = state.cur.national, p = comparable(c, state.prev && state.prev.national);
        var counting = state.cur.phase !== "previo";
        var av = !counting ? lastAvance(c) : null;
        var part = counting ? c.participation_pct : (av ? av.pct : null);

        $("#v-escrutado").textContent = pct(c.scrutiny_pct);
        $("#bar-escrutado").style.width = (c.scrutiny_pct / 100) + "%";
        $("#v-participacion").textContent = pct(part);
        $("#bar-participacion").style.width = ((part || 0) / 100) + "%";
        $("#kpi-participacion .kpi-label").textContent = av ? "Participación (avance " + av.label + ")" : "Participación";
        $("#v-censo").textContent = fmt(c.census);
        $("#v-abstencion").textContent = counting ? pct(c.abstention_pct) : "—";
        $("#v-nulos").textContent = counting ? pct(c.nulos_pct) : "—";
        $("#v-blancos").textContent = counting ? pct(c.blancos_pct) : "—";

        if (!p) return;
        var dc = c.census - p.census;
        setDelta("kpi-censo", ypLabel(p) + ": " + fmt(p.census) + " (" + sign(dc) + fmt(dc) + ")", clsDelta(dc));
        [["kpi-participacion", "participation_pct"], ["kpi-abstencion", "abstention_pct"],
         ["kpi-nulos", "nulos_pct"], ["kpi-blancos", "blancos_pct"]].forEach(function (k) {
            if (counting) {
                var diff = c[k[1]] - p[k[1]];
                setDelta(k[0], (k[1].indexOf("part") === 0 || k[1].indexOf("abst") === 0 ? ypLabel(p) : YP) + ": " + pct(p[k[1]]) + "% (" + pp(diff) + ")", clsDelta(diff));
            } else {
                setDelta(k[0], YP + " (final" + (p.residentes && (k[1].indexOf("part") === 0 || k[1].indexOf("abst") === 0) ? ", residentes" : "") + "): " + pct(p[k[1]]) + "%", "");
            }
        });
    }

    // ── Avances de participación ──
    function renderAvances() {
        var d = state.cur, n = d.national, panel = $("#panel-avances");
        var av = n.avances || [];
        var any = av.some(function (x) { return x > 0; });
        // Se muestra durante la jornada; con el escrutinio en marcha deja de ser relevante.
        if (d.phase !== "previo" && !any) { panel.style.display = "none"; return; }
        panel.style.display = d.phase === "previo" || any ? "" : "none";
        $("#avances-badge").textContent = any ? "Datos oficiales" : "Aún sin datos";

        var html = '<div class="province-kpis" style="grid-template-columns:repeat(' + av.length + ',1fr);">';
        av.forEach(function (v, i) {
            html += '<div class="province-kpi"><div class="province-kpi-val">' + (v > 0 ? pct(v) + "<small>%</small>" : "—") +
                '</div><div class="province-kpi-label">Avance de las ' + esc(CFG.avance_labels[i] || (i + 1)) + ' · España</div>' +
                prevAvance(v, (n.avances_prev || [])[i]) + "</div>";
        });
        html += "</div>";
        if (any) {
            var list = Object.keys(d.communities).map(function (k) { return d.communities[k]; })
                .sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });
            html += '<div class="avances-grid">';
            list.forEach(function (c) {
                var vals = (c.avances || []).map(function (v) { return v > 0 ? pct(v) + "%" : "—"; }).join(" · ");
                // diferencia del último avance con el de 2023 a la misma hora, si se conoce
                var av = c.avances || [], pv = c.avances_prev || [];
                for (var k = av.length - 1; k >= 0; k--) {
                    if (av[k] > 0) {
                        if (pv[k] > 0) vals += ' <span class="' + clsVar(av[k] - pv[k]) + '">(' + pp(av[k] - pv[k]) + ")</span>";
                        break;
                    }
                }
                html += '<div class="avances-row"><span>' + esc(c.name) + "</span><span>" + vals + "</span></div>";
            });
            html += "</div>";
        }
        html += historyTable();
        $("#avances-body").innerHTML = html;
    }

    // ── La jornada (antes del escrutinio) ──
    function madridNow() {
        // "2026-11-29 13:05:00" en hora peninsular, leído como si fuera UTC para poder restar
        try {
            var s = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
                hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date());
            return Date.parse(s.replace(" ", "T") + "Z");
        } catch (e) { return Date.now(); }
    }
    function renderJornada() {
        var panel = $("#panel-jornada");
        if (!state.cur || state.cur.phase !== "previo") { panel.style.display = "none"; return; }
        panel.style.display = "";
        var n = state.cur.national, p = comparable(n, state.prev && state.prev.national), now = madridNow();
        var steps = CFG.schedule.map(function (s) { return { time: s.time, label: s.label, at: Date.parse(CFG.election_date + "T" + s.time + ":00Z") }; });
        var next = steps.filter(function (s) { return s.at > now; })[0];
        var badge = "Esperando los primeros resultados";
        if (next) {
            var mins = Math.round((next.at - now) / 60000), h = Math.floor(mins / 60), d = Math.floor(h / 24);
            badge = "Faltan " + (d ? d + " d " : "") + (h % 24 ? (h % 24) + " h " : "") + (mins % 60) + " min · " + next.label.toLowerCase();
        }
        $("#jornada-badge").textContent = badge;

        var html = '<div class="jornada-steps">';
        steps.forEach(function (s) {
            var cls = s.at <= now ? "done" : (s === next ? "next" : "");
            html += '<div class="jornada-step ' + cls + '"><span class="jornada-time">' + esc(s.time) + "</span><span>" + esc(s.label) + "</span></div>";
        });
        html += '</div><div class="province-kpis" style="margin-top:14px;">';
        html += kpiBox("Electores llamados a votar", n.census, p && p.census, false, ypLabel(p));
        html += kpiBox("Mesas electorales", n.mesas, null, false);
        html += kpiBox("Mesas constituidas", n.mesas_constituidas > 0 ? n.mesas_constituidas : null, null, false);
        html += kpiBox("Escaños en juego", n.total_seats, null, false);
        html += kpiBox("Mayoría absoluta", Math.floor(n.total_seats / 2) + 1, null, false);
        html += kpiBox("Circunscripciones", Object.keys(state.cur.provinces).length, null, false);
        html += '</div><p class="an-note">Hasta que empiece el recuento puedes consultar ya los resultados de ' + YP +
            ' por <a href="#sec-territorio">territorio</a>, el <a href="#sec-mapa">mapa</a> por provincias, municipios y distritos, ' +
            'la <a href="#sec-comparativa">tabla completa</a> y el <a href="#panel-analysis">análisis de participación</a>. ' +
            "Los avances de participación aparecerán aquí a las " + esc(CFG.avance_labels.join(" y a las ")) + ".</p>";
        $("#jornada-body").innerHTML = html;
    }

    /** Serie histórica de participación (CER) para España o la comunidad elegida arriba. */
    function historyTable() {
        var H = state.partHist;
        if (!H || !H.elections) return "";
        var scope = $("#global-scope").value, cur = state.cur.national, name = "España", series = H.national;
        var code = scope.indexOf("c:") === 0 ? scope.slice(2) : scope.indexOf("p:") === 0 ? (state.cur.provinces[scope.slice(2)] || {}).community_code : "";
        if (code && state.cur.communities[code] && H.communities[code]) {
            cur = state.cur.communities[code]; name = cur.name; series = H.communities[code];
        }
        var av = cur.avances || [];
        var fin = cur.censo_escrutado > 0 ? cur.participation_pct : null;
        var now = [av[0] > 0 ? av[0] : null, av[1] > 0 ? av[1] : null, fin];
        function cell(v) { return "<td>" + (v == null ? "—" : pct(v) + "%") + "</td>"; }
        function diff(a, b) { return "<td" + (a != null && b != null ? ' class="' + clsVar(a - b) + '">' + pp(a - b) : ">—") + "</td>"; }
        var rows = "";
        H.elections.forEach(function (e) {
            var s = series[e.id];
            if (!s) return;
            rows += '<tr><td style="text-align:left;">' + esc(e.label) + "</td>" + cell(s[0]) + cell(s[1]) + cell(s[2]) + "</tr>";
        });
        rows += '<tr class="an-selected"><td style="text-align:left;"><strong>29N ' + Y + "</strong></td>" + cell(now[0]) + cell(now[1]) +
            "<td>" + (fin == null ? "—" : pct(fin) + "%" + (cur.scrutiny_pct < 10000 ? " *" : "")) + "</td></tr>";
        H.elections.slice().reverse().forEach(function (e) {
            var s = series[e.id];
            if (!s) return;
            rows += '<tr><td style="text-align:left;color:var(--text-muted);">' + Y + " − " + esc(e.label) + "</td>" + diff(now[0], s[0]) + diff(now[1], s[1]) + diff(now[2], s[2]) + "</tr>";
        });
        return '<h3 class="hist-title">Serie histórica · ' + esc(name) + '</h3><div class="comparison-table-wrap an-corr"><table class="an-table">' +
            '<thead><tr><th style="text-align:left;">Elecciones generales</th><th>14:00</th><th>18:00</th><th>Final</th></tr></thead><tbody>' + rows +
            '</tbody></table></div><p class="an-note">Participación sobre el censo de residentes en España, sin voto por correo en los avances. ' +
            "De 2015 solo hay dato nacional. Los avances de años anteriores proceden de una fuente secundaria (Wikipedia, que cita al Ministerio del Interior); " +
            "el final de 2023 está calculado con los datos oficiales. * Recuento aún en curso.</p>";
    }

    function prevAvance(v, pv) {
        if (!pv) return "";
        if (!(v > 0)) return '<div class="kpi-delta">' + YP + " a esa hora: " + pct(pv) + "%</div>";
        return '<div class="kpi-delta ' + clsDelta(v - pv) + '">' + YP + " a esa hora: " + pct(pv) + "% (" + pp(v - pv) + ")</div>";
    }

    // ── Selectores de territorio ──
    var selectsReady = false;
    function populateSelects() {
        if (selectsReady) return;
        selectsReady = true;
        var d = state.cur;
        var comms = Object.keys(d.communities).map(function (k) { return d.communities[k]; })
            .sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });
        var provs = Object.keys(d.provinces).map(function (k) { return d.provinces[k]; })
            .sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });

        function opt(parent, value, text) {
            var o = document.createElement("option"); o.value = value; o.textContent = text; parent.appendChild(o);
        }
        function group(sel, label) {
            var g = document.createElement("optgroup"); g.label = label; sel.appendChild(g); return g;
        }
        document.querySelectorAll(".scope-select").forEach(function (sel) {
            opt(sel, "", "España");
            var gc = group(sel, "Comunidades autónomas");
            comms.forEach(function (c) { opt(gc, "c:" + c.code, c.name); });
            var gp = group(sel, "Provincias");
            provs.forEach(function (p) { opt(gp, "p:" + p.code, p.name); });
        });
        opt($("#comparison-province"), "", "Seleccionar provincia");
        provs.forEach(function (p) {
            opt($("#map-province"), p.code, p.name);
            opt($("#an-province"), p.code, p.name);
            opt($("#ms-province"), p.code, p.name);
            opt($("#comparison-province"), p.code, p.name);
        });
        $("#ms-province").value = "28";
        // Antes del escrutinio el mapa arranca con la convocatoria anterior
        if (d.phase === "previo") $("#map-year").value = "prev";
        // Territorio inicial desde la URL (?t=p:28), para poder compartir enlaces
        var t = new URL(window.location.href).searchParams.get("t");
        if (t && /^[cp]:\d{2}$/.test(t)) {
            ["#global-scope", "#detail-scope", "#results-scope", "#comparison-scope"].forEach(function (s) { $(s).value = t; });
            if ($("#global-scope").selectedIndex < 0) t = "";
            if (t.indexOf("p:") === 0) {
                ["#map-province", "#comparison-province", "#an-province"].forEach(function (s) { $(s).value = t.slice(2); });
            }
            if (!t) ["#global-scope", "#detail-scope", "#results-scope", "#comparison-scope"].forEach(function (s) { $(s).value = ""; });
        }
    }

    // ── Análisis de participación frente a la convocatoria anterior ──
    var DIFF_COLORS = ["#C0392B", "#E59866", "#7F8C8D", "#76D7C4", "#1ABC9C"];
    function diffColor(d) {
        var v = d / 100;
        return DIFF_COLORS[v < -3 ? 0 : v < -1 ? 1 : v <= 1 ? 2 : v <= 3 ? 3 : 4];
    }

    /** Unidad de análisis: {id, name, census, p23, av[], part, parties (2023)}. */
    function unit(id, name, c, p) {
        return { id: id, name: name, census: c.census || 0,
            p23: p && p.total_voters > 0 ? p.participation_pct : null,
            av: c.avances || [], avp: c.avances_prev || [], part: c.total_voters > 0 ? c.participation_pct : null,
            parties: (p && p.parties) || [] };
    }
    function provUnits() {
        if (!state.cur || !state.prev) return [];
        return Object.keys(state.cur.provinces).map(function (code) {
            var c = state.cur.provinces[code];
            return unit(code, c.name, c, comparable(c, state.prev.provinces[code]));
        });
    }
    function commUnits() {
        if (!state.cur || !state.prev) return [];
        return Object.keys(state.cur.communities).map(function (code) {
            var c = state.cur.communities[code];
            return unit(code, c.name, c, comparable(c, state.prev.communities[code]));
        });
    }
    function muniUnits(entry) {
        var list = ((entry.data.current || entry.data.prev || {}).municipalities) || [];
        return list.map(function (x) { return unit(x.code, x.name, entry.current[x.code] || x, entry.prev[x.code]); });
    }
    function districtUnits(entry) {
        var names = {}, prevIdx = {};
        ((entry.data.current || entry.data.prev || {}).municipalities || []).forEach(function (m) { names[m.code] = m.name; });
        ((entry.data.prev || {}).districts || []).forEach(function (d) { prevIdx[d.code + "-" + d.district] = d; });
        return (((entry.data.current || entry.data.prev || {}).districts) || []).map(function (d) {
            var id = d.code + "-" + d.district;
            return unit(id, (names[d.code] || "") + " · " + d.name, d, prevIdx[id]);
        });
    }

    function measureLabel(m) {
        return m === "a0" ? "Avance de las " + CFG.avance_labels[0] : m === "a1" ? "Avance de las " + CFG.avance_labels[1] :
            m === "esc" ? "Participación del escrutinio" : "Participación final de " + YP;
    }
    function measureValue(u, m) {
        var v = m === "a0" ? u.av[0] : m === "a1" ? u.av[1] : m === "esc" ? u.part : u.p23;
        return v > 0 ? v : null;
    }
    /** "auto": escrutinio si lo hay; si no, el último avance con datos; si no, solo 2023. */
    function resolveMeasure(units, wanted) {
        if (wanted !== "auto") return wanted;
        var order = ["esc", "a1", "a0"];
        for (var i = 0; i < order.length; i++) {
            var n = 0;
            for (var j = 0; j < units.length; j++) if (measureValue(units[j], order[i]) != null && units[j].p23 != null) n++;
            if (n > 0 && n >= Math.min(5, units.length)) return order[i];
        }
        return "p23";
    }

    /**
     * Diferencial de cada unidad.
     *  · avances: valor − (participación final 2023 × R), con R = movilización media del conjunto.
     *  · escrutinio: participación 2026 − participación 2023.
     *  · p23: sin diferencial; se analiza el nivel de participación de 2023.
     */
    function computeDiff(units, m) {
        var valid = units.filter(function (u) { return measureValue(u, m) != null && u.p23 != null && u.census > 0; });
        if (!valid.length) return null;
        // Si se conoce el avance de 2023 a la misma hora (fichero estático), la comparación es directa.
        var k = m === "a0" ? 0 : m === "a1" ? 1 : -1, direct = false;
        if (k >= 0) {
            var known = valid.filter(function (u) { return u.avp[k] > 0; });
            if (known.length >= valid.length * 0.8) { valid = known; direct = true; }
        }
        var sw = 0, sv = 0, sp = 0;
        var sa = 0;
        valid.forEach(function (u) {
            sw += u.census; sv += u.census * measureValue(u, m); sp += u.census * u.p23;
            if (direct) sa += u.census * u.avp[k];
        });
        var ratio = sv / sp;
        var rows = valid.map(function (u) {
            var value = measureValue(u, m);
            var expected = m === "esc" ? u.p23 : m === "p23" ? null : direct ? u.avp[k] : u.p23 * ratio;
            var w = u.parties[0];
            return { id: u.id, name: u.name, census: u.census, p23: u.p23, value: value, expected: expected,
                diff: m === "p23" ? null : value - expected, y: m === "p23" ? value : value - expected,
                parties: u.parties, winner: w ? w.siglas : "", winnerColor: w ? w.color : "" };
        });
        return { measure: m, rows: rows, ratio: ratio, meanValue: sv / sw, meanP23: sp / sw, total: units.length,
            direct: direct, meanPrevAvance: direct ? sa / sw : null };
    }

    function share(row, key) {
        for (var i = 0; i < row.parties.length; i++) if (row.parties[i].key === key) return row.parties[i].pct;
        return 0;
    }
    /** Correlación de Pearson y pendiente, ponderadas por censo. x e y en centésimas. */
    function weightedStats(rows, key) {
        var sw = 0, mx = 0, my = 0;
        rows.forEach(function (r) { r._x = share(r, key); sw += r.census; mx += r.census * r._x; my += r.census * r.y; });
        mx /= sw; my /= sw;
        var sxx = 0, syy = 0, sxy = 0;
        rows.forEach(function (r) { var dx = r._x - mx, dy = r.y - my; sxx += r.census * dx * dx; syy += r.census * dy * dy; sxy += r.census * dx * dy; });
        if (sxx <= 0 || syy <= 0) return null;
        return { r: sxy / Math.sqrt(sxx * syy), slope: sxy / sxx, mx: mx, my: my };
    }
    function topParties(rows, limit) {
        var agg = {};
        rows.forEach(function (r) {
            r.parties.forEach(function (p) {
                var a = agg[p.key] || (agg[p.key] = { key: p.key, siglas: p.siglas, color: p.color, votes: 0 });
                a.votes += p.votes;
            });
        });
        var list = Object.keys(agg).map(function (k) { return agg[k]; }).sort(function (a, b) { return b.votes - a.votes; });
        var total = list.reduce(function (t, p) { return t + p.votes; }, 0);
        // Las candidaturas por debajo del 1 % solo aportan ruido a la correlación
        return list.filter(function (p, i) { return i < 3 || p.votes >= total * 0.01; }).slice(0, limit);
    }

    var anChart = null, anToken = 0;
    var corrSort = { col: "r", asc: false }, unitSort = { col: "y", asc: false };
    function dec(v, n) { return v.toFixed(n).replace(".", ","); }

    function anMessage(msg) {
        $("#an-summary").textContent = msg;
        if (anChart) { anChart.destroy(); anChart = null; }
        tableMessage("", "#an-corr-table");
        tableMessage("", "#an-units-table");
    }

    function renderAnalysis() {
        if (!state.cur) return;
        var level = $("#an-level").value, provSel = $("#an-province");
        provSel.style.display = level === "provinces" || level === "communities" ? "none" : "";
        // En distritos solo tienen sentido las provincias de las siete grandes ciudades
        restrictToDistrictProvs(provSel, level === "districts");
        if (level === "municipalities" && !provSel.value) provSel.value = "28";
        var token = ++anToken;

        if (level === "provinces" || level === "communities") {
            if (!state.prev) return anMessage("Cargando resultados de " + YP + "…");
            return level === "provinces" ? drawAnalysis(provUnits(), "provincias") : drawAnalysis(commUnits(), "comunidades");
        }
        var prov = provSel.value, cached = state.muni[prov];
        if (!cached || !cached.data) anMessage("Cargando datos municipales…");
        loadMuni(prov).then(function (entry) {
            if (token !== anToken) return;
            if (level === "districts") drawAnalysis(districtUnits(entry), "distritos");
            else drawAnalysis(muniUnits(entry), "municipios");
        }).catch(function () { if (token === anToken) anMessage("Datos municipales no disponibles en este momento."); });
    }

    function drawAnalysis(units, noun) {
        var wanted = $("#an-measure").value;
        var m = resolveMeasure(units, wanted);
        var res = computeDiff(units, m);
        var fallback = "";
        if ((!res || res.rows.length < 3) && m !== "p23") {
            fallback = "Todavía no hay datos de «" + measureLabel(m).toLowerCase() + "». ";
            m = "p23";
            res = computeDiff(units, m);
        } else if (wanted === "auto" && m === "p23") {
            fallback = "Aún no hay participación de " + Y + " (el primer avance llega a las " + CFG.avance_labels[0] + "). ";
        }
        if (fallback) fallback += "Mientras tanto se analiza solo " + YP + ": participación final frente al voto de cada candidatura. ";
        if (!res || res.rows.length < 3) {
            return anMessage("Todavía no hay datos suficientes de «" + measureLabel(m).toLowerCase() + "» en estos " + noun +
                ". Elige «Solo " + YP + "» para analizar la convocatoria anterior.");
        }
        var rows = res.rows, isLevel = m === "p23";
        var yName = isLevel ? "Participación " + YP + " (%)" : "Diferencial de participación (pp)";

        // Selector de candidatura (las más votadas de 2023 en este ámbito)
        var parties = topParties(rows, 12), sel = $("#an-party"), keep = sel.value;
        sel.innerHTML = "";
        parties.forEach(function (p) {
            var o = document.createElement("option"); o.value = p.key; o.textContent = "Voto " + YP + ": " + p.siglas; sel.appendChild(o);
        });
        sel.value = keep;
        if (sel.selectedIndex < 0 && parties.length) sel.value = parties[0].key;
        var key = sel.value, party = parties.filter(function (p) { return p.key === key; })[0];

        // Resumen
        var txt = (fallback ? '<span class="an-fallback">' + esc(fallback) + "</span>" : "") + "<strong>" + rows.length + "</strong> de " + res.total + " " + noun + " con dato · " + esc(measureLabel(m)) +
            ": <strong>" + pct(res.meanValue) + "%</strong> de media ponderada";
        if (res.direct) {
            txt += " · " + YP + " a la misma hora: " + pct(res.meanPrevAvance) + "% (<strong>" + pp(res.meanValue - res.meanPrevAvance) +
                "</strong>) · comparación directa hora a hora";
        } else if (m === "a0" || m === "a1") {
            txt += " · estimación relativa (no hay avance de " + YP + " cargado para este nivel)";
            txt += " · equivale al <strong>" + dec(res.ratio * 100, 1) + "%</strong> de la participación final de " +
                YP + " (" + pct(res.meanP23) + "%)";
        } else if (m === "esc") {
            txt += " · " + YP + ": " + pct(res.meanP23) + "% (<strong>" + pp(res.meanValue - res.meanP23) + "</strong>)";
        }
        $("#an-summary").innerHTML = txt;

        // Correlaciones por candidatura
        var corr = parties.map(function (p) {
            var st = weightedStats(rows, p.key);
            return { key: p.key, siglas: p.siglas, color: p.color, r: st ? st.r : null, slope: st ? st.slope * 10 : null };
        });
        drawTable("#an-corr-table", [
            { id: "siglas", label: "Voto " + YP, left: true, html: function (r) { return '<td style="text-align:left;">' + dot(r.color) + " " + esc(r.siglas) + "</td>"; } },
            { id: "r", label: "Correlación", html: function (r) {
                return td(r.r == null ? "—" : sign(r.r) + dec(r.r, 2), r.r == null ? "" : clsVar(Math.abs(r.r) < 0.1 ? 0 : r.r)); } },
            { id: "slope", label: (isLevel ? "pts" : "pp") + " por +10 pts de voto", html: function (r) {
                return td(r.slope == null ? "—" : sign(r.slope) + dec(r.slope, 2)); } },
        ], corr, corrSort, "", function (r) {
            return ' data-key="' + esc(r.key) + '"' + (r.key === key ? ' class="an-selected"' : "");
        });

        // Dispersión
        var st = party ? weightedStats(rows, key) : null;
        var maxC = Math.max.apply(null, rows.map(function (r) { return r.census; }));
        var pts = rows.map(function (r) {
            return { x: share(r, key) / 100, y: r.y / 100, name: r.name, r: 3 + 11 * Math.sqrt(r.census / maxC) };
        });
        var xs = pts.map(function (p) { return p.x; }), x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
        var line = st ? [x0, x1].map(function (x) { return { x: x, y: (st.my + st.slope * (x * 100 - st.mx)) / 100 }; }) : [];
        var color = party ? party.color : "#4DC9E6";
        if (anChart) { anChart.destroy(); anChart = null; }
        if (typeof Chart !== "undefined") {
            anChart = new Chart($("#an-chart").getContext("2d"), {
                type: "scatter",
                data: { datasets: [
                    { label: noun, data: pts, backgroundColor: color + "99", borderColor: color,
                      pointRadius: pts.map(function (p) { return p.r; }), pointHoverRadius: pts.map(function (p) { return p.r + 2; }) },
                    { type: "line", label: "Tendencia", data: line, borderColor: "#c0d0d8", borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0 },
                ] },
                options: {
                    responsive: true, maintainAspectRatio: false, animation: false,
                    plugins: {
                        legend: { display: false },
                        title: { display: true, color: "#c0d0d8", font: { size: 12 },
                            text: (party ? party.siglas : "") + " · correlación " + (st ? sign(st.r) + dec(st.r, 2) : "—") },
                        tooltip: { filter: function (c) { return c.datasetIndex === 0; }, callbacks: { label: function (c) {
                            return c.raw.name + ": " + dec(c.raw.x, 1) + "% voto · " +
                                (isLevel ? "" : sign(c.raw.y)) + dec(c.raw.y, 2) + (isLevel ? "%" : " pp");
                        } } },
                    },
                    scales: {
                        x: { title: { display: true, text: "% de voto en " + YP + (party ? " · " + party.siglas : ""), color: "#8ca0a8", font: { size: 11 } },
                             ticks: { color: "#8ca0a8", font: { size: 10 } }, grid: { color: "rgba(140,160,168,0.10)" } },
                        y: { title: { display: true, text: yName, color: "#8ca0a8", font: { size: 11 } },
                             ticks: { color: "#8ca0a8", font: { size: 10 } }, grid: { color: "rgba(140,160,168,0.10)" } },
                    },
                },
            });
        }

        // Tabla de unidades
        var cols = [
            { id: "name", label: noun.charAt(0).toUpperCase() + noun.slice(1), left: true, html: function (r) {
                return '<td style="text-align:left;font-family:var(--font-main);">' + esc(r.name) + "</td>"; } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "p23", label: "Part. final " + YP, html: function (r) { return td(pct(r.p23) + "%"); } },
        ];
        if (!isLevel) {
            cols.push({ id: "value", label: m === "esc" ? "Part. " + Y : "Avance " + Y, html: function (r) { return td(pct(r.value) + "%"); } });
            if (m !== "esc") cols.push({ id: "expected", label: res.direct ? "Avance " + YP : "Esperado", html: function (r) { return td(pct(r.expected) + "%"); } });
            cols.push({ id: "y", label: "Diferencial", html: function (r) { return td(pp(r.diff), clsVar(r.diff)); } });
        }
        cols.push({ id: "winner", label: "Ganador " + YP, html: function (r) { return td(r.winner ? dot(r.winnerColor) + " " + esc(r.winner) : "—"); } });
        cols.push({ id: "_x", label: "% " + (party ? party.siglas : "") + " " + YP, html: function (r) { return td(pct(r._x) + "%"); } });
        rows.forEach(function (r) { r._x = share(r, key); });
        if (isLevel && unitSort.col === "y") unitSort.col = "p23";
        if (!isLevel && unitSort.col === "p23") unitSort.col = "y";
        drawTable("#an-units-table", cols, rows, unitSort, "");
    }

    // ── Constitución de mesas ──
    /** Unidad: {id, name, c: {mesas, constituidas, suspendidas, census, census_constituidas, census_suspendidas, avances[]}}. */
    function mesasUnits(level, entry) {
        var out = [];
        if (level === "communities" || level === "provinces") {
            var src = level === "communities" ? state.cur.communities : state.cur.provinces;
            Object.keys(src).forEach(function (k) { if (src[k].constitucion) out.push({ id: k, name: src[k].name, c: src[k].constitucion }); });
        } else if (entry && entry.data.current) {
            var names = {};
            entry.data.current.municipalities.forEach(function (m) { names[m.code] = m.name; });
            (level === "districts" ? entry.data.current.districts : entry.data.current.municipalities).forEach(function (x) {
                if (!x.constitucion) return;
                out.push({ id: level === "districts" ? x.code + "-" + x.district : x.code,
                    name: level === "districts" ? (names[x.code] || "") + " · " + x.name : x.name, c: x.constitucion });
            });
        }
        return out;
    }
    function sumMesas(units) {
        var t = { mesas: 0, constituidas: 0, suspendidas: 0, census: 0, census_constituidas: 0, census_suspendidas: 0, avances: [] };
        units.forEach(function (u) {
            ["mesas", "constituidas", "suspendidas", "census", "census_constituidas", "census_suspendidas"].forEach(function (k) { t[k] += u.c[k] || 0; });
            (u.c.avances || []).forEach(function (a, i) {
                t.avances[i] = t.avances[i] || { mesas: 0, census: 0 };
                t.avances[i].mesas += a.mesas; t.avances[i].census += a.census;
            });
        });
        return t;
    }
    function ratio(a, b) { return b > 0 ? Math.round(a / b * 10000) : null; }
    function mesasColor(p) {   // p en centésimas
        if (p == null) return EMPTY_FILL;
        var v = p / 100;
        return v >= 99.5 ? "#2ECC71" : v >= 97 ? "#8BC34A" : v >= 90 ? "#F39C12" : v >= 50 ? "#FF9800" : "#E74C3C";
    }

    var mesasChart = null, mesasToken = 0, mesasSort = { col: "pend", asc: false };

    function renderMesas() {
        if (!state.cur) return;
        var level = $("#ms-level").value, provSel = $("#ms-province");
        var needsProv = level === "municipalities" || level === "districts";
        provSel.style.display = needsProv ? "" : "none";
        restrictToDistrictProvs(provSel, level === "districts");
        if (needsProv && !provSel.value) provSel.value = "28";
        var token = ++mesasToken;
        if (!needsProv) return drawMesas(level, mesasUnits(level), state.cur.national.constitucion);
        var prov = provSel.value, cached = state.muni[prov];
        if (!cached || !cached.data) $("#ms-summary").textContent = "Cargando datos municipales…";
        loadMuni(prov).then(function (entry) {
            if (token !== mesasToken) return;
            var units = mesasUnits(level, entry);
            drawMesas(level, units, level === "municipalities" ? (state.cur.provinces[prov] || {}).constitucion : null);
        }).catch(function () { if (token === mesasToken) $("#ms-summary").textContent = "Datos municipales no disponibles en este momento."; });
    }

    function drawMesas(level, units, total) {
        var noun = { communities: "comunidades", provinces: "provincias", municipalities: "municipios", districts: "distritos" }[level];
        var t = total || sumMesas(units);
        var started = t.constituidas > 0 || t.suspendidas > 0;
        var pend = Math.max(0, t.mesas - t.constituidas - t.suspendidas);
        var pC = ratio(t.constituidas, t.mesas);

        $("#ms-badge").textContent = !started ? "Aún sin datos" : pend === 0 && t.suspendidas === 0 ? "Todas constituidas" :
            pct(pC) + " % constituidas";
        $("#ms-summary").innerHTML = !started
            ? "La constitución de las mesas empieza a las 08:00. La API todavía no ha comunicado ninguna mesa constituida; debajo tienes las mesas y el censo de cada territorio."
            : "<strong>" + fmt(t.constituidas) + "</strong> de " + fmt(t.mesas) + " mesas constituidas (<strong>" + pct(pC) + " %</strong>) · " +
              (pend ? "<strong>" + fmt(pend) + "</strong> pendientes" : "ninguna pendiente") + " · " +
              (t.suspendidas ? '<strong class="var-negative">' + fmt(t.suspendidas) + " suspendidas</strong>, con " + fmt(t.census_suspendidas) + " electores afectados"
                  : "ninguna suspendida");

        var html = '<div class="province-kpis">';
        html += kpiBox("Mesas totales", t.mesas, null, false);
        html += kpiBox("Constituidas", started ? t.constituidas : null, null, false);
        html += kpiBox("% constituidas", started ? pC : null, null, true);
        html += kpiBox("Pendientes", started ? pend : null, null, false);
        html += kpiBox("Suspendidas", started ? t.suspendidas : null, null, false);
        html += kpiBox("% del censo en mesas constituidas", started ? ratio(t.census_constituidas, t.census) : null, null, true);
        html += "</div>";
        html += '<div class="ms-bar" title="Constituidas / suspendidas / pendientes">' +
            '<i style="width:' + (started ? pC / 100 : 0) + '%;background:#2ECC71"></i>' +
            '<i style="width:' + (started ? (ratio(t.suspendidas, t.mesas) || 0) / 100 : 0) + '%;background:#E74C3C"></i></div>';
        // Cobertura de cada avance: cuántas mesas lo han comunicado
        var cov = (t.avances || []).map(function (a, i) {
            if (!a || !(a.mesas > 0)) return "";
            return '<div class="avances-row"><span>Avance de las ' + esc(CFG.avance_labels[i] || (i + 1)) + ": mesas que lo han comunicado</span><span>" +
                fmt(a.mesas) + " de " + fmt(t.mesas) + " (" + pct(ratio(a.mesas, t.mesas)) + " %) · " + pct(ratio(a.census, t.census)) + " % del censo</span></div>";
        }).join("");
        if (cov) html += '<div class="avances-grid" style="grid-template-columns:1fr;">' + cov + "</div>";
        $("#ms-kpis").innerHTML = html;

        var rows = units.map(function (u) {
            var c = u.c, p = Math.max(0, c.mesas - c.constituidas - c.suspendidas);
            return { id: u.id, name: u.name, mesas: c.mesas, cons: c.constituidas, pc: ratio(c.constituidas, c.mesas), pend: started ? p : 0,
                susp: c.suspendidas, census: c.census, pcens: ratio(c.census_constituidas, c.census), csusp: c.census_suspendidas };
        });
        if (!started && mesasSort.col === "pend") mesasSort.col = "mesas";
        if (started && mesasSort.col === "mesas") mesasSort.col = "pend";
        function v(x, isPct) { return !started ? "—" : isPct ? (x == null ? "—" : pct(x) + "%") : fmt(x); }
        drawTable("#ms-table", [
            { id: "name", label: noun.charAt(0).toUpperCase() + noun.slice(1), left: true, html: function (r) {
                return '<td style="text-align:left;font-family:var(--font-main);">' + esc(r.name) + "</td>"; } },
            { id: "mesas", label: "Mesas", html: function (r) { return td(fmt(r.mesas)); } },
            { id: "cons", label: "Constituidas", html: function (r) { return td(v(r.cons)); } },
            { id: "pc", label: "% const.", html: function (r) {
                return td(started && r.pc != null ? '<span class="party-dot" style="background:' + mesasColor(r.pc) + '"></span> ' + pct(r.pc) + "%" : "—"); } },
            { id: "pend", label: "Pendientes", html: function (r) { return td(v(r.pend), started && r.pend > 0 ? "var-negative" : ""); } },
            { id: "susp", label: "Suspendidas", html: function (r) { return td(v(r.susp), started && r.susp > 0 ? "var-negative" : ""); } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "pcens", label: "% censo const.", html: function (r) { return td(v(r.pcens, true)); } },
            { id: "csusp", label: "Electores en suspendidas", html: function (r) { return td(v(r.csusp), started && r.csusp > 0 ? "var-negative" : ""); } },
        ], rows, mesasSort, "");

        // Gráfico: los territorios con más mesas sin constituir (o con más mesas, antes de empezar)
        if (mesasChart) { mesasChart.destroy(); mesasChart = null; }
        if (typeof Chart === "undefined") return;
        var top = rows.slice().sort(function (a, b) { return started ? (b.pend + b.susp) - (a.pend + a.susp) || b.mesas - a.mesas : b.mesas - a.mesas; }).slice(0, 15);
        var sets = started ? [
            { label: "Constituidas", data: top.map(function (r) { return r.cons; }), backgroundColor: "#2ECC71" },
            { label: "Pendientes", data: top.map(function (r) { return r.pend; }), backgroundColor: "#F39C12" },
            { label: "Suspendidas", data: top.map(function (r) { return r.susp; }), backgroundColor: "#E74C3C" },
        ] : [{ label: "Mesas electorales", data: top.map(function (r) { return r.mesas; }), backgroundColor: "#2A9BB5" }];
        mesasChart = new Chart($("#ms-chart").getContext("2d"), {
            type: "bar",
            data: { labels: top.map(function (r) { return r.name.length > 22 ? r.name.slice(0, 21) + "…" : r.name; }), datasets: sets },
            options: {
                indexAxis: "y", responsive: true, maintainAspectRatio: false, animation: false,
                plugins: {
                    legend: { labels: { color: "#c0d0d8", boxWidth: 12, font: { size: 11 } } },
                    title: { display: true, color: "#c0d0d8", font: { size: 12 },
                        text: started ? "Los 15 " + noun + " con más mesas sin constituir" : "Los 15 " + noun + " con más mesas" },
                },
                scales: {
                    x: { stacked: true, ticks: { color: "#8ca0a8", font: { size: 10 } }, grid: { color: "rgba(140,160,168,0.10)" } },
                    y: { stacked: true, ticks: { color: "#8ca0a8", font: { size: 10 } }, grid: { display: false } },
                },
            },
        });
    }

    // ── Evolución envío a envío ──
    var evoChart = null;
    function hhmm(ts) { return ts && ts.length === 10 ? ts.substr(6, 2) + ":" + ts.substr(8, 2) : ""; }

    function fetchHistory() {
        if (state.histLoading) return;
        state.histLoading = true;
        getJSON("/api/history").then(function (res) {
            state.histLoading = false;
            if (res.ok && res.json.data) { state.history = res.json.data; state.histPending = res.json.pending || 0; renderEvolution(); }
        }).catch(function () { state.histLoading = false; });
    }

    function renderEvolution() {
        var h = state.history || [];
        var counting = h.some(function (r) { return r.scrutiny_pct > 0; });
        var sel = $("#evo-metric"), metric = sel.value;
        if (metric === "auto") metric = counting ? "seats" : "mesas";
        var last = h[h.length - 1];
        $("#evo-badge").textContent = h.length ? h.length + " envíos · último #" + last.envio + (hhmm(last.ts) ? " a las " + hhmm(last.ts) : "") : "Sin envíos todavía";
        var summary = !h.length ? "Aún no se ha recibido ningún envío." :
            (state.histPending ? "Recuperando de la fuente oficial " + state.histPending + " envíos anteriores… " : "") +
            (metric === "mesas" ? "Porcentaje de mesas constituidas en cada envío." :
             metric === "scrutiny" ? "Avance del recuento y participación sobre el censo escrutado." :
             metric === "seats" ? "Escaños que asigna cada envío del recuento provisional." : "Porcentaje de voto válido en cada envío.") +
            (!counting && (metric === "seats" || metric === "pct" || metric === "scrutiny") ? " Todavía no ha empezado el escrutinio: se rellenará a partir de las 21:00." : "");
        $("#evo-summary").textContent = summary;

        var rows = h;
        if (metric !== "mesas") rows = h.filter(function (r) { return r.scrutiny_pct > 0; });
        var labels = rows.map(function (r) { return hhmm(r.ts) || "#" + r.envio; });
        var sets = [];
        if (metric === "mesas") {
            sets.push({ label: "% de mesas constituidas", borderColor: "#2ECC71", backgroundColor: "rgba(46,204,113,0.15)", fill: true,
                data: rows.map(function (r) { return r.mesas ? Math.round(r.constituidas / r.mesas * 10000) / 100 : 0; }) });
        } else if (metric === "scrutiny") {
            sets.push({ label: "% escrutado", borderColor: "#4DC9E6", data: rows.map(function (r) { return r.scrutiny_pct / 100; }) });
            sets.push({ label: "% participación", borderColor: "#F39C12", data: rows.map(function (r) { return r.participation_pct / 100; }) });
        } else if (rows.length) {
            var f = metric === "seats" ? "seats" : "pct";
            // candidaturas que mandan en el último envío
            var top = rows[rows.length - 1].parties.slice().sort(function (a, b) { return b[f] - a[f]; }).slice(0, 8);
            top.forEach(function (p) {
                sets.push({ label: p.siglas, borderColor: p.color, backgroundColor: p.color, data: rows.map(function (r) {
                    for (var i = 0; i < r.parties.length; i++) if (r.parties[i].key === p.key) return f === "pct" ? r.parties[i].pct / 100 : r.parties[i].seats;
                    return 0;
                }) });
            });
        }
        if (evoChart) { evoChart.destroy(); evoChart = null; }
        if (typeof Chart !== "undefined") {
            evoChart = new Chart($("#evo-chart").getContext("2d"), {
                type: "line",
                data: { labels: labels, datasets: sets.map(function (s) { s.borderWidth = 2; s.pointRadius = rows.length > 40 ? 0 : 2.5; s.tension = 0.2; return s; }) },
                options: {
                    responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false },
                    plugins: {
                        legend: { labels: { color: "#c0d0d8", boxWidth: 12, font: { size: 11 } } },
                        tooltip: { callbacks: {
                            title: function (items) { var r = rows[items[0].dataIndex]; return "Envío #" + r.envio + (hhmm(r.ts) ? " · " + hhmm(r.ts) : ""); },
                            label: function (c) { return c.dataset.label + ": " + (metric === "seats" ? c.parsed.y : c.parsed.y.toFixed(2).replace(".", ",") + " %"); } } },
                    },
                    scales: {
                        x: { ticks: { color: "#8ca0a8", font: { size: 10 }, maxTicksLimit: 12, autoSkip: true }, grid: { display: false } },
                        y: { beginAtZero: metric !== "pct", max: metric === "mesas" || metric === "scrutiny" ? 100 : undefined,
                             ticks: { color: "#8ca0a8", font: { size: 10 }, callback: function (v) { return metric === "seats" ? v : v + "%"; } },
                             grid: { color: "rgba(140,160,168,0.12)" } },
                    },
                },
            });
        }

        // Tabla: los últimos envíos y qué cambió en cada uno
        var out = [];
        for (var i = h.length - 1; i >= 0 && out.length < 40; i--) {
            var r = h[i], prev = h[i - 1], changes = [];
            if (prev) {
                var before = {};
                prev.parties.forEach(function (p) { before[p.key] = p.seats; });
                r.parties.forEach(function (p) {
                    var d = p.seats - (before[p.key] || 0);
                    if (d) changes.push('<span class="' + clsVar(d) + '">' + esc(p.siglas) + " " + sign(d) + d + "</span>");
                    delete before[p.key];
                });
            }
            var dCons = prev ? r.constituidas - prev.constituidas : null;
            out.push("<tr>" + td("#" + r.envio) + td(hhmm(r.ts) || "—") +
                td(fmt(r.constituidas) + (dCons ? ' <small class="var-positive">+' + fmt(dCons) + "</small>" : "")) +
                td(r.mesas ? pct(Math.round(r.constituidas / r.mesas * 10000)) + "%" : "—") +
                td(r.scrutiny_pct > 0 ? pct(r.scrutiny_pct) + "%" : "—") +
                td(r.scrutiny_pct > 0 ? pct(r.participation_pct) + "%" : "—") +
                '<td style="text-align:left;white-space:normal;">' + (changes.join(" · ") || "—") + "</td></tr>");
        }
        $("#evo-table thead").innerHTML = "<tr><th>Envío</th><th>Hora</th><th>Mesas constituidas</th><th>% const.</th><th>Escrutado</th><th>Participación</th>" +
            '<th style="text-align:left;">Cambios de escaños</th></tr>';
        $("#evo-table tbody").innerHTML = out.join("") || '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:16px;">Sin envíos todavía</td></tr>';
    }

    // ── Detalle por territorio ──
    function kpiBox(label, cur, prev, isPct, prevLabel) {
        var yl = prevLabel || YP;
        var val = cur == null ? "—" : (isPct ? pct(cur) + "<small>%</small>" : fmt(cur));
        var delta = "";
        if (prev != null) {
            if (cur == null) delta = '<div class="kpi-delta">' + yl + ": " + (isPct ? pct(prev) + "%" : fmt(prev)) + "</div>";
            else {
                var diff = cur - prev;
                delta = '<div class="kpi-delta ' + clsDelta(diff) + '">' + yl + ": " + (isPct ? pct(prev) + "% (" + pp(diff) + ")" :
                    fmt(prev) + " (" + sign(diff) + fmt(diff) + ")") + "</div>";
            }
        }
        return '<div class="province-kpi"><div class="province-kpi-val">' + val + '</div><div class="province-kpi-label">' +
            esc(label) + "</div>" + delta + "</div>";
    }

    function renderDetail() {
        var scope = $("#detail-scope").value;
        var c = terr(state.cur, scope), p = comparable(c, terr(state.prev, scope)), wrap = $("#province-detail");
        if (!c) { wrap.innerHTML = ""; return; }
        var counting = c.censo_escrutado > 0;
        var av = !counting ? lastAvance(c) : null;

        var html = '<div class="province-kpis">';
        html += kpiBox("Escrutado", c.scrutiny_pct, null, true);
        html += kpiBox(av ? "Participación (avance " + av.label + ")" : "Participación",
            counting ? c.participation_pct : (av ? av.pct : null), p && p.participation_pct, true, ypLabel(p));
        html += kpiBox("Censo electoral", c.census, p && p.census, false, ypLabel(p));
        html += kpiBox("Abstención", counting ? c.abstention_pct : null, p && p.abstention_pct, true, ypLabel(p));
        html += kpiBox("Votos nulos", counting ? c.nulos_pct : null, p && p.nulos_pct, true);
        html += kpiBox("Votos en blanco", counting ? c.blancos_pct : null, p && p.blancos_pct, true);
        html += "</div>";

        var rows = mergeParties(c.parties, p && p.parties);
        var onlyPrev = !hasResults(c);
        rows.sort(function (a, b) { return onlyPrev ? b.votesP - a.votesP : (b.seatsC - a.seatsC) || (b.votesC - a.votesC); });
        rows = rows.filter(function (r) { return onlyPrev || r.votesC > 0 || r.seatsP > 0; }).slice(0, 18);

        if (onlyPrev && rows.length) {
            html += '<p style="color:var(--text-muted);font-size:12px;margin:10px 0 0;">Resultados de ' + YP +
                " (" + c.total_seats + " escaños en juego en " + Y + ")</p>";
        }
        html += '<div class="province-party-cards">';
        rows.forEach(function (r) {
            var votes = onlyPrev ? r.votesP : r.votesC, pc = onlyPrev ? r.pctP : r.pctC, seats = onlyPrev ? r.seatsP : r.seatsC;
            html += '<div class="province-party-card" style="border-top:3px solid ' + esc(r.color) + ';">' +
                '<div class="province-party-siglas" style="color:' + esc(r.color) + ';">' + esc(r.siglas) +
                " · " + seats + ' <small style="font-weight:400;">esc.</small></div>' +
                '<div class="province-party-votes">' + fmt(votes) + " <small>votos</small></div>" +
                '<div class="province-party-pct">' + pct(pc) + "% <small>voto válido</small></div>";
            if (!onlyPrev && r.votesP > 0) {
                var ds = r.seatsC - r.seatsP;
                html += '<div class="kpi-delta ' + clsDelta(r.pctC - r.pctP) + '">' + esc(r.prevSiglas || YP) + ": " +
                    r.seatsP + " esc. (" + sign(ds) + ds + ") · " + pp(r.pctC - r.pctP) + "</div>";
            }
            html += "</div>";
        });
        html += "</div>";
        wrap.innerHTML = html;
    }

    // ── Gráfico de resultados ──
    var chart = null;
    function renderChart() {
        var canvas = $("#results-chart");
        if (!canvas || typeof Chart === "undefined") return;
        var scope = $("#results-scope").value, metric = $("#results-metric").value;
        var c = terr(state.cur, scope), p = terr(state.prev, scope);
        if (!c) return;
        var seats = c.total_seats || 0;
        $("#total-seats-badge").textContent = seats + " escaños" + (scope ? "" : " · mayoría " + (Math.floor(seats / 2) + 1));

        var f = metric === "seats" ? "seats" : metric === "pct" ? "pct" : "votes";
        var rows = mergeParties(c.parties, p && p.parties).map(function (r) {
            var vc = r[f + "C"], vp = r[f + "P"];
            if (metric === "pct") { vc /= 100; vp /= 100; }
            return { siglas: r.siglas, color: r.color, vc: vc, vp: vp, votes: r.votesC || r.votesP };
        }).filter(function (r) { return r.vc > 0 || r.vp > 0; });
        var live = hasResults(c);
        rows.sort(function (a, b) { return live ? (b.vc - a.vc) || (b.vp - a.vp) : (b.vp - a.vp); });
        var narrow = window.innerWidth <= 760;
        rows = rows.slice(0, narrow ? 8 : metric === "seats" ? 16 : 10);

        var names = { seats: "Escaños", pct: "% Voto válido", votes: "Total votos" };
        if (chart) { chart.destroy(); chart = null; }
        chart = new Chart(canvas.getContext("2d"), {
            type: "bar",
            data: {
                labels: rows.map(function (r) { return r.siglas; }),
                datasets: [
                    { label: Y, data: rows.map(function (r) { return r.vc; }),
                      backgroundColor: rows.map(function (r) { return r.color; }), borderRadius: 3 },
                    { label: YP, data: rows.map(function (r) { return r.vp; }),
                      backgroundColor: rows.map(function (r) { return r.color + "66"; }), borderRadius: 3 },
                ],
            },
            options: {
                responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
                plugins: {
                    legend: { display: true, position: "top", labels: { color: "#c0d0d8", boxWidth: 14, font: { size: 11 } } },
                    tooltip: { callbacks: { label: function (ctx) {
                        var v = ctx.parsed.y;
                        return ctx.dataset.label + ": " + (metric === "pct" ? v.toFixed(2).replace(".", ",") + "%" : v.toLocaleString("es-ES"));
                    } } },
                },
                scales: {
                    x: { ticks: { color: "#8ca0a8", font: { size: 11, weight: "600" } }, grid: { display: false } },
                    y: { beginAtZero: true,
                         title: { display: true, text: names[metric], color: "#8ca0a8", font: { size: 11 } },
                         ticks: { color: "#8ca0a8", font: { size: 10 }, callback: function (v) {
                             if (metric === "pct") return v + "%";
                             if (metric === "votes" && v >= 1000) return (v / 1000).toLocaleString("es-ES") + "k";
                             return v;
                         } },
                         grid: { color: "rgba(140,160,168,0.12)" } },
                },
            },
        });
    }

    // ── Último escaño ──
    function renderLastSeat() {
        var ls = state.cur.last_seat || [], grid = $("#last-seat-grid"), btn = $("#last-seat-toggle");
        if (!ls.length) {
            btn.style.display = "none";
            grid.innerHTML = '<p style="color:var(--text-muted);padding:14px;">Disponible cuando avance el escrutinio.</p>';
            return;
        }
        var LIMIT = 12;
        btn.style.display = ls.length > LIMIT ? "" : "none";
        btn.textContent = state.lastSeatAll ? "Ver las más ajustadas" : "Ver las " + ls.length + " provincias";
        var list = state.lastSeatAll ? ls : ls.slice(0, LIMIT);
        grid.innerHTML = list.map(function (x) {
            return '<div class="last-seat-card">' +
                '<div class="last-seat-province">' + esc(x.province_name) + "<small>" + x.seats + " esc.</small></div>" +
                '<div class="last-seat-battle">' +
                '<div class="last-seat-party" style="border-left:3px solid ' + esc(x.last_seat_winner_color) + '">' + esc(x.last_seat_winner) + "</div>" +
                '<span class="last-seat-vs">vs</span>' +
                '<div class="last-seat-party" style="border-left:3px solid ' + esc(x.closest_competitor_color) + '">' + esc(x.closest_competitor) + "</div>" +
                "</div>" +
                '<div class="last-seat-diff">' + fmt(x.votes_difference) + " votos para arrebatarlo</div></div>";
        }).join("");
    }

    // ── Tablas ordenables ──
    /** cols: [{id, label, left, html(row)}]; sort: {col, asc} (se conserva entre repintados). */
    function drawTable(tableSel, cols, rows, sort, footer, rowAttrs) {
        var thead = $(tableSel + " thead"), tbody = $(tableSel + " tbody");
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
                return '<th data-sort="' + c.id + '" style="cursor:pointer;' + (c.left ? "text-align:left" : "") + '">' + esc(c.label) + arrow + "</th>";
            }).join("") + "</tr>";
            tbody.innerHTML = rows.map(function (r) {
                return "<tr" + (rowAttrs ? rowAttrs(r) : "") + ">" + cols.map(function (c) { return c.html(r); }).join("") + "</tr>";
            }).join("") + (footer || "");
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

    function tableMessage(msg, tableSel) {
        tableSel = tableSel || "#comparison-table";
        $(tableSel + " thead").innerHTML = "";
        $(tableSel + " thead").onclick = null;
        $(tableSel + " tbody").innerHTML = '<tr><td style="text-align:center;color:var(--text-muted);padding:20px;">' + esc(msg) + "</td></tr>";
    }

    var partySort = { col: "votesC", asc: false }, muniSort = { col: "census", asc: false };

    function td(html, cls) { return "<td" + (cls ? ' class="' + cls + '"' : "") + ">" + html + "</td>"; }

    function renderComparison() {
        var lvl = $("#comparison-level").value, byMuni = lvl !== "scope";
        $("#comparison-scope").style.display = byMuni ? "none" : "";
        $("#comparison-province").style.display = byMuni ? "" : "none";
        restrictToDistrictProvs($("#comparison-province"), lvl === "district");
        if (byMuni) return renderComparisonMuni($("#comparison-province").value, lvl === "district");

        var scope = $("#comparison-scope").value;
        var c = terr(state.cur, scope), p = comparable(c, terr(state.prev, scope));
        var rows = mergeParties(c && c.parties, p && p.parties).filter(function (r) { return r.votesC > 0 || r.votesP > 0; });
        if (!rows.length) return tableMessage("Sin datos todavía");
        rows.forEach(function (r) { r.dPct = r.pctC - r.pctP; r.dVotes = r.votesC - r.votesP; r.dSeats = r.seatsC - r.seatsP; });
        if (!hasResults(c) && partySort.col === "votesC") partySort.col = "votesP";
        if (hasResults(c) && partySort.col === "votesP") partySort.col = "votesC";

        var live = hasResults(c);   // sin escrutinio no se pintan ceros ni variaciones enga\u00f1osas
        function cur(html) { return live ? html : "\u2014"; }
        var cols = [
            { id: "siglas", label: "Candidatura", left: true, html: function (r) {
                return td('<div class="party-cell">' + dot(r.color) + esc(r.siglas) +
                    (r.prevSiglas ? ' <small style="color:var(--text-muted);">(' + YP + ": " + esc(r.prevSiglas) + ")</small>" : "") + "</div>"); } },
            { id: "pctP", label: YP + " %", html: function (r) { return td(pct(r.pctP) + "%"); } },
            { id: "pctC", label: Y + " %", html: function (r) { return td(cur(pct(r.pctC) + "%")); } },
            { id: "dPct", label: "Var. (pp)", html: function (r) { return td(cur(pp(r.dPct)), live ? clsVar(r.dPct) : ""); } },
            { id: "votesP", label: YP + " votos", html: function (r) { return td(fmt(r.votesP)); } },
            { id: "votesC", label: Y + " votos", html: function (r) { return td(cur(fmt(r.votesC))); } },
            { id: "dVotes", label: "Var. votos", html: function (r) { return td(cur(sign(r.dVotes) + fmt(r.dVotes)), live ? clsVar(r.dVotes) : ""); } },
            { id: "seatsP", label: YP + " esc.", html: function (r) { return td(r.seatsP); } },
            { id: "seatsC", label: Y + " esc.", html: function (r) { return td(cur(r.seatsC)); } },
            { id: "dSeats", label: "Var.", html: function (r) { return td(cur(sign(r.dSeats) + r.dSeats), live ? clsVar(r.dSeats) : ""); } },
        ];
        var footer = "";
        if (c && p && c.censo_escrutado > 0) {
            var d = c.participation_pct - p.participation_pct;
            footer = '<tr style="border-top:2px solid var(--border-medium);"><td><strong>Participación' + (p.residentes ? " (residentes)" : "") + '</strong></td>' +
                td(pct(p.participation_pct) + "%") + td(pct(c.participation_pct) + "%") + td(pp(d), clsVar(d)) + '<td colspan="6"></td></tr>';
        }
        drawTable("#comparison-table", cols, rows, partySort, footer);
    }

    function renderComparisonMuni(prov, isDist) {
        if (!prov) return tableMessage("Selecciona una provincia para ver sus municipios.");
        var lvl = isDist ? "district" : "municipality";
        var m = state.muni[prov];
        if (!m || !m.data) {
            tableMessage("Cargando municipios…");
            loadMuni(prov).then(function () {
                if ($("#comparison-level").value === lvl && $("#comparison-province").value === prov) renderComparisonMuni(prov, isDist);
            }).catch(function () { tableMessage("Datos municipales no disponibles en este momento."); });
            return;
        }
        var live = state.cur.phase !== "previo";
        var base = (m.data.current || m.data.prev || {})[isDist ? "districts" : "municipalities"] || [];
        var curIdx = isDist ? m.dcurrent : m.current, prevIdx = isDist ? m.dprev : m.prev;
        var rows = base.map(function (x) {
            var id = isDist ? x.code + "-" + x.district : x.code;
            var c = curIdx[id] || {}, p = prevIdx[id] || {};
            var wc = (c.parties || [])[0], wp = (p.parties || [])[0];
            var counted = live && c.total_voters > 0;
            return {
                name: x.name, census: x.census,
                scr: live ? c.scrutiny_pct : null,
                partC: counted ? c.participation_pct : null,
                partP: p.participation_pct != null ? p.participation_pct : null,
                dPart: counted && p.participation_pct != null ? c.participation_pct - p.participation_pct : null,
                wC: wc ? wc.siglas : null, wCcolor: wc && wc.color, wCpct: wc ? wc.pct : null,
                wP: wp ? wp.siglas : null, wPcolor: wp && wp.color, wPpct: wp ? wp.pct : null,
            };
        });
        function p100(v) { return v == null ? "—" : pct(v) + "%"; }
        function win(s, color) { return s ? dot(color) + " " + esc(s) : "—"; }
        var cols = [
            { id: "name", label: isDist ? "Distrito" : "Municipio", left: true, html: function (r) {
                return '<td style="text-align:left;font-family:var(--font-main);font-weight:500;color:var(--text-primary);">' + esc(r.name) + "</td>"; } },
            { id: "census", label: "Censo", html: function (r) { return td(fmt(r.census)); } },
            { id: "scr", label: "Escrutado", html: function (r) { return td(p100(r.scr)); } },
            { id: "partC", label: "Part. " + Y, html: function (r) { return td(p100(r.partC)); } },
            { id: "partP", label: "Part. " + YP, html: function (r) { return td(p100(r.partP)); } },
            { id: "dPart", label: "Var. pp", html: function (r) { return td(r.dPart == null ? "—" : pp(r.dPart), r.dPart == null ? "" : clsVar(r.dPart)); } },
            { id: "wC", label: "Ganador " + Y, html: function (r) { return td(win(r.wC, r.wCcolor)); } },
            { id: "wCpct", label: "% " + Y, html: function (r) { return td(p100(r.wCpct)); } },
            { id: "wP", label: "Ganador " + YP, html: function (r) { return td(win(r.wP, r.wPcolor)); } },
            { id: "wPpct", label: "% " + YP, html: function (r) { return td(p100(r.wPpct)); } },
        ];
        drawTable("#comparison-table", cols, rows, muniSort, "");
    }

    // ── Mapa ──
    var EMPTY_FILL = "#1E2832";
    var VIEW_PENINSULA = { center: [40.0, -3.4], zoom: 6 }, VIEW_CANARIAS = { center: [28.4, -15.8], zoom: 7 };

    function initMap() {
        if (state.map) return;
        // En pantallas táctiles estrechas un dedo desplaza la página y dos mueven el mapa
        state.touchMap = window.matchMedia("(max-width: 760px) and (pointer: coarse)").matches;
        state.map = L.map("map", { center: VIEW_PENINSULA.center, zoom: state.touchMap ? 5 : VIEW_PENINSULA.zoom,
            dragging: !state.touchMap, tap: !state.touchMap });
        var token = CFG.mapbox_token || "";
        if (token) {
            L.tileLayer("https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=" + encodeURIComponent(token), {
                maxZoom: 18,
                attribution: '© <a href="https://www.mapbox.com/">Mapbox</a> © <a href="https://www.openstreetmap.org/">OSM</a> · IGN',
            }).addTo(state.map);
        } else {
            L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
                maxZoom: 18, attribution: "© CARTO © OSM · IGN",
            }).addTo(state.map);
        }
        // Botón "Ver municipios" dentro de los popups de provincia
        $("#map").addEventListener("click", function (ev) {
            var b = ev.target.closest("[data-drill]");
            if (!b) return;
            $("#map-level").value = "municipalities";
            $("#map-province").value = b.getAttribute("data-drill");
            state.map.closePopup();
            renderMap();
        });
    }

    function participationColor(v) {
        var p = v / 100;
        return p > 75 ? "#2ECC71" : p > 70 ? "#8BC34A" : p > 65 ? "#F39C12" : p > 60 ? "#FF9800" : "#E74C3C";
    }
    function scrutinyColor(v) {
        var s = v / 100;
        return s > 95 ? "#2ECC71" : s > 85 ? "#4DC9E6" : s > 70 ? "#F39C12" : s > 50 ? "#FF9800" : "#E74C3C";
    }
    function hexToHSL(hex) {
        var r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0, l = (max + min) / 2;
        if (max !== min) {
            var d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
        }
        return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
    }
    function gradient(hex, votePct) {
        var ratio = Math.min(votePct / 100 / 50, 1), hsl = hexToHSL(hex);
        return "hsl(" + hsl[0] + "," + Math.round(15 + ratio * (hsl[1] - 15)) + "%," +
            Math.round(85 - ratio * (85 - Math.max(hsl[2], 30))) + "%)";
    }

    /** Estilo de relleno de un territorio según la magnitud elegida. */
    function fillFor(t, metric, partyKey) {
        if (!t) return { fill: EMPTY_FILL, opacity: 0.5 };
        if (metric === "participation") {
            return t.total_voters > 0 ? { fill: participationColor(t.participation_pct), opacity: 0.6 } : { fill: EMPTY_FILL, opacity: 0.5 };
        }
        if (metric === "scrutiny") return { fill: scrutinyColor(t.scrutiny_pct), opacity: 0.6 };
        var parties = t.parties || [];
        if (!parties.length) return { fill: EMPTY_FILL, opacity: 0.5 };
        if (metric === "party") {
            for (var i = 0; i < parties.length; i++) {
                if (parties[i].key === partyKey) return { fill: gradient(parties[i].color, parties[i].pct), opacity: 0.75 };
            }
            return { fill: EMPTY_FILL, opacity: 0.2 };
        }
        return { fill: parties[0].color, opacity: 0.6 };
    }

    function popupHtml(name, t, yearLabel, drillCode) {
        var html = '<div class="popup-title">' + esc(name) + "</div>";
        if (!t) return html + '<div style="color:#8ca0a8;font-size:11px;">Sin datos</div>';
        html += '<div class="popup-row"><span>' + esc(yearLabel) + " · escrutado</span><span class=\"popup-val\">" + pct(t.scrutiny_pct) + "%</span></div>";
        if (t.total_voters > 0) html += '<div class="popup-row"><span>Participación</span><span class="popup-val">' + pct(t.participation_pct) + "%</span></div>";
        (t.parties || []).slice(0, 6).forEach(function (p) {
            html += '<div class="popup-row"><span class="popup-party"><span class="popup-dot" style="background:' + esc(p.color) + '"></span>' +
                esc(p.siglas) + (p.seats ? " · " + p.seats + " esc." : "") + '</span><span class="popup-val">' + fmt(p.votes) + " &nbsp;" + pct(p.pct) + "%</span></div>";
        });
        if (drillCode) html += '<button type="button" class="popup-link" data-drill="' + esc(drillCode) + '">Ver municipios</button>';
        return html;
    }

    function renderLegend(metric, partyKey, note) {
        var html = "";
        function item(c, label) { return '<span class="map-legend-item"><span class="map-legend-dot" style="background:' + c + '"></span>' + label + "</span>"; }
        if (metric === "winner") html = '<span class="map-legend-title">Color = candidatura más votada</span>';
        else if (metric === "participation") {
            html = '<span class="map-legend-title">Participación:</span>' + item("#E74C3C", "&lt;60%") + item("#FF9800", "60-65%") +
                item("#F39C12", "65-70%") + item("#8BC34A", "70-75%") + item("#2ECC71", "&gt;75%");
        } else if (metric === "scrutiny") {
            html = '<span class="map-legend-title">Escrutado:</span>' + item("#E74C3C", "&lt;50%") + item("#FF9800", "50-70%") +
                item("#F39C12", "70-85%") + item("#4DC9E6", "85-95%") + item("#2ECC71", "&gt;95%");
        } else if (metric === "party" && partyKey) {
            var sel = $("#map-party"), o = sel.options[sel.selectedIndex], color = o.getAttribute("data-color") || "#4DC9E6";
            html = '<span class="map-legend-title">% voto ' + esc(o.textContent) + ':</span><span class="map-legend-item">' +
                '<span style="display:inline-block;width:60px;height:12px;border-radius:3px;background:linear-gradient(to right,' +
                gradient(color, 500) + "," + gradient(color, 2000) + "," + gradient(color, 5000) + ');"></span> Menos → Más</span>';
        }
        if (metric === "mesas") {
            html = '<span class="map-legend-title">Mesas constituidas (' + Y + '):</span>' + item("#E74C3C", "&lt;50%") + item("#FF9800", "50-90%") +
                item("#F39C12", "90-97%") + item("#8BC34A", "97-99,5%") + item("#2ECC71", "&gt;99,5%") + item(EMPTY_FILL, "sin dato");
        }
        if (metric === "partdiff") {
            html = '<span class="map-legend-title">Diferencial (pp):</span>' + item(DIFF_COLORS[0], "&lt;−3") + item(DIFF_COLORS[1], "−3 a −1") +
                item(DIFF_COLORS[2], "±1") + item(DIFF_COLORS[3], "+1 a +3") + item(DIFF_COLORS[4], "&gt;+3");
        }
        if (state.touchMap) html += ' <span class="map-legend-item">Dos dedos para mover y ampliar</span>';
        if (note) html += ' <span class="map-legend-title" style="margin-left:12px;">' + esc(note) + "</span>";
        $("#map-legend").innerHTML = html;
    }

    function populatePartySelect(data) {
        var sel = $("#map-party"), keep = sel.value, parties = (data && data.national.parties) || [];
        sel.innerHTML = '<option value="">Seleccionar partido</option>';
        parties.slice(0, 25).forEach(function (p) {
            var o = document.createElement("option");
            o.value = p.key; o.textContent = p.siglas; o.setAttribute("data-color", p.color);
            sel.appendChild(o);
        });
        sel.value = keep;
        if (sel.selectedIndex < 0) sel.value = "";
    }

    function setLayer(geo, styleFn, eachFn, viewKey, weight) {
        if (state.geoLayer) state.map.removeLayer(state.geoLayer);
        state.geoLayer = L.geoJSON(geo, {
            style: function (f) {
                var s = styleFn(f);
                return { fillColor: s.fill, fillOpacity: s.opacity, color: "rgba(77,201,230,0.3)", weight: weight };
            },
            onEachFeature: function (f, layer) {
                eachFn(f, layer);
                layer.on("mouseover", function () { this.setStyle({ fillOpacity: 0.9, weight: weight + 1 }); });
                layer.on("mouseout", function () { state.geoLayer.resetStyle(this); });
            },
        }).addTo(state.map);
        // Solo se recoloca el mapa cuando cambia la selección, no en cada refresco
        if (state.mapViewKey !== viewKey) {
            state.mapViewKey = viewKey;
            if (viewKey === "all") {
                if (state.touchMap) state.map.fitBounds([[35.9, -9.5], [43.9, 3.5]]);   // la península, ajustada al ancho del móvil
                else state.map.setView(VIEW_PENINSULA.center, VIEW_PENINSULA.zoom);
            }
            else if (state.geoLayer.getBounds().isValid()) state.map.fitBounds(state.geoLayer.getBounds(), { padding: [20, 20] });
        }
    }

    var mapToken = 0;
    function renderMap() {
        if (!state.cur || typeof L === "undefined") return;
        initMap();
        var year = $("#map-year").value, level = $("#map-level").value, prov = $("#map-province").value;
        var metric = $("#map-metric").value;
        var data = year === "prev" ? state.prev : state.cur;
        var yearLabel = year === "prev" ? YP : Y;
        $("#map-party").style.display = metric === "party" ? "" : "none";
        populatePartySelect(data);
        var partyKey = metric === "party" ? $("#map-party").value : "";
        var token = ++mapToken;
        var diffMode = metric === "partdiff";
        function diffStyle(idx, code) {
            var r = idx[code];
            return r ? { fill: diffColor(r.diff), opacity: 0.75 } : { fill: EMPTY_FILL, opacity: 0.4 };
        }
        function diffIndex(units) {
            var res = computeDiff(units, resolveMeasure(units, "auto")), idx = {};
            if (res && res.measure !== "p23") res.rows.forEach(function (r) { idx[r.id] = r; });
            return { idx: idx, res: res };
        }
        function diffNote(d) {
            return d.res && d.res.measure !== "p23" ? measureLabel(d.res.measure) + " frente a " + YP :
                "Aún no hay datos de participación de " + Y;
        }
        function mesasStyle(x) {
            var c = x && x.constitucion;
            if (!c || !(c.constituidas + c.suspendidas > 0)) return { fill: EMPTY_FILL, opacity: 0.4 };
            return { fill: mesasColor(ratio(c.constituidas, c.mesas)), opacity: 0.75 };
        }
        function mesasPopup(name, x) {
            var c = x && x.constitucion, html = '<div class="popup-title">' + esc(name) + "</div>";
            if (!c) return html + '<div style="color:#8ca0a8;font-size:11px;">Sin dato todavía</div>';
            return html + '<div class="popup-row"><span>Mesas</span><span class="popup-val">' + fmt(c.mesas) + "</span></div>" +
                '<div class="popup-row"><span>Constituidas</span><span class="popup-val">' + fmt(c.constituidas) + " (" + pct(ratio(c.constituidas, c.mesas) || 0) + "%)</span></div>" +
                '<div class="popup-row"><span>Suspendidas</span><span class="popup-val">' + fmt(c.suspendidas) + "</span></div>";
        }
        var mesasMode = metric === "mesas";
        function diffPopup(name, r) {
            var html = '<div class="popup-title">' + esc(name) + "</div>";
            if (!r) return html + '<div style="color:#8ca0a8;font-size:11px;">Sin dato todavía</div>';
            return html + '<div class="popup-row"><span>' + Y + '</span><span class="popup-val">' + pct(r.value) + "%</span></div>" +
                '<div class="popup-row"><span>Participación final ' + YP + '</span><span class="popup-val">' + pct(r.p23) + "%</span></div>" +
                '<div class="popup-row"><span>Diferencial</span><span class="popup-val">' + pp(r.diff) + "</span></div>";
        }

        var ready = state.provinceGeo ? Promise.resolve(state.provinceGeo) :
            fetch(CFG.geo_provinces).then(function (r) { return r.json(); }).then(function (g) { state.provinceGeo = g; return g; });

        var isDist = level === "districts";
        restrictToDistrictProvs($("#map-province"), isDist);
        if (isDist) prov = $("#map-province").value;
        if ((level === "municipalities" || isDist) && prov) {
            renderLegend(metric, partyKey, isDist ? "Cargando distritos…" : "Cargando municipios…");
            Promise.all([isDist ? loadDistrictGeo(prov) : loadMuniGeo(prov), loadMuni(prov)]).then(function (res) {
                if (token !== mapToken) return;
                var idx = res[1][(isDist ? "d" : "") + (year === "prev" ? "prev" : "current")] || {};
                if (mesasMode) {
                    var cidx = res[1][isDist ? "dcurrent" : "current"] || {};
                    setLayer(res[0], function (f) { return mesasStyle(cidx[f.properties.code]); },
                        function (f, layer) { layer.bindPopup(function () { return mesasPopup((cidx[f.properties.code] || {}).name || f.properties.name, cidx[f.properties.code]); }); },
                        (isDist ? "d:" : "m:") + prov, isDist ? 1 : 0.5);
                    renderLegend(metric, partyKey, "");
                    return;
                }
                if (diffMode) {
                    var dm = diffIndex(isDist ? districtUnits(res[1]) : muniUnits(res[1]));
                    setLayer(res[0], function (f) { return diffStyle(dm.idx, f.properties.code); },
                        function (f, layer) { layer.bindPopup(function () { return diffPopup((dm.idx[f.properties.code] || idx[f.properties.code] || {}).name || f.properties.name, dm.idx[f.properties.code]); }); },
                        (isDist ? "d:" : "m:") + prov, isDist ? 1 : 0.5);
                    renderLegend(metric, partyKey, diffNote(dm));
                    return;
                }
                setLayer(res[0], function (f) { return fillFor(idx[f.properties.code], metric, partyKey); },
                    function (f, layer) { layer.bindPopup(function () { return popupHtml((idx[f.properties.code] || {}).name || f.properties.name, idx[f.properties.code], yearLabel); }); },
                    (isDist ? "d:" : "m:") + prov, isDist ? 1 : 0.5);
                renderLegend(metric, partyKey, "");
            }).catch(function (e) {
                console.warn("Municipios no disponibles:", e);
                if (token === mapToken) renderLegend(metric, partyKey, "Datos municipales no disponibles en este momento");
            });
            return;
        }

        ready.then(function (geo) {
            if (token !== mapToken) return;
            var shown = geo;
            if (prov) shown = { type: "FeatureCollection", features: geo.features.filter(function (f) { return f.properties.code === prov; }) };
            var provs = (data && data.provinces) || {};
            if (mesasMode) {
                var cp = state.cur.provinces;
                setLayer(shown, function (f) { return mesasStyle(cp[f.properties.code]); },
                    function (f, layer) { layer.bindPopup(function () { return mesasPopup((cp[f.properties.code] || {}).name || f.properties.name, cp[f.properties.code]); }); },
                    prov ? "p:" + prov : "all", 1.2);
                renderLegend(metric, partyKey, "");
                return;
            }
            if (diffMode) {
                var dp = diffIndex(provUnits());
                setLayer(shown, function (f) { return diffStyle(dp.idx, f.properties.code); },
                    function (f, layer) { layer.bindPopup(function () { return diffPopup(f.properties.name, dp.idx[f.properties.code]); }); },
                    prov ? "p:" + prov : "all", 1.2);
                renderLegend(metric, partyKey, diffNote(dp));
                return;
            }
            setLayer(shown, function (f) { return fillFor(provs[f.properties.code], metric, partyKey); },
                function (f, layer) {
                    var code = f.properties.code;
                    layer.bindPopup(function () { return popupHtml((provs[code] || {}).name || f.properties.name, provs[code], yearLabel, code); });
                }, prov ? "p:" + prov : "all", 1.2);
            renderLegend(metric, partyKey, level === "municipalities" ? "Elige una provincia (o haz clic en ella) para ver sus municipios" :
                (!data ? "Cargando datos…" : ""));
        }).catch(function (e) { console.warn("No se pudo cargar el mapa de provincias:", e); });
    }

    // ── Refresco automático ──
    function tick() {
        if (!state.autoRefresh || document.hidden) return;
        state.countdown--;
        if (state.countdown <= 0) {
            state.countdown = CFG.refresh_interval;
            fetchLive();
            fetchPrev();
            // Si el envío cambió se habrá vaciado state.muni: las vistas municipales se recargan al repintar.
        }
        $("#countdown").textContent = state.countdown + "s";
        if (state.countdown % 30 === 0) renderJornada();   // la cuenta atrás de la jornada avanza sola
    }

    // ── Territorio global y navegación ──
    /** Aplica un territorio ("" España, "c:08", "p:28") a todos los paneles a la vez. */
    function applyScope(scope, updateUrl) {
        ["#global-scope", "#detail-scope", "#results-scope", "#comparison-scope"].forEach(function (s) {
            $(s).value = scope;
            if ($(s).selectedIndex < 0) $(s).value = "";
        });
        var prov = scope.indexOf("p:") === 0 ? scope.slice(2) : "";
        $("#map-province").value = prov;
        if (prov) { $("#comparison-province").value = prov; $("#an-province").value = prov; $("#ms-province").value = prov; }
        if (!prov && $("#map-level").value !== "provinces") $("#map-level").value = "provinces";
        if (updateUrl && window.history && history.replaceState) {
            var url = new URL(window.location.href);
            if (scope) url.searchParams.set("t", scope); else url.searchParams.delete("t");
            history.replaceState(null, "", url.toString());
        }
        renderAvances(); renderMesas(); renderAnalysis(); renderDetail(); renderChart(); renderComparison(); renderMap();
    }

    function initNav() {
        var header = document.querySelector("header"), nav = $("#section-nav");
        function place() {
            // En móvil la cabecera no es fija: solo el menú ocupa sitio arriba
            var h = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
            nav.style.top = h + "px";
            document.documentElement.style.setProperty("--anchor-offset", (h + nav.offsetHeight + 10) + "px");
        }
        place();
        window.addEventListener("resize", place);
        var links = nav.querySelectorAll("a[data-section]");
        if (!("IntersectionObserver" in window)) return;
        var visible = {};
        var obs = new IntersectionObserver(function (entries) {
            entries.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
            var current = null;
            links.forEach(function (a) { if (!current && visible[a.getAttribute("data-section")]) current = a; });
            links.forEach(function (a) { a.classList.toggle("active", a === current); });
        }, { rootMargin: "-25% 0px -60% 0px" });
        links.forEach(function (a) {
            var el = document.getElementById(a.getAttribute("data-section"));
            if (el) obs.observe(el);
        });
    }

    function bind() {
        $("#global-scope").addEventListener("change", function () { applyScope(this.value, true); });
        $("#auto-refresh-toggle").addEventListener("change", function () {
            state.autoRefresh = this.checked;
            if (this.checked) { state.countdown = CFG.refresh_interval; fetchLive(); }
        });
        document.addEventListener("visibilitychange", function () {
            if (!document.hidden && state.autoRefresh) { state.countdown = CFG.refresh_interval; fetchLive(); }
        });
        $("#detail-scope").addEventListener("change", renderDetail);
        $("#results-scope").addEventListener("change", renderChart);
        $("#results-metric").addEventListener("change", renderChart);
        ["#comparison-level", "#comparison-scope", "#comparison-province"].forEach(function (s) {
            $(s).addEventListener("change", renderComparison);
        });
        ["#ms-level", "#ms-province"].forEach(function (s) { $(s).addEventListener("change", renderMesas); });
        $("#evo-metric").addEventListener("change", renderEvolution);
        ["#an-level", "#an-province", "#an-measure", "#an-party"].forEach(function (s) {
            $(s).addEventListener("change", renderAnalysis);
        });
        $("#an-corr-table").addEventListener("click", function (ev) {
            var tr = ev.target.closest("tr[data-key]");
            if (!tr) return;
            $("#an-party").value = tr.getAttribute("data-key");
            renderAnalysis();
        });
        ["#map-year", "#map-level", "#map-province", "#map-metric", "#map-party"].forEach(function (s) {
            $(s).addEventListener("change", renderMap);
        });
        $("#map-canarias").addEventListener("click", function () {
            if (!state.map) return;
            var toCan = this.textContent === "Canarias";
            var v = toCan ? VIEW_CANARIAS : VIEW_PENINSULA;
            state.map.setView(v.center, v.zoom);
            this.textContent = toCan ? "Península" : "Canarias";
        });
        $("#last-seat-toggle").addEventListener("click", function () {
            state.lastSeatAll = !state.lastSeatAll;
            renderLastSeat();
        });
    }

    document.addEventListener("DOMContentLoaded", function () {
        bind();
        $("#countdown").textContent = CFG.refresh_interval + "s";
        initNav();
        fetchLive();
        fetchPrev();
        setInterval(tick, 1000);
    });
})();
