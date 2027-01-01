# Build from the repository root:
#   docker build -f apps/core-api/Dockerfile -t core-api .
#   docker build -f apps/core-api/Dockerfile --target worker -t core-api-pdf-worker .
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS builder

WORKDIR /usr/src/app

# Pinned Typst binary (SHA-256 verified) and its sandbox launcher (ADR-0055).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates gcc libc6-dev xz-utils \
    && rm -rf /var/lib/apt/lists/*
COPY apps/core-api/scripts/install-typst.mjs /tmp/typst/scripts/
COPY apps/core-api/native /tmp/typst/native
COPY apps/core-api/src/pdf-typst/assets/typst-pin.json /tmp/typst/src/pdf-typst/assets/
RUN node /tmp/typst/scripts/install-typst.mjs --home /opt/typst

COPY package.json package-lock.json ./
COPY apps/core-api/package.json ./apps/core-api/
COPY apps/core-web/package.json ./apps/core-web/

RUN npm ci --workspace=core-api

COPY apps/core-api ./apps/core-api
COPY locales ./locales

WORKDIR /usr/src/app/apps/core-api

RUN npx prisma generate
RUN npm run build
RUN test -d dist/locales
RUN test -f dist/locales/de/seedMaster.json

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS prod-deps

WORKDIR /usr/src/app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY apps/core-api/package.json ./apps/core-api/
COPY apps/core-web/package.json ./apps/core-web/

RUN npm ci --omit=dev --workspace=core-api --include-workspace-root=false \
    && npm cache clean --force

# PDF worker: the same pinned Node image as the API plus the Typst toolchain and the pinned pikepdf/qpdf
# hybrid packaging (AUT-4298), no browser and no JVM (ADR-0055).
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS worker

COPY .nvmrc /usr/local/etc/nvmrc
COPY apps/core-api/scripts/verify-pdf-worker-node.sh /usr/local/bin/verify-pdf-worker-node.sh
RUN chmod +x /usr/local/bin/verify-pdf-worker-node.sh \
    && verify-pdf-worker-node.sh

WORKDIR /usr/src/app

ENV NODE_ENV=production
ENV ACP_WORKER_MODE=pdf
ENV TYPST_HOME=/opt/typst
ENV PDF_PACKAGER_PYTHON=/opt/pdf-packager/bin/python

# Factur-X hybrids: CPython with the hash-pinned wheels of pdf-packager/requirements.txt.
COPY apps/core-api/pdf-packager ./apps/core-api/pdf-packager
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/pdf-packager \
    && /opt/pdf-packager/bin/pip install --no-cache-dir --require-hashes \
        -r apps/core-api/pdf-packager/requirements.txt

COPY --from=builder /opt/typst /opt/typst
COPY --from=prod-deps /usr/src/app ./

COPY --from=builder /usr/src/app/apps/core-api/dist ./apps/core-api/dist
COPY --from=builder /usr/src/app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /usr/src/app/apps/core-api/prisma ./apps/core-api/prisma
COPY apps/core-api/scripts/pdf-worker-image-smoke.mjs ./apps/core-api/scripts/pdf-worker-image-smoke.mjs
COPY apps/core-api/scripts/pdf-worker-image-golden.json ./apps/core-api/scripts/pdf-worker-image-golden.json

WORKDIR /usr/src/app/apps/core-api

RUN verify-pdf-worker-node.sh

# AUT-4955: a start reads compiled code from this cache instead of compiling all files again. Filled as the
# runtime user (Node keeps one cache per user id), then root-owned, so it is read-only at runtime.
COPY apps/core-api/scripts/image-compile-cache.mjs apps/core-api/scripts/is-direct-run.mjs ./scripts/
ENV NODE_COMPILE_CACHE=/opt/node-compile-cache
RUN install -d -o node -g node "$NODE_COMPILE_CACHE" \
    && setpriv --reuid=node --regid=node --init-groups node scripts/image-compile-cache.mjs fill \
    && chown -R root:root "$NODE_COMPILE_CACHE" \
    && chmod -R a+rX,go-w "$NODE_COMPILE_CACHE"

# AUT-2749: no root at runtime. The app tree stays root-owned and
# world-readable; writes go to /tmp and $HOME (/home/node) only.
USER node

# The image build fails when a start does not use the cache.
RUN node scripts/image-compile-cache.mjs check

EXPOSE 3000

CMD ["node", "dist/main.js"]

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS api

WORKDIR /usr/src/app

ENV NODE_ENV=production
ENV TYPST_HOME=/opt/typst

# Previews, purchase orders, stock documents and reports render in the API process (ADR-0055).
COPY --from=builder /opt/typst /opt/typst

COPY --from=prod-deps /usr/src/app ./

COPY --from=builder /usr/src/app/apps/core-api/dist ./apps/core-api/dist
COPY --from=builder /usr/src/app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /usr/src/app/apps/core-api/prisma ./apps/core-api/prisma

WORKDIR /usr/src/app/apps/core-api

# AUT-4955: a start reads compiled code from this cache instead of compiling all files again. Filled as the
# runtime user (Node keeps one cache per user id), then root-owned, so it is read-only at runtime.
COPY apps/core-api/scripts/image-compile-cache.mjs apps/core-api/scripts/is-direct-run.mjs ./scripts/
ENV NODE_COMPILE_CACHE=/opt/node-compile-cache
RUN install -d -o node -g node "$NODE_COMPILE_CACHE" \
    && setpriv --reuid=node --regid=node --init-groups node scripts/image-compile-cache.mjs fill \
    && chown -R root:root "$NODE_COMPILE_CACHE" \
    && chmod -R a+rX,go-w "$NODE_COMPILE_CACHE"

# AUT-2749: no root at runtime; writes go to /tmp only (app tree is read-only for node).
USER node

# ADR-0055: the image build fails when purchase order, stock documents or weekly report cannot render here.
COPY apps/core-api/scripts/api-image-typst-smoke.mjs ./scripts/api-image-typst-smoke.mjs
RUN node scripts/api-image-typst-smoke.mjs

# The image build fails when a start does not use the cache.
RUN node scripts/image-compile-cache.mjs check

EXPOSE 3000

CMD ["node", "dist/main.js"]
