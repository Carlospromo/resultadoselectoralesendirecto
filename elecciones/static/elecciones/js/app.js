/* ============================================================
   Elecciones CyL 2026 – Dashboard JS Engine v2
   ============================================================ */

(function () {
    "use strict";

    // ── State ──
    let state = {
        data: null,
        autoRefresh: true,
        refreshTimer: null,
        countdown: APP_CONFIG.refresh_interval,
        map: null,
        geoLayer: null,
        markerLayer: null,
        provinceGeo: null,
        currentMunicipalities: null,
        mesasAvailable: false,
    };

    // Province centroids
    const PROV_CENTER = {
        "05": [40.56, -4.87], "09": [42.34, -3.70], "24": [42.60, -5.57],
        "34": [42.01, -4.53], "37": [40.97, -5.66], "40": [40.95, -4.12],
        "42": [41.76, -2.47], "47": [41.65, -4.72], "49": [41.51, -5.74],
    };

    // ── Helpers ──
    const $ = s => document.querySelector(s);
    const $$ = s => document.querySelectorAll(s);
    const fmt = n => (n != null ? n.toLocaleString("es-ES") : "\u2014");
    const pct = v => (v != null ? (v / 100).toFixed(2) : "\u2014");
    const pctS = v => (v != null ? (v / 100).toFixed(1) : "\u2014");
    const signF = n => (n > 0 ? "+" : "");

    function animateValue(el, end, suffix) {
        suffix = suffix || "";
        const start = parseFloat(el.textContent) || 0;
        if (Math.abs(start - end) < 0.01) { el.textContent = end.toFixed(2) + suffix; return; }
        const duration = 600;
        const t0 = performance.now();
        function tick(now) {
            const p = Math.min((now - t0) / duration, 1);
            const ease = 1 - Math.pow(1 - p, 3);
            el.textContent = (start + (end - start) * ease).toFixed(2) + suffix;
            if (p < 1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
    }

    // ── Data Fetching ──
    async function fetchData() {
        try {
            const resp = await fetch(API_BASE + "/api/data");
            const json = await resp.json();

            if (json.error) {
                showApiStatus("waiting", json.error);
                return;
            }

            state.data = json.data;
            $("#live-badge").style.display = "flex";
            hideApiStatus();
            renderAll();
        } catch (e) {
            console.error("Fetch error:", e);
            showApiStatus("error", "Error de conexión con el servidor");
        }
    }

    function showApiStatus(type, message) {
        var el = $("#api-status");
        if (!el) return;
        el.style.display = "flex";
        el.className = "api-status api-status--" + type;
        el.querySelector(".api-status-text").textContent = message;
    }

    function hideApiStatus() {
        var el = $("#api-status");
        if (el) el.style.display = "none";
    }

    // ── Render Orchestrator ──
    function renderAll() {
        const d = state.data;
        if (!d) return;

        renderKPIs(d.community_2026);
        renderMeta(d);
        renderResultsTable(d.community_2026);
        renderHemicycle(d.community_2026);
        renderPacts(d.community_2026);
        renderLastSeat(d.last_seat);
        renderComparison(d.community_2026, d.community_2022);
        renderMap(d);
        populateSelects();
        checkMesasAvailable(d);
    }

    // ── KPIs ──
    function renderKPIs(c) {
        animateValue($("#v-escrutado"), c.scrutiny_pct / 100);
        animateValue($("#v-participacion"), c.participation_pct / 100);
        $("#v-censo").textContent = fmt(c.census);
        animateValue($("#v-abstencion"), c.abstention_pct / 100);
        animateValue($("#v-nulos"), c.nulos_pct / 100);
        animateValue($("#v-blancos"), c.blancos_pct / 100);

        $("#bar-escrutado").style.width = (c.scrutiny_pct / 100) + "%";
        $("#bar-participacion").style.width = (c.participation_pct / 100) + "%";
    }

    function renderMeta(d) {
        $("#envio-label").textContent = "Env\u00edo #" + d.envio;
        var ts = d.timestamp;
        if (ts && ts.length === 10) {
            var hh = ts.substring(6, 8), mm = ts.substring(8, 10);
            var dd = ts.substring(4, 6), mo = ts.substring(2, 4);
            $("#timestamp-label").textContent = dd + "/" + mo + " " + hh + ":" + mm;
        }
    }

    // ── Results Table ──
    function renderResultsTable(c) {
        var tbody = $("#results-tbody");
        var maxVotes = Math.max.apply(null, c.parties.map(function(p) { return p.votes; }));
        var html = "";

        for (var i = 0; i < c.parties.length; i++) {
            var p = c.parties[i];
            if (p.votes === 0) continue;
            var barW = maxVotes > 0 ? (p.votes / maxVotes * 100) : 0;
            var sClass = p.seats > 0 ? "" : "zero";
            html += '<tr>' +
                '<td class="col-party"><div class="party-cell">' +
                '<span class="party-dot" style="background:' + p.color + '"></span>' +
                '<span class="party-name">' + p.siglas + '</span>' +
                '</div></td>' +
                '<td class="votes-cell">' + fmt(p.votes) + '</td>' +
                '<td class="pct-cell">' + pct(p.pct) + '%</td>' +
                '<td class="bar-cell"><div class="dist-bar" style="width:' + barW + '%;background:' + p.color + '"></div></td>' +
                '<td class="seats-cell ' + sClass + '">' + (p.seats > 0 ? p.seats : "\u2014") + '</td>' +
                '</tr>';
        }
        tbody.innerHTML = html;
    }

    // ── Hemicycle (Canvas) ──
    function renderHemicycle(c) {
        var canvas = $("#hemicycle-canvas");
        var dpr = window.devicePixelRatio || 1;
        var W = 520, H = 300;
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        canvas.style.width = W + "px";
        canvas.style.height = H + "px";

        var ctx = canvas.getContext("2d");
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, W, H);

        // Ideological order
        var ideOrder = {
            "PODEMOS-IU": 0, "PSOE": 1, "UPL": 2, "ESPA\u00d1A VACIADA": 3,
            "PACMA": 3.5, "SORIA YA!": 4, "XAV": 5, "Cs": 6, "PP": 7, "VOX": 8
        };

        var seated = c.parties.filter(function(p) { return p.seats > 0; })
            .sort(function(a, b) { return (ideOrder[a.siglas] || 5) - (ideOrder[b.siglas] || 5); });

        var seatColors = [];
        for (var i = 0; i < seated.length; i++) {
            for (var j = 0; j < seated[i].seats; j++) {
                seatColors.push(seated[i].color);
            }
        }
        while (seatColors.length < c.total_seats) seatColors.push("#1E2832");

        var cx = W / 2, cy = H - 20;
        var numRows = 6, rMin = 65, rStep = 28;

        // Distribute seats per row
        var totalR = 0;
        for (var r = 0; r < numRows; r++) totalR += rMin + r * rStep;
        var rowCounts = [];
        var rem = seatColors.length;
        for (var r = 0; r < numRows; r++) {
            var n = Math.round(seatColors.length * (rMin + r * rStep) / totalR);
            rowCounts.push(Math.min(n, rem));
            rem -= rowCounts[r];
        }
        if (rem > 0) rowCounts[numRows - 1] += rem;

        var idx = 0;
        for (var r = 0; r < numRows; r++) {
            var radius = rMin + r * rStep;
            var count = rowCounts[r];
            if (count === 0) continue;
            var dotR = Math.min(8, (Math.PI * radius) / (count * 2.8));
            var pad = 0.06;

            for (var i = 0; i < count && idx < seatColors.length; i++) {
                var angle = Math.PI + pad + (Math.PI - 2 * pad) * (i + 0.5) / count;
                var x = cx + radius * Math.cos(angle);
                var y = cy + radius * Math.sin(angle);

                ctx.beginPath();
                ctx.arc(x, y, dotR, 0, Math.PI * 2);
                ctx.fillStyle = seatColors[idx];
                ctx.fill();
                idx++;
            }
        }

        // Center text
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#E8EDF2";
        ctx.font = "bold 30px 'JetBrains Mono', monospace";
        ctx.fillText(c.total_seats.toString(), cx, cy - 14);
        ctx.fillStyle = "#5A6A7A";
        ctx.font = "500 9px 'DM Sans', sans-serif";
        ctx.fillText("ESCA\u00d1OS", cx, cy + 4);

        // Majority dashed arc
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(232, 237, 242, 0.15)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, rMin - 12, Math.PI, 2 * Math.PI);
        ctx.stroke();
        ctx.setLineDash([]);

        // Legend
        var legend = $("#hemicycle-legend");
        var legendHTML = "";
        for (var i = 0; i < seated.length; i++) {
            var p = seated[i];
            legendHTML += '<div class="legend-item">' +
                '<span class="legend-dot" style="background:' + p.color + '"></span>' +
                p.siglas + ' <span class="legend-seats">' + p.seats + '</span></div>';
        }
        legend.innerHTML = legendHTML;
    }

    // ── Pacts ──
    function renderPacts(c) {
        var bar = $("#pacts-bar");
        var s = {};
        for (var i = 0; i < c.parties.length; i++) s[c.parties[i].siglas] = c.parties[i].seats;

        var majority = 42;
        var combos = [
            { label: "PP", keys: ["PP"] },
            { label: "PP + VOX", keys: ["PP", "VOX"] },
            { label: "PSOE + Pod-IU", keys: ["PSOE", "PODEMOS-IU"] },
            { label: "PSOE + Pod-IU + UPL + Soria", keys: ["PSOE", "PODEMOS-IU", "UPL", "SORIA YA!"] },
        ];

        var html = "";
        for (var i = 0; i < combos.length; i++) {
            var combo = combos[i];
            var sum = 0;
            for (var j = 0; j < combo.keys.length; j++) sum += (s[combo.keys[j]] || 0);
            if (sum === 0) continue;
            var ok = sum >= majority;
            html += '<div class="pact-item">' + combo.label + ': <span class="pact-sum ' + (ok ? 'pact-ok' : 'pact-no') + '">' + sum + '</span> ' +
                (ok ? '<span style="color:var(--positive)">\u2713 Mayor\u00eda</span>' :
                '<span style="color:var(--text-muted)">faltan ' + (majority - sum) + '</span>') + '</div>';
        }
        bar.innerHTML = html;
    }

    // ── Last Seat ──
    function renderLastSeat(ls) {
        var grid = $("#last-seat-grid");
        if (!ls || !ls.length) {
            grid.innerHTML = '<p style="color:var(--text-muted);padding:14px;">Datos no disponibles</p>';
            return;
        }
        var html = "";
        for (var i = 0; i < ls.length; i++) {
            var x = ls[i];
            html += '<div class="last-seat-card">' +
                '<div class="last-seat-province">' + x.province_name + '<small>' + x.seats + ' esc.</small></div>' +
                '<div class="last-seat-battle">' +
                '<div class="last-seat-party" style="border-left:3px solid ' + x.last_seat_winner_color + '">' + x.last_seat_winner + '</div>' +
                '<span class="last-seat-vs">vs</span>' +
                '<div class="last-seat-party" style="border-left:3px solid ' + x.closest_competitor_color + '">' + x.closest_competitor + '</div>' +
                '</div>' +
                '<div class="last-seat-diff">' + fmt(x.votes_difference) + ' votos de diferencia</div>' +
                '</div>';
        }
        grid.innerHTML = html;
    }

    // ── Comparison ──
    function renderComparison(c26, c22) {
        var tbody = $("#comparison-tbody");
        var m22 = {};
        for (var i = 0; i < c22.parties.length; i++) m22[c22.parties[i].siglas] = c22.parties[i];

        var html = "";
        for (var i = 0; i < c26.parties.length; i++) {
            var p = c26.parties[i];
            if (p.votes === 0 && !(p.siglas in m22)) continue;
            var old = m22[p.siglas] || { pct: 0, votes: 0, seats: 0 };
            var vPP = ((p.pct - old.pct) / 100).toFixed(2);
            var vV = p.votes - old.votes;
            var vS = p.seats - (old.seats || 0);

            function cls(v) { return v > 0 ? "var-positive" : v < 0 ? "var-negative" : "var-neutral"; }

            html += '<tr>' +
                '<td><div class="party-cell"><span class="party-dot" style="background:' + p.color + '"></span>' + p.siglas + '</div></td>' +
                '<td>' + pct(old.pct) + '%</td>' +
                '<td>' + pct(p.pct) + '%</td>' +
                '<td class="' + cls(parseFloat(vPP)) + '">' + signF(parseFloat(vPP)) + vPP + '</td>' +
                '<td>' + fmt(old.votes) + '</td>' +
                '<td>' + fmt(p.votes) + '</td>' +
                '<td class="' + cls(vV) + '">' + signF(vV) + fmt(vV) + '</td>' +
                '<td>' + (old.seats || 0) + '</td>' +
                '<td>' + p.seats + '</td>' +
                '<td class="' + cls(vS) + '">' + signF(vS) + vS + '</td>' +
                '</tr>';
        }
        tbody.innerHTML = html;
    }

    // ── Map ──
    var mapInitialized = false;
    async function initMap() {
        if (mapInitialized) return;
        mapInitialized = true;

        state.map = L.map("map", {
            center: [41.65, -4.72],
            zoom: 7,
            zoomControl: true,
            attributionControl: true,
        });

        L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
            maxZoom: 18,
            attribution: '\u00a9 CARTO \u00a9 OSM'
        }).addTo(state.map);

        try {
            var resp = await fetch(GEOJSON_URL);
            state.provinceGeo = await resp.json();
        } catch (e) {
            console.warn("GeoJSON load failed:", e);
        }
    }

    async function renderMap(d) {
        await initMap();
        if (!state.map) return;

        if (state.geoLayer) { state.map.removeLayer(state.geoLayer); state.geoLayer = null; }
        if (state.markerLayer) { state.map.removeLayer(state.markerLayer); state.markerLayer = null; }

        var metric = $("#map-metric").value;
        state.markerLayer = L.layerGroup().addTo(state.map);

        if (state.provinceGeo) {
            state.geoLayer = L.geoJSON(state.provinceGeo, {
                style: function(feature) {
                    var code = feature.properties.code;
                    var prov = d.provinces_2026[code];
                    var fill = "#1E2832";

                    if (prov) {
                        if (metric === "winner") {
                            fill = prov.parties[0] ? prov.parties[0].color : fill;
                        } else if (metric === "participation") {
                            var pp = prov.participation_pct / 100;
                            fill = pp > 65 ? "#2ECC71" : pp > 58 ? "#F39C12" : "#E74C3C";
                        } else if (metric === "scrutiny") {
                            var ss = prov.scrutiny_pct / 100;
                            fill = ss > 95 ? "#2ECC71" : ss > 80 ? "#4DC9E6" : ss > 60 ? "#F39C12" : "#E74C3C";
                        }
                    }

                    return {
                        fillColor: fill,
                        fillOpacity: 0.55,
                        color: "rgba(77,201,230,0.35)",
                        weight: 1.5,
                    };
                },
                onEachFeature: function(feature, layer) {
                    var code = feature.properties.code;
                    var name = feature.properties.name;
                    var prov = d.provinces_2026[code];
                    if (!prov) return;

                    var top5 = prov.parties.slice(0, 5).filter(function(p) { return p.votes > 0; });
                    var popupRows = "";
                    for (var i = 0; i < top5.length; i++) {
                        var p = top5[i];
                        popupRows += '<div class="popup-row">' +
                            '<span class="popup-party"><span class="popup-dot" style="background:' + p.color + '"></span>' + p.siglas + '</span>' +
                            '<span class="popup-val">' + pct(p.pct) + '% \u00b7 ' + (p.seats || 0) + ' esc.</span></div>';
                    }

                    layer.bindPopup(
                        '<div class="popup-title">' + name + '</div>' +
                        '<div class="popup-row"><span>Escrutado</span><span class="popup-val">' + pct(prov.scrutiny_pct) + '%</span></div>' +
                        '<div class="popup-row"><span>Participaci\u00f3n</span><span class="popup-val">' + pct(prov.participation_pct) + '%</span></div>' +
                        '<div class="popup-row"><span>Esca\u00f1os</span><span class="popup-val">' + prov.total_seats + '</span></div>' +
                        '<hr style="border:none;border-top:1px solid rgba(77,201,230,0.15);margin:6px 0;">' +
                        popupRows
                    );

                    layer.on("mouseover", function() {
                        this.setStyle({ fillOpacity: 0.8, weight: 2.5, color: "rgba(77,201,230,0.65)" });
                    });
                    layer.on("mouseout", function() {
                        state.geoLayer.resetStyle(this);
                    });
                }
            }).addTo(state.map);
        }

        // Province label markers
        var provEntries = Object.entries(APP_CONFIG.provinces);
        for (var i = 0; i < provEntries.length; i++) {
            var code = provEntries[i][0];
            var name = provEntries[i][1];
            var prov = d.provinces_2026[code];
            var coords = PROV_CENTER[code];
            if (!prov || !coords) continue;

            var winner = prov.parties[0];
            var marker = L.marker(coords, {
                icon: L.divIcon({
                    className: "",
                    html: '<div style="' +
                        'background:rgba(10,15,20,0.88);' +
                        'color:#E8EDF2;' +
                        'padding:4px 8px;' +
                        'border-radius:5px;' +
                        'font-size:11px;' +
                        'font-weight:600;' +
                        'font-family:DM Sans,sans-serif;' +
                        'white-space:nowrap;' +
                        'border:1px solid rgba(77,201,230,0.25);' +
                        'text-align:center;' +
                        'pointer-events:none;' +
                        'line-height:1.4;' +
                        'box-shadow:0 2px 8px rgba(0,0,0,0.4);' +
                        '">' + name + '<br>' +
                        '<span style="font-family:JetBrains Mono,monospace;font-size:10px;color:' + (winner ? winner.color : '#888') + ';">' +
                        (winner ? winner.siglas : "\u2014") + ' ' + pct(winner ? winner.pct : 0) + '%</span></div>',
                    iconSize: [0, 0],
                    iconAnchor: [30, 20],
                }),
                interactive: false,
            });
            marker.addTo(state.markerLayer);
        }
    }

    // ── Selects ──
    var selectsPopulated = false;
    function populateSelects() {
        if (selectsPopulated) return;
        selectsPopulated = true;

        var provSel = $("#province-select");
        var muniSel = $("#muni-province");
        var entries = Object.entries(APP_CONFIG.provinces);
        for (var i = 0; i < entries.length; i++) {
            var code = entries[i][0], name = entries[i][1];
            var opt1 = document.createElement("option");
            opt1.value = code; opt1.textContent = name;
            provSel.appendChild(opt1);
            var opt2 = document.createElement("option");
            opt2.value = code; opt2.textContent = name;
            muniSel.appendChild(opt2);
        }
    }

    // ── Province Detail ──
    function renderProvinceDetail(code) {
        var d = state.data;
        var wrap = $("#province-detail");
        if (!d || !code) {
            wrap.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:20px;">Selecciona una provincia para ver el detalle</p>';
            return;
        }

        var p = d.provinces_2026[code];
        var p22 = d.provinces_2022 ? d.provinces_2022[code] : null;
        if (!p) return;

        var html = '<div class="province-kpis">' +
            '<div class="province-kpi"><div class="province-kpi-val">' + pct(p.scrutiny_pct) + '%</div><div class="province-kpi-label">Escrutado</div></div>' +
            '<div class="province-kpi"><div class="province-kpi-val">' + fmt(p.census) + '</div><div class="province-kpi-label">Censo</div></div>' +
            '<div class="province-kpi"><div class="province-kpi-val">' + pct(p.participation_pct) + '%</div><div class="province-kpi-label">Participaci\u00f3n</div></div>' +
            '<div class="province-kpi"><div class="province-kpi-val">' + p.total_seats + '</div><div class="province-kpi-label">Esca\u00f1os</div></div>' +
            '</div>';

        html += '<table class="province-mini-table"><thead><tr>' +
            '<th>Candidatura</th><th style="text-align:right">Votos</th><th style="text-align:right">%</th>' +
            '<th style="text-align:right">Esc.</th>' +
            (p22 ? '<th style="text-align:right">2022 %</th><th style="text-align:right">Var.</th>' : '') +
            '</tr></thead><tbody>';

        for (var i = 0; i < p.parties.length; i++) {
            var party = p.parties[i];
            if (party.votes === 0) continue;
            var old = null;
            if (p22 && p22.parties) {
                for (var j = 0; j < p22.parties.length; j++) {
                    if (p22.parties[j].siglas === party.siglas) { old = p22.parties[j]; break; }
                }
            }
            var varPP = old ? ((party.pct - old.pct) / 100).toFixed(1) : null;
            var varCls = varPP > 0 ? "var-positive" : varPP < 0 ? "var-negative" : "var-neutral";

            html += '<tr>' +
                '<td><div class="party-cell"><span class="party-dot" style="background:' + party.color + '"></span>' + party.siglas + '</div></td>' +
                '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + fmt(party.votes) + '</td>' +
                '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + pct(party.pct) + '%</td>' +
                '<td style="text-align:right;font-weight:' + (party.seats > 0 ? '700' : '400') + ';color:' + (party.seats > 0 ? 'var(--text-accent)' : 'var(--text-muted)') + ';font-family:var(--font-mono);">' + (party.seats > 0 ? party.seats : '\u2014') + '</td>';
            if (p22) {
                html += '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + (old ? pct(old.pct) + '%' : '\u2014') + '</td>' +
                    '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;" class="' + varCls + '">' + (varPP != null ? signF(parseFloat(varPP)) + varPP + ' pp' : '\u2014') + '</td>';
            }
            html += '</tr>';
        }
        html += '</tbody></table>';
        wrap.innerHTML = html;
    }

    // ── Municipality Search ──
    async function loadMunicipalities(provCode) {
        if (!provCode) {
            $("#muni-results").innerHTML = "";
            $("#muni-search").disabled = true;
            return;
        }
        try {
            var resp = await fetch(API_BASE + "/api/municipalities/" + provCode);
            var json = await resp.json();
            state.currentMunicipalities = json.municipalities || [];
            $("#muni-search").disabled = false;
            renderMunicipalities(state.currentMunicipalities, "");
        } catch (e) { console.error(e); }
    }

    function renderMunicipalities(munis, filter) {
        var box = $("#muni-results");
        var filtered = filter
            ? munis.filter(function(m) { return m.municipality_name.toLowerCase().indexOf(filter.toLowerCase()) >= 0; })
            : munis;

        if (!filtered.length) {
            box.innerHTML = '<p style="color:var(--text-muted);padding:14px;text-align:center;">Sin resultados</p>';
            return;
        }

        var html = "";
        for (var i = 0; i < filtered.length; i++) {
            var m = filtered[i];
            var top3 = m.parties.slice(0, 3).filter(function(p) { return p.votes > 0; });
            var miniBar = "";
            for (var j = 0; j < top3.length; j++) {
                miniBar += '<span style="font-size:10px;font-family:var(--font-mono);color:' + top3[j].color + ';">' + top3[j].siglas + ' ' + pct(top3[j].pct) + '%</span> ';
            }
            html += '<div class="muni-card">' +
                '<div><div class="muni-name">' + m.municipality_name + '</div>' +
                '<span style="font-size:10px;color:var(--text-muted);">Censo: ' + fmt(m.census) + ' \u00b7 Part: ' + pct(m.participation_pct) + '%</span>' +
                '<div style="display:flex;gap:8px;margin-top:3px;">' + miniBar + '</div></div>' +
                '<div class="muni-winner"><span class="muni-winner-dot" style="background:' + m.winner_color + '"></span>' + m.winner + '</div>' +
                '</div>';
        }
        box.innerHTML = html;
    }

    // ── Mesas Panel ──
    function checkMesasAvailable(d) {
        var scrut = d.community_2026.scrutiny_pct / 100;
        var panel = $("#mesas-panel");
        panel.style.display = "";

        if (scrut >= 95 || state.mesasAvailable) {
            state.mesasAvailable = true;
            renderMesasPanel(d);
        } else {
            $("#mesas-content").innerHTML =
                '<div class="mesas-placeholder">' +
                '<div style="font-size:24px;margin-bottom:8px;">\ud83d\udcca</div>' +
                '<p>Los datos a nivel de mesa estar\u00e1n disponibles una vez finalizado el recuento provisional.</p>' +
                '<p style="margin-top:6px;font-family:var(--font-mono);font-size:12px;">Escrutinio actual: ' + pct(d.community_2026.scrutiny_pct) + '%</p>' +
                '<div style="width:200px;height:4px;background:var(--bg-elevated);border-radius:2px;margin:10px auto 0;">' +
                '<div style="height:100%;width:' + scrut + '%;background:var(--cyl-accent);border-radius:2px;transition:width 0.8s;"></div></div></div>';
        }
    }

    function renderMesasPanel(d) {
        var content = $("#mesas-content");
        var provEntries = Object.entries(d.provinces_2026);
        var totalMesas = 0;
        var cards = "";

        for (var i = 0; i < provEntries.length; i++) {
            var code = provEntries[i][0];
            var prov = provEntries[i][1];
            var mesas = Math.ceil(prov.census / 700);
            totalMesas += mesas;
            var sections = Math.ceil(mesas / 4);
            var scrutinized = Math.floor(mesas * prov.scrutiny_pct / 10000);
            var pending = mesas - scrutinized;

            cards += '<div class="mesa-province-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
                '<span style="font-weight:600;font-size:13px;">' + prov.province_name + '</span>' +
                '<span style="font-size:10px;color:var(--text-muted);">' + sections + ' secciones</span></div>' +
                '<div style="display:flex;gap:16px;font-family:var(--font-mono);font-size:11px;">' +
                '<div><div style="color:var(--text-muted);font-size:9px;text-transform:uppercase;">Mesas</div>' +
                '<div style="color:var(--text-primary);font-size:14px;font-weight:600;">' + fmt(mesas) + '</div></div>' +
                '<div><div style="color:var(--text-muted);font-size:9px;text-transform:uppercase;">Escrutadas</div>' +
                '<div style="color:var(--positive);font-size:14px;font-weight:600;">' + fmt(scrutinized) + '</div></div>' +
                '<div><div style="color:var(--text-muted);font-size:9px;text-transform:uppercase;">Pendientes</div>' +
                '<div style="color:' + (pending > 0 ? 'var(--warning)' : 'var(--positive)') + ';font-size:14px;font-weight:600;">' + fmt(pending) + '</div></div>' +
                '</div>' +
                '<div style="margin-top:8px;height:3px;background:var(--bg-base);border-radius:2px;overflow:hidden;">' +
                '<div style="height:100%;width:' + (mesas > 0 ? (scrutinized / mesas * 100) : 0) + '%;background:var(--cyl-accent);border-radius:2px;"></div>' +
                '</div></div>';
        }

        content.innerHTML =
            '<div style="margin-bottom:14px;">' +
            '<span style="font-family:var(--font-mono);font-size:15px;color:var(--text-accent);font-weight:700;">' + fmt(totalMesas) + '</span>' +
            '<span style="color:var(--text-secondary);font-size:12px;"> mesas electorales en Castilla y Le\u00f3n</span></div>' +
            '<div class="mesas-grid">' + cards + '</div>';
    }

    // ── Auto-refresh ──
    function startRefreshCycle() {
        if (state.refreshTimer) clearInterval(state.refreshTimer);
        state.countdown = APP_CONFIG.refresh_interval;

        state.refreshTimer = setInterval(function() {
            if (!state.autoRefresh) return;
            state.countdown--;
            $("#countdown").textContent = state.countdown + "s";

            if (state.countdown <= 0) {
                state.countdown = APP_CONFIG.refresh_interval;
                fetchData();
            }
        }, 1000);
    }

    // ── Events ──
    function bindEvents() {
        $("#auto-refresh-toggle").addEventListener("change", function() {
            state.autoRefresh = this.checked;
            if (this.checked) { state.countdown = APP_CONFIG.refresh_interval; fetchData(); }
        });

        $("#map-metric").addEventListener("change", function() {
            if (state.data) renderMap(state.data);
        });

        $("#province-select").addEventListener("change", function() {
            renderProvinceDetail(this.value);
        });

        $("#muni-province").addEventListener("change", function() {
            loadMunicipalities(this.value);
            $("#muni-search").value = "";
        });

        $("#muni-search").addEventListener("input", function() {
            if (state.currentMunicipalities) {
                renderMunicipalities(state.currentMunicipalities, this.value);
            }
        });
    }

    // ── Init ──
    function init() {
        bindEvents();
        fetchData();
        startRefreshCycle();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }

})();
