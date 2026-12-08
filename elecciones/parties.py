"""Catálogo de formaciones: colores y equivalencias entre convocatorias.

Los códigos de candidatura NO son estables entre elecciones (PSOE es 0001 en
2026 y 0002 en 2023), así que la comparación 2026↔2023 se hace por «familia»:
cada candidatura se lleva a su agrupación (fichero getCandidaturas) y las
siglas de la agrupación se normalizan y se buscan en FAMILIES.

Para enlazar dos marcas distintas entre convocatorias basta con añadir el
alias a la misma familia.
"""

import re
import unicodedata

# (clave, color, [alias de siglas])
FAMILIES = [
    ("PSOE", "#E30613", ["PSOE"]),
    ("PP", "#1D84CE", ["PP"]),
    ("VOX", "#63BE21", ["VOX"]),
    # Frente Amplio (2026) se compara con Sumar (2023): misma familia.
    ("SUMAR", "#E51C55", ["SUMAR", "FA", "FRENTE AMPLIO"]),
    ("PODEMOS", "#6B2F6B", ["PODEMOS"]),
    ("ERC", "#FFB232", ["ERC"]),
    ("JUNTS", "#00C3B2", ["JXCAT", "JXCAT - JUNTS", "JUNTS"]),
    ("EH BILDU", "#B5CF18", ["EH BILDU"]),
    ("EAJ-PNV", "#008F4C", ["EAJ-PNV", "PNV"]),
    ("BNG", "#76B3DD", ["BNG"]),
    ("CC", "#FFD700", ["CCA", "CCA-1ºCAN", "1ºCAN-CCA", "CC"]),
    ("UPN", "#2A52BE", ["UPN", "UPN-PP"]),
    ("NC", "#7AB800", ["NC-BC", "NC-BC, PODEMOS, IU, SUMAR"]),
    ("COMPROMÍS", "#E65F00", ["COMPROMIS-EUPV-PODEM-ERPV", "COMPROMIS"]),
    ("TERUEL EXISTE", "#037252", ["EXISTE", "TERUEL EXISTE"]),
    ("SORIA ¡YA!", "#8B45A6", ["SY", "SORIA YA", "SORIA ¡YA!"]),
    ("GBAI", "#F75E42", ["GBAI"]),
    ("CUP", "#FFED00", ["CUP-PR", "CUP"]),
    ("PDeCAT", "#0D4D8B", ["PDECAT-E-CIU"]),
    ("ADELANTE ANDALUCÍA", "#00A38B", ["ADELANTE ANDALUCIA"]),
    ("SALF", "#7A5C3E", ["SALF"]),
    ("PACMA", "#A8B400", ["PACMA"]),
    ("UPL", "#B5266B", ["UPL"]),
    ("XAV", "#FF8C00", ["XAV"]),
    ("FO", "#9B1B1B", ["FO", "FRENTE OBRERO"]),
    ("PCTE", "#B71C1C", ["PCTE"]),
    ("ESCAÑOS EN BLANCO", "#9E9E9E", ["ESCANOS EN BLANCO", "ESCONS EN BLANC"]),
    ("FE de las JONS", "#5D4037", ["FE DE LAS JONS"]),
    ("PUM+J", "#F4A300", ["PUM+J", "MUNDO+JUSTO"]),
    ("PH", "#FF7043", ["PH"]),
    ("PREPAL", "#8E6BBF", ["PREPAL"]),
    ("FIA", "#5C6BC0", ["FIA"]),
    ("3e", "#26A69A", ["3E"]),
    ("PUEDE", "#AB47BC", ["PUEDE"]),
    ("PARTIDO AUTÓNOMOS", "#78909C", ["PARTIDO AUTONOMOS"]),
]

# Colores para formaciones que no están en el catálogo (estables por siglas)
_FALLBACK_PALETTE = [
    "#8D6E63", "#5E97F6", "#9CCC65", "#BA68C8", "#4DB6AC", "#FFB74D",
    "#F06292", "#7986CB", "#A1887F", "#4DD0E1", "#DCE775", "#90A4AE",
]


def normalize(siglas):
    """Siglas en mayúsculas, sin tildes, sin puntos y con espacios compactados."""
    s = unicodedata.normalize("NFD", str(siglas or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.upper().replace(".", "")
    s = re.sub(r"\s+", " ", s).strip()
    return s


_ALIAS = {}
_COLOR = {}
for _key, _color, _aliases in FAMILIES:
    _COLOR[_key] = _color
    for _a in _aliases + [_key]:
        _ALIAS[normalize(_a)] = _key


def family_for(siglas):
    """(clave de familia, color) para unas siglas; nunca falla."""
    norm = normalize(siglas)
    key = _ALIAS.get(norm)
    if key:
        return key, _COLOR[key]
    if not norm:
        return "?", "#666666"
    idx = sum(ord(c) * (i + 1) for i, c in enumerate(norm)) % len(_FALLBACK_PALETTE)
    return norm, _FALLBACK_PALETTE[idx]


class Catalog:
    """Resuelve códigos de candidatura de UNA convocatoria a familia y color."""

    def __init__(self, candidaturas=None):
        self._by_code = {}
        cands = candidaturas or []
        heads = {}
        for c in cands:  # cabecera de agrupación: la candidatura cuyo código = agrupación
            if c["code"] == c["group"]:
                heads[c["group"]] = c["siglas"]
        for c in cands:
            heads.setdefault(c["group"], c["siglas"])
        for c in cands:
            key, color = family_for(heads[c["group"]])
            self._by_code[c["code"]] = {
                "key": key, "color": color, "siglas": c["siglas"], "name": c.get("name", ""),
            }

    def __len__(self):
        return len(self._by_code)

    def resolve(self, code, siglas=""):
        """Devuelve {"key", "color", "siglas"} para un código (o por siglas si no está)."""
        info = self._by_code.get(str(code or "").strip())
        if info:
            return info
        key, color = family_for(siglas)
        return {"key": key, "color": color, "siglas": siglas or str(code or ""), "name": ""}


# ── Grupos comparables entre convocatorias (análisis por sección) ──
GROUPS = [
    ("PP", "PP", "#1F6FB2"), ("PSOE", "PSOE", "#E3001B"), ("VOX", "VOX", "#5AB52B"),
    ("SUMAR", "Sumar / FA", "#C2185B"), ("ERC", "ERC", "#F5A623"), ("JUNTS", "Junts", "#00B3A4"),
    ("BILDU", "EH Bildu", "#00A19A"), ("PNV", "PNV", "#2E8B57"), ("BNG", "BNG", "#7EC8E3"),
    ("CC", "CC", "#F2C200"), ("ADELANTE", "Adelante Andalucía", "#3BA55C"), ("SALF", "SALF", "#6D4C41"),
    ("PODEMOS", "Podemos", "#7B3FA0"), ("OTROS", "Otros", "#9AA5B1"),
]
GROUP_LABEL = {k: l for k, l, _ in GROUPS}
GROUP_COLOR = {k: c for k, _, c in GROUPS}


def group_of(siglas):
    """Grupo comparable de una candidatura (2023 y 2026) a partir de sus siglas.

    PP incluye UPN y UPN-PP; PSOE, sus federaciones (PSC, PSdeG, PSE-EE...);
    «Sumar / FA», Sumar y sus confluencias de 2023 y Frente Amplio y las suyas en 2026.
    """
    s = normalize(siglas)
    if s in ("PP", "UPN", "U.P.N.", "UPN-PP") or s.startswith("PP-") or s.endswith("-PP"):
        return "PP"
    if "PSOE" in s or s in ("PSC", "PSC-PSOE"):
        return "PSOE"
    if s == "VOX":
        return "VOX"
    if s.startswith("PODEMOS"):
        return "PODEMOS"
    if ("SUMAR" in s or "FRENTE AMPLIO" in s or "FRONT AMPLI" in s or "FRONTE AMPLA" in s or s == "FA"
            or s.startswith("COMPROMIS") or s.startswith("COMUNS") or s.startswith("ARAMES") or "IU-MS" in s):
        return "SUMAR"
    if s.startswith("ERC"):
        return "ERC"
    if s.startswith("JXCAT") or "JUNTS" in s:
        return "JUNTS"
    if "BILDU" in s:
        return "BILDU"
    if "PNV" in s:
        return "PNV"
    if s.replace(".", "") == "BNG":
        return "BNG"
    if s.startswith("CCA") or "-CCA" in s:
        return "CC"
    if s.startswith("ADELANTE"):
        return "ADELANTE"
    if s == "SALF":
        return "SALF"
    return "OTROS"


# Grupos para la serie histórica del Congreso (2016-2026): cada candidatura se clasifica por su
# cabecera de acumulación nacional (fichero 03 de Infoelectoral), que agrupa federaciones y
# confluencias. No sustituye a GROUPS, que sigue sirviendo para comparar 2023 con 2026.
HIST_GROUPS = [
    ("PP", "PP"), ("PSOE", "PSOE"), ("VOX", "VOX"), ("CS", "Ciudadanos"),
    ("UP", "Podemos, IU y confluencias / Sumar / Frente Amplio"), ("MASPAIS", "Más País / Compromís"),
    ("ERC", "ERC"), ("JUNTS", "CDC / Junts"), ("CUP", "CUP"), ("BILDU", "EH Bildu"), ("PNV", "PNV"),
    ("BNG", "BNG"), ("CC", "CC"), ("NAVARRA_SUMA", "Navarra Suma"), ("ADELANTE", "Adelante Andalucía"),
    ("SALF", "SALF"), ("OTROS", "Otros"),
]


def hist_group_of(siglas, cabecera=None):
    """Grupo histórico de una candidatura; ``cabecera`` son las siglas de su cabecera nacional."""
    for s in (normalize(cabecera), normalize(siglas)):
        if not s:
            continue
        if s in ("PP", "UPN", "UPN-PP") or s.startswith("PP-") or s.endswith("-PP"):
            return "PP"
        if "PSOE" in s or s in ("PSC", "PSC-PSOE"):
            return "PSOE"
        if s == "VOX":
            return "VOX"
        if s in ("CS", "C'S", "CIUDADANOS"):
            return "CS"
        if s == "NA+":
            return "NAVARRA_SUMA"
        if s.startswith("MAS PAIS") or s.startswith("MES COMPROM") or s.startswith("COMPROMIS 2"):
            return "MASPAIS"
        if s.startswith("ADELANTE"):
            return "ADELANTE"
        if s == "SALF":
            return "SALF"
        if (s.startswith("PODEMOS") or s.startswith("ECP") or s.startswith("EN COMU") or "SUMAR" in s
                or "FRENTE AMPLIO" in s or "FRONT AMPLI" in s or "FRONTE AMPLA" in s or s == "FA"
                or s.startswith("COMPROMIS-") or s.startswith("ARAMES") or "IU-MS" in s
                or s.startswith("COMUNS") or s in ("IU", "IU-UPEC", "EUPV")):
            return "UP"
        if s.startswith("ERC"):
            return "ERC"
        if s in ("CDC", "DL") or s.startswith("JXCAT") or "JUNTS" in s:
            return "JUNTS"
        if s.startswith("CUP"):
            return "CUP"
        if "BILDU" in s:
            return "BILDU"
        if "PNV" in s:
            return "PNV"
        if s == "BNG":
            return "BNG"
        if s.startswith("CCA") or "-CCA" in s:
            return "CC"
    return "OTROS"
