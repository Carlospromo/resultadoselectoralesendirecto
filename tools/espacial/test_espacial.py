"""Pruebas del modelo espacial con cartografía sintética (no descargan nada).

    python -m unittest tools/espacial/test_espacial.py

Necesitan las dependencias de tools/espacial/requirements.txt; sin ellas se saltan.
"""

import json
import os
import shutil
import sys
import tempfile
import unittest
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

try:
    import numpy as np
    import shapefile
    import shapely
    from pyproj import CRS
    import equivalencias
    import geometrias
    DEPS = True
except ImportError:  # pragma: no cover
    DEPS = False

X0, Y0 = 440000, 4470000   # Madrid, UTM 30N (ETRS89)


def caja(x0, y0, x1, y1):
    return [[(X0 + x0, Y0 + y0), (X0 + x0, Y0 + y1), (X0 + x1, Y0 + y1), (X0 + x1, Y0 + y0), (X0 + x0, Y0 + y0)]]


def _escribir(w, secciones, campos):
    if campos == "CUSEC":
        w.field("CUSEC", "C", size=10)
    else:
        for f in ("CPRO", "CMUN", "CDIS", "CSEC"):
            w.field(f, "C", size=3)
    for code, rings in secciones:
        w.poly(rings)
        w.record(code) if campos == "CUSEC" else w.record(code[:2], code[2:5], code[5:7], code[7:])


def seccionado(d, anio, secciones, campos="CUSEC"):
    tmp = tempfile.mkdtemp(dir=d)
    base = os.path.join(tmp, "SECC_CE")
    with shapefile.Writer(base, shapeType=shapefile.POLYGON) as w:
        _escribir(w, secciones, campos)
    with open(base + ".prj", "w") as f:
        f.write(CRS.from_epsg(25830).to_wkt("WKT1_ESRI"))
    os.makedirs(os.path.join(d, "bruto"), exist_ok=True)
    with zipfile.ZipFile(os.path.join(d, "bruto", f"seccionado_{anio}.zip"), "w") as z:
        for ext in (".shp", ".shx", ".dbf", ".prj"):
            z.write(base + ext, "carpeta/SECC_CE" + ext)
    shutil.rmtree(tmp)


@unittest.skipUnless(DEPS, "faltan las dependencias de tools/espacial")
class MallaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = tempfile.mkdtemp()
        # malla: A y B (fila 0), C y D (fila 1), E (fila 2, ancha) en el municipio 28001; F en 28002
        seccionado(cls.d, 2026, [
            ("2800101001", caja(0, 0, 1000, 1000)), ("2800101002", caja(1000, 0, 2000, 1000)),
            ("2800101003", caja(0, 1000, 1000, 2000)), ("2800101004", caja(1000, 1000, 2000, 2000)),
            ("2800101005", caja(0, 2000, 2000, 2500)), ("2800201001", caja(2000, 0, 3000, 2500)),
        ])
        # 2020: A y B con la línea movida 50 m, la fila 1 en una sola sección, la fila 2 en dos,
        # F con otro código, y una parte repetida de A (mismo código en dos registros)
        seccionado(cls.d, 2020, [
            ("2800101001", caja(0, 0, 1050, 500)), ("2800101001", caja(0, 500, 1050, 1000)),
            ("2800101002", caja(1050, 0, 2000, 1000)),
            ("2800101003", caja(0, 1000, 2000, 2000)),
            ("2800101005", caja(0, 2000, 1000, 2500)), ("2800101006", caja(1000, 2000, 2000, 2500)),
            ("2800201009", caja(2000, 0, 3000, 2500)),
        ], campos="partes")
        cls.rep = {y: geometrias.procesar(y, cls.d) for y in (2020, 2026)}
        tab, cls.res = equivalencias.calcular(2020, 2026, cls.d, workers=1)
        t = tab.to_pydict()
        cls.filas = list(zip(t["origen"], t["destino"], t["peso"], t["clase"]))
        cls.clase = {o: c for o, _, _, c in cls.filas}

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.d)

    def test_codigos_y_partes(self):
        r = self.rep[2020]
        self.assertEqual(r["secciones"], 6)
        self.assertEqual(r["codigos_repetidos"], 1)
        self.assertEqual(r["provincias"], ["28"])
        self.assertEqual(r["n_codigos_no_validos"], 0)

    def test_superficie_conservada(self):
        a = self.rep[2026]["area_prov_km2"]["28"]
        self.assertAlmostEqual(a, 7.5, delta=0.01)          # 3 km × 2,5 km en una proyección de áreas iguales
        self.assertAlmostEqual(self.rep[2020]["area_prov_km2"]["28"], a, delta=0.001)

    def test_pesos_suman_uno(self):
        s = {}
        for o, _, w, _ in self.filas:
            s[o] = s.get(o, 0) + w
        self.assertEqual(len(s), 6)
        for v in s.values():
            self.assertAlmostEqual(v, 1, places=5)

    def test_clases(self):
        self.assertEqual(self.clase["2800101001"], "retocada")
        self.assertEqual(self.clase["2800101002"], "retocada")
        self.assertEqual(self.clase["2800101003"], "dividida")
        self.assertEqual(self.clase["2800101005"], "fusionada")
        self.assertEqual(self.clase["2800101006"], "fusionada")
        self.assertEqual(self.clase["2800201009"], "recodificada")
        w = {d: round(p, 3) for o, d, p, _ in self.filas if o == "2800101003"}
        self.assertEqual(w, {"2800101003": 0.5, "2800101004": 0.5})

    def test_provincia_desplazada_en_bloque(self):
        # la misma malla desplazada 60 m (como Melilla en 2001-2013): se traslada y queda idéntica
        mover = lambda r: [[(x + 40, y + 45) for x, y in r[0]]]  # noqa: E731
        seccionado(self.d, 2019, [
            ("2800101001", mover(caja(0, 0, 1000, 1000))), ("2800101002", mover(caja(1000, 0, 2000, 1000))),
            ("2800101003", mover(caja(0, 1000, 1000, 2000))), ("2800101004", mover(caja(1000, 1000, 2000, 2000))),
            ("2800101005", mover(caja(0, 2000, 2000, 2500))), ("2800201001", mover(caja(2000, 0, 3000, 2500))),
        ])
        rep = geometrias.procesar(2019, self.d)
        self.assertIn("28", rep["provincias_trasladadas"])
        self.assertGreater(rep["provincias_trasladadas"]["28"]["jaccard_despues"], 0.999)
        _, res = equivalencias.calcular(2019, 2026, self.d, workers=1)
        self.assertEqual(res["pct_clases"]["identica"], 100.0)
        os.remove(os.path.join(self.d, "geom", "2019.parquet"))

    def test_identica_consigo_misma(self):
        _, res = equivalencias.calcular(2026, 2026, self.d, workers=1)
        self.assertEqual(res["pct_clases"]["identica"], 100.0)
        self.assertEqual(res["dudosas"], 0)

    def test_censo_conservado(self):
        censo = {"2800101001": 100, "2800101002": 90, "2800101003": 400, "2800101005": 50, "2800101006": 70, "2800201009": 30}
        out = {}
        for o, d, w, _ in self.filas:
            out[d[:5]] = out.get(d[:5], 0) + censo[o] * w
        self.assertAlmostEqual(out["28001"], 710, places=3)
        self.assertAlmostEqual(out["28002"], 30, places=3)


@unittest.skipUnless(DEPS, "faltan las dependencias de tools/espacial")
class CodigoTests(unittest.TestCase):
    def test_variantes_de_campos(self):
        self.assertEqual(geometrias.codigo({"CUSEC": "2807901001"}, ["CUSEC"]), "2807901001")
        self.assertEqual(geometrias.codigo({"CPRO": "8", "CMUN": "19", "CDIS": "1", "CSEC": "2"},
                                           ["CPRO", "CMUN", "CDIS", "CSEC"]), "0801901002")
        self.assertEqual(geometrias.codigo({"PROVMUN": "31201", "DISTRITO": "1", "SECCION": "3"},
                                           ["PROVMUN", "DISTRITO", "SECCION"]), "3120101003")

    def test_catalogo(self):
        with open(os.path.join(HERE, "fuentes.json"), encoding="utf-8") as f:
            cat = json.load(f)
        fuentes = cat["fuentes"] if isinstance(cat, dict) else cat
        anios = sorted(x["anio"] for x in fuentes if x["id"].startswith("seccionado_"))
        self.assertEqual(anios, [2001] + list(range(2003, 2027)))
        for x in fuentes:
            self.assertTrue(x.get("licencia") and x.get("organismo"), x["id"])


if __name__ == "__main__":
    unittest.main()
