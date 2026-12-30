FROM python:3.13-slim

WORKDIR /src

# uv installs exactly the versions in uv.lock, the same ones CI tests
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1
ENV PATH="/opt/venv/bin:$PATH"

# Dependencies first, so a code change reuses this layer
COPY pyproject.toml uv.lock /src/backend/
RUN uv sync --project /src/backend --frozen --no-install-project --no-cache

# Copy the rest of the application into the backend package
COPY . /src/backend/

# Set environment variables
ENV PYTHONPATH=/src
ENV PYTHONUNBUFFERED=1

# Expose port
EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health', timeout=5)"

# Run the application as a package module
CMD ["python", "-m", "uvicorn", "backend.backend_server:app", "--host", "0.0.0.0", "--port", "8000", "--log-level", "info"]