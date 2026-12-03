"""Coherencia de los datos del análisis postelectoral (elecciones/data/analisis/).

Tres niveles:
1. Las cifras que publica el informe (INFORME) son las que hay en los datos, recalculadas desde los
   ficheros y no solo leídas del manifest.
2. Todo suma: provincias = nación, secciones = provincias, votos = votantes − nulos, 350 escaños…
3. Los datos del análisis y los de la web en directo usan las mismas fuentes y criterios
   (comparabilidad con 2023, indicadores del INE).
"""

import hashlib
import json
import os
import re
import unittest

from django.test import SimpleTestCase, override_settings

from elecciones import analisis, ine

# Cifras tal como aparecen en el informe postelectoral (versión final, 161 páginas).
INFORME = {
    "escanos_pp": 134, "escanos_psoe": 116, "escanos_vox": 52, "escanos_derecha": 186, "escanos_total": 350,
    "secciones": 36760, "secciones_comparables": 34785, "pct_censo_comparable": 94.6, "retencion_pp": 95.6,
    "pp_primera_2026": 18494, "pp_primera_2023": 17321, "pp_gana_secciones": 2331, "pp_pierde_secciones": 1158,
}
INFORME_INTERNO = {"bisagra": 3303, "bisagra_votos": 61910, "fragiles": 4026, "prioridad_a": 1000,
                   "votos_potenciales_a": 58322}
G = ["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS"]
NAC = {"ERC", "JUNTS", "BILDU", "PNV", "BNG", "CC", "ADELANTE"}
PROVS = ["%02d" % i for i in range(1, 53)]


def grp(g):
    out = {k: 0 for k in G}
    for k, v in g.items():
        out[k if k in G[:5] else "NAC" if k in NAC else "OTROS"] += v
    return out


class Base(SimpleTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.m = analisis.manifest()
        if not cls.m:
            raise unittest.SkipTest("No hay datos exportados en elecciones/data/analisis")
        cls.nac = analisis.publico("nacional")
        cls.ter = analisis.publico("territorios")
        cls.tr = analisis.publico("transferencias")
        cls.esc = analisis.publico("escenarios")
        cls.rows = {p: analisis.filas(p) for p in PROVS}


class ManifestTests(Base):
    def test_sumas_de_comprobacion(self):
        for name, info in self.m["ficheros"].items():
            path = os.path.join(analisis.PUBLIC_DIR, name)
            with open(path, "rb") as f:
                self.assertEqual(hashlib.sha256(f.read()).hexdigest(), info["sha256"], name)
        en_disco = {os.path.relpath(os.path.join(d, f), analisis.PUBLIC_DIR)
                    for d, _, fs in os.walk(analisis.PUBLIC_DIR) for f in fs if f != "manifest.json"}
        self.assertEqual(en_disco, set(self.m["ficheros"]))

    def test_comprobaciones_de_la_exportacion(self):
        fallos = [c["nombre"] for c in self.m["comprobaciones"] if not c["ok"]]
        self.assertEqual(fallos, [])
        self.assertGreaterEqual(len(self.m["comprobaciones"]), 20)

    def test_cifras_del_informe_en_el_manifest(self):
        for k, v in INFORME.items():
            self.assertEqual(self.m["cifras_control"][k], v, k)


class CifrasRecalculadas(Base):
    """Las cifras del informe salen de los ficheros, no solo del manifest."""

    def test_escanos(self):
        b = self.esc["base"]
        self.assertEqual(b["party"]["PP"], INFORME["escanos_pp"])
        self.assertEqual(b["party"]["PSOE"], INFORME["escanos_psoe"])
        self.assertEqual(b["party"]["VOX"], INFORME["escanos_vox"])
        self.assertEqual(b["blocs"]["DER"], INFORME["escanos_derecha"])
        self.assertEqual(sum(b["party"].values()), 350)
        self.assertEqual(sum(b["blocs"].values()), 350)
        self.assertEqual(sum(sum(p.values()) for p in b["prov"].values()), 350)
        # el modelo D'Hondt reproduce el reparto oficial
        c = self.m["conciliacion"]["escanos"]
        self.assertEqual(c["oficial"], c["modelo"])

    def test_retencion_pp(self):
        o, d = self.tr["orig"].index("PP"), self.tr["dest"].index("PP")
        fila = self.tr["nacional"][o]
        self.assertEqual(round(fila[d] / sum(fila) * 100, 1), INFORME["retencion_pp"])

    def test_secciones_y_comparables(self):
        todas = [r for p in PROVS for r in self.rows[p]]
        self.assertEqual(len(todas), INFORME["secciones"])
        cmp_ = [r for r in todas if r["cmp"]]
        self.assertEqual(len(cmp_), INFORME["secciones_comparables"])
        self.assertEqual(self.nac["nat"]["n_cmp"], INFORME["secciones_comparables"])
        pct = sum(r["c"] for r in cmp_) / sum(r["c"] for r in todas) * 100
        self.assertEqual(round(pct, 1), INFORME["pct_censo_comparable"])

    def test_primera_fuerza_y_vuelcos(self):
        todas = [r for p in PROVS for r in self.rows[p] if r["cmp"]]
        p26 = sum(1 for r in todas if r["w26"] == "PP")
        p23 = sum(1 for r in todas if r["w23"] == "PP")
        gana = sum(1 for r in todas if r["w26"] == "PP" and r["w23"] != "PP")
        pierde = sum(1 for r in todas if r["w23"] == "PP" and r["w26"] != "PP")
        self.assertEqual((p26, p23, gana, pierde), (INFORME["pp_primera_2026"], INFORME["pp_primera_2023"],
                                                    INFORME["pp_gana_secciones"], INFORME["pp_pierde_secciones"]))
        self.assertEqual(p26 - p23, gana - pierde)
        fl = self.nac["nat"]["flips"]
        self.assertEqual(sum(v for k, v in fl.items() if k.endswith(">PP")), gana)
        self.assertEqual(sum(v for k, v in fl.items() if k.startswith("PP>")), pierde)


class Sumas(Base):
    def test_cada_seccion_cuadra(self):
        for p in PROVS:
            for r in self.rows[p]:
                self.assertEqual(sum(r[g] for g in G) + r["b"], r["v"] - r["n"], r["id"])
                self.assertLessEqual(r["v"], r["c"], r["id"])
                self.assertEqual(r["id"][:2], p)
                self.assertEqual(r["id"][:5], r["muni"])
                if r["cmp"]:
                    self.assertEqual(sum(r[g + "23"] for g in G) + r["b23"], r["v23"] - r["n23"], r["id"])
                    self.assertGreater(r["v23"] - r["n23"], 0)
                    ratio = r["c"] / r["c23"]
                    self.assertTrue(ine.STABLE_RATIO[0] <= ratio <= ine.STABLE_RATIO[1], r["id"])
                else:
                    self.assertIsNone(r["c23"])
                    self.assertIsNone(r["w23"])

    def test_provincias_suman_la_nacion(self):
        nat = self.nac["nat"]["all"]
        self.assertEqual(sum(r["c"] for p in PROVS for r in self.rows[p]), nat["census"])
        for g in G:
            self.assertEqual(sum(r[g] for p in PROVS for r in self.rows[p]), nat["votes"][g], g)
        self.assertEqual(sum(x["census"] for x in self.ter["prov"].values()), nat["census"])
        for p in PROVS:
            self.assertEqual(self.ter["prov"][p]["census"], sum(r["c"] for r in self.rows[p]), p)
            self.assertEqual(self.ter["prov"][p]["k"], len(self.rows[p]), p)

    def test_comunidades_suman_la_nacion(self):
        self.assertEqual(sum(x["census"] for x in self.ter["ccaa"].values()), self.nac["nat"]["all"]["census"])
        for c, x in self.ter["ccaa"].items():
            provs = [p for p, cc in self.ter["ccaa_de_provincia"].items() if cc[0] == c]
            self.assertEqual(x["census"], sum(self.ter["prov"][p]["census"] for p in provs), c)

    def test_capitales(self):
        self.assertEqual(len(self.ter["capitales"]), 52)
        for code in self.ter["capitales"]:
            rows = [r for r in self.rows[code[:2]] if r["muni"] == code]
            self.assertEqual(self.ter["capitales_datos"][code]["census"], sum(r["c"] for r in rows), code)

    def test_deciles_y_tipos(self):
        todas = [r for p in PROVS for r in self.rows[p]]
        con = [r for r in todas if r["dec"] is not None]
        self.assertEqual(len(con), self.nac["nat"]["n_ine"])
        self.assertTrue(all(1 <= r["dec"] <= 10 for r in con))
        self.assertTrue(all((r["typ"] is None) == (r["dec"] is None) for r in todas))
        for d in self.nac["renta_dec"]:
            self.assertEqual(d["all"]["k"], sum(1 for r in con if r["dec"] == d["d"]), d["d"])
        for t in self.nac["types"]:
            self.assertEqual(t["all"]["k"], sum(1 for r in todas if r["typ"] == t["k"]), t["k"])
        self.assertEqual(sum(t["all"]["k"] for t in self.nac["types"]), len(con))
        self.assertEqual(sum(u["all"]["k"] for u in self.nac["urban"]), len(todas))

    def test_transferencias(self):
        for p, x in self.tr["prov"].items():
            for fila in x["P"]:
                if sum(fila):
                    self.assertAlmostEqual(sum(fila), 1, delta=1e-3, msg=p)
        nat = self.tr["nacional"]
        for i in range(len(nat)):
            for j in range(len(nat[0])):
                s = sum(x["M"][i][j] for x in self.tr["prov"].values())
                self.assertLessEqual(abs(nat[i][j] - s), len(self.tr["prov"]))
        self.assertEqual(self.tr["n_secciones"], self.m["conciliacion"]["secciones"]["con_2023_comparable"])


class Conciliacion(Base):
    def test_mesas(self):
        c = self.m["conciliacion"]["mesas"]
        self.assertEqual(c["ficheros"]["mesas"], c["envio"]["mesas"])
        self.assertEqual(c["analizadas"]["mesas"] + len(c["sin_escrutar"]), c["ficheros"]["mesas"])
        self.assertEqual(c["analizadas"]["censo"], c["envio"]["censo_escrutado"])
        self.assertEqual(c["analizadas"]["censo"] + sum(m["censo"] for m in c["sin_escrutar"]), c["envio"]["censo"])

    def test_secciones(self):
        s = self.m["conciliacion"]["secciones"]
        self.assertEqual(s["comparables"] + len(s["sin_votos_validos"]), s["con_2023_comparable"])
        self.assertEqual(s["con_2023_comparable"] + s["codigo_2023_censo_inestable"] + s["sin_seccion_2023"], s["total"])
        self.assertEqual(s["con_renta_ine"] + s["sin_renta_ine"], s["total"])
        for sid in s["sin_votos_validos"]:
            r = next(r for r in self.rows[sid[:2]] if r["id"] == sid)
            self.assertEqual(r["cmp"], 0)

    def test_votos(self):
        v = self.m["conciliacion"]["votos"]
        self.assertEqual(v["diferencia"], {})
        for k in ("votantes", "blancos", "nulos"):
            self.assertEqual(v[k][0], v[k][1], k)

    def test_definiciones_explicadas(self):
        d = self.m["conciliacion"]["definiciones"]
        self.assertEqual(d["bisagra"]["con_tipo"] + d["bisagra"]["sin_tipo"], d["bisagra"]["analisis"])
        self.assertEqual(d["vuelcos"]["identidad"][0], d["vuelcos"]["identidad"][1])
        self.assertLessEqual(d["vuelcos"]["gana_con_tipo"], d["vuelcos"]["gana"])


class CoherenciaWeb(Base):
    """El análisis usa las mismas fuentes que la web (mesas de 2023 e indicadores del INE)."""

    def test_comparabilidad_igual_que_la_web(self):
        sin_validos = set(self.m["conciliacion"]["secciones"]["sin_votos_validos"])
        for p in PROVS:
            prev = ine.mesas_2023(p)["sections"]
            for r in self.rows[p]:
                web = r["id"] in prev and ine.comparable(r["c"], prev[r["id"]]["c"])
                self.assertEqual(bool(r["cmp"]), web and r["id"] not in sin_validos, r["id"])
                if r["cmp"]:
                    x = prev[r["id"]]
                    self.assertEqual((r["c23"], r["v23"], r["n23"], r["b23"]), (x["c"], x["v"], x["n"], x["b"]), r["id"])
                    gg = grp(x["g"])
                    self.assertEqual([r[g + "23"] for g in G], [gg[g] for g in G], r["id"])

    def test_renta_del_ine_igual_que_la_web(self):
        for p in PROVS:
            ind = ine.sections(p)
            for r in self.rows[p]:
                tiene = bool((ind.get(r["id"]) or {}).get("renta_persona"))
                self.assertEqual(r["dec"] is not None, tiene, r["id"])


class Separacion(Base):
    """Nada de la zona interna en los ficheros públicos (el repositorio es público)."""

    def test_sin_claves_internas(self):
        prohibidas = ("fragile", "vox_competition", "bastions", "flips_by_type", "pot_AB", "pot_A", '"tier"',
                      "rec_vox", "curve_pp", "pp_from_vox", "pp_risk")
        for name in self.m["ficheros"]:
            with open(os.path.join(analisis.PUBLIC_DIR, name), encoding="utf-8") as f:
                txt = f.read()
            for k in prohibidas:
                self.assertNotIn(k if k.startswith('"') else f'"{k}"', txt, f"{k} en {name}")

    def test_escenarios_publicos_sin_campana(self):
        self.assertFalse({s["key"] for s in self.esc["scen"]} & {"campo", "defensa"})

    def test_sin_ficheros_internos_en_el_repositorio(self):
        raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(raiz, ".gitignore"), encoding="utf-8") as f:
            self.assertIn(".interno/", f.read())
        for d, _, fs in os.walk(analisis.PUBLIC_DIR):
            for f in fs:
                self.assertNotRegex(f, r"prioritari|atipic|melilla|estrategia|campana")


class Cargador(SimpleTestCase):
    def test_provincia_no_valida(self):
        self.assertIsNone(analisis.secciones("53"))
        self.assertIsNone(analisis.secciones("../x"))
        self.assertEqual(analisis.filas("99"), [])

    def test_nombre_desconocido(self):
        with self.assertRaises(KeyError):
            analisis.publico("prioritarias")
        with self.assertRaises(KeyError):
            analisis.interno("../../etc/passwd")

    @override_settings(INTERNAL_DATA_DIR="/no/existe")
    def test_interno_sin_directorio(self):
        analisis.clear_cache()
        self.assertIsNone(analisis.interno("prioritarias"))
        self.assertEqual(analisis.internos_disponibles(), {})


class DatosInternos(SimpleTestCase):
    """Solo si el servidor tiene los datos internos (no están en el repositorio)."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        from django.conf import settings
        cls.dir = settings.INTERNAL_DATA_DIR
        if not os.path.exists(os.path.join(cls.dir, "manifest.json")):
            raise unittest.SkipTest("Datos internos no disponibles (INTERNAL_DATA_DIR)")
        with open(os.path.join(cls.dir, "manifest.json"), encoding="utf-8") as f:
            cls.mi = json.load(f)

    def test_cifras_internas_del_informe(self):
        for k, v in INFORME_INTERNO.items():
            self.assertEqual(self.mi["cifras_control"][k], v, k)

    def test_misma_exportacion_que_lo_publico(self):
        m = analisis.manifest()
        self.assertEqual((self.mi["envio"], self.mi["generado"]), (m["envio"], m["generado"]))

    def test_sumas_de_comprobacion(self):
        for name, info in self.mi["ficheros"].items():
            with open(os.path.join(self.dir, name), "rb") as f:
                self.assertEqual(hashlib.sha256(f.read()).hexdigest(), info["sha256"], name)

    def test_prioritarias(self):
        with open(os.path.join(self.dir, "prioritarias.json"), encoding="utf-8") as f:
            P = json.load(f)
        a = [r for r in P["rows"] if r.get("tier") == "A"]
        self.assertEqual(len(a), INFORME_INTERNO["prioridad_a"])
        self.assertEqual(round(sum(r["pot"] for r in a)), INFORME_INTERNO["votos_potenciales_a"])
        self.assertTrue(all(re.fullmatch(r"\d{10}", r["id"]) for r in P["rows"]))
