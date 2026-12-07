"""Django settings for the Weather-Aware Truck Routing backend.

Configuration comes from the environment (optionally via a local ``.env``
file in the backend folder, loaded with python-dotenv when available).
No database is used; transient state lives in Django's LocMemCache.
"""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

try:  # Optional: load backend/.env for local development.
    from dotenv import load_dotenv

    load_dotenv(BASE_DIR / ".env")
except Exception:  # pragma: no cover - dotenv is optional at runtime
    pass


def _env_bool(name, default=False):
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_list(name, default=""):
    raw = os.environ.get(name, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "dev-insecure-change-me")
DEBUG = _env_bool("DEBUG", default=False)
DEBUG_SCENARIOS = _env_bool("DEBUG_SCENARIOS", default=False)

ALLOWED_HOSTS = _env_list("ALLOWED_HOSTS", default="*")

ORS_API_KEY = os.environ.get("ORS_API_KEY", "")
# HeiGIT hosts the ORS API since the api.openrouteservice.org shutdown (410).
ORS_BASE_URL = os.environ.get("ORS_BASE_URL", "https://api.heigit.org/openrouteservice")
PELIAS_BASE_URL = os.environ.get("PELIAS_BASE_URL", "https://api.heigit.org/pelias/v1")
MAPBOX_TOKEN = os.environ.get("MAPBOX_TOKEN", "")
OPEN_METEO_BASE_URL = os.environ.get(
    "OPEN_METEO_BASE_URL", "https://api.open-meteo.com/v1/forecast"
)
OPEN_METEO_API_KEY = os.environ.get("OPEN_METEO_API_KEY", "")

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "corsheaders",
    "rest_framework",
    "trips.apps.TripsConfig",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.gzip.GZipMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": []},
    }
]

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "tinsel-truck-routing",
        "TIMEOUT": 3600,
        "OPTIONS": {"MAX_ENTRIES": 2000},
    }
}

# CORS: exact origins from ALLOWED_ORIGINS (comma-separated).
CORS_ALLOWED_ORIGINS = _env_list(
    "ALLOWED_ORIGINS",
    default="http://localhost:5173,http://127.0.0.1:5173",
)
CORS_ALLOW_ALL_ORIGINS = False

# CORS regex origins from ALLOWED_ORIGIN_REGEX (comma-separated patterns).
# Default allows the hosted Vercel frontend and its preview deployments:
#   ^https://weather-truck-routing(-[a-z0-9-]+)?\.vercel\.app$
_allowed_origin_regex_env = os.environ.get("ALLOWED_ORIGIN_REGEX", "")
if _allowed_origin_regex_env.strip():
    CORS_ALLOWED_ORIGIN_REGEXES = _env_list("ALLOWED_ORIGIN_REGEX")
else:
    CORS_ALLOWED_ORIGIN_REGEXES = [r"^https://weather-truck-routing(-[a-z0-9-]+)?\.vercel\.app$"]

REST_FRAMEWORK = {
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "EXCEPTION_HANDLER": "trips.api.errors.exception_handler",
    "UNAUTHENTICATED_USER": None,
    # Per-view AnonRateThrottle scopes (see trips.api.views): 30/min on
    # /routes + /score, 120/min on /geocode. Override via env if needed.
    "DEFAULT_THROTTLE_RATES": {
        "routes_score": os.environ.get("THROTTLE_ROUTES_SCORE_RATE", "30/min"),
        "geocode": os.environ.get("THROTTLE_GEOCODE_RATE", "120/min"),
        "anon": os.environ.get("THROTTLE_ANON_RATE", "120/min"),
    },
}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

DEFAULT_AUTO_FIELD = "django.db.models.AutoField"

# Small logging setup: keep upstream detail at debug level only, never keys.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {
        "trips": {"handlers": ["console"], "level": "WARNING", "propagate": False}
    },
}
