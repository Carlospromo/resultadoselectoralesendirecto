"""Ficheros de resultados por mesa de Infoelectoral (Ministerio del Interior).

Formato de registro fijo descrito en FICHEROS.doc, que acompaña a cada descarga
(p. ej. 02202307_MESA.zip para el Congreso de julio de 2023):

- 03xxaamm.DAT  candidaturas: código (pos. 9-14), siglas (15-64), denominación (65-214).
- 09xxaamm.DAT  datos comunes de mesas: comunidad (10-11), provincia (12-13),
  municipio (14-16, 999 = CERA), distrito (17-18), sección (19-22, tres dígitos
  y un espacio o letra), mesa (23), censo INE (24-30), censo de escrutinio (31-37),
  votantes primer y segundo avance (52-58, 59-65), blancos (66-72), nulos (73-79),
  votos a candidaturas (80-86).
- 10xxaamm.DAT  votos de cada candidatura en cada mesa: misma clave (10-23),
  código de candidatura (24-29) y votos (30-36).

Los ficheros vienen en ISO-8859-1. Las posiciones del documento empiezan en 1.
"""

import io
import zipfile


def _n(s):
    s = s.strip()
    return int(s) if s.isdigit() else 0


def _key(line):
    """(provincia, municipio, distrito, sección, mesa) de un registro 09/10."""
    return (line[11:13], line[13:16], line[16:18], line[18:22].strip(), line[22:23])


def parse_candidaturas(text):
    out = {}
    for line in text.splitlines():
        if len(line) < 64:
            continue
        out[line[8:14]] = {"siglas": line[14:64].strip(), "name": line[64:214].strip()}
    return out


def parse_mesas(text):
    """Datos comunes de mesa. Omite los registros del CERA (municipio 999)."""
    out = {}
    for line in text.splitlines():
        if len(line) < 86:
            continue
        k = _key(line)
        if k[1] == "999":
            continue
        blank, null, cand = _n(line[65:72]), _n(line[72:79]), _n(line[79:86])
        out[k] = {
            "census": _n(line[30:37]) or _n(line[23:30]),
            "voters": blank + null + cand,
            "blank": blank, "null": null,
            "avances": [_n(line[51:58]), _n(line[58:65])],
        }
    return out


def parse_votos(text):
    """{clave de mesa: {código de candidatura: votos}}, sin el CERA."""
    out = {}
    for line in text.splitlines():
        if len(line) < 36:
            continue
        k = _key(line)
        if k[1] == "999":
            continue
        v = _n(line[29:36])
        if v:
            out.setdefault(k, {})[line[23:29]] = v
    return out


def read_zip(path_or_bytes):
    """Lee un ZIP de mesas de Infoelectoral y devuelve (candidaturas, mesas, votos)."""
    src = io.BytesIO(path_or_bytes) if isinstance(path_or_bytes, (bytes, bytearray)) else path_or_bytes
    with zipfile.ZipFile(src) as z:
        names = {n[:2]: n for n in z.namelist() if n.upper().endswith(".DAT")}
        read = lambda t: z.read(names[t]).decode("latin-1")
        return parse_candidaturas(read("03")), parse_mesas(read("09")), parse_votos(read("10"))
