"""Pruebas del modelo espacial con cartografía sintética (no descargan nada).

    python -m unittest tools/espacial/test_espacial.py

Necesitan las dependencias de tools/espacial/requirements.txt; sin ellas se saltan.
"""

import io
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


GML = """<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:bu-core2d="http://inspire.jrc.ec.europa.eu/schemas/bu-core2d/2.0"
 xmlns:bu-ext2d="http://inspire.jrc.ec.europa.eu/schemas/bu-ext2d/2.0" xmlns:bu-base="http://inspire.jrc.ec.europa.eu/schemas/bu-base/3.0"
 xmlns:base="urn:x-inspire:specification:gmlas:BaseTypes:3.2">
<gml:featureMember><bu-ext2d:Building gml:id="ES.SDGC.BU.0001001AB0000A">
 <bu-core2d:conditionOfConstruction>functional</bu-core2d:conditionOfConstruction>
 <bu-core2d:dateOfConstruction><bu-core2d:DateOfEvent><bu-core2d:beginning>1975-01-01T00:00:00</bu-core2d:beginning>
  <bu-core2d:end>1975-01-01T00:00:00</bu-core2d:end></bu-core2d:DateOfEvent></bu-core2d:dateOfConstruction>
 <bu-ext2d:geometry><bu-core2d:BuildingGeometry><bu-core2d:geometry><gml:Surface srsName="http://www.opengis.net/def/crs/EPSG/0/25830">
  <gml:patches><gml:PolygonPatch><gml:exterior><gml:LinearRing><gml:posList srsDimension="2" count="5">
  500000 4600000 500020 4600000 500020 4600010 500000 4600010 500000 4600000</gml:posList></gml:LinearRing></gml:exterior>
  <gml:interior><gml:LinearRing><gml:posList srsDimension="2">500001 4600001 500003 4600001 500003 4600003 500001 4600003 500001 4600001</gml:posList></gml:LinearRing></gml:interior>
  </gml:PolygonPatch></gml:patches></gml:Surface></bu-core2d:geometry></bu-core2d:BuildingGeometry></bu-ext2d:geometry>
 <bu-ext2d:currentUse>1_residential</bu-ext2d:currentUse>
 <bu-ext2d:numberOfBuildingUnits>14</bu-ext2d:numberOfBuildingUnits>
 <bu-ext2d:numberOfDwellings>12</bu-ext2d:numberOfDwellings>
 <bu-ext2d:officialArea><bu-ext2d:OfficialArea><bu-ext2d:officialAreaReference>grossFloorArea</bu-ext2d:officialAreaReference>
  <bu-ext2d:value uom="m2">1400</bu-ext2d:value></bu-ext2d:OfficialArea></bu-ext2d:officialArea>
</bu-ext2d:Building></gml:featureMember>
<gml:featureMember><bu-ext2d:Building gml:id="ES.SDGC.BU.0002002AB0000B">
 <bu-core2d:conditionOfConstruction>ruin</bu-core2d:conditionOfConstruction>
 <bu-ext2d:geometry><gml:Surface srsName="urn:ogc:def:crs:EPSG::25830"><gml:patches><gml:PolygonPatch><gml:exterior><gml:LinearRing>
  <gml:posList>0 0 4 0 4 4 0 4 0 0</gml:posList></gml:LinearRing></gml:exterior></gml:PolygonPatch></gml:patches></gml:Surface></bu-ext2d:geometry>
 <bu-ext2d:currentUse>3_industrial</bu-ext2d:currentUse>
 <bu-ext2d:numberOfDwellings>0</bu-ext2d:numberOfDwellings>
</bu-ext2d:Building></gml:featureMember>
</gml:FeatureCollection>"""


class CatastroTests(unittest.TestCase):
    """El lector de edificios del Catastro (catastro_edificios.py, solo biblioteca estándar)."""

    def setUp(self):
        import catastro_edificios
        self.C = catastro_edificios
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d)

    def test_gml(self):
        zpath = os.path.join(self.d, "A.ES.SDGC.BU.42001.zip")
        with zipfile.ZipFile(zpath, "w") as z:
            z.writestr("A.ES.SDGC.BU.42001.building.gml", GML)
            z.writestr("A.ES.SDGC.BU.42001.buildingpart.gml", "<x/>")
        filas = list(self.C.procesar_zip(zpath))
        self.assertEqual(len(filas), 2)
        a, b = filas
        self.assertEqual((a["ref"], a["epsg"], a["viviendas"], a["inmuebles"], a["uso"], a["estado"]),
                         ("0001001AB0000A", 25830, "12", "14", "1_residential", "functional"))
        self.assertEqual((a["x"], a["y"], a["huella_m2"]), (500010.0, 4600005.0, 196.0))   # 200 m² menos el patio de 4
        self.assertEqual((a["anio_construccion"], a["sup_construida_m2"]), ("1975", "1400"))
        self.assertEqual((b["epsg"], b["x"], b["huella_m2"], b["anio_construccion"]), (25830, 2.0, 16.0, ""))

    def test_indices_y_ejecucion(self):
        raiz = b"""<feed xmlns="http://www.w3.org/2005/Atom"><link rel="self" href="https://x/ES.SDGC.BU.atom.xml"/>
<entry><link href="http://x/INSPIRE/buildings/42/ES.SDGC.bu.atom_42.xml"/></entry></feed>"""
        prov = b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry><link rel="enclosure"
 href="http://x/INSPIRE/buildings/42/42001-ABEJAR/A.ES.SDGC.BU.42001.zip"/></entry></feed>"""
        self.assertEqual(self.C.provincias(raiz), {"42": "http://x/INSPIRE/buildings/42/ES.SDGC.bu.atom_42.xml"})
        self.assertEqual(list(self.C.municipios(prov)), ["42001"])
        self.assertEqual(self.C.codificar("https://x/INSPIRE/Buildings/02/02007-ALCALA DEL JUCAR/A.ES.SDGC.BU.02007.zip"),
                         "https://x/INSPIRE/Buildings/02/02007-ALCALA%20DEL%20JUCAR/A.ES.SDGC.BU.02007.zip")
        self.assertEqual(self.C.codificar("https://x/26/26001-AÑA%20B/a.zip"), "https://x/26/26001-A%C3%91A%20B/a.zip")
        zbytes = io.BytesIO()
        with zipfile.ZipFile(zbytes, "w") as z:
            z.writestr("A.ES.SDGC.BU.42001.building.gml", GML)

        def pedir(url, destino=None, **kw):
            if url.endswith(".zip"):
                with open(destino, "wb") as f:
                    f.write(zbytes.getvalue())
                return None
            return prov if "atom_42" in url else raiz

        out = os.path.join(self.d, "salida")
        from unittest import mock
        with mock.patch.object(self.C, "pedir", side_effect=pedir), mock.patch("sys.stdout", io.StringIO()):
            self.assertEqual(self.C.main(["--salida", out, "--provincias", "42"]), 0)
            self.assertEqual(self.C.main(["--salida", out, "--provincias", "42"]), 0)   # reanuda: nada que hacer
        import csv
        import gzip
        with gzip.open(os.path.join(out, "catastro_edificios_42.csv.gz"), "rt", encoding="utf-8") as f:
            filas = list(csv.DictReader(f))
        self.assertEqual([r["municipio_dgc"] for r in filas], ["42001", "42001"])
        self.assertEqual(filas[0]["viviendas"], "12")
        with open(os.path.join(out, "registro.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["municipios"]["42001"]["edificios"], 2)


GML40 = """<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"
 xmlns:bu-core2d="http://inspire.ec.europa.eu/schemas/bu-core2d/4.0" xmlns:bu-base="http://inspire.ec.europa.eu/schemas/bu-base/4.0"
 xmlns:base="http://inspire.ec.europa.eu/schemas/base/3.3" xmlns:xlink="http://www.w3.org/1999/xlink">
<wfs:member><bu-core2d:Building gml:id="BuildingS.1">
 <bu-base:conditionOfConstruction xlink:href="http://inspire.ec.europa.eu/codelist/ConditionOfConstructionValue/functional"/>
 <bu-base:dateOfConstruction><bu-base:DateOfEvent><bu-base:anyPoint>1976-12-31T00:00:00</bu-base:anyPoint></bu-base:DateOfEvent></bu-base:dateOfConstruction>
 <bu-base:elevation><bu-base:Elevation><bu-base:elevationValue srsName="http://www.opengis.net/def/crs/EPSG/0/5730" srsDimension="1">423</bu-base:elevationValue></bu-base:Elevation></bu-base:elevation>
 <bu-base:inspireId><base:Identifier><base:localId>48.001.1017</base:localId></base:Identifier></bu-base:inspireId>
 <bu-base:currentUse><bu-base:CurrentUse><bu-base:currentUse xlink:title="residential   "/></bu-base:CurrentUse></bu-base:currentUse>
 <bu-base:currentUse><bu-base:CurrentUse><bu-base:currentUse/></bu-base:CurrentUse></bu-base:currentUse>
 <bu-base:numberOfDwellings>6</bu-base:numberOfDwellings>
 <bu-base:numberOfFloorsAboveGround>3</bu-base:numberOfFloorsAboveGround>
 <bu-core2d:geometry2D><bu-base:BuildingGeometry2D><bu-base:geometry>
  <gml:Polygon srsName="http://www.opengis.net/def/crs/EPSG/0/{epsg}" srsDimension="2"><gml:exterior><gml:LinearRing>
  <gml:posList>{pos}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>
 </bu-base:geometry></bu-base:BuildingGeometry2D></bu-core2d:geometry2D>
</bu-core2d:Building></wfs:member></wfs:FeatureCollection>"""


class CatastroForalTests(unittest.TestCase):
    """Catastros forales (INSPIRE 4.0): listas de códigos como enlaces, latitud-longitud y ejes norte-este."""

    def setUp(self):
        import catastro_foral
        self.F = catastro_foral
        self.d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.d)

    def leer(self, epsg, pos, prov="48", unidad="001"):
        zpath = os.path.join(self.d, f"{epsg}.zip")
        with zipfile.ZipFile(zpath, "w") as z:
            z.writestr("ES.BFA.BU.gml", GML40.replace("{epsg}", str(epsg)).replace("{pos}", pos))
        return list(self.F.filas_zip(zpath, self.F.FUENTES[prov], unidad))

    def test_latitud_longitud(self):
        # cuadrado de 0,0001° de lado a 43° N: unos 8,14 m (este) por 11,06 m (norte)
        (f,) = self.leer(4258, "43.0 -2.0 43.0 -1.9999 43.0001 -1.9999 43.0001 -2.0 43.0 -2.0")
        self.assertEqual((f["ref"], f["epsg"], f["municipio"]), ("48.001.1017", 4258, "001"))
        self.assertAlmostEqual(f["x"], -1.99995, places=6)
        self.assertAlmostEqual(f["y"], 43.00005, places=6)
        self.assertAlmostEqual(f["huella_m2"], 90.0, delta=0.5)
        self.assertEqual((f["uso"], f["estado"], f["viviendas"], f["plantas"], f["anio_construccion"]),
                         ("residential", "functional", "6", "3", "1976"))

    def test_norte_este(self):
        (f,) = self.leer(3042, "4750000 550000 4750000 550010 4750010 550010 4750010 550000 4750000 550000",
                         prov="20", unidad="provincia")
        self.assertEqual((f["epsg"], f["x"], f["y"], f["huella_m2"], f["municipio"]), (25830, 550005.0, 4750005.0, 100.0, ""))



@unittest.skipUnless(DEPS, "faltan las dependencias de tools/espacial")
class EdificiosTests(unittest.TestCase):
    """Motor del día 4: usos normalizados y asignación de edificios a secciones."""

    def test_usos(self):
        import edificios as E
        for u, n in [("1_residential", "residencial"), ("4_1_office", "oficinas"), ("4_2_retail", "comercio"),
                     ("individualResidence", "residencial"), ("commerceAndServices", "comercio"),
                     ("publicServices", "servicios"), ("ancillary", "auxiliar"), ("", "desconocido"), ("x", "otros")]:
            self.assertEqual(E.uso_normal(u), n, u)

    def test_asignar(self):
        import edificios as E
        import shapely
        g = np.array([shapely.box(0, 0, 10, 10), shapely.box(10, 0, 20, 10)], dtype=object)
        a = E.asignar(np.array([5.0, 15.0, 50.0, np.nan]), np.array([5.0, 5.0, 5.0, 1.0]), g)
        self.assertEqual(a.tolist(), [0, 1, -1, -1])

    def test_pesos_elegidos(self):
        import tempfile
        from unittest import mock
        import pyarrow as pa
        import pyarrow.parquet as pq
        import edificios as E
        with tempfile.TemporaryDirectory() as t:
            os.makedirs(os.path.join(t, "pesos_viviendas"))
            pq.write_table(pa.table({"origen": ["a", "a"], "destino": ["b", "c"], "peso_viviendas": [0.9, 0.1]}),
                           os.path.join(t, "pesos_viviendas", "2019.parquet"))
            with mock.patch.object(E, "ESP", t):
                self.assertEqual(E.pesos_elegidos(2019), {})        # sin validación: no se usan
                for metodo, esperado in [("superficie", {}), ("viviendas", {("a", "b"): 0.9, ("a", "c"): 0.1})]:
                    with open(os.path.join(t, "catastro.json"), "w") as f:
                        json.dump({"validacion": {"metodo_elegido": metodo}}, f)
                    got = {k: round(v, 3) for k, v in E.pesos_elegidos(2019).items()}
                    self.assertEqual(got, esperado)
                self.assertEqual(E.pesos_elegidos(2020), {})


if __name__ == "__main__":
    unittest.main()
