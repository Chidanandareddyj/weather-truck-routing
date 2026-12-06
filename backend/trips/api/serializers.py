"""Request serializers. All validation errors surface as INVALID_INPUT (422)
with field names via trips.api.errors."""

from __future__ import annotations

from rest_framework import serializers


class EndpointSerializer(serializers.Serializer):
    lat = serializers.FloatField(required=False)
    lng = serializers.FloatField(required=False)
    label = serializers.CharField(required=False, allow_blank=True, default="")
    query = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs):
        if attrs.get("query"):
            return attrs
        if attrs.get("lat") is None or attrs.get("lng") is None:
            raise serializers.ValidationError(
                {"endpoint": "Provide lat/lng or query"}
            )
        lat, lng = attrs["lat"], attrs["lng"]
        if not (-90 <= lat <= 90):
            raise serializers.ValidationError({"lat": "Latitude must be between -90 and 90"})
        if not (-180 <= lng <= 180):
            raise serializers.ValidationError({"lng": "Longitude must be between -180 and 180"})
        return attrs


class RoutesRequestSerializer(serializers.Serializer):
    origin = EndpointSerializer()
    destination = EndpointSerializer()


class ScoreRequestSerializer(serializers.Serializer):
    routes_id = serializers.CharField()
    departure = serializers.DateTimeField()
    load_weight_lb = serializers.FloatField()
    sample_interval_miles = serializers.ChoiceField(choices=[10, 25, 50])
    debug_weather_scenario = serializers.ChoiceField(
        choices=["windy", "blizzard", "storm"], required=False, allow_null=True
    )

    def validate_load_weight_lb(self, value):
        if not (0 < value <= 200000):
            raise serializers.ValidationError(
                "Load weight must be greater than 0 and at most 200,000 lb"
            )
        return value


class HeatmapRequestSerializer(serializers.Serializer):
    cells = serializers.ListField(
        child=serializers.ListField(child=serializers.FloatField(), min_length=2, max_length=2),
        min_length=1, max_length=2000,
    )

    def validate_cells(self, value):
        for lat, lng in value:
            if not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
                raise serializers.ValidationError("Cell coordinates out of range")
        return value
    start = serializers.DateTimeField()
    load_weight_lb = serializers.FloatField()
    hours = serializers.IntegerField(required=False, default=48)
    debug_weather_scenario = serializers.ChoiceField(
        choices=["windy", "blizzard", "storm"], required=False, allow_null=True
    )

    def validate_load_weight_lb(self, value):
        if not (0 < value <= 200000):
            raise serializers.ValidationError(
                "Load weight must be greater than 0 and at most 200,000 lb"
            )
        return value

    def validate_hours(self, value):
        if value != 48:
            raise serializers.ValidationError("hours must be 48")
        return value

    cell_deg = serializers.FloatField(required=False)

    def validate_cell_deg(self, value):
        if value not in (0.25, 0.5):
            raise serializers.ValidationError("cell_deg must be 0.25 or 0.5")
        return value
