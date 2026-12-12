FROM python:3.11-slim-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir ultralytics opencv-python-headless anthropic

COPY . /app

ENV HOST=0.0.0.0 \
    PORT=8080 \
    WEIGHTS=/app/weights/best.pt \
    PYTHONUNBUFFERED=1

EXPOSE 8080

CMD ["python", "server.py"]
