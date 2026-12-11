"""Importación por mesa de europeas (07) y municipales (04) con ZIP sintéticos en el formato de Infoelectoral.

Los ZIP se construyen aquí con las mismas posiciones fijas que leen tools/mesas/validar_infoelectoral.py e
importar_historico.py, de modo que las pruebas no dependen de ficheros oficiales. Cuando llegue el primer
ZIP real de cada tipo hay que confirmar con él las posiciones de los escaños (07 [149:155], 08 [28:33] y
06 [30:33]).
"""

import collections
import io
import json
import os
import sys
import tempfile
import zipfile

from django.test import SimpleTestCase

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools", "mesas"))
import importar_historico as I  # noqa: E402
import validar_infoelectoral as V  # noqa: E402

LARGO = {"01": 20, "02": 40, "03": 232, "05": 233, "06": 33, "07": 172, "08": 33, "09": 101, "10": 36}
CANDS = {"000001": "PP", "000002": "PSOE", "000003": "VOX", "000004": "LOCAL"}


def _linea(tipo, proc, campos):
    x = [" "] * LARGO[tipo]
    pre = proc[:2] + "20" + proc[2:4] + proc[4:6] + "1"
    for i, ch in enumerate(pre):
        x[i] = ch
    for (a, b), v in campos.items():
        s = str(v).zfill(b - a) if isinstance(v, int) else str(v).ljust(b - a)
        assert len(s) == b - a, (a, b, v)
        x[a:b] = list(s)
    return "".join(x)


def construir_zip(proc, mesas, escanos_nac=0, concejales=None):
    """mesas: [(mun, mesa, censo, blancos, nulos, {cod: votos})] en la provincia 28 (CA 12)."""
    ca, prov = "12", "28"
    F = collections.defaultdict(list)
    F["01"].append(_linea("01", proc, {(10, 19): "110111111"}))
    F["02"].append(_linea("02", proc, {(12, 14): "26", (14, 16): proc[4:6], (16, 20): "20" + proc[2:4],
                                       (20, 40): "09002000140001800018"}))
    for c, s in CANDS.items():
        F["03"].append(_linea("03", proc, {(8, 14): c, (14, 64): s, (64, 214): s, (226, 232): c}))
    mun = collections.defaultdict(lambda: collections.Counter())
    munv = collections.defaultdict(collections.Counter)
    for m, mesa, censo, b, nu, votos in mesas:
        cand = sum(votos.values())
        av = (b + nu + cand) // 2
        F["09"].append(_linea("09", proc, {(9, 11): ca, (11, 13): prov, (13, 16): m, (16, 18): "01", (18, 22): "001 ",
                                           (22, 23): mesa, (23, 30): censo, (30, 37): censo, (37, 44): 0, (44, 51): 0,
                                           (51, 58): av // 2, (58, 65): av, (65, 72): b, (72, 79): nu, (79, 86): cand,
                                           (100, 101): "S"}))
        for c, v in votos.items():
            F["10"].append(_linea("10", proc, {(9, 11): ca, (11, 13): prov, (13, 16): m, (16, 18): "01", (18, 22): "001 ",
                                               (22, 23): mesa, (23, 29): c, (29, 36): v}))
            munv[m][c] += v
        a = mun[m]
        a.update({"mesas": 1, "censo": censo, "b": b, "nu": nu, "cand": cand, "av1": av // 2, "av2": av})
    tot = collections.Counter()
    totv = collections.Counter()
    for m, a in mun.items():
        F["05"].append(_linea("05", proc, {(9, 11): ca, (11, 13): prov, (13, 16): m, (16, 18): "99", (18, 118): "Municipio " + m,
                                           (136, 141): a["mesas"], (141, 149): a["censo"], (149, 157): a["censo"],
                                           (173, 181): a["av1"], (181, 189): a["av2"], (189, 197): a["b"],
                                           (197, 205): a["nu"], (205, 213): a["cand"], (232, 233): "S"}))
        for c, v in munv[m].items():
            e = (concejales or {}).get(m, {}).get(c, 0)
            F["06"].append(_linea("06", proc, {(9, 11): prov, (11, 14): m, (14, 16): "99", (16, 22): c, (22, 30): v, (30, 33): e}))
            totv[c] += v
        tot.update(a)
    esc_prov = collections.Counter()
    for m in (concejales or {}):
        esc_prov.update(concejales[m])
    for c_a, c_p, esc, vot_esc in ((ca, prov, sum(esc_prov.values()), esc_prov), ("99", "99", escanos_nac, None)):
        F["07"].append(_linea("07", proc, {(9, 11): c_a, (11, 13): c_p, (13, 14): "9", (14, 64): "Total",
                                           (72, 77): tot["mesas"], (77, 85): tot["censo"], (85, 93): tot["censo"],
                                           (109, 117): tot["av1"], (117, 125): tot["av2"], (125, 133): tot["b"],
                                           (133, 141): tot["nu"], (141, 149): tot["cand"], (149, 155): esc, (171, 172): "S"}))
        for c, v in totv.items():
            e = (vot_esc or {}).get(c, 0) if vot_esc is not None else 0
            F["08"].append(_linea("08", proc, {(9, 11): c_a, (11, 13): c_p, (13, 14): "9", (14, 20): c, (20, 28): v, (28, 33): e}))
    return F


def escribir(F, proc, d, escanos_nac08=None):
    if escanos_nac08:
        F["08"] = [x[:28] + str(escanos_nac08.get(x[14:20], 0)).zfill(5) if x[9:13] == "9999" else x for x in F["08"]]
    path = os.path.join(d, f"{proc}_MESA.zip")
    with zipfile.ZipFile(path, "w") as z:
        for t, lineas in F.items():
            z.writestr(f"{t}{proc}.DAT", "\r\n".join(lineas) + "\r\n")
    return path


MESAS = [("079", "A", 1000, 10, 5, {"000001": 300, "000002": 250, "000003": 100, "000004": 35}),
         ("079", "B", 900, 8, 4, {"000001": 280, "000002": 260, "000003": 90, "000004": 20}),
         ("006", "U", 600, 3, 2, {"000001": 200, "000002": 150, "000003": 40, "000004": 60})]


class TiposMesaTests(SimpleTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.salida, I.SALIDA = I.SALIDA, self.tmp.name

    def tearDown(self):
        I.SALIDA = self.salida
        self.tmp.cleanup()

    def graves(self, R):
        return [c["nombre"] + " · " + c["detalle"] for c in R.checks if not c["ok"] and c["grave"]]

    def test_europeas(self):
        proc = "071905"
        F = construir_zip(proc, MESAS, escanos_nac=5)
        tot = collections.Counter()
        for *_, v in MESAS:
            tot.update(v)
        esc = V.dhondt(dict(tot), 5)
        path = escribir(F, proc, self.tmp.name, escanos_nac08=esc)
        R = V.revisar(path)
        self.assertEqual(R.datos["proceso"]["eleccion"], "europeas")
        self.assertEqual(self.graves(R), [])
        self.assertEqual(sum(R.datos["nacional"]["escanos"].values()), 5)
        # un escaño mal asignado en el 08 se detecta
        F2 = construir_zip(proc, MESAS, escanos_nac=5)
        mal = dict(esc)
        mal["000001"] -= 1
        mal["000004"] = mal.get("000004", 0) + 1
        R2 = V.revisar(escribir(F2, proc, tempfile.mkdtemp(dir=self.tmp.name), escanos_nac08=mal))
        self.assertTrue(any("D'Hondt nacional" in g for g in self.graves(R2)))
        clave, R, nsec = I.importar(path)
        self.assertEqual((clave, nsec), ("europeas_201905", 2))
        with open(os.path.join(self.tmp.name, "europeas_201905.json"), encoding="utf-8") as f:
            d = json.load(f)
        ci = {c: i for i, c in enumerate(d["columnas"])}
        self.assertEqual(d["eleccion"], "europeas")
        self.assertEqual(sum(r[ci["v"]] for r in d["filas"]), sum(b + nu + sum(v.values()) for *_, b, nu, v in MESAS))
        self.assertEqual(sum(r[ci["PP"]] for r in d["filas"]), tot["000001"])

    def test_municipales(self):
        proc = "042305"
        conc = {}
        for m in ("079", "006"):
            votos = collections.Counter()
            b = 0
            for mm, _, _, bb, _, v in MESAS:
                if mm == m:
                    votos.update(v)
                    b += bb
            validos = b + sum(votos.values())
            n = 9 if m == "079" else 7
            conc[m] = V.dhondt({c: v for c, v in votos.items() if v >= 0.05 * validos}, n)
        path = escribir(construir_zip(proc, MESAS, concejales=conc), proc, self.tmp.name)
        R = V.revisar(path)
        self.assertEqual(R.datos["proceso"]["eleccion"], "municipales")
        self.assertEqual(self.graves(R), [])
        fallos = [c["nombre"] for c in R.checks if not c["ok"] and c["nombre"].startswith("Concejales")]
        self.assertEqual(fallos, [])
        self.assertEqual(R.datos["concejales"], {"total": 16, "municipios_dhondt": 2, "municipios_sin_concejales": 0})
        clave, R, nsec = I.importar(path)
        self.assertEqual(clave, "municipales_202305")
        with open(os.path.join(self.tmp.name, "municipales_202305.json"), encoding="utf-8") as f:
            d = json.load(f)
        self.assertEqual(d["concejales"]["28079"], conc["079"])
        self.assertEqual(sum(d["nacional"]["escanos"].values()), 16)

    def test_tipo_no_admitido(self):
        proc = "031905"   # Senado: no admitido
        LARGO_OK = construir_zip("071905", MESAS)
        F = {t: [x[:0] + "03" + x[2:] for x in v] for t, v in LARGO_OK.items()}
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for t, lineas in F.items():
                z.writestr(f"{t}{proc}.DAT", "\r\n".join(lineas))
        path = os.path.join(self.tmp.name, "senado.zip")
        with open(path, "wb") as f:
            f.write(buf.getvalue())
        R = V.revisar(path)
        self.assertTrue(any("Tipo de elección admitido" in g for g in self.graves(R)))
        with self.assertRaises(SystemExit):
            I.importar(path)
