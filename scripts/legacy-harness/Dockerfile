# Legacy DigiSilat oracle image (AdonisJS 4.1 / Node 14)
#
# Why Node 14: AdonisJS 4.1 (@adonisjs/framework 5.0.13) plus sqlite3 5.0.2 is
# the last combination that installs and boots without patching. Node 14 has
# an official sqlite3 5.0.2 prebuild (node-pre-gyp downloads a *N-API* binding,
# napi-v3, which happens to work on newer Node too, but the Adonis 4.1 stack
# itself is untested beyond Node 14).
#
# Build context: a clean copy of the repository created by scripts/legacy-harness/run.sh
# (i.e. .legacy-harness/buildroot), so nothing here runs against the working tree.
FROM node:14-buster

ENV NODE_ENV=development \
    HOST=0.0.0.0 \
    PORT=3333 \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=1 \
    npm_config_audit=false \
    npm_config_fund=false

# The Adonis app now lives in legacy/ ; its public/ resources/ templates/ and
# exported/ are symlinks to the repository root (shared with the Bun app).
WORKDIR /app/legacy

# Dependency layer first, so source edits do not invalidate the install layer.
COPY legacy/package.json legacy/package-lock.json ./
# --production: devDependencies (gulp/browser-sync/nodemon) are not needed to
# render pages. npm 6 still respects the committed lockfileVersion=1.
RUN npm ci --production

WORKDIR /app
COPY . /app

# Harness-only client deps (socket.io-client) kept away from the app's
# node_modules so the app dependency graph stays exactly as the repo declares.
RUN mkdir -p /opt/harness-deps \
 && printf '{"name":"digisilat-legacy-harness-deps","private":true}\n' > /opt/harness-deps/package.json \
 && cd /opt/harness-deps \
 && npm install --no-package-lock socket.io-client@4.1.3

# /harness is bind-mounted read-only at runtime by run.sh.
RUN mkdir -p /harness

ENTRYPOINT ["/bin/bash", "/harness/entrypoint.sh"]
