"""Pruebas de los parsers (según el manual de la API 29N), del catálogo de
partidos y de las protecciones frente al límite de peticiones."""

from unittest import mock

import httpx
from django.core.cache import cache
from django.test import SimpleTestCase, override_settings

from elecciones import api_client, data_transform, store
from elecciones.parties import Catalog, family_for


def n(value, width):
    return str(value).zfill(width)


def counts(census, escrutado, voters):
    return [n(100, 5), n(census, 8), n(escrutado, 8), n(5000, 5), n(voters, 8), n(6659, 5),
            n(escrutado - voters, 8), n(3341, 5), n(10, 8), n(81, 5), n(12, 8), n(105, 5)]


def blocks(parties, width, total=80):
    out = []
    for party in parties:
        code, siglas, votes, pct = party[:4]
        out += [code, siglas.ljust(55), n(votes, 8), n(pct, 5)] + ([n(party[4], 3)] if width == 5 else [])
    for _ in range(total - len(parties)):
        out += ["0000", " " * 55, n(0, 8), n(0, 5)] + ([n(0, 3)] if width == 5 else [])
    return out


def total_line(tipo, ccaa, prov, name, seats, parties, ultima="0000", proxima="0000", faltan=0):
    f = (["2611292130", tipo, ccaa, prov, "9", name.ljust(50)] + counts(1000, 500, 333)
         + [n(seats, 3), ultima, proxima, n(faltan, 8)] + blocks(parties, 5))
    return ";".join(f) + ";"


def muni_line(prov, muni, district, name, parties):
    f = (["2611292130", "12", prov, "9", muni, district, name.ljust(50), "99", "99"]
         + counts(1000, 500, 333) + blocks(parties, 4))
    return ";".join(f) + ";"


CANDS = "\r\n".join([
    "0001;0001;" + "PSOE".ljust(55) + ";" + "PARTIDO SOCIALISTA".ljust(200),
    "0041;0001;" + "PSC".ljust(55) + ";" + "PARTIT DELS SOCIALISTES".ljust(200),
    "0007;0007;" + "PP".ljust(55) + ";" + "PARTIDO POPULAR".ljust(200),
    "0056;0109;" + "B.N.G.".ljust(55) + ";" + "BLOQUE".ljust(200),
    "0109;0109;" + "BNG".ljust(55) + ";" + "BLOQUE".ljust(200),
]) + "\r\n"

TOTALES = "\n".join([
    total_line("TO", "99", "99", "España", 350, [("0001", "PSOE", 200, 6000, 2), ("0007", "PP", 100, 3000, 1)]),
    total_line("CM", "09", "99", "Catalunya", 48, [("0001", "PSC", 200, 6000, 2)]),
    total_line("PR", "09", "08", "Barcelona", 32, [("0041", "PSC", 200, 6000, 2), ("0007", "PP", 100, 3000, 1)],
               ultima="0041", proxima="0007", faltan=57),
]) + "\n"


class ParserTests(SimpleTestCase):
    def test_totales_layout(self):
        recs = api_client.parse_escrutinio_totales(TOTALES)
        self.assertEqual([r["type"] for r in recs], ["TO", "CM", "PR"])
        to, pr = recs[0], recs[2]
        self.assertEqual((to["census"], to["censo_escrutado"], to["scrutiny_pct"]), (1000, 500, 5000))
        self.assertEqual((to["total_voters"], to["participation_pct"], to["abstention_pct"]), (333, 6659, 3341))
        self.assertEqual((to["blancos"], to["blancos_pct"], to["nulos"], to["nulos_pct"]), (10, 81, 12, 105))
        self.assertEqual(to["seats"], 350)
        self.assertEqual(len(to["parties"]), 2)  # se descartan las 78 posiciones vacías
        self.assertEqual(to["parties"][0], {"code": "0001", "siglas": "PSOE", "votes": 200, "pct": 6000, "seats": 2})
        self.assertEqual((pr["prov"], pr["ccaa"], pr["cod_ultima"], pr["cod_proxima"], pr["votos_faltantes"]),
                         ("08", "09", "0041", "0007", 57))

    def test_municipios_y_distritos(self):
        raw = "\n".join([
            muni_line("28", "079", "99", "MADRID", [("0007", "PP", 90, 5000)]),
            muni_line("28", "079", "01", "Centro", [("0001", "PSOE", 40, 5500)]),
            muni_line("28", "001", "99", "ACEBEDA (LA)", [("0007", "PP", 9, 7000)]),
        ])
        recs = api_client.parse_escrutinio_municipios(raw)
        self.assertEqual([(r["muni"], r["district"]) for r in recs], [("079", "99"), ("079", "01"), ("001", "99")])
        self.assertEqual(recs[0]["participation_pct"], 6659)
        out = data_transform.build_municipios(recs, Catalog(api_client.parse_candidaturas(CANDS)))
        # los distritos no se mezclan con el total del municipio
        self.assertEqual([m["code"] for m in out["municipalities"]], ["28079", "28001"])
        self.assertEqual(len(out["municipalities"][0]["parties"]), 1)
        self.assertEqual([d["name"] for d in out["districts"]], ["Centro"])

    def test_avances(self):
        f = ["2611291400", "TO", "99", "99", "9", "España".ljust(50), n(60000, 5), n(59990, 5), n(0, 5),
             n(35000000, 8), n(34990000, 8), n(0, 8),
             n(59000, 5), n(34000000, 8), n(4012, 5), n(0, 5), n(0, 8), n(0, 5)]
        rec = api_client.parse_avances_totales(";".join(f) + ";\n")[0]
        self.assertEqual(rec["type"], "TO")
        self.assertEqual([a["pct"] for a in rec["avances"]], [4012, 0])
        self.assertEqual((rec["mesas"], rec["mesas_constituidas"], rec["mesas_suspendidas"]), (60000, 59990, 0))
        self.assertEqual((rec["census"], rec["census_constituidas"]), (35000000, 34990000))

    def test_avances_municipios(self):
        def line(muni, district, name, a1, a2):
            f = ["2611291400", "12", "28", "9", muni, district, name.ljust(50), "99", "99",
                 n(10, 5), n(10, 5), n(0, 5), n(9000, 8), n(9000, 8), n(0, 8),
                 n(10, 5), n(9000, 8), n(a1, 5), n(10, 5), n(9000, 8), n(a2, 5)]
            return ";".join(f) + ";"
        raw = "\n".join([line("079", "99", "MADRID", 4100, 5800), line("079", "01", "Centro", 3900, 5500)])
        av = api_client.parse_avances_municipios(raw)
        self.assertEqual([(a["muni"], a["district"], [x["pct"] for x in a["avances"]]) for a in av],
                         [("079", "99", [4100, 5800]), ("079", "01", [3900, 5500])])
        recs = api_client.parse_escrutinio_municipios("\n".join([
            muni_line("28", "079", "99", "MADRID", [("0007", "PP", 90, 5000)]),
            muni_line("28", "079", "01", "Centro", [("0001", "PSOE", 40, 5500)]),
        ]))
        out = data_transform.build_municipios(recs, Catalog(), av)
        self.assertEqual(out["municipalities"][0]["avances"], [4100, 5800])
        self.assertEqual(out["districts"][0]["avances"], [3900, 5500])
        c = out["municipalities"][0]["constitucion"]
        self.assertEqual((c["mesas"], c["constituidas"], c["suspendidas"]), (10, 10, 0))
        self.assertEqual((c["census"], c["census_constituidas"], c["census_suspendidas"]), (9000, 9000, 0))
        self.assertEqual(c["avances"][0], {"mesas": 10, "census": 9000})

    def test_candidaturas_crlf(self):
        cands = api_client.parse_candidaturas(CANDS)
        self.assertEqual(len(cands), 5)
        self.assertEqual(cands[1], {"code": "0041", "group": "0001", "siglas": "PSC", "name": "PARTIT DELS SOCIALISTES"})


class CatalogTests(SimpleTestCase):
    def test_agrupacion_y_alias(self):
        cat = Catalog(api_client.parse_candidaturas(CANDS))
        self.assertEqual(cat.resolve("0041")["key"], "PSOE")       # PSC → agrupación PSOE
        self.assertEqual(cat.resolve("0056")["key"], "BNG")        # B.N.G. → BNG
        self.assertEqual(family_for("JxCAT - JUNTS")[0], family_for("JxCat")[0])
        self.assertEqual(family_for("U.P.N.")[0], family_for("UPN-PP")[0])
        self.assertEqual(family_for("FA")[0], family_for("SUMAR")[0])   # Frente Amplio ↔ Sumar
        key, color = family_for("PARTIDO DESCONOCIDO")
        self.assertEqual((key, color), family_for("partido desconocido"))  # color estable

    def test_build_totales(self):
        cat = Catalog(api_client.parse_candidaturas(CANDS))
        snap = data_transform.build_totales(api_client.parse_escrutinio_totales(TOTALES), cat)
        self.assertEqual(snap["phase"], "escrutinio")
        self.assertEqual(snap["national"]["total_seats"], 350)
        self.assertEqual(snap["national"]["participation_pct"], 6659)  # el de la API, sin recalcular
        self.assertEqual(snap["provinces"]["08"]["community_code"], "09")
        self.assertEqual(snap["provinces"]["08"]["parties"][0]["key"], "PSOE")
        self.assertEqual(snap["provinces"]["08"]["parties"][0]["siglas"], "PSC")
        self.assertEqual(snap["last_seat"][0]["last_seat_winner"], "PSC")
        self.assertEqual(snap["last_seat"][0]["closest_competitor"], "PP")
        self.assertEqual(snap["last_seat"][0]["votes_difference"], 57)

    def test_avances_de_la_convocatoria_anterior(self):
        from elecciones import prev_avances
        data = prev_avances.load()
        self.assertEqual(data["national"], [4048, 5312])
        self.assertEqual(len(data["communities"]), 19)
        snap = data_transform.build_totales(
            api_client.parse_escrutinio_totales(TOTALES), Catalog(), None, data)
        self.assertEqual(snap["national"]["avances_prev"], [4048, 5312])
        self.assertEqual(snap["communities"]["09"]["avances_prev"], [3678, 4872])
        self.assertNotIn("avances_prev", snap["provinces"]["08"])

    def test_residentes_de_la_convocatoria_anterior(self):
        from elecciones import prev_avances
        res = prev_avances.load_residentes()
        self.assertEqual(len(res["provinces"]), 52)
        # el censo de residentes de 2023 no incluye el CERA (37.469.458 con él)
        self.assertEqual(res["national"][0], 35141198)
        prev = {"national": {"census": 37469458}, "communities": {}, "provinces": {"28": {"census": 5224561}}}
        out = store._with_residentes(prev)
        self.assertEqual(out["national"]["cer"]["participation_pct"], 7041)
        self.assertEqual(out["provinces"]["28"]["cer"]["census"], 4848057)


class _FakeTransport(httpx.BaseTransport):
    def __init__(self, status=200):
        self.status, self.calls = status, []

    def handle_request(self, request):
        self.calls.append(request)
        path = request.url.path
        body = "7" if "getEnvio" in path else CANDS if "getCandidaturas" in path else TOTALES
        return httpx.Response(self.status, text=body)


@override_settings(CACHES={"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}})
class ProtectionTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        api_client._blocked_until = 0.0
        api_client._request_times.clear()
        store._state.update(envio=None, snapshot=None, checked_at=0.0, updated_at=None,
                            error="", municipios={}, avances_muni={}, catalog=None, catalog_at=0.0)

    def _client(self, transport):
        return httpx.Client(transport=transport, headers={"User-Agent": "test-agent"})

    def test_envio_sin_cambios_no_vuelve_a_descargar(self):
        t = _FakeTransport()
        with mock.patch.object(api_client, "_client", self._client(t)), \
                mock.patch.object(api_client.config, "ELECTORAL_API_USER", "u"):
            store._refresh()
            self.assertEqual(store._state["snapshot"]["envio"], 7)
            first = len(t.calls)                       # envío + candidaturas + totales + avances
            for _ in range(5):
                store._refresh()
            self.assertEqual(len(t.calls) - first, 5)  # solo getEnvio
            self.assertTrue(all(c.headers["user-agent"] for c in t.calls))

    def test_403_abre_cortacircuitos(self):
        t = _FakeTransport(status=403)
        with mock.patch.object(api_client, "_client", self._client(t)), \
                mock.patch.object(api_client.config, "ELECTORAL_API_USER", "u"):
            with self.assertRaises(api_client.ApiError):
                api_client.get_envio()
            with self.assertRaises(api_client.ApiBlocked):
                api_client.get_envio()
            self.assertEqual(len(t.calls), 1)          # sin reintentos tras el 403
            self.assertTrue(api_client.status()["blocked"])

    def test_tope_de_peticiones(self):
        t = _FakeTransport()
        with mock.patch.object(api_client, "_client", self._client(t)), \
                mock.patch.object(api_client.config, "ELECTORAL_API_USER", "u"), \
                mock.patch.object(api_client.config, "RATE_LIMIT_MAX", 3):
            for _ in range(3):
                api_client.get_envio()
            with self.assertRaises(api_client.ApiBlocked):
                api_client.get_envio()
            self.assertEqual(len(t.calls), 3)


class MesasTests(SimpleTestCase):
    """Ficheros de mesas (manual, apartado 2.4), con líneas reales del 29N."""

    ESCRUTINIO = (
        "2611300312;08;42;9;173;01;001;A;4217301001A ;99;99;00001;00000621;00000621;10000;00000502;08084;"
        "00000119;01916;00000007;00141;00000006;00120;0007;PP ;00000185;03727;0001;PSOE ;00000177;03566;"
        "0006;VOX ;00000037;00745;0000; ;00000000;00000;\n"
        "2611300312;08;42;9;173;01;001;B;4217301001B ;99;99;00001;00000646;00000646;10000;00000503;07786;"
        "00000143;02214;00000003;00060;00000004;00080;0007;PP ;00000178;03567;0001;PSOE ;00000190;03807;"
        "0006;VOX ;00000060;01202;0000; ;00000000;00000;\n"
    )
    AVANCES = (
        "2611300416;08;42;9;173;01;001;A;4217301001A ;99;99;00001;00001;00000;00000621;00000621;00000000;"
        "00001;00000621;05104;00001;00000621;07069;\n"
        "2611300416;08;42;9;173;01;001;B;4217301001B ;99;99;00001;00001;00000;00000646;00000646;00000000;"
        "00001;00000646;05000;00000;00000000;00000;\n"
    )

    def test_parse_y_agrega_por_seccion(self):
        from elecciones import mesas
        esc = mesas.parse_escrutinio(self.ESCRUTINIO)
        self.assertEqual(len(esc), 2)
        self.assertEqual((esc[0]["muni"], esc[0]["district"], esc[0]["section"], esc[0]["mesa"]), ("173", "01", "001", "A"))
        self.assertEqual((esc[0]["census"], esc[0]["voters"], esc[0]["blank"], esc[0]["null"]), (621, 502, 7, 6))
        self.assertEqual([p["siglas"] for p in esc[0]["parties"]], ["PP", "PSOE", "VOX"])
        av = mesas.parse_avances(self.AVANCES)
        self.assertEqual(av[("173", "01", "001", "A")]["avances"], [{"census": 621, "pct": 5104}, {"census": 621, "pct": 7069}])
        self.assertIsNone(av[("173", "01", "001", "B")]["avances"][1])   # sin notificar el 2.º avance
        data = mesas.build_province("42", esc, av, Catalog([]))
        mu = data["municipalities"]["42173"]
        self.assertEqual(len(mu["mesas"]), 2)
        sec = mu["sections"][0]
        self.assertEqual(sec["cusec"], "4217301001")
        self.assertEqual((sec["mesas"], sec["census"], sec["voters"], sec["null"]), (2, 1267, 1005, 10))
        pp = [i for i, p in enumerate(data["parties"]) if p["siglas"] == "PP"][0]
        self.assertEqual(sec["votes"][pp], 363)
        # avance 1 ponderado por censo de las dos mesas; avance 2 solo con la mesa A
        self.assertEqual(sec["avances"], [round((621 * 5104 + 646 * 5000) / 1267), 7069])


    def test_municipio_con_analisis_y_comparabilidad(self):
        """La respuesta del municipio lleva tipo de barrio, PP esperado y desvío, y los grupos sin 2023."""
        from unittest import mock
        from elecciones import analisis, mesas
        esc = mesas.parse_escrutinio(self.ESCRUTINIO)
        data = mesas.build_province("42", esc, mesas.parse_avances(self.AVANCES), Catalog([]))
        an = {"4217301001": {"typ": "rural", "dec": 6, "pred": 41.2, "res": -3.5}}
        with mock.patch.object(mesas, "get_province", return_value=data), \
                mock.patch.object(analisis, "por_seccion", return_value=an):
            r = mesas.municipality("42", "42173")
        self.assertEqual(r["sections"][0]["an"], an["4217301001"])
        self.assertEqual(r["tipos"]["rural"], "Rural y pueblos")
        self.assertIn("sin_2023", r)
        mesas._sin_2023.cache_clear()
        self.assertEqual(mesas._sin_2023("38"), ["VOX"])     # la lista de VOX no concurrió en julio de 2023
        self.assertEqual(mesas._sin_2023("28"), [])

    def test_por_seccion_del_analisis_publico(self):
        from elecciones import analisis
        analisis.clear_cache()
        d = analisis.por_seccion("28")
        self.assertGreater(len(d), 4000)
        x = next(iter(d.values()))
        self.assertEqual(set(x), {"typ", "typ2", "dec", "decp", "pred", "res"})
        self.assertTrue(set(v["typ"] for v in d.values() if v["typ"]) <= set(analisis.TIPOS))
        self.assertTrue(set(v["typ2"] for v in d.values() if v["typ2"]) <= set(analisis.TIPOS))

    def test_tipologia(self):
        """Nueve tipos; Madrid con deciles provinciales; decil 10 «muy acomodado» y 9 «acomodado»."""
        from elecciones import analisis
        analisis.clear_cache()
        for prov in ("28", "41"):
            filas = [r for r in analisis.filas(prov) if r["typ"]]
            dec = "decp" if prov == "28" else "dec"
            urbanas = [r for r in filas if r["typ"] not in ("rural", "rural_env", "inmigracion")]
            self.assertTrue(all(r[dec] == 10 for r in urbanas if r["typ"] == "muy_acomodado"), prov)
            self.assertTrue(all(r[dec] == 9 for r in urbanas if r["typ"] == "acomodado"), prov)
            self.assertTrue(all(r["typ2"] != r["typ"] for r in filas if r["typ2"]), prov)
        # en Madrid, con deciles provinciales, los dos tipos altos suman alrededor del 20 % del censo urbano
        f28 = [r for r in analisis.filas("28") if r["typ"] and r["typ"] not in ("rural", "rural_env")]
        alto = sum(r["c"] for r in f28 if r["typ"] in ("muy_acomodado", "acomodado")) / sum(r["c"] for r in f28)
        self.assertLess(alto, 0.30)


class GeometriasSeccionesTests(SimpleTestCase):
    """GeoJSON públicos de secciones: seccionado 2026 (tools/build_sections_geojson.py)."""

    def test_cubren_el_recuento(self):
        import glob
        import json
        import os
        base = os.path.join(os.path.dirname(__file__), "static", "elecciones", "data", "sections")
        geo = set()
        for f in glob.glob(os.path.join(base, "*.geojson")):
            with open(f, encoding="utf-8") as fh:
                geo |= {x["properties"]["c"] for x in json.load(fh)["features"]}
        from elecciones import analisis
        ids = {r["id"] for p in range(1, 53) for r in analisis.filas(f"{p:02d}")}
        self.assertEqual(len(geo), 36669)
        self.assertLessEqual(len(ids - geo), 124)     # secciones nuevas sin contorno hasta el seccionado 2027


class BarriosTests(SimpleTestCase):
    def test_nombres_de_nominatim(self):
        import importlib.util
        import os
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "build_barrios.py")
        spec = importlib.util.spec_from_file_location("build_barrios", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        # Polígono de barrio (Madrid): barrio = nombre, distrito = suburb
        self.assertEqual(mod.names({"addresstype": "quarter", "name": "Recoletos",
                                    "address": {"quarter": "Recoletos", "suburb": "Salamanca"}}), ("Salamanca", "Recoletos"))
        # Distrito administrativo explícito
        self.assertEqual(mod.names({"addresstype": "neighbourhood", "name": "Arroyo del Cuarto",
                                    "address": {"neighbourhood": "Arroyo del Cuarto", "borough": "Cruz de Humilladero"}}),
                         ("Cruz de Humilladero", "Arroyo del Cuarto"))
        # Solo un punto con el nombre del barrio
        self.assertEqual(mod.names({"addresstype": "suburb", "name": "Franciscanos",
                                    "address": {"suburb": "Franciscanos", "city": "Albacete"}}), (None, "Franciscanos"))
        self.assertEqual(len(mod.CAPITALS), 52)


class PaginaAnalisisTests(SimpleTestCase):
    """Página pública «Análisis»: agregados por ámbito a partir de las filas por sección."""

    def setUp(self):
        from elecciones import agregados, analisis
        analisis.clear_cache()
        self.ag, self.an = agregados, analisis

    def test_espana_cuadra_con_el_analisis_nacional(self):
        r, nac = self.ag.resumen("es"), self.an.publico("nacional")
        self.assertEqual(r["total"]["k"], nac["nat"]["all"]["k"])
        self.assertEqual(r["total"]["censo"], nac["nat"]["all"]["census"])
        for g in ("PP", "PSOE", "VOX"):
            self.assertAlmostEqual(r["total"]["sh"][g], nac["nat"]["all"]["sh"][g], places=1)
            self.assertAlmostEqual(r["total"]["sh23"][g], nac["nat"]["all"]["sh23"][g], places=1)
        self.assertEqual([x["k"] for x in r["renta"]["filas"]], [x["all"]["k"] for x in nac["renta_dec"]])
        self.assertEqual({t["k"]: t["all"]["k"] for t in nac["types"]}, {t["id"]: t["k"] for t in r["tipos"]})
        self.assertEqual([u["k"] for u in r["urbano"]], [u["all"]["k"] for u in nac["urban"]])
        # quintiles: cinco tramos, con el mismo número de secciones que el análisis nacional
        for col, key, *_ in self.ag.QUINTILES:
            self.assertEqual([x["k"] for x in r["quintiles"][col]["filas"]], [x["all"]["k"] for x in nac["q_" + key]["rows"]], col)
        self.assertEqual(len(r["matriz"]["celdas"]), 9)
        # el desglose por comunidades suma España
        self.assertEqual(sum(f["censo"] for f in r["desglose"]["filas"]), r["total"]["censo"])
        self.assertEqual(len(r["desglose"]["filas"]), 19)
        self.assertIn("38", [s["prov"] for s in r["sin_2023"]])

    def test_comunidad_y_provincia(self):
        cyl = self.ag.resumen("ccaa-08")
        self.assertEqual(cyl["ambito"]["nombre"], "Castilla y León")
        self.assertEqual(len(cyl["desglose"]["filas"]), 9)
        self.assertEqual(sum(f["censo"] for f in cyl["desglose"]["filas"]), cyl["total"]["censo"])
        mad = self.ag.resumen("prov-28")
        self.assertEqual(len(mad["renta_provincial"]["filas"]), 10)
        self.assertEqual(mad["desglose"]["filas"][0]["nombre"], "Madrid")
        self.assertNotIn("renta_provincial", self.ag.resumen("prov-41"))
        self.assertIsNone(self.ag.resumen("ccaa-99"))
        self.assertIsNone(self.ag.resumen("prov-60"))

    def test_api_y_pagina(self):
        r = self.client.get("/elecciones/generales-2026/api/analisis?ambito=prov-28")
        self.assertEqual(r.status_code, 200)
        cuerpo = r.content.decode()
        for interno in ("prioridad", "tier", "swing", "fragil", "atipic", "review"):
            self.assertNotIn(interno, cuerpo)
        self.assertEqual(self.client.get("/elecciones/generales-2026/api/analisis?ambito=../x").status_code, 400)
        self.assertEqual(self.client.get("/elecciones/generales-2026/api/analisis?ambito=ccaa-99").status_code, 404)
        p = self.client.get("/elecciones/generales-2026/analisis/")
        self.assertEqual(p.status_code, 200)
        html = p.content.decode()
        self.assertIn("Tipos de barrio", html)
        self.assertIn('value="prov-28"', html)
        self.assertIn('value="ccaa-08"', html)
        self.assertIn("elecciones/js/analisis", html)
        # enlazada desde el panel
        self.assertIn("/elecciones/generales-2026/analisis/", self.client.get("/elecciones/generales-2026/").content.decode())
