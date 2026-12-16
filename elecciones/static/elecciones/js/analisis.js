/* Página «Análisis»: voto por perfil de sección, por ámbito (España, comunidad o provincia).
   Los datos vienen ya agregados de /api/analisis?ambito=...; aquí solo se dibuja (SVG, sin librerías). */
(function () {
    "use strict";
    var CFG = JSON.parse(document.getElementById("app-config").textContent);
    var OPCIONES = [
        { k: "PP", n: "PP", c: "#1F6FB2" }, { k: "PSOE", n: "PSOE", c: "#E3001B" }, { k: "VOX", n: "VOX", c: "#5AB52B" },
        { k: "SUMAR", n: "Sumar", c: "#C2185B" }, { k: "NAC", n: "Nac. y regionalistas", c: "#F5A623" }, { k: "SALF", n: "SALF", c: "#8D6E63" },
        { k: "part", n: "Participación", c: "#4DC9E6" }
    ];
    var NOMBRE_LARGO = { NAC: "nacionalistas y regionalistas", part: "participación", SUMAR: "Sumar" };
    var st = { ambito: "es", partido: "PP", data: null, rentaModo: "nac", cache: {} };
    var $ = function (id) { return document.getElementById(id); };

    // ── utilidades ──
    function opc(k) { for (var i = 0; i < OPCIONES.length; i++) if (OPCIONES[i].k === k) return OPCIONES[i]; return OPCIONES[0]; }
    // es-ES no agrupa los números de cuatro cifras (4575); se fuerza el punto de miles en todos para que sea coherente
    function num(x, d) {
        if (x == null || isNaN(x)) return "—";
        var f = Math.pow(10, d || 0), r = Math.round((Math.abs(x) + 1e-9) * f) / f;   // redondeo «de toda la vida»: 40,05 → 40,1
        var s = r.toFixed(d || 0).split("."), ent = s[0];
        if (r === 0) x = 0;
        return (x < 0 ? "-" : "") + ent.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (s[1] ? "," + s[1] : "");
    }
    function signo(x, d) { return x == null || isNaN(x) ? "—" : (x > 0 ? "+" : x < 0 ? "−" : "") + num(Math.abs(x), d == null ? 1 : d); }
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
    function sinPrev(g) {   // grupo sin votos en 2023 en todo el ámbito: no hay comparación
        if (g === "SALF") return true;
        var d = st.data; if (!d || !d.total.sh23) return true;
        return g !== "part" && !d.total.votos23[g];
    }
    // valor del partido elegido en un agregado: actual, 2023 (comparables) y cambio
    function val(a, g) {
        g = g || st.partido;
        if (!a) return { v: null, p: null, d: null };
        if (g === "part") return { v: a.part, p: a.part23, d: a.part_cmp != null && a.part23 != null ? a.part_cmp - a.part23 : null };
        var v = a.sh ? a.sh[g] : null, p = a.sh23 && !sinPrev(g) ? a.sh23[g] : null;
        return { v: v, p: p, d: p != null && a.sh_cmp ? a.sh_cmp[g] - p : null };
    }
    function pocas(a) { return a.k < st.data.min_secciones; }
    function el(tag, attrs, html) {
        var e = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (var k in attrs) e.setAttribute(k, attrs[k]);
        if (html != null) e.textContent = html;
        return e;
    }

    // ── gráfico de barras: vertical (tramos ordenados) u horizontal (categorías) ──
    // items: [{label, sub, a (agregado), v, p, d, title}]; v = barra, p = marca de 2023
    function barras(cont, items, o) {
        o = o || {};
        cont.innerHTML = "";
        if (!items.length) { cont.innerHTML = '<p class="ap-vacio">Sin secciones en este territorio.</p>'; return; }
        var color = opc(st.partido).c;
        var W = Math.max(cont.clientWidth || 300, 260);
        var max = 0;
        items.forEach(function (it) { max = Math.max(max, it.v || 0, it.p || 0); });
        max = max > 0 ? max * 1.12 : 1;
        var svg, i;
        if (o.horizontal) {
            // en pantallas estrechas la etiqueta va encima de la barra, para que no se corte
            var arriba = W < 560, lw = arriba ? 0 : Math.min(190, W * 0.38), rh = arriba ? 40 : 26, off = arriba ? 14 : 0;
            var H = items.length * rh + 6, bw = W - lw - 92;
            svg = el("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img" });
            items.forEach(function (it, i) {
                var y = i * rh + 4 + off, g = el("g", { opacity: it.a && pocas(it.a) ? 0.38 : 1 });
                if (arriba) g.appendChild(el("text", { x: 0, y: y - 3, class: "ap-lbl" }, it.label));
                else g.appendChild(el("text", { x: lw - 8, y: y + 15, "text-anchor": "end", class: "ap-lbl" }, it.label));
                g.appendChild(el("rect", { x: lw, y: y + 3, width: Math.max(0, (it.v || 0) / max * bw), height: 16, rx: 2, fill: it.color || color }));
                if (it.p != null) g.appendChild(el("rect", { x: lw + it.p / max * bw - 1, y: y, width: 2.5, height: 22, fill: "#E8EDF2" }));
                g.appendChild(el("text", { x: lw + Math.max(it.v || 0, it.p || 0) / max * bw + 7, y: y + 15, class: "ap-val" }, num(it.v, 1) + (it.d != null ? "  " + signo(it.d) : "")));
                var t = el("title", {}, it.title || ""); g.appendChild(t);
                svg.appendChild(g);
            });
        } else {
            var H2 = o.alto || 190, pb = o.sub ? 34 : 22, pt = 18, n = items.length, gap = n > 6 ? 4 : 10;
            var cw = (W - 8) / n, bw2 = Math.max(6, cw - gap);
            svg = el("svg", { width: W, height: H2, viewBox: "0 0 " + W + " " + H2, role: "img" });
            var ch = H2 - pb - pt;
            svg.appendChild(el("line", { x1: 0, x2: W, y1: pt + ch + 0.5, y2: pt + ch + 0.5, class: "ap-axis" }));
            items.forEach(function (it, i) {
                var x = 4 + i * cw + (cw - bw2) / 2, h = (it.v || 0) / max * ch;
                var g = el("g", { opacity: it.a && pocas(it.a) ? 0.38 : 1 });
                g.appendChild(el("rect", { x: x, y: pt + ch - h, width: bw2, height: h, rx: 2, fill: it.color || color }));
                if (it.p != null) g.appendChild(el("rect", { x: x - 2, y: pt + ch - it.p / max * ch - 1.25, width: bw2 + 4, height: 2.5, fill: "#E8EDF2" }));
                if (cw >= 30) g.appendChild(el("text", { x: x + bw2 / 2, y: pt + ch - Math.max(h, (it.p || 0) / max * ch) - 6, "text-anchor": "middle", class: "ap-val" }, num(it.v, it.v >= 100 ? 0 : 1)));
                g.appendChild(el("text", { x: x + bw2 / 2, y: pt + ch + 14, "text-anchor": "middle", class: "ap-lbl" }, it.label));
                if (o.sub && it.sub) g.appendChild(el("text", { x: x + bw2 / 2, y: pt + ch + 27, "text-anchor": "middle", class: "ap-sub " + (it.d > 0 ? "pos" : it.d < 0 ? "neg" : "") }, it.sub));
                g.appendChild(el("title", {}, it.title || ""));
                svg.appendChild(g);
            });
        }
        cont.appendChild(svg);
    }

    function titulo(it, a, extra) {
        var v = val(a), nom = opc(st.partido).n;
        return it + "\n" + nom + ": " + num(v.v, 1) + " %" + (v.p != null ? " (" + num(v.p, 1) + " % en 2023, cambio " + signo(v.d) + ")" : "")
            + "\n" + num(a.k) + " secciones · " + num(a.censo) + " electores" + (pocas(a) ? "\nPocas secciones: tómese con cautela" : "") + (extra ? "\n" + extra : "");
    }
    function itemsDe(filas, etiqueta, sub) {
        return filas.map(function (a, i) {
            var v = val(a), lab = etiqueta(a, i);
            return { label: lab, a: a, v: v.v, p: v.p, d: v.d, sub: sub ? signo(v.d) : null, title: titulo(lab, a) };
        });
    }
    function tramoTxt(t, unidad, d) {
        if (!t) return "";
        return num(t.lo, d) + "–" + num(t.hi, d) + (unidad === "%" ? " %" : unidad === "€" ? " €" : " " + unidad);
    }

    // ── bloques ──
    function pintarResumen() {
        var d = st.data, t = d.total, html = "";
        var cel = function (lab, v, sub, cls) {
            return '<div class="ap-kpi"><span class="ap-kpi-l">' + lab + '</span><span class="ap-kpi-v ' + (cls || "") + '">' + v + '</span><span class="ap-kpi-s">' + sub + "</span></div>";
        };
        var pv = val(t, "part");
        html += cel("Participación", num(t.part, 1) + " %", "2023: " + num(t.part23, 1) + " % · " + signo(pv.d), "");
        ["PP", "PSOE", "VOX", "SUMAR", "NAC"].forEach(function (g) {
            var v = val(t, g);
            if (!t.votos[g] && !(t.votos23 || {})[g]) return;
            html += cel(opc(g).n, num(v.v, 1) + " %", v.p != null ? "2023: " + num(v.p, 1) + " % · " + signo(v.d) : "sin 2023", "");
        });
        html += cel("Secciones", num(t.k), num(t.censo) + " electores · " + num(t.k_cmp / t.k * 100, 0) + " % comparables", "");
        $("ap-kpis").innerHTML = html;
        $("ap-titulo").textContent = d.ambito.nombre;
        $("ap-badge").textContent = d.ambito.tipo === "nacional" ? "España" : d.ambito.tipo === "ccaa" ? "Comunidad" : "Provincia";
        var av = [];
        if (d.sin_2023.length) av.push(d.sin_2023.map(function (s) { return s.grupos.join(", ") + " no se presentó en 2023 en " + s.nombre; }).join("; ") + ": su cambio no se compara allí.");
        var andalucia = d.ambito.codigo === "01" && d.ambito.tipo === "ccaa" || d.ambito.ccaa === "01";
        if (andalucia) av.push("En Andalucía, «nacionalistas y regionalistas» es sobre todo Adelante Andalucía: en 2023 este grupo "
            + ((t.votos23 || {}).NAC ? "tuvo aquí un " + num(t.sh23.NAC, 1) + " %" : "no tuvo voto aquí")
            + " y su subida coincide con buena parte de la caída de Sumar.");
        if (st.partido === "SALF") av.push("SALF no se presentó en 2023: solo se muestra el voto de 2026.");
        $("ap-avisos").hidden = !av.length;
        $("ap-avisos").textContent = av.join(" ");
    }

    function pintarRenta() {
        var d = st.data, prov = !!d.renta_provincial;
        var modo = $("ap-renta-modo");
        modo.hidden = !prov;
        if (!prov) st.rentaModo = "nac";
        else modo.innerHTML = [["nac", "Deciles de España"], ["prov", "Deciles de la provincia"]].map(function (m) {
            return '<button type="button" data-m="' + m[0] + '" class="' + (st.rentaModo === m[0] ? "on" : "") + '">' + m[1] + "</button>";
        }).join("");
        var filas = st.rentaModo === "prov" && prov ? d.renta_provincial.filas : d.renta.filas;
        var tramos = d.renta.tramos;
        barras($("ap-ch-renta"), filas.map(function (a, i) {
            var v = val(a), dd = +a.v, t = st.rentaModo === "prov" ? null : tramos[dd - 1];
            var lab = "D" + dd;
            return { label: lab, a: a, v: v.v, p: v.p, d: v.d, sub: signo(v.d), title: titulo("Decil " + dd + (t ? " (" + tramoTxt(t, "€", 0) + " por persona)" : ""), a) };
        }), { sub: true });
        // reparto de los votos del partido entre deciles (2026 frente a 2023)
        var g = st.partido, rep = $("ap-ch-reparto");
        if (g === "part") {
            $("ap-cap-reparto").textContent = "Reparto del censo entre deciles";
            var tc = filas.reduce(function (s, a) { return s + a.censo; }, 0);
            barras(rep, filas.map(function (a) { return { label: "D" + a.v, a: a, v: a.censo / tc * 100, p: null, title: "Decil " + a.v + ": " + num(a.censo / tc * 100, 1) + " % del censo" }; }), {});
        } else {
            $("ap-cap-reparto").textContent = "De cada 100 votos de " + opc(g).n + ", cuántos salen de cada decil";
            var t26 = filas.reduce(function (s, a) { return s + (a.votos[g] || 0); }, 0);
            var t23 = filas.reduce(function (s, a) { return s + ((a.votos23 || {})[g] || 0); }, 0);
            barras(rep, filas.map(function (a) {
                var v = t26 ? (a.votos[g] || 0) / t26 * 100 : null, p = t23 && !sinPrev(g) ? ((a.votos23 || {})[g] || 0) / t23 * 100 : null;
                return { label: "D" + a.v, a: a, v: v, p: p, title: "Decil " + a.v + ": " + num(v, 1) + " de cada 100 votos" + (p != null ? " (2023: " + num(p, 1) + ")" : "") + "\n" + num(a.votos[g]) + " votos" };
            }), {});
        }
        $("ap-nota-renta").textContent = (st.rentaModo === "prov"
            ? "Deciles de la provincia de Madrid: cada uno reúne una décima parte de su censo. Es la escala que usa el tipo de barrio en Madrid."
            : "Deciles nacionales de renta neta media por persona (INE): cada uno reúne una décima parte del censo de España, así que en un territorio concreto pueden pesar muy distinto.")
            + " Debajo de cada barra, el cambio desde 2023 en puntos.";
    }

    function pintarMatriz() {
        var m = st.data.matriz, c = $("ap-ch-matriz");
        var tot = 0; for (var k in m.celdas) tot += m.celdas[k].censo;
        var R = ["Renta baja", "Renta media", "Renta alta"], E = ["Más joven", "Edad media", "Más mayor"];
        var vals = []; for (k in m.celdas) { var vv = val(m.celdas[k]).v; if (vv != null) vals.push(vv); }
        var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
        var col = opc(st.partido).c;
        var html = '<table class="ap-mx"><thead><tr><th></th>' + E.map(function (e, j) {
            var t = m.t_edad || []; return "<th>" + e + '<small>' + (j === 0 ? "< " + num(t[0], 1) : j === 1 ? num(t[0], 1) + "–" + num(t[1], 1) : "> " + num(t[1], 1)) + " años</small></th>";
        }).join("") + "</tr></thead><tbody>";
        for (var i = 2; i >= 0; i--) {
            var tr = m.t_renta || [];
            html += "<tr><th>" + R[i] + "<small>" + (i === 0 ? "< " + num(tr[0]) : i === 1 ? num(tr[0]) + "–" + num(tr[1]) : "> " + num(tr[1])) + " €</small></th>";
            for (var j = 0; j < 3; j++) {
                var a = m.celdas["" + i + j];
                if (!a) { html += '<td class="vacia">—</td>'; continue; }
                var v = val(a), f = hi > lo ? (v.v - lo) / (hi - lo) : 0.5;
                html += '<td style="background:' + mezcla(col, f) + ';opacity:' + (pocas(a) ? 0.45 : 1) + '" title="' + esc(titulo(R[i] + " · " + E[j], a)) + '"><b>' + num(v.v, 1) + " %</b><span>" + signo(v.d) + "</span><small>" + num(a.censo / tot * 100, 0) + " % del censo</small></td>";
            }
            html += "</tr>";
        }
        c.innerHTML = html + "</tbody></table>";
    }
    function mezcla(hex, f) {   // del fondo de tarjeta al color del partido
        var a = [21, 29, 38], b = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
        var t = 0.15 + 0.75 * f;
        return "rgb(" + a.map(function (x, i) { return Math.round(x + (b[i] - x) * t); }).join(",") + ")";
    }

    function pintarQuintiles() {
        var c = $("ap-ch-quintiles"), q = st.data.quintiles, html = "";
        var ord = ["qedad", "q65", "qmen", "quni", "qhog", "qesp"];
        ord.forEach(function (k) { html += '<figure><figcaption>' + esc(q[k].etiqueta) + '</figcaption><div class="ap-chart" id="ap-q-' + k + '"></div></figure>'; });
        c.innerHTML = html;
        ord.forEach(function (k) {
            var Q = q[k], dec = Q.unidad === "personas" ? 1 : Q.unidad === "años" ? 1 : 1;
            barras($("ap-q-" + k), Q.filas.map(function (a) {
                var v = val(a), t = Q.tramos[+a.v - 1];
                return { label: "Q" + a.v, a: a, v: v.v, p: v.p, d: v.d, sub: signo(v.d), title: titulo(Q.etiqueta + ": " + tramoTxt(t, Q.unidad, dec), a) };
            }), { sub: true, alto: 160 });
        });
    }

    var TIPO_COLORS = { rural_env: "#8C6D46", rural: "#C9A66B", muy_acomodado: "#2457A6", acomodado: "#4C93D6", medio_alto: "#8FC6E3", joven: "#4AC16D",
        medio: "#B5C2CF", inmigracion: "#E07B67", popular: "#B2182B" };
    var TIPO_ORDEN = ["muy_acomodado", "acomodado", "medio_alto", "medio", "joven", "popular", "inmigracion", "rural", "rural_env"];

    function pintarTipos() {
        var d = st.data, tipos = d.tipos.slice().sort(function (a, b) { return TIPO_ORDEN.indexOf(a.id) - TIPO_ORDEN.indexOf(b.id); });
        var tot = tipos.reduce(function (s, a) { return s + a.censo; }, 0);
        barras($("ap-ch-tipos"), tipos.map(function (a) {
            var v = val(a);
            return { label: a.etiqueta, a: a, v: v.v, p: v.p, d: v.d, title: titulo(a.etiqueta, a, num(a.censo / tot * 100, 1) + " % del censo") };
        }), { horizontal: true });
        var th = "<thead><tr><th>Tipo</th><th>% censo</th><th>Secciones</th><th>En la frontera</th><th>" + esc(opc(st.partido).n) + "</th><th>Cambio</th><th>PP real</th><th>PP esperado</th><th>Diferencia</th></tr></thead>";
        var rows = tipos.map(function (a) {
            var v = val(a), dif = a.pp_real_modelo != null && a.pp_esperado != null ? a.pp_real_modelo - a.pp_esperado : null;
            return '<tr class="' + (pocas(a) ? "ap-pocas" : "") + '"><td><span class="ap-dot" style="background:' + TIPO_COLORS[a.id] + '"></span>' + esc(a.etiqueta) + "</td><td>" + num(a.censo / tot * 100, 1)
                + "</td><td>" + num(a.k) + "</td><td>" + (a.frontera ? num(a.frontera) + " (" + num(a.frontera / a.k * 100, 0) + " %)" : "—") + "</td><td>" + num(v.v, 1) + "</td><td class=\"" + (v.d > 0 ? "pos" : v.d < 0 ? "neg" : "") + "\">" + signo(v.d)
                + "</td><td>" + num(a.pp_real_modelo, 1) + "</td><td>" + num(a.pp_esperado, 1) + "</td><td class=\"" + (dif > 0 ? "pos" : dif < 0 ? "neg" : "") + "\">" + signo(dif) + "</td></tr>";
        }).join("");
        $("ap-tb-tipos").innerHTML = th + "<tbody>" + rows + "</tbody>";
    }

    function pintarUrbano() {
        var u = st.data.urbano;
        barras($("ap-ch-urbano"), u.map(function (a) {
            var v = val(a); return { label: a.etiqueta, a: a, v: v.v, p: v.p, d: v.d, title: titulo(a.etiqueta, a) };
        }), { horizontal: true });
    }

    function pintarDesglose() {
        var D = st.data.desglose, g = st.partido;
        $("ap-desglose-titulo").textContent = D.nivel === "Comunidad" ? "Por comunidades" : D.nivel === "Provincia" ? "Por provincias" : "Municipios con más electores";
        var cols = ["PP", "PSOE", "VOX", "SUMAR", "NAC"];
        var th = "<thead><tr><th>" + D.nivel + "</th><th>Electores</th><th>Particip.</th>" + cols.map(function (c) { return "<th>" + opc(c).n + "</th>"; }).join("")
            + "<th>Cambio " + esc(opc(g).n) + "</th></tr></thead>";
        var rows = D.filas.map(function (a) {
            var v = val(a), link = a.ambito ? ' data-ambito="' + a.ambito + '" class="ap-link" tabindex="0"' : "";
            return "<tr" + link + "><td>" + esc(a.nombre) + "</td><td>" + num(a.censo) + "</td><td>" + num(a.part, 1) + "</td>"
                + cols.map(function (c) { return "<td" + (c === g ? ' class="on"' : "") + ">" + num(a.sh[c], 1) + "</td>"; }).join("")
                + '<td class="' + (v.d > 0 ? "pos" : v.d < 0 ? "neg" : "") + '">' + signo(v.d) + "</td></tr>";
        }).join("");
        $("ap-tb-desglose").innerHTML = th + "<tbody>" + rows + "</tbody>";
        $("ap-nota-desglose").textContent = D.nivel === "Municipio"
            ? "Los " + D.filas.length + " municipios con más electores de " + D.total_municipios + "."
            : "Pulsa una fila para ver ese territorio.";
    }

    function pintar() {
        if (!st.data) return;
        pintarResumen(); pintarRenta(); pintarMatriz(); pintarQuintiles(); pintarTipos(); pintarUrbano(); pintarDesglose();
    }

    // ── controles y carga ──
    function chips() {
        $("ap-partido").innerHTML = OPCIONES.map(function (o) {
            return '<button type="button" data-p="' + o.k + '" class="' + (st.partido === o.k ? "on" : "") + '" style="--c:' + o.c + '">' + o.n + "</button>";
        }).join("");
    }
    function cargar(ambito) {
        st.ambito = ambito;
        $("ap-ambito").value = ambito;
        var hecho = function (j) { st.data = j; document.body.classList.remove("ap-cargando"); pintar(); };
        if (st.cache[ambito]) return hecho(st.cache[ambito]);
        document.body.classList.add("ap-cargando");
        fetch(CFG.api + "?ambito=" + encodeURIComponent(ambito)).then(function (r) {
            if (!r.ok) throw new Error(r.status);
            return r.json();
        }).then(function (j) { st.cache[ambito] = j; hecho(j); }).catch(function () {
            document.body.classList.remove("ap-cargando");
            $("ap-avisos").hidden = false;
            $("ap-avisos").textContent = "No se han podido cargar los datos de este territorio.";
        });
    }
    function leerHash() {
        var h = (location.hash || "").replace("#", ""), m = {};
        h.split("&").forEach(function (p) { var kv = p.split("="); if (kv.length === 2) m[kv[0]] = decodeURIComponent(kv[1]); });
        return m;
    }
    function guardarHash() {
        history.replaceState(null, "", "#ambito=" + st.ambito + "&ver=" + st.partido);
    }

    $("ap-partido").addEventListener("click", function (e) {
        var b = e.target.closest("button"); if (!b) return;
        st.partido = b.getAttribute("data-p"); chips(); guardarHash(); pintar();
    });
    $("ap-renta-modo").addEventListener("click", function (e) {
        var b = e.target.closest("button"); if (!b) return;
        st.rentaModo = b.getAttribute("data-m"); pintarRenta();
    });
    $("ap-ambito").addEventListener("change", function () { cargar(this.value); guardarHash(); });
    function irA(e) {
        var tr = e.target.closest("tr[data-ambito]"); if (!tr) return;
        if (e.type === "keydown" && e.key !== "Enter") return;
        cargar(tr.getAttribute("data-ambito")); guardarHash();
        $("ap-resumen").scrollIntoView({ behavior: "smooth" });
    }
    $("ap-tb-desglose").addEventListener("click", irA);
    $("ap-tb-desglose").addEventListener("keydown", irA);
    var rz; window.addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(pintar, 150); });

    var h = leerHash();
    if (h.ver && OPCIONES.some(function (o) { return o.k === h.ver; })) st.partido = h.ver;
    var ini = /^(es|ccaa-\d\d|prov-\d\d)$/.test(h.ambito || "") ? h.ambito : "es";
    if (!$("ap-ambito").querySelector('option[value="' + ini + '"]')) ini = "es";
    chips();
    cargar(ini);
})();
