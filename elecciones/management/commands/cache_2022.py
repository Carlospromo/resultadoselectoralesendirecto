"""Management command to fetch and cache 2022 historical election data.

Run once from a machine that can reach the Junta de CyL API:
    python manage.py cache_2022

The data is stored in SQLite and never needs to be fetched again.
"""

from django.core.management.base import BaseCommand

import config
from elecciones import api_client, data_transform
from elecciones.models import CachedAPIResponse


class Command(BaseCommand):
    help = "Fetch 2022 historical election data from the Junta API and cache it in SQLite"

    def handle(self, *args, **options):
        self.stdout.write("Fetching 2022 historical data from the Junta de CyL API...")

        errors = 0

        # 1. Community + province totals
        self.stdout.write("  -> getEscrutinioTotales/ANT/508/02-22")
        rows = api_client.get_historico_2022()
        if rows:
            result = data_transform.transform_escrutinio(rows, is_2022=True)
            if result:
                CachedAPIResponse.objects.update_or_create(
                    key="historico_totales_2022",
                    defaults={"data": result},
                )
                self.stdout.write(
                    self.style.SUCCESS(
                        f"     Cached community + {len(result['provinces'])} provinces"
                    )
                )
            else:
                self.stdout.write(self.style.ERROR("     Transform returned None"))
                errors += 1
        else:
            self.stdout.write(self.style.ERROR("     API returned None"))
            errors += 1

        # 2. Candidaturas (party list)
        self.stdout.write("  -> getCandidaturas/ANT/508/02-22")
        cand_rows = api_client.get_candidaturas_2022()
        if cand_rows:
            CachedAPIResponse.objects.update_or_create(
                key="candidaturas_2022",
                defaults={"data": cand_rows},
            )
            self.stdout.write(
                self.style.SUCCESS(f"     Cached {len(cand_rows)} candidaturas")
            )
        else:
            self.stdout.write(self.style.WARNING("     API returned None (optional)"))

        # 3. Municipality data per province
        for prov_code, prov_name in config.PROVINCES.items():
            self.stdout.write(
                f"  -> getEscrutinioMunicipios/ANT/508/{prov_code}/02-22 ({prov_name})"
            )
            muni_rows = api_client.get_historico_municipios_2022(prov_code)
            if muni_rows:
                munis = data_transform.transform_municipios(muni_rows, prov_code)
                CachedAPIResponse.objects.update_or_create(
                    key=f"historico_municipios_2022_{prov_code}",
                    defaults={"data": munis},
                )
                self.stdout.write(
                    self.style.SUCCESS(f"     Cached {len(munis)} municipalities")
                )
            else:
                self.stdout.write(self.style.ERROR(f"     API returned None"))
                errors += 1

        # Summary
        total = CachedAPIResponse.objects.count()
        self.stdout.write("")
        if errors == 0:
            self.stdout.write(
                self.style.SUCCESS(
                    f"Done! {total} cache entries stored in db.sqlite3. "
                    "2022 data will now load from cache."
                )
            )
        else:
            self.stdout.write(
                self.style.WARNING(
                    f"Completed with {errors} errors. "
                    f"{total} cache entries stored. "
                    "Re-run when the API is accessible."
                )
            )
