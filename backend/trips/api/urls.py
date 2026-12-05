from django.urls import path

from . import views

urlpatterns = [
    path("api/health", views.HealthView.as_view()),
    path("api/geocode", views.GeocodeView.as_view()),
    path("api/trips/routes", views.RoutesView.as_view()),
    path("api/trips/score", views.ScoreView.as_view()),
    path("api/trips/heatmap", views.HeatmapView.as_view()),
]
