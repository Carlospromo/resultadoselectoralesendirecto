"""Electoral Dashboard - FastAPI Backend for Castilla y León 2026."""

import os
import json
import httpx
from fastapi import FastAPI, Request, Query
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from contextlib import asynccontextmanager

import config
from demo_data import (
    generate_full_demo_data,
    generate_participation_data,
    PARTIES,
    PROVINCES,
    MUNICIPALITIES,
    SEATS_PER_PROVINCE,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.http_client = httpx.AsyncClient(timeout=10.0)
    yield
    await app.state.http_client.aclose()


app = FastAPI(
    title="Elecciones CyL 2026 - Dashboard Electoral",
    version="1.0.0",
    lifespan=lifespan,
)

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")


# --- Helper ---
async def fetch_electoral(path: str, client: httpx.AsyncClient):
    """Fetch data from the electoral server."""
    if not config.ELECTORAL_BASE_URL:
        return None
    try:
        url = f"{config.ELECTORAL_BASE_URL}{path}"
        resp = await client.get(url)
        resp.raise_for_status()
        return resp.text
    except Exception:
        return None


# --- Routes ---
@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    return templates.TemplateResponse(
        "index.html",
        {
            "request": request,
            "config": {
                "refresh_interval": config.REFRESH_INTERVAL,
                "demo_mode": config.DEMO_MODE,
                "total_seats": config.TOTAL_SEATS,
                "provinces": config.PROVINCES,
                "seats_per_province": config.SEATS_PER_PROVINCE,
            },
        },
    )


@app.get("/api/envio")
async def get_envio(request: Request):
    """Get current dispatch number."""
    if config.DEMO_MODE:
        data = generate_full_demo_data()
        return {"envio": data["envio"], "demo": True}

    raw = await fetch_electoral(
        f"/descargas/csv/data/getEnvio/{config.ELECTION_CODE}",
        request.app.state.http_client,
    )
    if raw is None:
        data = generate_full_demo_data()
        return {"envio": data["envio"], "demo": True, "fallback": True}

    return {"envio": int(raw.strip()), "demo": False}


@app.get("/api/data")
async def get_data(request: Request, scrutiny: float = Query(85.0, ge=0, le=100)):
    """Get full election data (demo or live)."""
    if config.DEMO_MODE:
        data = generate_full_demo_data(scrutiny_target=scrutiny)
        return JSONResponse(content={"data": data, "demo": True})

    # Try live data
    client = request.app.state.http_client
    envio_raw = await fetch_electoral(
        f"/descargas/csv/data/getEnvio/{config.ELECTION_CODE}", client
    )

    if envio_raw is None:
        data = generate_full_demo_data(scrutiny_target=scrutiny)
        return JSONResponse(content={"data": data, "demo": True, "fallback": True})

    # Parse live data (would parse CSV here in production)
    # For now, return demo as fallback
    data = generate_full_demo_data(scrutiny_target=scrutiny)
    return JSONResponse(content={"data": data, "demo": True})


@app.get("/api/participation")
async def get_participation():
    """Get participation advances."""
    data = generate_participation_data()
    return JSONResponse(content={"phases": data, "demo": True})


@app.get("/api/municipalities/{prov_code}")
async def get_municipalities(prov_code: str):
    """Get municipality results for a province."""
    data = generate_full_demo_data()
    munis = data["municipalities"].get(prov_code, [])
    return JSONResponse(
        content={
            "municipalities": munis,
            "province": PROVINCES.get(prov_code, ""),
            "demo": True,
        }
    )


@app.get("/api/config")
async def get_config():
    """Return dashboard configuration."""
    return {
        "refresh_interval": config.REFRESH_INTERVAL,
        "demo_mode": config.DEMO_MODE,
        "total_seats": config.TOTAL_SEATS,
        "provinces": config.PROVINCES,
        "seats_per_province": config.SEATS_PER_PROVINCE,
        "parties": [
            {
                "code": p["code"],
                "siglas": p["siglas"],
                "nombre": p["nombre"],
                "color": p["color"],
            }
            for p in PARTIES
        ],
        "base_url": config.ELECTORAL_BASE_URL or None,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app:app", host=config.HOST, port=config.PORT, reload=True)
