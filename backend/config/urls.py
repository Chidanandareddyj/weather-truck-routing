from django.urls import include, path

urlpatterns = [
    path("", include("trips.api.urls")),
]
