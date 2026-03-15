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
        municipalityGeo: null,
        currentMunicipalities: null,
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

        renderKPIs(d.community_2026, d.community_2022);
        renderMeta(d);
        renderResultsChart(d.community_2026, d.community_2022);
        renderHemicycle(d.community_2026);
        renderPacts(d.community_2026);
        renderLastSeat(d.last_seat);
        renderComparison(d);
        renderMap(d);
        populateSelects();
    }

    // ── KPIs ──
    function renderKPIs(c, c22) {
        animateValue($("#v-escrutado"), c.scrutiny_pct / 100);
        animateValue($("#v-participacion"), c.participation_pct / 100);
        $("#v-censo").textContent = fmt(c.census);
        animateValue($("#v-abstencion"), c.abstention_pct / 100);
        animateValue($("#v-nulos"), c.nulos_pct / 100);
        animateValue($("#v-blancos"), c.blancos_pct / 100);

        $("#bar-escrutado").style.width = (c.scrutiny_pct / 100) + "%";
        $("#bar-participacion").style.width = (c.participation_pct / 100) + "%";

        // 2022 comparison badges
        if (c22 && c22.parties && c22.parties.length > 0) {
            setKpiDelta("kpi-participacion", c.participation_pct, c22.participation_pct);
            setKpiDelta("kpi-abstencion", c.abstention_pct, c22.abstention_pct);
            setKpiDelta("kpi-nulos", c.nulos_pct, c22.nulos_pct);
            setKpiDelta("kpi-blancos", c.blancos_pct, c22.blancos_pct);
            var censoDelta = $("#kpi-censo .kpi-delta");
            if (!censoDelta) {
                censoDelta = document.createElement("div");
                censoDelta.className = "kpi-delta";
                $("#kpi-censo").appendChild(censoDelta);
            }
            var censoVar = c.census - c22.census;
            censoDelta.className = "kpi-delta " + (censoVar > 0 ? "kpi-delta-pos" : censoVar < 0 ? "kpi-delta-neg" : "");
            censoDelta.textContent = "2022: " + fmt(c22.census) + " (" + signF(censoVar) + fmt(censoVar) + ")";
        }
    }

    function setKpiDelta(kpiId, current, prev) {
        var el = $("#" + kpiId + " .kpi-delta");
        if (!el) {
            el = document.createElement("div");
            el.className = "kpi-delta";
            $("#" + kpiId).appendChild(el);
        }
        var diff = ((current - prev) / 100).toFixed(2);
        var cls = diff > 0 ? "kpi-delta-pos" : diff < 0 ? "kpi-delta-neg" : "";
        el.className = "kpi-delta " + cls;
        el.textContent = "2022: " + pct(prev) + "% (" + signF(parseFloat(diff)) + diff + " pp)";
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

    // ── Results Chart (Chart.js grouped bars: 2022 vs 2026) ──
    var resultsChart = null;

    function getResultsMetric() {
        var sel = $("#results-metric");
        return sel ? sel.value : "seats";
    }

    function buildResultsChartData(c26, c22, metric) {
        // Build a map of 2022 parties
        var map22 = {};
        if (c22 && c22.parties) {
            for (var i = 0; i < c22.parties.length; i++) {
                map22[c22.parties[i].siglas] = c22.parties[i];
            }
        }

        // Use 2026 parties as the base list, filter parties with any data
        var labels = [], data26 = [], data22 = [], colors26 = [], colors22 = [];
        var parties = (c26 && c26.parties && c26.parties.length > 0) ? c26.parties : (c22 ? c22.parties : []);

        // Collect all party siglas from both years (ordered by 2026 if available)
        var seen = {};
        var allParties = [];
        if (c26 && c26.parties) {
            for (var i = 0; i < c26.parties.length; i++) {
                var s = c26.parties[i].siglas;
                if (!seen[s]) { seen[s] = true; allParties.push(c26.parties[i]); }
            }
        }
        if (c22 && c22.parties) {
            for (var i = 0; i < c22.parties.length; i++) {
                var s = c22.parties[i].siglas;
                if (!seen[s]) { seen[s] = true; allParties.push(c22.parties[i]); }
            }
        }

        for (var i = 0; i < allParties.length; i++) {
            var p = allParties[i];
            var siglas = p.siglas;
            var p26 = (c26 && c26.parties) ? c26.parties.find(function(x) { return x.siglas === siglas; }) : null;
            var p22 = map22[siglas] || null;

            var v26 = 0, v22 = 0;
            if (metric === "seats") {
                v26 = p26 ? p26.seats : 0;
                v22 = p22 ? p22.seats : 0;
            } else if (metric === "pct") {
                v26 = p26 ? p26.pct / 100 : 0;
                v22 = p22 ? p22.pct / 100 : 0;
            } else {
                v26 = p26 ? p26.votes : 0;
                v22 = p22 ? p22.votes : 0;
            }

            if (v26 === 0 && v22 === 0) continue;

            labels.push(siglas);
            data26.push(v26);
            data22.push(v22);
            colors26.push(p.color);
            colors22.push(p.color + "88"); // semi-transparent for 2022
        }

        return { labels: labels, data26: data26, data22: data22, colors26: colors26, colors22: colors22 };
    }

    function renderResultsChart(c26, c22) {
        var metric = getResultsMetric();
        var d = buildResultsChartData(c26, c22, metric);

        var metricLabels = { seats: "Escaños", pct: "% Voto válido", votes: "Total votos" };
        var yTitle = metricLabels[metric] || "";

        var canvas = $("#results-chart");
        if (!canvas) return;

        if (resultsChart) {
            resultsChart.destroy();
            resultsChart = null;
        }

        var ctx = canvas.getContext("2d");
        resultsChart = new Chart(ctx, {
            type: "bar",
            data: {
                labels: d.labels,
                datasets: [
                    {
                        label: "2026",
                        data: d.data26,
                        backgroundColor: d.colors26,
                        borderColor: d.colors26,
                        borderWidth: 1,
                        borderRadius: 3,
                    },
                    {
                        label: "2022",
                        data: d.data22,
                        backgroundColor: d.colors22,
                        borderColor: d.colors22.map(function(c) { return c.replace("88", "66"); }),
                        borderWidth: 1,
                        borderRadius: 3,
                        borderDash: [3, 3],
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: true,
                        position: "top",
                        labels: {
                            color: "#c0d0d8",
                            font: { size: 11, family: "'Inter', sans-serif" },
                            boxWidth: 14,
                            padding: 12,
                        },
                    },
                    tooltip: {
                        callbacks: {
                            label: function(ctx) {
                                var val = ctx.parsed.y;
                                if (metric === "pct") return ctx.dataset.label + ": " + val.toFixed(2) + "%";
                                if (metric === "votes") return ctx.dataset.label + ": " + val.toLocaleString("es-ES");
                                return ctx.dataset.label + ": " + val;
                            },
                        },
                    },
                },
                scales: {
                    x: {
                        ticks: { color: "#8ca0a8", font: { size: 11, weight: "600" } },
                        grid: { display: false },
                    },
                    y: {
                        beginAtZero: true,
                        title: { display: true, text: yTitle, color: "#8ca0a8", font: { size: 11 } },
                        ticks: {
                            color: "#8ca0a8",
                            font: { size: 10 },
                            callback: function(val) {
                                if (metric === "pct") return val.toFixed(1) + "%";
                                if (metric === "votes" && val >= 1000) return (val / 1000).toFixed(0) + "k";
                                return val;
                            },
                        },
                        grid: { color: "rgba(140,160,168,0.12)" },
                    },
                },
            },
        });
    }

    // Listen for metric change
    (function() {
        var sel = $("#results-metric");
        if (sel) {
            sel.addEventListener("change", function() {
                if (state.data) {
                    renderResultsChart(state.data.community_2026, state.data.community_2022);
                }
            });
        }
    })();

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
    function renderComparison(d) {
        var level = $("#comparison-level") ? $("#comparison-level").value : "community";
        var provCode = $("#comparison-province") ? $("#comparison-province").value : "";

        if (level === "province" && provCode) {
            renderComparisonProvince(d, provCode);
        } else if (level === "municipality" && provCode) {
            renderComparisonMunicipalities(d, provCode);
        } else {
            renderComparisonCommunity(d);
        }
    }

    function clsVar(v) { return v > 0 ? "var-positive" : v < 0 ? "var-negative" : "var-neutral"; }

    function renderComparisonCommunity(d) {
        var c26 = d.community_2026;
        var c22 = d.community_2022;
        var tbody = $("#comparison-tbody");
        var m22 = {};
        if (c22 && c22.parties) {
            for (var i = 0; i < c22.parties.length; i++) m22[c22.parties[i].siglas] = c22.parties[i];
        }

        // Update header for community view
        var thead = tbody.parentElement.querySelector("thead");
        thead.innerHTML = '<tr>' +
            '<th style="text-align:left">Candidatura</th>' +
            '<th>2022 %</th><th>2026 %</th><th>Var. (pp)</th>' +
            '<th>2022 Votos</th><th>2026 Votos</th><th>Var. Votos</th>' +
            '<th>2022 Esc.</th><th>2026 Esc.</th><th>Var.</th></tr>';

        var html = "";
        for (var i = 0; i < c26.parties.length; i++) {
            var p = c26.parties[i];
            if (p.votes === 0 && !(p.siglas in m22)) continue;
            var old = m22[p.siglas] || { pct: 0, votes: 0, seats: 0 };
            var vPP = ((p.pct - old.pct) / 100).toFixed(2);
            var vV = p.votes - old.votes;
            var vS = p.seats - (old.seats || 0);

            html += '<tr>' +
                '<td><div class="party-cell"><span class="party-dot" style="background:' + p.color + '"></span>' + p.siglas + '</div></td>' +
                '<td>' + pct(old.pct) + '%</td>' +
                '<td>' + pct(p.pct) + '%</td>' +
                '<td class="' + clsVar(parseFloat(vPP)) + '">' + signF(parseFloat(vPP)) + vPP + '</td>' +
                '<td>' + fmt(old.votes) + '</td>' +
                '<td>' + fmt(p.votes) + '</td>' +
                '<td class="' + clsVar(vV) + '">' + signF(vV) + fmt(vV) + '</td>' +
                '<td>' + (old.seats || 0) + '</td>' +
                '<td>' + p.seats + '</td>' +
                '<td class="' + clsVar(vS) + '">' + signF(vS) + vS + '</td>' +
                '</tr>';
        }
        tbody.innerHTML = html;
    }

    function renderComparisonProvince(d, provCode) {
        var p26 = d.provinces_2026 ? d.provinces_2026[provCode] : null;
        var p22 = d.provinces_2022 ? d.provinces_2022[provCode] : null;
        var tbody = $("#comparison-tbody");

        // Update header for province view
        var thead = tbody.parentElement.querySelector("thead");
        thead.innerHTML = '<tr>' +
            '<th style="text-align:left">Candidatura</th>' +
            '<th>2022 %</th><th>2026 %</th><th>Var. (pp)</th>' +
            '<th>2022 Votos</th><th>2026 Votos</th><th>Var. Votos</th>' +
            '<th>2022 Esc.</th><th>2026 Esc.</th><th>Var.</th></tr>';

        if (!p26) {
            tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:20px;">Sin datos de 2026</td></tr>';
            return;
        }

        var m22 = {};
        if (p22 && p22.parties) {
            for (var i = 0; i < p22.parties.length; i++) m22[p22.parties[i].siglas] = p22.parties[i];
        }

        var html = "";
        for (var i = 0; i < p26.parties.length; i++) {
            var p = p26.parties[i];
            if (p.votes === 0 && !(p.siglas in m22)) continue;
            var old = m22[p.siglas] || { pct: 0, votes: 0, seats: 0 };
            var vPP = ((p.pct - old.pct) / 100).toFixed(2);
            var vV = p.votes - old.votes;
            var vS = p.seats - (old.seats || 0);

            html += '<tr>' +
                '<td><div class="party-cell"><span class="party-dot" style="background:' + p.color + '"></span>' + p.siglas + '</div></td>' +
                '<td>' + pct(old.pct) + '%</td>' +
                '<td>' + pct(p.pct) + '%</td>' +
                '<td class="' + clsVar(parseFloat(vPP)) + '">' + signF(parseFloat(vPP)) + vPP + '</td>' +
                '<td>' + fmt(old.votes) + '</td>' +
                '<td>' + fmt(p.votes) + '</td>' +
                '<td class="' + clsVar(vV) + '">' + signF(vV) + fmt(vV) + '</td>' +
                '<td>' + (old.seats || 0) + '</td>' +
                '<td>' + p.seats + '</td>' +
                '<td class="' + clsVar(vS) + '">' + signF(vS) + vS + '</td>' +
                '</tr>';
        }

        // Add participation/census comparison row
        var partDiff = p22 ? ((p26.participation_pct - p22.participation_pct) / 100).toFixed(2) : "\u2014";
        html += '<tr style="border-top:2px solid var(--border-medium);">' +
            '<td><strong>Participaci\u00f3n</strong></td>' +
            '<td>' + (p22 ? pct(p22.participation_pct) + '%' : '\u2014') + '</td>' +
            '<td>' + pct(p26.participation_pct) + '%</td>' +
            '<td class="' + (p22 ? clsVar(parseFloat(partDiff)) : '') + '">' + (p22 ? signF(parseFloat(partDiff)) + partDiff : '\u2014') + '</td>' +
            '<td colspan="6"></td></tr>';

        tbody.innerHTML = html;
    }

    function renderComparisonMunicipalities(d, provCode) {
        var tbody = $("#comparison-tbody");

        // Update header for municipality view
        var thead = tbody.parentElement.querySelector("thead");
        thead.innerHTML = '<tr>' +
            '<th style="text-align:left">Municipio</th>' +
            '<th>Censo</th><th>Part. 2026</th><th>Part. 2022</th><th>Var. pp</th>' +
            '<th>Ganador 2026</th><th>% 2026</th><th>Ganador 2022</th><th>% 2022</th>' +
            '</tr>';

        // Get current 2026 municipality data
        var munis26 = [];
        if (d.municipalities && d.municipalities[provCode]) {
            munis26 = d.municipalities[provCode];
        }
        // Get 2022 municipality data
        var munis22map = {};
        if (d.municipalities_2022 && d.municipalities_2022[provCode]) {
            var m22list = d.municipalities_2022[provCode];
            for (var i = 0; i < m22list.length; i++) {
                munis22map[m22list[i].municipality_code] = m22list[i];
            }
        }

        if (!munis26.length) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:20px;">Datos municipales no disponibles. Selecciona una provincia.</td></tr>';
            return;
        }

        // Sort by census descending
        var sorted = munis26.slice().sort(function(a, b) { return b.census - a.census; });

        var html = "";
        for (var i = 0; i < sorted.length; i++) {
            var m = sorted[i];
            var m22 = munis22map[m.municipality_code];
            var partDiff = m22 ? ((m.participation_pct - m22.participation_pct) / 100).toFixed(1) : null;
            var winner26 = m.parties && m.parties[0] ? m.parties[0] : null;
            var winner22 = m22 && m22.parties && m22.parties[0] ? m22.parties[0] : null;

            html += '<tr>' +
                '<td style="text-align:left;font-family:var(--font-main);font-weight:500;color:var(--text-primary);">' + m.municipality_name + '</td>' +
                '<td>' + fmt(m.census) + '</td>' +
                '<td>' + pct(m.participation_pct) + '%</td>' +
                '<td>' + (m22 ? pct(m22.participation_pct) + '%' : '\u2014') + '</td>' +
                '<td class="' + (partDiff ? clsVar(parseFloat(partDiff)) : '') + '">' + (partDiff ? signF(parseFloat(partDiff)) + partDiff : '\u2014') + '</td>' +
                '<td>' + (winner26 ? '<span class="party-dot" style="background:' + winner26.color + ';display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;"></span>' + winner26.siglas : '\u2014') + '</td>' +
                '<td>' + (winner26 ? pct(winner26.pct) + '%' : '\u2014') + '</td>' +
                '<td>' + (winner22 ? '<span class="party-dot" style="background:' + winner22.color + ';display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;"></span>' + winner22.siglas : '\u2014') + '</td>' +
                '<td>' + (winner22 ? pct(winner22.pct) + '%' : '\u2014') + '</td>' +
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

        // Mapbox dark style tiles
        var mbToken = APP_CONFIG.mapbox_token || "";
        if (mbToken && mbToken.indexOf("placeholder") === -1) {
            L.tileLayer("https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}@2x?access_token=" + mbToken, {
                maxZoom: 18,
                attribution: '\u00a9 <a href="https://www.mapbox.com/">Mapbox</a> \u00a9 <a href="https://www.openstreetmap.org/">OSM</a>'
            }).addTo(state.map);
        } else {
            // Fallback to CARTO dark if no valid Mapbox token
            L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
                maxZoom: 18,
                attribution: '\u00a9 CARTO \u00a9 OSM'
            }).addTo(state.map);
        }

        try {
            var resp = await fetch(GEOJSON_PROVINCES_URL);
            state.provinceGeo = await resp.json();
        } catch (e) {
            console.warn("Province GeoJSON load failed:", e);
        }

        try {
            var resp2 = await fetch(GEOJSON_MUNICIPALITIES_URL);
            state.municipalityGeo = await resp2.json();
        } catch (e) {
            console.warn("Municipality GeoJSON load failed:", e);
        }

        // Populate party selector for "% voto" mode
        populatePartySelect();
    }

    function populatePartySelect() {
        var sel = $("#map-party");
        if (!sel || sel.options.length > 1) return;
        sel.innerHTML = "";
        var defaultOpt = document.createElement("option");
        defaultOpt.value = "";
        defaultOpt.textContent = "Seleccionar partido";
        sel.appendChild(defaultOpt);
        var knownParties = [
            { siglas: "PP", color: "#1D6FB4" },
            { siglas: "PSOE", color: "#E30613" },
            { siglas: "VOX", color: "#63BE21" },
            { siglas: "SORIA YA!", color: "#8B45A6" },
            { siglas: "UPL", color: "#7B2D8E" },
            { siglas: "XAV", color: "#FF8C00" },
            { siglas: "PODEMOS-IU", color: "#6B2F6B" },
        ];
        for (var i = 0; i < knownParties.length; i++) {
            var opt = document.createElement("option");
            opt.value = knownParties[i].siglas;
            opt.textContent = knownParties[i].siglas;
            sel.appendChild(opt);
        }
    }

    // Color helpers for map modes
    function getPartyColor(parties, partySiglas) {
        for (var i = 0; i < parties.length; i++) {
            if (parties[i].siglas === partySiglas) return parties[i].pct;
        }
        return 0;
    }

    function intensityColor(value, max, baseColor) {
        // Returns rgba with intensity based on value/max ratio
        var ratio = max > 0 ? Math.min(value / max, 1) : 0;
        var alpha = 0.15 + ratio * 0.75;
        return baseColor.replace(")", "," + alpha.toFixed(2) + ")").replace("rgb", "rgba");
    }

    function participationColor(pctVal) {
        var p = pctVal / 100;
        if (p > 70) return "#2ECC71";
        if (p > 65) return "#8BC34A";
        if (p > 60) return "#F39C12";
        if (p > 55) return "#FF9800";
        return "#E74C3C";
    }

    function scrutinyColor(pctVal) {
        var s = pctVal / 100;
        if (s > 95) return "#2ECC71";
        if (s > 85) return "#4DC9E6";
        if (s > 70) return "#F39C12";
        if (s > 50) return "#FF9800";
        return "#E74C3C";
    }

    function getFeatureFill(metric, parties, participation_pct, scrutiny_pct, selectedParty) {
        if (!parties || parties.length === 0) return "#1E2832";

        if (metric === "winner") {
            return parties[0].color;
        } else if (metric === "participation") {
            return participationColor(participation_pct);
        } else if (metric === "scrutiny") {
            return scrutinyColor(scrutiny_pct);
        } else if (metric === "party" && selectedParty) {
            var votePct = getPartyColor(parties, selectedParty);
            if (votePct === 0) return "#1E2832";
            // Find the party's base color
            var partyColor = "#4DC9E6";
            for (var i = 0; i < parties.length; i++) {
                if (parties[i].siglas === selectedParty) {
                    partyColor = parties[i].color;
                    break;
                }
            }
            // Intensity based on vote percentage (0-50% range mapped to opacity)
            var ratio = Math.min((votePct / 100) / 50, 1);
            var opacity = 0.2 + ratio * 0.7;
            return partyColor;
        }
        return "#1E2832";
    }

    function getFeatureOpacity(metric, parties, selectedParty) {
        if (metric === "party" && selectedParty) {
            var votePct = 0;
            for (var i = 0; i < parties.length; i++) {
                if (parties[i].siglas === selectedParty) {
                    votePct = parties[i].pct;
                    break;
                }
            }
            if (votePct === 0) return 0.1;
            return 0.2 + Math.min((votePct / 100) / 50, 1) * 0.6;
        }
        return 0.6;
    }

    function buildPopup(name, data, isProvince) {
        var top5 = data.parties.slice(0, 5).filter(function(p) { return p.votes > 0; });
        var rows = "";
        for (var i = 0; i < top5.length; i++) {
            var p = top5[i];
            rows += '<div class="popup-row">' +
                '<span class="popup-party"><span class="popup-dot" style="background:' + p.color + '"></span>' + p.siglas + '</span>' +
                '<span class="popup-val">' + pct(p.pct) + '%' + (isProvince ? ' \u00b7 ' + (p.seats || 0) + ' esc.' : '') + '</span></div>';
        }
        return '<div class="popup-title">' + name + '</div>' +
            '<div class="popup-row"><span>Escrutado</span><span class="popup-val">' + pct(data.scrutiny_pct) + '%</span></div>' +
            '<div class="popup-row"><span>Participaci\u00f3n</span><span class="popup-val">' + pct(data.participation_pct) + '%</span></div>' +
            (isProvince ? '<div class="popup-row"><span>Esca\u00f1os</span><span class="popup-val">' + data.total_seats + '</span></div>' : '') +
            '<hr style="border:none;border-top:1px solid rgba(77,201,230,0.15);margin:6px 0;">' + rows;
    }

    function renderMapLegend(metric, selectedParty) {
        var legendEl = $("#map-legend");
        if (!legendEl) return;
        var html = "";

        if (metric === "winner") {
            html = '<span class="map-legend-title">Color = partido m\u00e1s votado</span>';
        } else if (metric === "participation") {
            html = '<span class="map-legend-title">Participaci\u00f3n:</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#E74C3C"></span>&lt;55%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#FF9800"></span>55-60%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#F39C12"></span>60-65%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#8BC34A"></span>65-70%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#2ECC71"></span>&gt;70%</span>';
        } else if (metric === "scrutiny") {
            html = '<span class="map-legend-title">Escrutado:</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#E74C3C"></span>&lt;50%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#FF9800"></span>50-70%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#F39C12"></span>70-85%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#4DC9E6"></span>85-95%</span>' +
                '<span class="map-legend-item"><span class="map-legend-dot" style="background:#2ECC71"></span>&gt;95%</span>';
        } else if (metric === "party" && selectedParty) {
            html = '<span class="map-legend-title">% voto v\u00e1lido ' + selectedParty + ':</span>' +
                '<span class="map-legend-item">Intensidad = porcentaje de voto</span>';
        }
        legendEl.innerHTML = html;
    }

    async function renderMap(d) {
        await initMap();
        if (!state.map) return;

        if (state.geoLayer) { state.map.removeLayer(state.geoLayer); state.geoLayer = null; }
        if (state.markerLayer) { state.map.removeLayer(state.markerLayer); state.markerLayer = null; }

        var level = $("#map-level").value;
        var metric = $("#map-metric").value;
        var selectedParty = (metric === "party") ? $("#map-party").value : "";
        var filterProv = $("#map-province") ? $("#map-province").value : "";

        state.markerLayer = L.layerGroup().addTo(state.map);
        renderMapLegend(metric, selectedParty);

        if (level === "municipalities" && state.municipalityGeo) {
            // Filter municipalities by province if selected
            var muniData = state.municipalityGeo;
            if (filterProv) {
                muniData = {
                    type: "FeatureCollection",
                    features: state.municipalityGeo.features.filter(function(f) {
                        return f.properties.prov_code === filterProv;
                    })
                };
            }

            // Municipality-level view
            state.geoLayer = L.geoJSON(muniData, {
                style: function(feature) {
                    var provCode = feature.properties.prov_code;
                    var muniCode = feature.properties.code;
                    var md = findMuniData(d, provCode, muniCode);
                    var fill = "#1E2832";
                    var opacity = 0.6;

                    if (md) {
                        fill = getFeatureFill(metric, md.parties, md.participation_pct, md.scrutiny_pct, selectedParty);
                        opacity = getFeatureOpacity(metric, md.parties, selectedParty);
                    }

                    return {
                        fillColor: fill,
                        fillOpacity: opacity,
                        color: "rgba(77,201,230,0.15)",
                        weight: 0.5,
                    };
                },
                onEachFeature: function(feature, layer) {
                    var provCode = feature.properties.prov_code;
                    var muniCode = feature.properties.code;
                    var muniName = feature.properties.name;
                    var md = findMuniData(d, provCode, muniCode);

                    if (md) {
                        layer.bindPopup(buildPopup(muniName, md, false));
                    } else {
                        layer.bindPopup('<div class="popup-title">' + muniName + '</div><div style="color:var(--text-muted);font-size:11px;">Sin datos</div>');
                    }

                    layer.on("mouseover", function() {
                        this.setStyle({ fillOpacity: 0.85, weight: 1.5, color: "rgba(77,201,230,0.6)" });
                        this.bringToFront();
                    });
                    layer.on("mouseout", function() {
                        state.geoLayer.resetStyle(this);
                    });
                }
            }).addTo(state.map);

            // Fit bounds to filtered area
            if (filterProv && state.geoLayer.getBounds().isValid()) {
                state.map.fitBounds(state.geoLayer.getBounds(), { padding: [20, 20] });
            }

        } else if (state.provinceGeo) {
            // Filter provinces if selected
            var provData = state.provinceGeo;
            if (filterProv) {
                provData = {
                    type: "FeatureCollection",
                    features: state.provinceGeo.features.filter(function(f) {
                        return f.properties.code === filterProv;
                    })
                };
            }

            // Province-level view (default)
            state.geoLayer = L.geoJSON(provData, {
                style: function(feature) {
                    var code = feature.properties.code;
                    var prov = d.provinces_2026 ? d.provinces_2026[code] : null;
                    var fill = "#1E2832";
                    var opacity = 0.6;

                    if (prov) {
                        fill = getFeatureFill(metric, prov.parties, prov.participation_pct, prov.scrutiny_pct, selectedParty);
                        opacity = getFeatureOpacity(metric, prov.parties, selectedParty);
                    }

                    return {
                        fillColor: fill,
                        fillOpacity: opacity,
                        color: "rgba(77,201,230,0.35)",
                        weight: 1.5,
                    };
                },
                onEachFeature: function(feature, layer) {
                    var code = feature.properties.code;
                    var name = feature.properties.name;
                    var prov = d.provinces_2026 ? d.provinces_2026[code] : null;
                    if (prov) {
                        layer.bindPopup(buildPopup(name, prov, true));
                    }

                    layer.on("mouseover", function() {
                        this.setStyle({ fillOpacity: 0.85, weight: 2.5, color: "rgba(77,201,230,0.65)" });
                    });
                    layer.on("mouseout", function() {
                        state.geoLayer.resetStyle(this);
                    });
                }
            }).addTo(state.map);

            // Fit bounds to filtered area
            if (filterProv && state.geoLayer.getBounds().isValid()) {
                state.map.fitBounds(state.geoLayer.getBounds(), { padding: [20, 20] });
            } else if (!filterProv) {
                state.map.setView([41.65, -4.72], 7);
            }

            // Province label markers
            var provEntries = Object.entries(APP_CONFIG.provinces);
            for (var i = 0; i < provEntries.length; i++) {
                var code = provEntries[i][0];
                if (filterProv && code !== filterProv) continue;
                var name = provEntries[i][1];
                var prov = d.provinces_2026 ? d.provinces_2026[code] : null;
                var coords = PROV_CENTER[code];
                if (!prov || !coords) continue;

                var winner = prov.parties && prov.parties[0] ? prov.parties[0] : null;
                var marker = L.marker(coords, {
                    icon: L.divIcon({
                        className: "",
                        html: '<div style="' +
                            'background:rgba(10,15,20,0.88);color:#E8EDF2;padding:4px 8px;border-radius:5px;' +
                            'font-size:11px;font-weight:600;font-family:DM Sans,sans-serif;white-space:nowrap;' +
                            'border:1px solid rgba(77,201,230,0.25);text-align:center;pointer-events:none;' +
                            'line-height:1.4;box-shadow:0 2px 8px rgba(0,0,0,0.4);' +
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
    }

    // Helper to find municipality data from loaded state
    function findMuniData(d, provCode, muniCode) {
        if (!d || !d.municipalities) return null;
        var munis = d.municipalities[provCode];
        if (!munis) return null;
        // GeoJSON has 5-digit codes (e.g. "49069"), API has 3-digit (e.g. "069")
        var shortCode = muniCode.length === 5 ? muniCode.substring(2) : muniCode;
        for (var i = 0; i < munis.length; i++) {
            var mCode = munis[i].municipality_code;
            if (muniCode === mCode || shortCode === mCode || muniCode === provCode + mCode) return munis[i];
        }
        return null;
    }

    // ── Selects ──
    var selectsPopulated = false;
    function populateSelects() {
        if (selectsPopulated) return;
        selectsPopulated = true;

        var selectors = [
            $("#province-select"),
            $("#muni-province"),
            $("#map-province"),
            $("#comparison-province"),
        ];
        var entries = Object.entries(APP_CONFIG.provinces);
        for (var i = 0; i < entries.length; i++) {
            var code = entries[i][0], name = entries[i][1];
            for (var j = 0; j < selectors.length; j++) {
                if (!selectors[j]) continue;
                var opt = document.createElement("option");
                opt.value = code; opt.textContent = name;
                selectors[j].appendChild(opt);
            }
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

        // KPIs with 2022 comparison
        var partComp = "";
        if (p22) {
            var partDiff = ((p.participation_pct - p22.participation_pct) / 100).toFixed(1);
            var partCls = partDiff > 0 ? "var(--positive)" : partDiff < 0 ? "var(--negative)" : "var(--text-muted)";
            partComp = '<div class="province-kpi"><div class="province-kpi-val" style="font-size:13px;color:' + partCls + '">' + signF(parseFloat(partDiff)) + partDiff + ' pp</div><div class="province-kpi-label">vs 2022</div></div>';
        }

        var html = '<div class="province-kpis">' +
            '<div class="province-kpi"><div class="province-kpi-val">' + pct(p.scrutiny_pct) + '%</div><div class="province-kpi-label">Escrutado</div></div>' +
            '<div class="province-kpi"><div class="province-kpi-val">' + fmt(p.census) + '</div><div class="province-kpi-label">Censo</div></div>' +
            '<div class="province-kpi"><div class="province-kpi-val">' + pct(p.participation_pct) + '%</div><div class="province-kpi-label">Participaci\u00f3n</div></div>' +
            partComp +
            '<div class="province-kpi"><div class="province-kpi-val">' + p.total_seats + '</div><div class="province-kpi-label">Esca\u00f1os</div></div>' +
            '</div>';

        // Full comparison table with votes and %
        html += '<table class="province-mini-table"><thead><tr>' +
            '<th>Candidatura</th>' +
            '<th style="text-align:right">Votos 2026</th>' +
            '<th style="text-align:right">% 2026</th>' +
            '<th style="text-align:right">Esc.</th>';
        if (p22) {
            html += '<th style="text-align:right">Votos 2022</th>' +
                '<th style="text-align:right">% 2022</th>' +
                '<th style="text-align:right">Var. votos</th>' +
                '<th style="text-align:right">Var. pp</th>';
        }
        html += '</tr></thead><tbody>';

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
            var varVotes = old ? party.votes - old.votes : null;
            var varPPCls = varPP > 0 ? "var-positive" : varPP < 0 ? "var-negative" : "var-neutral";
            var varVCls = varVotes > 0 ? "var-positive" : varVotes < 0 ? "var-negative" : "var-neutral";

            html += '<tr>' +
                '<td><div class="party-cell"><span class="party-dot" style="background:' + party.color + '"></span>' + party.siglas + '</div></td>' +
                '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + fmt(party.votes) + '</td>' +
                '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + pct(party.pct) + '%</td>' +
                '<td style="text-align:right;font-weight:' + (party.seats > 0 ? '700' : '400') + ';color:' + (party.seats > 0 ? 'var(--text-accent)' : 'var(--text-muted)') + ';font-family:var(--font-mono);">' + (party.seats > 0 ? party.seats : '\u2014') + '</td>';
            if (p22) {
                html += '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + (old ? fmt(old.votes) : '\u2014') + '</td>' +
                    '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;">' + (old ? pct(old.pct) + '%' : '\u2014') + '</td>' +
                    '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;" class="' + varVCls + '">' + (varVotes != null ? signF(varVotes) + fmt(varVotes) : '\u2014') + '</td>' +
                    '<td style="text-align:right;font-family:var(--font-mono);font-size:11px;" class="' + varPPCls + '">' + (varPP != null ? signF(parseFloat(varPP)) + varPP : '\u2014') + '</td>';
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

        $("#map-level").addEventListener("change", function() {
            if (state.data) renderMap(state.data);
        });

        $("#map-metric").addEventListener("change", function() {
            var partySelect = $("#map-party");
            if (this.value === "party") {
                partySelect.style.display = "";
            } else {
                partySelect.style.display = "none";
            }
            if (state.data) renderMap(state.data);
        });

        $("#map-party").addEventListener("change", function() {
            if (state.data) renderMap(state.data);
        });

        $("#map-province").addEventListener("change", function() {
            if (state.data) renderMap(state.data);
        });

        $("#province-select").addEventListener("change", function() {
            renderProvinceDetail(this.value);
        });

        // Comparison controls
        $("#comparison-level").addEventListener("change", function() {
            var provSel = $("#comparison-province");
            if (this.value === "community") {
                provSel.style.display = "none";
            } else {
                provSel.style.display = "";
            }
            if (state.data) renderComparison(state.data);
        });

        $("#comparison-province").addEventListener("change", function() {
            if (state.data) renderComparison(state.data);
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
