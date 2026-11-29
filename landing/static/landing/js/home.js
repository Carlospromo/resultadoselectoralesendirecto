/* Portada · Elecciones Generales 29N 2026.
   Hemiciclo, mapa y cifras usan los mismos datos del panel (/api/data y /api/prev). */
(function () {
    "use strict";
    var CFG = JSON.parse(document.getElementById("home-config").textContent);
    var $ = function (s) { return document.querySelector(s); };
    var NS = "http://www.w3.org/2000/svg";
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
    function fmt(n) { return Number(n).toLocaleString("es-ES"); }
    function pct(v) { return (v / 100).toFixed(2).replace(".", ","); }
    function svg(tag, attrs) {
        var el = document.createElementNS(NS, tag);
        for (var k in attrs) el.setAttribute(k, attrs[k]);
        return el;
    }
    var state = { cur: null, prev: null, seats: [] };

    // ── Fondo: constelación suave ──
    function background() {
        var c = $("#h-bg");
        if (!c || reduce) return;
        var ctx = c.getContext("2d"), pts = [], w, h, dpr = Math.min(window.devicePixelRatio || 1, 2);
        function size() {
            w = c.clientWidth; h = c.clientHeight; c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            var n = Math.min(70, Math.round(w * h / 26000));
            pts = [];
            for (var i = 0; i < n; i++) pts.push({ x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25 });
        }
        function frame() {
            ctx.clearRect(0, 0, w, h);
            for (var i = 0; i < pts.length; i++) {
                var p = pts[i];
                p.x += p.vx; p.y += p.vy;
                if (p.x < 0 || p.x > w) p.vx *= -1;
                if (p.y < 0 || p.y > h) p.vy *= -1;
                ctx.fillStyle = "rgba(77,201,230,.55)";
                ctx.beginPath(); ctx.arc(p.x, p.y, 1.3, 0, 6.3); ctx.fill();
                for (var j = i + 1; j < pts.length; j++) {
                    var q = pts[j], d = Math.hypot(p.x - q.x, p.y - q.y);
                    if (d < 150) {
                        ctx.strokeStyle = "rgba(77,201,230," + (0.16 * (1 - d / 150)).toFixed(3) + ")";
                        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
                    }
                }
            }
            if (!document.hidden) requestAnimationFrame(frame); else setTimeout(function () { requestAnimationFrame(frame); }, 800);
        }
        size(); window.addEventListener("resize", size); requestAnimationFrame(frame);
    }

    // ── Hemiciclo de 350 escaños ──
    function buildHemicycle() {
        var el = $("#h-hemi"), total = CFG.total_seats, rows = 10, r0 = 95, dr = 19.5, cx = 300, cy = 300, radii = [], sum = 0, i;
        for (i = 0; i < rows; i++) { radii.push(r0 + i * dr); sum += r0 + i * dr; }
        var counts = radii.map(function (r) { return Math.round(total * r / sum); });
        var diff = total - counts.reduce(function (a, b) { return a + b; }, 0);
        for (i = rows - 1; diff !== 0; i = (i - 1 + rows) % rows) { counts[i] += diff > 0 ? 1 : -1; diff += diff > 0 ? -1 : 1; }
        var seats = [];
        radii.forEach(function (r, ri) {
            for (var k = 0; k < counts[ri]; k++) {
                var a = Math.PI - (Math.PI * (k + .5)) / counts[ri];
                seats.push({ a: a, r: r, x: cx + r * Math.cos(a), y: cy - r * Math.sin(a) });
            }
        });
        // de izquierda a derecha, por sectores
        seats.sort(function (p, q) { return (q.a - p.a) || (p.r - q.r); });
        seats.forEach(function (s) {
            s.el = svg("circle", { cx: s.x.toFixed(1), cy: s.y.toFixed(1), r: 6.4, fill: "#1b2630" });
            el.appendChild(s.el);
        });
        el.appendChild(svg("line", { x1: cx, y1: cy - r0 + 14, x2: cx, y2: cy - radii[rows - 1] - 12, stroke: "#5A6A7A", "stroke-dasharray": "3 4" }));
        state.seats = seats;
    }

    function paintHemicycle() {
        var live = state.cur && state.cur.phase !== "previo" && state.cur.national.parties.some(function (p) { return p.seats > 0; });
        var src = live ? state.cur.national : (state.prev && state.prev.national);
        if (!src) return;
        var parties = src.parties.filter(function (p) { return p.seats > 0; }).sort(function (a, b) { return b.seats - a.seats; });
        var colors = [];
        parties.forEach(function (p) { for (var i = 0; i < p.seats; i++) colors.push(p.color); });
        state.seats.forEach(function (s, i) {
            var color = colors[i] || "#1b2630";
            if (reduce) s.el.setAttribute("fill", color);
            else setTimeout(function () { s.el.setAttribute("fill", color); }, 250 + i * 5);
        });
        $("#h-hemi-title").textContent = live ? "Congreso " + CFG.year + " · " + pct(state.cur.national.scrutiny_pct) + " % escrutado"
            : "Congreso " + CFG.prev_year + " · resultado de referencia";
        $("#h-hemi-chip").textContent = live ? "en directo" : CFG.total_seats + " escaños";
        $("#h-hemi-legend").innerHTML = parties.slice(0, 8).map(function (p) {
            return '<span class="h-leg"><i style="background:' + esc(p.color) + '"></i>' + esc(p.siglas) + " <b>" + p.seats + "</b></span>";
        }).join("");
    }

    // ── Mapa de provincias ──
    function drawMap(geo) {
        var el = $("#h-map"), k = 46, lon0 = -14.6, lat0 = 44.1, cos = Math.cos(40 * Math.PI / 180);
        function pt(c, shift) {
            var lon = c[0] + (shift ? 4.3 : 0), lat = c[1] + (shift ? 6.9 : 0);   // Canarias, en un recuadro junto a la península
            return ((lon - lon0) * cos * k).toFixed(1) + "," + ((lat0 - lat) * k).toFixed(1);
        }
        el.setAttribute("viewBox", "0 0 " + Math.round((4.6 - lon0) * cos * k) + " " + Math.round((lat0 - 34.2) * k));
        geo.features.forEach(function (f, n) {
            var code = f.properties.code, shift = code === "35" || code === "38";
            var polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
            var d = polys.map(function (poly) {
                return poly.map(function (ring) { return "M" + ring.map(function (c) { return pt(c, shift); }).join("L") + "Z"; }).join("");
            }).join("");
            var path = svg("path", { d: d, "fill-rule": "evenodd", fill: "#1b2630", "data-code": code });
            path.style.transitionDelay = (n * 18) + "ms";
            path._name = f.properties.name;
            el.appendChild(path);
        });
        var a = pt([-18.4, 29.6], true).split(","), b = pt([-13.2, 27.5], true).split(",");
        el.appendChild(svg("rect", { x: a[0], y: a[1], width: b[0] - a[0], height: b[1] - a[1], rx: 6 }));

        var tip = $("#h-map-tip"), wrap = el.parentNode;
        el.addEventListener("mousemove", function (ev) {
            var p = ev.target.closest("path");
            if (!p) { tip.hidden = true; return; }
            var t = territory(p.getAttribute("data-code")), box = wrap.getBoundingClientRect();
            var w = t && t.data.parties[0];
            tip.innerHTML = "<b>" + esc(t ? t.data.name : p._name) + "</b>" +
                (w ? esc(w.siglas) + " · " + pct(w.pct) + " % · " + t.label : "Sin datos todavía");
            tip.style.left = (ev.clientX - box.left) + "px"; tip.style.top = (ev.clientY - box.top) + "px";
            tip.hidden = false;
        });
        el.addEventListener("mouseleave", function () { tip.hidden = true; });
        var touch = window.matchMedia("(hover: none)").matches, armed = null;
        el.addEventListener("click", function (ev) {
            var p = ev.target.closest("path");
            if (!p) return;
            var code = p.getAttribute("data-code");
            // En táctil: el primer toque enseña el dato, el segundo abre la provincia
            if (touch && armed !== code) {
                armed = code;
                var t = territory(code), box = wrap.getBoundingClientRect(), w = t && t.data.parties[0];
                tip.innerHTML = "<b>" + esc(t ? t.data.name : p._name) + "</b>" +
                    (w ? esc(w.siglas) + " · " + pct(w.pct) + " % · " + t.label : "Sin datos todavía") + "<br>Toca otra vez para abrirla";
                tip.style.left = Math.min(Math.max(ev.clientX - box.left, 120), box.width - 120) + "px";
                tip.style.top = (ev.clientY - box.top) + "px";
                tip.hidden = false;
                return;
            }
            window.location.href = CFG.dashboard + "?t=p:" + code + "#sec-mapa";
        });
        state.mapReady = true;
        paintMap();
    }

    /** Datos de una provincia: los de 2026 si ya tiene votos; si no, los de 2023. */
    function territory(code) {
        var c = state.cur && state.cur.provinces[code], p = state.prev && state.prev.provinces[code];
        if (c && c.parties.length) return { data: c, label: String(CFG.year) };
        if (p) return { data: p, label: String(CFG.prev_year) };
        return null;
    }

    function paintMap() {
        if (!state.mapReady) return;
        var seen = {}, anyLive = false;
        document.querySelectorAll("#h-map path").forEach(function (p) {
            var t = territory(p.getAttribute("data-code")), w = t && t.data.parties[0];
            if (!w) return;
            p.setAttribute("fill", w.color);
            if (t.label === String(CFG.year)) anyLive = true;
            seen[w.key] = { siglas: w.siglas, color: w.color, n: ((seen[w.key] || {}).n || 0) + 1 };
        });
        $("#h-map-legend").innerHTML = Object.keys(seen).map(function (k) { return seen[k]; })
            .sort(function (a, b) { return b.n - a.n; }).slice(0, 8).map(function (s) {
                return '<span class="h-leg"><i style="background:' + esc(s.color) + '"></i>' + esc(s.siglas) + " <b>" + s.n + "</b></span>";
            }).join("");
        $("#h-map-caption").textContent = (anyLive ? "Recuento de " + CFG.year + " en directo. " : "Ahora mismo muestra el resultado de " + CFG.prev_year + "; cambiará sola cuando empiece el recuento. ") +
            "El color indica la candidatura más votada. " + (window.matchMedia("(hover: none)").matches
                ? "Toca una provincia para ver el dato y vuelve a tocarla para abrirla en el panel, con sus municipios."
                : "Pasa el cursor para ver el dato y haz clic para abrir esa provincia en el panel, con sus municipios.");
    }

    // ── Cuenta atrás y horario ──
    function madridNow() {
        try {
            var s = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
                hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date());
            return Date.parse(s.replace(" ", "T") + "Z");
        } catch (e) { return Date.now(); }
    }
    var steps = CFG.schedule.map(function (s) { return { time: s.time, label: s.label, at: Date.parse(CFG.election_date + "T" + s.time + ":00Z") }; });
    function pad(n) { return (n < 10 ? "0" : "") + n; }

    function clock() {
        var now = madridNow(), next = steps.filter(function (s) { return s.at > now; })[0];
        var live = state.cur && state.cur.phase !== "previo";
        var status = $("#h-status"), box = $("#h-countdown");
        if (live) {
            var n = state.cur.national, fin = state.cur.phase === "final";
            status.classList.toggle("is-live", !fin);
            $("#h-status-text").textContent = (fin ? "Escrutinio completado" : "En directo") + " · " + pct(n.scrutiny_pct) + " % escrutado";
            $("#h-countdown-label").textContent = "Participación " + pct(n.participation_pct) + " % · envío #" + state.cur.envio;
            box.querySelector(".h-countdown-clock").style.display = "none";
        } else if (next) {
            var sec = Math.max(0, Math.round((next.at - now) / 1000));
            $("#h-countdown-label").textContent = "Faltan para: " + next.label.toLowerCase() + " (" + next.time + ")";
            $("#h-cd-h").textContent = pad(Math.floor(sec / 3600));
            $("#h-cd-m").textContent = pad(Math.floor(sec % 3600 / 60));
            $("#h-cd-s").textContent = pad(sec % 60);
        } else {
            $("#h-countdown-label").textContent = "Esperando los primeros resultados oficiales";
            box.querySelector(".h-countdown-clock").style.display = "none";
        }
        document.querySelectorAll("#h-timeline li").forEach(function (li, i) {
            li.className = steps[i].at <= now ? "is-done" : (steps[i] === next ? "is-next" : "");
        });
    }

    function timeline() {
        $("#h-timeline").innerHTML = steps.map(function (s) { return "<li><time>" + esc(s.time) + "</time>" + esc(s.label) + "</li>"; }).join("");
    }

    // ── Contadores y aparición ──
    function countUp(el) {
        var end = Number(el.getAttribute("data-count")) || 0;
        if (!end) return;
        if (reduce) { el.textContent = fmt(end); return; }
        var t0 = performance.now(), dur = 1400;
        (function step(now) {
            var p = Math.min((now - t0) / dur, 1), e = 1 - Math.pow(1 - p, 3);
            el.textContent = fmt(Math.round(end * e));
            if (p < 1) requestAnimationFrame(step);
        })(t0);
    }

    function reveals() {
        var items = document.querySelectorAll(".h-reveal");
        document.querySelectorAll(".h-cards .h-card, .h-pillars .h-pillar").forEach(function (el, i) { el.style.setProperty("--d", (i % 4) * 0.08 + "s"); });
        if (!("IntersectionObserver" in window)) { items.forEach(function (el) { el.classList.add("is-in"); }); return; }
        var obs = new IntersectionObserver(function (entries) {
            entries.forEach(function (e) {
                if (!e.isIntersecting) return;
                e.target.classList.add("is-in");
                e.target.querySelectorAll(".h-num").forEach(countUp);
                if (e.target.querySelector && e.target.querySelector("#h-map")) $("#h-map").classList.add("is-in");
                obs.unobserve(e.target);
            });
        }, { threshold: 0.15 });
        items.forEach(function (el) { obs.observe(el); });
    }

    function effects() {
        document.querySelectorAll(".h-card").forEach(function (card) {
            card.addEventListener("mousemove", function (ev) {
                var b = card.getBoundingClientRect();
                card.style.setProperty("--mx", (ev.clientX - b.left) + "px");
                card.style.setProperty("--my", (ev.clientY - b.top) + "px");
            });
        });
        var hemi = document.querySelector(".h-hemi-card");
        if (hemi && !reduce && window.matchMedia("(hover: hover)").matches) {
            var visual = hemi.parentNode;
            visual.style.perspective = "1100px";
            visual.addEventListener("mousemove", function (ev) {
                var b = visual.getBoundingClientRect();
                var x = (ev.clientX - b.left) / b.width - .5, y = (ev.clientY - b.top) / b.height - .5;
                hemi.style.transform = "rotateY(" + (x * 9).toFixed(2) + "deg) rotateX(" + (-y * 9).toFixed(2) + "deg)";
            });
            visual.addEventListener("mouseleave", function () { hemi.style.transform = ""; });
        }
    }

    // ── Datos ──
    function getJSON(path) {
        return fetch(CFG.api_base + path, { headers: { Accept: "application/json" } }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    }
    function setNumber(sel, value) {
        var el = $(sel);
        if (!value || el.getAttribute("data-count") === String(value)) return;
        el.setAttribute("data-count", value);
        var stats = document.querySelector(".h-stats");
        if (stats.classList.contains("is-in")) countUp(el);
    }
    function refresh() {
        getJSON("/api/data").then(function (res) {
            if (!res || !res.data) return;
            state.cur = res.data;
            setNumber("#h-census", res.data.national.census);
            setNumber("#h-mesas", res.data.national.mesas);
            paintHemicycle(); paintMap(); clock();
        });
    }

    document.addEventListener("DOMContentLoaded", function () {
        background();
        buildHemicycle();
        timeline();
        reveals();
        effects();
        clock();
        setInterval(clock, 1000);
        getJSON("/api/prev").then(function (res) {
            if (res && res.data) { state.prev = res.data; paintHemicycle(); paintMap(); }
        });
        refresh();
        setInterval(function () { if (!document.hidden) refresh(); }, 60000);
        fetch(CFG.geo_provinces).then(function (r) { return r.json(); }).then(drawMap).catch(function () {});
    });
})();
