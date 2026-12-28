# Local PostgreSQL 18 + PostGIS from the PGDG apt repo (same packages as production, multi-arch).
# The official entrypoint starts as root only to own the data directory, then runs the server as the `postgres`
# user (gosu); a USER line here would break first start on a fresh volume. Trivy's DS-0002 is waived for this
# file only (.trivyignore.yaml).
FROM postgres:18
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-18-postgis-3 postgresql-18-postgis-3-scripts postgresql-18-pgaudit \
 && rm -rf /var/lib/apt/lists/*
