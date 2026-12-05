"""Descarga las fuentes del catálogo (fuentes.json) con caché, registro y sumas de comprobación.

    python tools/espacial/descargar.py [--datos DIR] [--grupo cartografia_secciones] [--id seccionado_2025]
                                       [--comprobar]

* Guarda cada fichero en DIR/bruto/<id>.<ext> (DIR por defecto: $ESPACIAL_DATA_DIR o .espacial/).
* No vuelve a descargar lo que ya está, salvo que cambie el tamaño anunciado por el servidor.
* Escribe DIR/registro_descargas.json: fecha, tamaño, SHA-256, código HTTP y error de cada intento.
* Un 401, 403 o 404 se registra y **no se reintenta** (bloqueo o ausencia, no un fallo pasajero).
  Los errores de red y los 5xx se reintentan 3 veces con espera creciente.
* TLS siempre verificado. El servidor web del INE no envía el certificado intermedio de la FNMT
  («AC Componentes Informáticos»); se añade desde certs/ (copia del publicado por la FNMT en
  http://www.cert.fnmt.es/certs/ACCOMP.crt, que encadena con la raíz AC RAIZ FNMT-RCM del sistema).
"""

import argparse
import datetime as dt
import hashlib
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
UA = "resultadoselectoralesendirecto-espacial/1.0"
NO_REINTENTAR = {401, 403, 404, 410}


def datos_dir(arg=None):
    return os.path.abspath(arg or os.getenv("ESPACIAL_DATA_DIR") or os.path.join(ROOT, ".espacial"))


def contexto_tls():
    ctx = ssl.create_default_context()
    for var in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
        f = os.getenv(var)
        if f and os.path.exists(f):
            ctx.load_verify_locations(cafile=f)
    for f in sorted(os.listdir(os.path.join(HERE, "certs"))):
        if f.endswith(".pem"):
            ctx.load_verify_locations(cafile=os.path.join(HERE, "certs", f))
    return ctx


def catalogo():
    with open(os.path.join(HERE, "fuentes.json"), encoding="utf-8") as f:
        return json.load(f)["fuentes"]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def ruta(dirdatos, fuente):
    if fuente.get("local"):
        return os.path.join(ROOT, fuente["local"])
    ext = os.path.splitext(fuente["url"])[1] or ".bin"
    return os.path.join(dirdatos, "bruto", fuente["id"] + ext)


def descargar(fuente, dirdatos, ctx, log):
    dst = ruta(dirdatos, fuente)
    reg = {"id": fuente["id"], "url": fuente["url"], "fecha": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}
    if fuente.get("local"):
        if os.path.exists(dst):
            reg.update(estado="local", bytes=os.path.getsize(dst), sha256=sha256(dst), ruta=os.path.relpath(dst, ROOT))
        else:
            reg.update(estado="falta", error="fichero local no encontrado")
        log(reg)
        return reg
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    for intento in range(1, 4):
        try:
            req = urllib.request.Request(fuente["url"], method="HEAD", headers={"User-Agent": UA})
            with urllib.request.urlopen(req, context=ctx, timeout=60) as r:
                size = int(r.headers.get("Content-Length") or 0)
            if os.path.exists(dst) and size and os.path.getsize(dst) == size:
                reg.update(estado="en_cache", http=200, bytes=size, sha256=sha256(dst))
                log(reg)
                return reg
            tmp = dst + ".part"
            req = urllib.request.Request(fuente["url"], headers={"User-Agent": UA})
            with urllib.request.urlopen(req, context=ctx, timeout=120) as r, open(tmp, "wb") as f:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
            if size and os.path.getsize(tmp) != size:
                raise IOError(f"tamaño {os.path.getsize(tmp)} distinto del anunciado {size}")
            os.replace(tmp, dst)
            reg.update(estado="descargado", http=200, bytes=os.path.getsize(dst), sha256=sha256(dst), intentos=intento)
            log(reg)
            return reg
        except urllib.error.HTTPError as e:
            reg.update(estado="error", http=e.code, error=str(e))
            if e.code in NO_REINTENTAR:
                break
        except (urllib.error.URLError, OSError, IOError) as e:
            reg.update(estado="error", error=f"{type(e).__name__}: {e}")
        time.sleep(5 * intento)
    reg["intentos"] = intento
    log(reg)
    return reg


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--grupo")
    ap.add_argument("--id", action="append")
    ap.add_argument("--dia", type=int)
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    os.makedirs(d, exist_ok=True)
    regpath = os.path.join(d, "registro_descargas.json")
    registro = json.load(open(regpath, encoding="utf-8")) if os.path.exists(regpath) else {}
    ctx = contexto_tls()

    def log(r):
        # se relee antes de escribir: puede haber otra descarga en marcha sobre el mismo registro
        if os.path.exists(regpath):
            registro.update({k: v for k, v in json.load(open(regpath, encoding="utf-8")).items() if k != r["id"]})
        registro[r["id"]] = r
        tmp = regpath + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(registro, f, ensure_ascii=False, indent=1)
        os.replace(tmp, regpath)
        print(f"{r['id']:24} {r['estado']:11} {r.get('http', '')} {r.get('bytes', '')} {r.get('error', '')}", flush=True)

    sel = [f for f in catalogo() if (not a.grupo or f["grupo"] == a.grupo) and (not a.id or f["id"] in a.id)
           and (not a.dia or f.get("dia") == a.dia)]
    res = [descargar(f, d, ctx, log) for f in sel]
    bad = [r for r in res if r["estado"] in ("error", "falta")]
    print(f"{len(res) - len(bad)} de {len(res)} disponibles")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
