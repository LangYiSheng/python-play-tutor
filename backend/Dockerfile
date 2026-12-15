FROM python:3.13-slim@sha256:ae14d4ce8771606477a81446e7ef429edd6762305fc50c84507c1041fa8285d1
WORKDIR /app/backend
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ARG DEBIAN_MIRROR=https://mirrors.tuna.tsinghua.edu.cn/debian
ARG DEBIAN_SECURITY_MIRROR=https://mirrors.tuna.tsinghua.edu.cn/debian-security
# 讲解要把 PDF 渲染成页图（poppler），音频转码（lame/ffmpeg），并支持教师端服务端异步合成带中文字幕的 MP4 教学视频。
RUN sources=/etc/apt/sources.list.d/debian.sources \
    && awk -v main="$DEBIAN_MIRROR" -v security="$DEBIAN_SECURITY_MIRROR" ' \
        /^URIs: .*\/debian$/          { print "URIs: " main; found_main = 1; next } \
        /^URIs: .*\/debian-security$/ { print "URIs: " security; found_security = 1; next } \
        { print } END { if (!found_main || !found_security) exit 1 } \
    ' "$sources" > "$sources.new" \
    && mv "$sources.new" "$sources" \
    && apt-get -o APT::Update::Error-Mode=any update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends poppler-utils lame ffmpeg fonts-wqy-zenhei \
    && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.lock ./requirements.lock
ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
RUN pip install --no-cache-dir --index-url "$PIP_INDEX_URL" -r requirements.lock
COPY backend/app/ ./app/
COPY backend/alembic/ ./alembic/
COPY backend/alembic.ini ./alembic.ini
COPY shared/world/ /app/shared/world/
COPY shared/compare_policy.py /app/shared/compare_policy.py
COPY frontend/public/assets/maps/ /app/frontend/public/assets/maps/
RUN useradd --uid 10001 --create-home reborn && mkdir -p /app/storage /app/data/course && chown -R reborn:reborn /app
USER reborn
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=2)"
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
