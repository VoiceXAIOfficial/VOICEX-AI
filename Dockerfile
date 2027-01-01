FROM node:24-slim
RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    ffmpeg \
    fonts-noto-core \
    ca-certificates \
    python3 \
    python3-venv && \
    python3 -m venv /opt/edge-tts && \
    /opt/edge-tts/bin/pip install --no-cache-dir edge-tts && \
    rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
ENV NODE_ENV=production
ENV EDGE_TTS_BIN=/opt/edge-tts/bin/edge-tts
CMD ["node", "server.js"]
