# Linux replica of the ubuntu job that runs the e2e suite (.github/workflows/
# mac-test-1.yml): same node version, same playwright system deps, same local
# sshd fixture, same build steps.
#
# Needed because the sshd-dependent e2e specs cannot run on Windows at all, and
# a few unit-ci specs assert POSIX paths and permissions. The timings the four
# CI groups are partitioned by therefore have to be measured here.
#
# Built and driven by src/test/docker/run.sh, which bind-mounts the test sources
# from the checkout so editing a spec does not need an image rebuild.
FROM ubuntu:24.04

# The lockfile resolves against registry.npmjs.org; a mirror that has not synced
# every tarball (npmmirror is missing trzsz2@2.0.1) fails the install, so the
# default registry stays. Override on a slow network with
# --build-arg NPM_REGISTRY=https://registry.npmmirror.com.
ARG NPM_REGISTRY=https://registry.npmjs.org

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    npm_config_registry=${NPM_REGISTRY} \
    ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

# xz-utils unpacks the node tarball; build-essential/python3 are for
# electron-rebuild in the postinstall; xvfb gives Electron a display.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git xz-utils \
      openssh-server openssh-client lrzsz \
      build-essential python3 python3-setuptools pkg-config \
      xvfb xauth dbus-x11 \
    && rm -rf /var/lib/apt/lists/*

# CI pins node 24.15.0. The tarball comes from the same mirror as npm because
# nodejs.org is slow from the networks this is used on.
ARG NODE_VERSION=24.15.0
RUN set -eux; \
    case "$(uname -m)" in \
      x86_64) narch=x64 ;; \
      aarch64) narch=arm64 ;; \
      *) echo "unsupported arch: $(uname -m)" >&2; exit 1 ;; \
    esac; \
    curl -fsSL "https://npmmirror.com/mirrors/node/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${narch}.tar.xz" -o /tmp/node.tar.xz; \
    tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 --no-same-owner; \
    rm /tmp/node.tar.xz; \
    node --version

WORKDIR /repo

# Dependencies first, so a source edit does not reinstall 800MB of node_modules.
# src/build is needed by the postinstall (electron-rebuild), and .git/hooks by
# its pre-push copy.
COPY package.json package-lock.json ./
COPY src/build ./src/build
RUN mkdir -p .git/hooks \
    && npm config set legacy-peer-deps true \
    && npm i --no-audit --no-fund

# electron@44 declares no postinstall script, so npm leaves the binary out and
# every electron.launch would fail with ENOENT. install.js is its own downloader
# and honours ELECTRON_MIRROR; requiring the module proves path.txt got written.
RUN node node_modules/electron/install.js \
    && node -e "console.log('electron binary:', require('electron'))"

# playwright is not a declared dependency: the CI job installs it explicitly,
# pinned, with the browser download skipped (Electron brings its own Chromium).
ARG PLAYWRIGHT_VERSION=1.64.1
RUN npm i -D -E playwright@${PLAYWRIGHT_VERSION} \
    && npm i -D -E @playwright/test@${PLAYWRIGHT_VERSION}

# install-deps chromium covers headless Chromium, which needs no GTK. Electron
# does (libgtk-3.so.0), and safeStorage wants libsecret; without them every
# electron.launch dies with exitCode=127 before a spec runs.
RUN node_modules/.bin/playwright install-deps chromium \
    && apt-get update && apt-get install -y --no-install-recommends \
      libgtk-3-0t64 libxss1 libxtst6 libsecret-1-0 libnotify4 \
      fonts-liberation fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

COPY . .
RUN npm run b && npm run pb

# Creates the etest account, the host key and the trzsz/rzsz tools, and leaves
# sshd configured. run.sh starts it again on every container start.
RUN bash src/build/bin/local-ssh-test-server.sh

# ubuntu-latest gives the CI job 4 cores; this container usually has more, and
# the unit-ci wall clock is only comparable to CI's at the same worker count.
ENV NODE_TEST=1 \
    TEST_HOST=127.0.0.1 \
    TEST_PORT=2222 \
    TEST_USER=etest \
    TEST_PASS=electerm-test \
    E2E_RESET_DISPOSABLE_SSH_HOME=1 \
    UNIT_CI_CONCURRENCY=4

CMD ["bash", "-c", "bash src/build/bin/local-ssh-test-server.sh && xvfb-run -a npm run test1"]