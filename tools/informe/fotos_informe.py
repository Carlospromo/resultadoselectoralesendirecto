"""Fotos de apertura del informe postelectoral (uso interno).

Descarga del álbum público del Partido Popular en Flickr (flickr.com/photos/populares) las fotos de
apertura de cada capítulo (y la de portada del informe de Melilla) y escribe meta.json con el acto y la fecha de cada una (se citan al pie).
La foto de portada (portada.jpg, ya recortada a proporción A4 vertical), el símbolo del PP en blanco
(logo_pp_blanco.png) y la tipografía del logotipo (montserrat-700.woff2) se añaden a mano a la carpeta.

    python tools/informe/fotos_informe.py carpeta_fotos
"""

import json
import os
import sys
import time

import httpx
from PIL import Image

UA = {"User-Agent": "resultadoselectoralesendirecto/1.0"}
FOTOS = {
    "resumen": {
        "server": "65535",
        "id": "55682453438",
        "secret": "1f24a9c43b",
        "title": "Noche electoral en Génova",
        "date": "2026-11-29"
    },
    "c1": {
        "server": "65535",
        "id": "55528693057",
        "secret": "b667283c39",
        "title": "Feijóo visita Vivienda Pública El Cañaveral",
        "date": "2026-09-15"
    },
    "c2": {
        "server": "65535",
        "id": "55638472424",
        "secret": "3d168d3f3d",
        "title": "Feijóo clausura un acto en Valladolid",
        "date": "2026-11-07"
    },
    "c3": {
        "server": "65535",
        "id": "55539465983",
        "secret": "77cb11f29b",
        "title": "Alberto Núñez Feijóo clausura un acto en Badalona.",
        "date": "2026-09-20"
    },
    "c4": {
        "server": "65535",
        "id": "55677301873",
        "secret": "251788b89b",
        "title": "Feijóo cierra la campaña en Sevilla",
        "date": "2026-11-27"
    },
    "c5": {
        "server": "65535",
        "id": "55658560458",
        "secret": "9e5807e9e3",
        "title": "Acto en Bilbao",
        "date": "2026-11-17"
    },
    "c6": {
        "server": "65535",
        "id": "55309640146",
        "secret": "feb4939908",
        "title": "Feijóo, en su visita a Badalona",
        "date": "2026-06-02"
    },
    "c7": {
        "server": "65535",
        "id": "55253330258",
        "secret": "1a828edaa5",
        "title": "Feijóo, en un mitin en Guadix (Granada)",
        "date": "2026-05-06"
    },
    "c8": {
        "server": "65535",
        "id": "55658953743",
        "secret": "3d88b7518e",
        "title": "Acto en Logroño",
        "date": "2026-11-17"
    },
    "c9": {
        "server": "65535",
        "id": "55580520308",
        "secret": "48e8f010d6",
        "title": "Feijóo en un acto en Madrid",
        "date": "2026-10-10"
    },
    "c10": {
        "server": "65535",
        "id": "55587147729",
        "secret": "20aa63baf9",
        "title": "Alberto Núñez Feijóo en las fiestas del Pilar",
        "date": "2026-10-13"
    },
    "c11": {
        "server": "65535",
        "id": "55638438184",
        "secret": "1ef4af44c2",
        "title": "El Partido Popular presenta su lema de campaña",
        "date": "2026-11-06"
    },
    "c12": {
        "server": "65535",
        "id": "55663147593",
        "secret": "a6837b45d3",
        "title": "Feijóo, en el Debate Cara a Cara.",
        "date": "2026-11-19"
    },
    "c13": {
        "server": "65535",
        "id": "55656983117",
        "secret": "fffd48a91b",
        "title": "Feijóo y Jon Echeverría en Eibar",
        "date": "2026-11-17"
    },
    "c14": {
        "server": "65535",
        "id": "55685903248",
        "secret": "bd2580b808",
        "title": "Feijóo en un acto en IFEMA",
        "date": "2026-10-10"
    },
    "c15": {
        "server": "65535",
        "id": "55535493248",
        "secret": "effabdecb9",
        "title": "Alberto Núñez Feijóo en la Junta Directiva del PP de Melilla.",
        "date": "2026-09-18"
    },
    "c16": {
        "server": "65535",
        "id": "55312752602",
        "secret": "f54bc2703c",
        "title": "Feijóo en Toledo",
        "date": "2026-06-03"
    },
    "melilla": {
        "server": "65535",
        "id": "54568725469",
        "secret": "efacf944c0",
        "size": "h",
        "title": "Feijóo en Melilla",
        "date": "2025-06-05"
    }
}


def main(dst):
    os.makedirs(dst, exist_ok=True)
    meta = {}
    with httpx.Client(timeout=60, headers=UA, follow_redirects=True) as client:
        for key, f in FOTOS.items():
            path = os.path.join(dst, key + ".jpg")
            if not os.path.exists(path):
                r = client.get(f"https://live.staticflickr.com/{f['server']}/{f['id']}_{f['secret']}_{f.get('size', 'b')}.jpg")
                r.raise_for_status()
                open(path, "wb").write(r.content)
                Image.open(path).convert("RGB").save(path, quality=72, optimize=True)
                time.sleep(0.5)
            meta[key] = {"title": f["title"], "date": f["date"], "url": f"https://www.flickr.com/photos/populares/{f['id']}/"}
    json.dump(meta, open(os.path.join(dst, "meta.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(len(meta), "fotos en", dst)


if __name__ == "__main__":
    main(sys.argv[1])
