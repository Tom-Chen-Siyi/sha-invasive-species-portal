# Runs the full portal (YOLO detection + Claude analysis). Works on Hugging Face Spaces
# (Docker SDK, app_port 8080, runs as user 1000) and on Fly.io (fly.toml).
FROM python:3.11-slim-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir ultralytics opencv-python-headless anthropic

RUN useradd -m -u 1000 user
WORKDIR /app
COPY --chown=user . /app
RUN mkdir -p _uploads _detections _reports _captures _training _library _pictures && chown -R user /app

USER user
ENV HOME=/home/user \
    HOST=0.0.0.0 \
    PORT=8080 \
    WEIGHTS=/app/weights/best.pt \
    PYTHONUNBUFFERED=1

EXPOSE 8080

# Secrets (set in the host, never in the image): ANTHROPIC_API_KEY, PORTAL_PASSWORD
CMD ["python", "server.py"]
