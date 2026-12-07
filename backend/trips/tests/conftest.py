import pytest
from django.core.cache import cache


@pytest.fixture(autouse=True)
def clear_cache():
    """Isolate cache-backed state (weather, routes, throttle history)."""
    cache.clear()
    yield
    cache.clear()
