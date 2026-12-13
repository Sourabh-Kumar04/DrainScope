FROM python:3.11-slim

WORKDIR /app
RUN pip install --no-cache-dir uv
RUN apt-get update \
  && apt-get install --no-install-recommends -y gosu \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 drainscope \
  && useradd --system --uid 10001 --gid drainscope --no-create-home drainscope

COPY pyproject.toml uv.lock ./
RUN uv sync --no-dev

COPY app ./app
COPY scripts ./scripts
COPY docker-entrypoint.sh /usr/local/bin/drainscope-entrypoint
RUN mkdir -p /var/lib/drainscope /var/backups
EXPOSE 8000
ENTRYPOINT ["sh", "/usr/local/bin/drainscope-entrypoint"]
CMD ["/app/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
