"""API error contract: every error is {code, message} (+ fields for 422)."""

from __future__ import annotations

from rest_framework import status
from rest_framework.exceptions import APIException
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler


class ApiError(APIException):
    def __init__(self, code, message, http_status, fields=None):
        self.code = code
        self.detail_message = message
        self.http_status = http_status
        self.fields = fields or {}
        super().__init__(detail=message)


def invalid_input(message, fields=None):
    return ApiError("INVALID_INPUT", message, status.HTTP_422_UNPROCESSABLE_ENTITY, fields=fields)


def routes_expired():
    return ApiError(
        "ROUTES_EXPIRED",
        "Routes have expired. Please search again.",
        status.HTTP_410_GONE,
    )


def departure_out_of_range():
    return ApiError(
        "DEPARTURE_OUT_OF_RANGE",
        "Departure must be between 1 hour ago and 14 days from now.",
        status.HTTP_422_UNPROCESSABLE_ENTITY,
    )


def geocode_not_found(message="Place not found"):
    return ApiError("GEOCODE_NOT_FOUND", message, status.HTTP_404_NOT_FOUND)


def routing_failed(message="Routing failed"):
    return ApiError("ROUTING_FAILED", message, status.HTTP_502_BAD_GATEWAY)


def upstream_timeout(message="Upstream request timed out"):
    return ApiError("UPSTREAM_TIMEOUT", message, status.HTTP_504_GATEWAY_TIMEOUT)


def weather_rate_limited():
    return ApiError(
        "WEATHER_RATE_LIMITED",
        "Weather service rate limit reached. Please try again shortly.",
        status.HTTP_503_SERVICE_UNAVAILABLE,
    )


def weather_unavailable(message="Weather data unavailable"):
    return ApiError("WEATHER_UNAVAILABLE", message, status.HTTP_502_BAD_GATEWAY)


def no_route(message="No drivable route between these places."):
    return ApiError("NO_ROUTE", message, status.HTTP_422_UNPROCESSABLE_ENTITY)


RATE_LIMITED_MESSAGE = "Too many requests. Please try again shortly."


def exception_handler(exc, context):
    # DRF throttling (F9) surfaces as Throttled, not ApiError.
    from rest_framework.exceptions import Throttled

    if isinstance(exc, Throttled):
        return Response(
            {"code": "RATE_LIMITED", "message": RATE_LIMITED_MESSAGE},
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    if isinstance(exc, ApiError):
        body = {"code": exc.code, "message": exc.detail_message}
        if exc.fields:
            body["fields"] = exc.fields
        return Response(body, status=exc.http_status)
    response = drf_exception_handler(exc, context)
    if response is not None:
        data = response.data
        if isinstance(data, dict) and "detail" in data:
            body = {"code": "INVALID_INPUT", "message": str(data["detail"])}
        elif isinstance(data, dict):
            body = {
                "code": "INVALID_INPUT",
                "message": "Invalid input",
                "fields": {k: (v[0] if isinstance(v, list) and v else str(v)) for k, v in data.items()},
            }
        else:
            body = {"code": "INVALID_INPUT", "message": str(data)}
        response.data = body
        if response.status_code == 400:
            response.status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        return response
    return Response(
        {"code": "INTERNAL_ERROR", "message": "Internal server error"},
        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )
