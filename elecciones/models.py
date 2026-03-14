from django.db import models


class CachedAPIResponse(models.Model):
    """Cache for static API responses (e.g. 2022 historical data).

    Each row stores a JSON blob keyed by a unique identifier like
    'historico_totales_2022' or 'historico_municipios_2022_47'.
    """

    key = models.CharField(max_length=100, unique=True, db_index=True)
    data = models.JSONField()
    fetched_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "elecciones_cache"
        verbose_name = "Cached API Response"
        verbose_name_plural = "Cached API Responses"

    def __str__(self):
        return f"{self.key} ({self.fetched_at})"
