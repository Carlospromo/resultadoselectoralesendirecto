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
        } catch (e) {
            console.error("Fetch error:", e);
            showApiStatus("error", "Error de conexión con el servidor");
            return;
        }

        // Render outside try-catch so rendering errors don't show
        // a misleading "connection error" message
        try {
            renderAll();
        } catch (e) {
            console.error("Render error:", e);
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
        updateResultsChart();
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

        // Build reverse alias map: 2022 siglas → true (if mapped by a 2026 party)
        var aliased22 = {};
        for (var k in COMPARISON_ALIASES) { aliased22[COMPARISON_ALIASES[k]] = true; }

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
                // Skip 2022 parties that are predecessors of a 2026 party (already represented via alias)
                if (!seen[s] && !aliased22[s]) { seen[s] = true; allParties.push(c22.parties[i]); }
            }
        }

        // Build entries with values for sorting
        var entries = [];
        for (var i = 0; i < allParties.length; i++) {
            var p = allParties[i];
            var siglas = p.siglas;
            var p26 = (c26 && c26.parties) ? c26.parties.find(function(x) { return x.siglas === siglas; }) : null;
            var p22 = lookup22(map22, siglas);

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

            entries.push({ siglas: siglas, v26: v26, v22: v22, color: p.color });
        }

        // Sort descending by 2026 value
        entries.sort(function(a, b) { return b.v26 - a.v26; });

        // For pct and votes, show only top 10
        if (metric === "pct" || metric === "votes") {
            entries = entries.slice(0, 10);
        }

        for (var i = 0; i < entries.length; i++) {
            labels.push(entries[i].siglas);
            data26.push(entries[i].v26);
            data22.push(entries[i].v22);
            colors26.push(entries[i].color);
            colors22.push(entries[i].color + "88");
        }

        return { labels: labels, data26: data26, data22: data22, colors26: colors26, colors22: colors22 };
    }

    function renderResultsChart(c26, c22) {
        var canvas = $("#results-chart");
        if (!canvas || typeof Chart === "undefined") return;

        var metric = getResultsMetric();
        var d = buildResultsChartData(c26, c22, metric);

        var metricLabels = { seats: "Escaños", pct: "% Voto válido", votes: "Total votos" };
        var yTitle = metricLabels[metric] || "";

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

    function updateResultsChart() {
        if (!state.data) return;
        var provCode = $("#results-province") ? $("#results-province").value : "";
        var c26, c22;
        if (provCode) {
            c26 = state.data.provinces_2026 ? state.data.provinces_2026[provCode] : null;
            c22 = state.data.provinces_2022 ? state.data.provinces_2022[provCode] : null;
        } else {
            c26 = state.data.community_2026;
            c22 = state.data.community_2022;
        }
        if (c26) renderResultsChart(c26, c22);
    }

    // Listen for metric/province change
    (function() {
        var sel = $("#results-metric");
        if (sel) {
            sel.addEventListener("change", function() { updateResultsChart(); });
        }
        var psel = $("#results-province");
        if (psel) {
            psel.addEventListener("change", function() { updateResultsChart(); });
        }
    })();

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

    // Aliases for parties that changed name between 2022 and 2026
    // Maps 2026 siglas → 2022 siglas (predecessor party)
    var COMPARISON_ALIASES = {
        "PODEMOS - AV": "PODEMOS-IU"
        // IU-MS-VQ is a new formation in 2026, no 2022 predecessor
    };
    // Reverse: 2022 siglas that are already represented by a 2026 party
    var ALIASED_2022 = {};
    for (var k in COMPARISON_ALIASES) { ALIASED_2022[COMPARISON_ALIASES[k]] = k; }

    function lookup22(m22, siglas) {
        // If this party has a known predecessor, ALWAYS use the alias
        if (COMPARISON_ALIASES[siglas]) return m22[COMPARISON_ALIASES[siglas]] || null;
        return m22[siglas] || null;
    }

    // ── Comparison: merge all candidaturas from both elections ──
    // Parties that only exist in 2026 (should never appear in 2022 data)
    var ONLY_2026 = {"PODEMOS - AV": true, "IU-MS-VQ": true};

    function mergeParties(parties26, parties22) {
        var m22 = {};
        if (parties22) for (var i = 0; i < parties22.length; i++) m22[parties22[i].siglas] = parties22[i];

        var rows = [], seen = {};

        // First pass: all 2026 parties (deduplicate by siglas)
        if (parties26) {
            for (var i = 0; i < parties26.length; i++) {
                var p = parties26[i];
                if (seen[p.siglas]) continue; // skip duplicate
                var old = lookup22(m22, p.siglas) || { pct: 0, votes: 0, seats: 0 };
                seen[p.siglas] = true;
                // Mark the 2022 alias as seen too
                if (COMPARISON_ALIASES[p.siglas]) seen[COMPARISON_ALIASES[p.siglas]] = true;
                rows.push({
                    siglas: p.siglas, color: p.color,
                    pct26: p.pct, votes26: p.votes, seats26: p.seats,
                    pct22: old.pct || 0, votes22: old.votes || 0, seats22: old.seats || 0
                });
            }
        }

        // Second pass: 2022-only parties not yet seen
        if (parties22) {
            for (var i = 0; i < parties22.length; i++) {
                var p = parties22[i];
                if (seen[p.siglas]) continue;
                if (ALIASED_2022[p.siglas]) continue; // predecessor already represented
                if (ONLY_2026[p.siglas]) continue;    // stale cache artifact, skip
                rows.push({
                    siglas: p.siglas, color: p.color,
                    pct26: 0, votes26: 0, seats26: 0,
                    pct22: p.pct, votes22: p.votes, seats22: p.seats || 0
                });
            }
        }

        return rows;
    }

    // ── Sortable comparison table ──
    var compSortCol = "votes26";
    var compSortAsc = false;

    function sortCompRows(rows, col, asc) {
        rows.sort(function(a, b) {
            var va = a[col], vb = b[col];
            if (typeof va === "string") return asc ? va.localeCompare(vb) : vb.localeCompare(va);
            return asc ? va - vb : vb - va;
        });
    }

    function compHeader(label, col) {
        var arrow = "";
        if (compSortCol === col) arrow = compSortAsc ? " ▲" : " ▼";
        return '<th data-sort="' + col + '" style="cursor:pointer;' +
            (col === "siglas" ? 'text-align:left' : '') + '">' + label + arrow + '</th>';
    }

    function renderCompRows(tbody, rows) {
        var html = "";
        for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            if (r.votes26 === 0 && r.votes22 === 0) continue;
            var vPP = ((r.pct26 - r.pct22) / 100).toFixed(2);
            var vV = r.votes26 - r.votes22;
            var vS = r.seats26 - r.seats22;
            html += '<tr>' +
                '<td><div class="party-cell"><span class="party-dot" style="background:' + r.color + '"></span>' + r.siglas + '</div></td>' +
                '<td>' + pct(r.pct22) + '%</td>' +
                '<td>' + pct(r.pct26) + '%</td>' +
                '<td class="' + clsVar(parseFloat(vPP)) + '">' + signF(parseFloat(vPP)) + vPP + '</td>' +
                '<td>' + fmt(r.votes22) + '</td>' +
                '<td>' + fmt(r.votes26) + '</td>' +
                '<td class="' + clsVar(vV) + '">' + signF(vV) + fmt(vV) + '</td>' +
                '<td>' + r.seats22 + '</td>' +
                '<td>' + r.seats26 + '</td>' +
                '<td class="' + clsVar(vS) + '">' + signF(vS) + vS + '</td>' +
                '</tr>';
        }
        tbody.innerHTML = html;
    }

    function bindCompSort(table, rows, tbody, extraRowHtml) {
        var ths = table.querySelectorAll("thead th[data-sort]");
        for (var i = 0; i < ths.length; i++) {
            ths[i].addEventListener("click", (function(col) {
                return function() {
                    if (compSortCol === col) { compSortAsc = !compSortAsc; }
                    else { compSortCol = col; compSortAsc = false; }
                    sortCompRows(rows, compSortCol, compSortAsc);
                    renderCompRows(tbody, rows);
                    if (extraRowHtml) tbody.innerHTML += extraRowHtml;
                    // Update header arrows
                    var parent = this.parentElement;
                    var allTh = parent.querySelectorAll("th[data-sort]");
                    for (var j = 0; j < allTh.length; j++) {
                        var c = allTh[j].dataset.sort;
                        var lbl = allTh[j].textContent.replace(/ [▲▼]$/, "");
                        if (c === compSortCol) lbl += compSortAsc ? " ▲" : " ▼";
                        allTh[j].textContent = lbl;
                    }
                };
            })(ths[i].dataset.sort));
        }
    }

    function renderComparisonHeader(thead) {
        thead.innerHTML = '<tr>' +
            compHeader("Candidatura", "siglas") +
            compHeader("2022 %", "pct22") + compHeader("2026 %", "pct26") + compHeader("Var. (pp)", "_varpp") +
            compHeader("2022 Votos", "votes22") + compHeader("2026 Votos", "votes26") + compHeader("Var. Votos", "_varv") +
            compHeader("2022 Esc.", "seats22") + compHeader("2026 Esc.", "seats26") + compHeader("Var.", "_vars") +
            '</tr>';
    }

    function renderComparisonCommunity(d) {
        var c26 = d.community_2026;
        var c22 = d.community_2022;
        var tbody = $("#comparison-tbody");
        var table = tbody.parentElement;
        var thead = table.querySelector("thead");

        renderComparisonHeader(thead);

        var rows = mergeParties(c26 ? c26.parties : null, c22 ? c22.parties : null);
        // Add computed sort fields for variation columns
        for (var i = 0; i < rows.length; i++) {
            rows[i]._varpp = rows[i].pct26 - rows[i].pct22;
            rows[i]._varv = rows[i].votes26 - rows[i].votes22;
            rows[i]._vars = rows[i].seats26 - rows[i].seats22;
        }
        sortCompRows(rows, compSortCol, compSortAsc);
        renderCompRows(tbody, rows);
        bindCompSort(table, rows, tbody, null);
    }

    function renderComparisonProvince(d, provCode) {
        var p26 = d.provinces_2026 ? d.provinces_2026[provCode] : null;
        var p22 = d.provinces_2022 ? d.provinces_2022[provCode] : null;
        var tbody = $("#comparison-tbody");
        var table = tbody.parentElement;
        var thead = table.querySelector("thead");

        renderComparisonHeader(thead);

        if (!p26 && !p22) {
            tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:20px;">Sin datos</td></tr>';
            return;
        }

        var rows = mergeParties(p26 ? p26.parties : null, p22 ? p22.parties : null);
        for (var i = 0; i < rows.length; i++) {
            rows[i]._varpp = rows[i].pct26 - rows[i].pct22;
            rows[i]._varv = rows[i].votes26 - rows[i].votes22;
            rows[i]._vars = rows[i].seats26 - rows[i].seats22;
        }
        sortCompRows(rows, compSortCol, compSortAsc);

        // Participation row
        var extraHtml = "";
        if (p26) {
            var partDiff = p22 ? ((p26.participation_pct - p22.participation_pct) / 100).toFixed(2) : "\u2014";
            extraHtml = '<tr style="border-top:2px solid var(--border-medium);">' +
                '<td><strong>Participaci\u00f3n</strong></td>' +
                '<td>' + (p22 ? pct(p22.participation_pct) + '%' : '\u2014') + '</td>' +
                '<td>' + pct(p26.participation_pct) + '%</td>' +
                '<td class="' + (p22 ? clsVar(parseFloat(partDiff)) : '') + '">' + (p22 ? signF(parseFloat(partDiff)) + partDiff : '\u2014') + '</td>' +
                '<td colspan="6"></td></tr>';
        }

        renderCompRows(tbody, rows);
        if (extraHtml) tbody.innerHTML += extraHtml;
        bindCompSort(table, rows, tbody, extraHtml);
    }

    // ── Sortable municipality comparison table ──
    var muniSortCol = "census";
    var muniSortAsc = false;

    function muniHeader(label, col) {
        var arrow = "";
        if (muniSortCol === col) arrow = muniSortAsc ? " ▲" : " ▼";
        return '<th data-msort="' + col + '" style="cursor:pointer;' +
            (col === "name" ? 'text-align:left' : '') + '">' + label + arrow + '</th>';
    }

    function renderMuniRows(tbody, rows) {
        var html = "";
        for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            html += '<tr>' +
                '<td style="text-align:left;font-family:var(--font-main);font-weight:500;color:var(--text-primary);">' + r.name + '</td>' +
                '<td>' + fmt(r.census) + '</td>' +
                '<td>' + pct(r.part26) + '%</td>' +
                '<td>' + (r.part22 != null ? pct(r.part22) + '%' : '\u2014') + '</td>' +
                '<td class="' + (r.varpp != null ? clsVar(r.varpp) : '') + '">' + (r.varpp != null ? signF(r.varpp) + r.varpp.toFixed(1) : '\u2014') + '</td>' +
                '<td>' + (r.w26siglas ? '<span class="party-dot" style="background:' + r.w26color + ';display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;"></span>' + r.w26siglas : '\u2014') + '</td>' +
                '<td>' + (r.w26pct != null ? pct(r.w26pct) + '%' : '\u2014') + '</td>' +
                '<td>' + (r.w22siglas ? '<span class="party-dot" style="background:' + r.w22color + ';display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:4px;"></span>' + r.w22siglas : '\u2014') + '</td>' +
                '<td>' + (r.w22pct != null ? pct(r.w22pct) + '%' : '\u2014') + '</td>' +
                '</tr>';
        }
        tbody.innerHTML = html;
    }

    function bindMuniSort(table, rows, tbody) {
        var ths = table.querySelectorAll("th[data-msort]");
        for (var t = 0; t < ths.length; t++) {
            ths[t].addEventListener("click", (function(col) {
                return function() {
                    if (muniSortCol === col) { muniSortAsc = !muniSortAsc; }
                    else { muniSortCol = col; muniSortAsc = (col === "name"); }
                    // Update header arrows
                    var allTh = table.querySelectorAll("th[data-msort]");
                    for (var h = 0; h < allTh.length; h++) {
                        var c = allTh[h].getAttribute("data-msort");
                        var txt = allTh[h].textContent.replace(/ [▲▼]$/, "");
                        allTh[h].textContent = txt + (muniSortCol === c ? (muniSortAsc ? " ▲" : " ▼") : "");
                    }
                    sortCompRows(rows, col, muniSortAsc);
                    renderMuniRows(tbody, rows);
                };
            })(ths[t].getAttribute("data-msort")));
        }
    }

    function renderComparisonMunicipalities(d, provCode) {
        var tbody = $("#comparison-tbody");
        var table = tbody.parentElement;
        var thead = table.querySelector("thead");

        // Sortable header for municipality view
        thead.innerHTML = '<tr>' +
            muniHeader("Municipio", "name") +
            muniHeader("Censo", "census") +
            muniHeader("Part. 2026", "part26") +
            muniHeader("Part. 2022", "part22") +
            muniHeader("Var. pp", "varpp") +
            muniHeader("Ganador 2026", "w26siglas") +
            muniHeader("% 2026", "w26pct") +
            muniHeader("Ganador 2022", "w22siglas") +
            muniHeader("% 2022", "w22pct") +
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

        // Build structured rows for sorting
        var rows = [];
        for (var i = 0; i < munis26.length; i++) {
            var m = munis26[i];
            var m22 = munis22map[m.municipality_code];
            var varpp = m22 ? parseFloat(((m.participation_pct - m22.participation_pct) / 100).toFixed(1)) : null;
            var winner26 = m.parties && m.parties[0] ? m.parties[0] : null;
            var winner22 = m22 && m22.parties && m22.parties[0] ? m22.parties[0] : null;

            rows.push({
                name: m.municipality_name,
                census: m.census,
                part26: m.participation_pct,
                part22: m22 ? m22.participation_pct : null,
                varpp: varpp,
                w26siglas: winner26 ? winner26.siglas : "",
                w26color: winner26 ? winner26.color : "",
                w26pct: winner26 ? winner26.pct : null,
                w22siglas: winner22 ? winner22.siglas : "",
                w22color: winner22 ? winner22.color : "",
                w22pct: winner22 ? winner22.pct : null
            });
        }

        sortCompRows(rows, muniSortCol, muniSortAsc);
        renderMuniRows(tbody, rows);
        bindMuniSort(table, rows, tbody);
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
            { siglas: "PODEMOS - AV", color: "#6B2F6B" },
            { siglas: "IU-MS-VQ", color: "#C02020" },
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

    function hexToHSL(hex) {
        var r = parseInt(hex.slice(1, 3), 16) / 255;
        var g = parseInt(hex.slice(3, 5), 16) / 255;
        var b = parseInt(hex.slice(5, 7), 16) / 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b);
        var h = 0, s = 0, l = (max + min) / 2;
        if (max !== min) {
            var d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
            else if (max === g) h = ((b - r) / d + 2) / 6;
            else h = ((r - g) / d + 4) / 6;
        }
        return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
    }

    function partyGradientColor(baseHex, votePct) {
        // votePct is pct*100 (e.g. 4235 = 42.35%). Convert to 0-100.
        var pct100 = votePct / 100;
        // ratio maps 0-50% vote share to 0-1
        var ratio = Math.min(pct100 / 50, 1);
        var hsl = hexToHSL(baseHex);
        // High vote = full saturation + low lightness (vivid), low vote = desaturated + high lightness (pale)
        var sat = 15 + ratio * (hsl[1] - 15);
        var lit = 85 - ratio * (85 - Math.max(hsl[2], 30));
        return "hsl(" + hsl[0] + "," + Math.round(sat) + "%," + Math.round(lit) + "%)";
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
            var partyColor = "#4DC9E6";
            for (var i = 0; i < parties.length; i++) {
                if (parties[i].siglas === selectedParty) {
                    partyColor = parties[i].color;
                    break;
                }
            }
            return partyGradientColor(partyColor, votePct);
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
            if (votePct === 0) return 0.15;
            return 0.75;
        }
        return 0.6;
    }

    function buildPopup(name, data, isProvince) {
        // Sort parties by votes descending, take top 5
        var sorted = data.parties.slice().sort(function(a, b) { return b.votes - a.votes; });
        var top5 = sorted.slice(0, 5);
        var rows = "";
        for (var i = 0; i < top5.length; i++) {
            var p = top5[i];
            rows += '<div class="popup-row">' +
                '<span class="popup-party"><span class="popup-dot" style="background:' + p.color + '"></span>' + p.siglas + '</span>' +
                '<span class="popup-val">' + fmt(p.votes) + ' votos &nbsp;' + pct(p.pct) + '%</span></div>';
        }
        return '<div class="popup-title">' + name + '</div>' +
            '<div class="popup-row"><span>Participaci\u00f3n</span><span class="popup-val">' + pct(data.participation_pct) + '%</span></div>' +
            rows;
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
            // Find base color for gradient preview
            var baseC = "#4DC9E6";
            var kp = [
                {s:"PP",c:"#1D6FB4"},{s:"PSOE",c:"#E30613"},{s:"VOX",c:"#63BE21"},
                {s:"SORIA YA!",c:"#8B45A6"},{s:"UPL",c:"#7B2D8E"},{s:"XAV",c:"#FF8C00"},
                {s:"PODEMOS - AV",c:"#6B2F6B"},{s:"IU-MS-VQ",c:"#C02020"},{s:"PODEMOS-IU",c:"#6B2F6B"}
            ];
            for (var li = 0; li < kp.length; li++) { if (kp[li].s === selectedParty) { baseC = kp[li].c; break; } }
            var gradLow = partyGradientColor(baseC, 500);
            var gradMid = partyGradientColor(baseC, 2000);
            var gradHigh = partyGradientColor(baseC, 5000);
            html = '<span class="map-legend-title">% voto ' + selectedParty + ':</span>' +
                '<span class="map-legend-item" style="display:inline-flex;align-items:center;gap:3px;">' +
                '<span style="display:inline-block;width:60px;height:12px;border-radius:3px;background:linear-gradient(to right,' + gradLow + ',' + gradMid + ',' + gradHigh + ');"></span>' +
                ' Menos \u2192 M\u00e1s</span>';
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
            $("#map-province"),
            $("#comparison-province"),
            $("#results-province"),
        ];
        var entries = Object.entries(APP_CONFIG.provinces);
        entries.sort(function(a, b) { return a[1].localeCompare(b[1], "es"); });
        for (var i = 0; i < entries.length; i++) {
            var code = entries[i][0], name = entries[i][1];
            for (var j = 0; j < selectors.length; j++) {
                if (!selectors[j]) continue;
                var opt = document.createElement("option");
                opt.value = code; opt.textContent = name;
                selectors[j].appendChild(opt);
            }
        }

        // Province buttons
        var btnContainer = $("#province-buttons");
        if (btnContainer) {
            for (var i = 0; i < entries.length; i++) {
                var btn = document.createElement("button");
                btn.className = "province-btn" + (i === 0 ? " active" : "");
                btn.dataset.code = entries[i][0];
                btn.textContent = entries[i][1];
                btn.addEventListener("click", function() {
                    var btns = btnContainer.querySelectorAll(".province-btn");
                    for (var k = 0; k < btns.length; k++) btns[k].classList.remove("active");
                    this.classList.add("active");
                    renderProvinceDetail(this.dataset.code);
                });
                btnContainer.appendChild(btn);
            }
            // Auto-select first province
            renderProvinceDetail(entries[0][0]);
        }
    }

    // ── Province Detail ──
    function provKpi(label, value, suffix, prev) {
        var delta = "";
        if (prev != null) {
            var diff = ((value - prev) / 100).toFixed(2);
            var cls = diff > 0 ? "kpi-delta-pos" : diff < 0 ? "kpi-delta-neg" : "";
            delta = '<div class="kpi-delta ' + cls + '">2022: ' + pct(prev) + '% (' + signF(parseFloat(diff)) + diff + ' pp)</div>';
        }
        return '<div class="province-kpi"><div class="province-kpi-val">' + value + '<small>' + (suffix || '') + '</small></div><div class="province-kpi-label">' + label + '</div>' + delta + '</div>';
    }

    function provKpiNum(label, value, prev) {
        var delta = "";
        if (prev != null) {
            var diff = value - prev;
            var cls = diff > 0 ? "kpi-delta-pos" : diff < 0 ? "kpi-delta-neg" : "";
            delta = '<div class="kpi-delta ' + cls + '">2022: ' + fmt(prev) + ' (' + signF(diff) + fmt(diff) + ')</div>';
        }
        return '<div class="province-kpi"><div class="province-kpi-val">' + fmt(value) + '</div><div class="province-kpi-label">' + label + '</div>' + delta + '</div>';
    }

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

        // KPIs: Escrutado, %Participación(+diff), Censo(+diff), %Abstención(+diff), %Nulos(+diff), %Blancos(+diff)
        var html = '<div class="province-kpis">';
        html += provKpi("Escrutado", pct(p.scrutiny_pct), "%", null);
        html += provKpi("Participaci\u00f3n", pct(p.participation_pct), "%", p22 ? p22.participation_pct : null);
        html += provKpiNum("Censo electoral", p.census, p22 ? p22.census : null);
        html += provKpi("Abstenci\u00f3n", pct(p.abstention_pct), "%", p22 ? p22.abstention_pct : null);
        html += provKpi("Votos nulos", pct(p.nulos_pct), "%", p22 ? p22.nulos_pct : null);
        html += provKpi("Votos en blanco", pct(p.blancos_pct), "%", p22 ? p22.blancos_pct : null);
        html += '</div>';

        // Party vote cards per province
        var extraCards = {
            "24": ["UPL"],
            "42": ["SORIA YA!"],
            "05": ["XAV"],
        };
        var partyCards = ["PP", "PSOE", "VOX", "PODEMOS - AV", "IU-MS-VQ"].concat(extraCards[code] || []);
        var partyColors = {
            "PP": "#1D6FB4", "PSOE": "#E30613", "VOX": "#63BE21",
            "UPL": "#7B2D8E", "SORIA YA!": "#8B45A6", "XAV": "#FF8C00",
            "PODEMOS - AV": "#6B2F6B", "IU-MS-VQ": "#C02020",
            "PODEMOS-IU": "#6B2F6B"
        };
        html += '<div class="province-party-cards">';
        for (var pi = 0; pi < partyCards.length; pi++) {
            var siglas = partyCards[pi];
            var pData = null, pData22 = null;
            for (var j = 0; j < p.parties.length; j++) {
                if (p.parties[j].siglas === siglas) { pData = p.parties[j]; break; }
            }
            // Look up 2022 data using alias (e.g. PODEMOS - AV → PODEMOS-IU)
            if (p22 && p22.parties) {
                var siglas22 = COMPARISON_ALIASES[siglas] || siglas;
                for (var j = 0; j < p22.parties.length; j++) {
                    if (p22.parties[j].siglas === siglas22) { pData22 = p22.parties[j]; break; }
                }
            }
            var votes = pData ? pData.votes : 0;
            var pctVal = pData ? pct(pData.pct) : "0.00";
            var color = partyColors[siglas] || "#666";
            html += '<div class="province-party-card" style="border-top:3px solid ' + color + ';">' +
                '<div class="province-party-siglas" style="color:' + color + ';">' + siglas + '</div>' +
                '<div class="province-party-votes">' + fmt(votes) + ' <small>votos</small></div>' +
                '<div class="province-party-pct">' + pctVal + '% <small>voto v\u00e1lido</small></div>';
            if (pData22) {
                var diffPP = ((pData ? pData.pct : 0) - pData22.pct) / 100;
                var diffCls = diffPP > 0 ? "kpi-delta-pos" : diffPP < 0 ? "kpi-delta-neg" : "";
                var label22 = (COMPARISON_ALIASES[siglas] ? COMPARISON_ALIASES[siglas] : "2022");
                html += '<div class="kpi-delta ' + diffCls + '">' +
                    label22 + ': ' + fmt(pData22.votes) + ' votos (' + signF(parseFloat(diffPP.toFixed(2))) + diffPP.toFixed(2) + ' pp)</div>';
            }
            html += '</div>';
        }
        html += '</div>';
        wrap.innerHTML = html;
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
