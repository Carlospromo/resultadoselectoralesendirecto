"""Serie histórica del Congreso por sección (elecciones/data/historico): coherencia y agrupación de partidos."""

import json
import os

from django.test import SimpleTestCase

from elecciones.parties import HIST_GROUPS, hist_group_of

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "historico")
# Votos nacionales de cada grupo (mesas + CERA) en los ficheros oficiales de Infoelectoral.
OFICIAL = {
    "201606": {"PP": 7941236, "PSOE": 5443846, "UP": 5087538, "CS": 3141570},
    "201904": {"PSOE": 7513142, "PP": 4373653, "CS": 4155665, "UP": 3751145, "VOX": 2688092},
    "201911": {"PSOE": 6792199, "PP": 5047040, "VOX": 3656979, "UP": 3119364, "CS": 1650318},
}


class HistoricoTests(SimpleTestCase):
    def cargar(self, clave):
        with open(os.path.join(DIR, f"congreso_{clave}.json"), encoding="utf-8") as f:
            return json.load(f)

    def test_agrupacion(self):
        casos = {("PODEMOS-COM", None): "UP", ("ECP-GUANYEM", None): "UP", ("C's", None): "CS",
                 ("MÉS COMPROM", None): "MASPAIS", ("NA+", None): "NAVARRA_SUMA", ("PP-FORO", None): "PP",
                 ("PSC", "PSOE"): "PSOE", ("CDC", None): "JUNTS", ("CUP-PR", None): "CUP",
                 ("FRONT REPUB", None): "OTROS", ("PODEMOS-IU-EQUO-CLIAS", "PODEMOS-IU-EQUO"): "UP"}
        for (s, cab), g in casos.items():
            self.assertEqual(hist_group_of(s, cab), g, s)
        self.assertIn("OTROS", [k for k, _ in HIST_GROUPS])

    def test_totales_oficiales_y_coherencia(self):
        for clave, ref in OFICIAL.items():
            d = self.cargar(clave)
            ci = {c: i for i, c in enumerate(d["columnas"])}
            tot = {g["id"]: 0 for g in d["grupos"]}
            for r in d["filas"]:
                self.assertEqual(r[ci["v"]], r[ci["b"]] + r[ci["n"]] + sum(r[ci["p"]].values()), r[0])
                for g in tot:
                    tot[g] += r[ci[g]]
            for c in d["cera"].values():
                for cod, v in c.get("p", {}).items():
                    tot[d["candidaturas"][cod]["grupo"]] += v
            for g, v in ref.items():
                self.assertEqual(tot[g], v, f"{clave} {g}")
            self.assertEqual(sum(d["nacional"]["escanos"].values()), 350)

    def test_revision_sin_fallos_graves(self):
        with open(os.path.join(DIR, "revision.json"), encoding="utf-8") as f:
            rev = json.load(f)
        for clave in OFICIAL:
            graves = [c["nombre"] for c in rev["elecciones"][clave]["comprobaciones"] if not c["ok"] and c["grave"]]
            self.assertEqual(graves, [], clave)


class SerieMallaTests(SimpleTestCase):
    """La serie proyectada a la malla (tools/espacial/serie.py) conserva los totales de cada elección."""

    def test_totales_conservados(self):
        with open(os.path.join(os.path.dirname(DIR), "espacial", "serie_congreso.json"), encoding="utf-8") as f:
            serie = json.load(f)
        self.assertTrue(all(c["ok"] for c in serie["comprobaciones"] if c["obligatoria"]))
        for e in serie["elecciones"]:
            with open(os.path.join(DIR, f"congreso_{e['eleccion']}.json"), encoding="utf-8") as f:
                d = json.load(f)
            ci = {c: i for i, c in enumerate(d["columnas"])}
            self.assertEqual(e["origen"]["v"], sum(r[ci["v"]] for r in d["filas"]), e["eleccion"])
            self.assertEqual(e["origen"]["c"], sum(r[ci["c"]] for r in d["filas"]), e["eleccion"])
            self.assertLess(e["fuera"]["pct_censo"], 0.5)


class IneMallaTests(SimpleTestCase):
    """Los indicadores del ADRH llevados a la malla (tools/espacial/ine.py) conservan población y medias."""

    def test_comprobaciones(self):
        path = os.path.join(os.path.dirname(DIR), "espacial", "ine_malla.json")
        if not os.path.exists(path):
            self.skipTest("sin ine_malla.json")
        with open(path, encoding="utf-8") as f:
            ine = json.load(f)
        self.assertTrue(all(c["ok"] for c in ine["comprobaciones"] if c["obligatoria"]))
        for a in ine["anios"]:
            self.assertLess(a.get("fuera", {}).get("poblacion", 0), 0.005 * a["poblacion"], a["anio"])

