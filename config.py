"""Configuration for the electoral dashboard."""

import os

# Base URL for the electoral data server
ELECTORAL_BASE_URL = os.getenv(
    "ELECTORAL_BASE_URL", "https://ccyl2026elecciones-prensa.es"
)

# API authentication credentials (set via environment variables in production)
ELECTORAL_API_USER = os.getenv("ELECTORAL_API_USER", "cyluser124")
ELECTORAL_API_PASSWORD = os.getenv("ELECTORAL_API_PASSWORD", "aeve6ezi")

# Mapbox access token (set via environment variable in production)
MAPBOX_TOKEN = os.getenv(
    "MAPBOX_TOKEN",
    "pk.eyJ1IjoicmVzdWx0YWRvc2VsZWN0b3JhbGVzIiwiYSI6ImNtODl5OGRkMzBhYmEya3B3ZXJ3NHR1OW4ifQ.placeholder",
)

# Election code for Castilla y León 2026
ELECTION_CODE = "508"

# Previous election reference
PREV_ELECTION_REF = "02-22"

# Province codes for Castilla y León
PROVINCES = {
    "05": "Ávila",
    "09": "Burgos",
    "24": "León",
    "34": "Palencia",
    "37": "Salamanca",
    "40": "Segovia",
    "42": "Soria",
    "47": "Valladolid",
    "49": "Zamora",
}

# Seats per province
SEATS_PER_PROVINCE = {
    "05": 3,   # Ávila
    "09": 16,  # Burgos
    "24": 15,  # León
    "34": 5,   # Palencia
    "37": 12,  # Salamanca
    "40": 5,   # Segovia
    "42": 3,   # Soria
    "47": 16,  # Valladolid
    "49": 7,   # Zamora
}
TOTAL_SEATS = 82

# Auto-refresh interval (seconds)
REFRESH_INTERVAL = int(os.getenv("REFRESH_INTERVAL", "30"))

# Server settings
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8000"))
