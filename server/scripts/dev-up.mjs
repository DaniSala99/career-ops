#!/usr/bin/env node
// Smart local/Codespaces launcher for the swipe app (server + swipe-web).
//
// Why this exists: "failed to fetch" on first load repeatedly turned out to be the
// same root cause — in a GitHub Codespace, port 3000 (the API) defaults to *private*
// forwarding, so a background `fetch()` from the swipe-web SPA hits a GitHub-auth
// redirect instead of the API, and the browser reports it as a generic network
// failure. This script makes the whole "get the app running" sequence idempotent
// and fixes that automatically instead of relying on someone remembering to run
// `gh codespace ports visibility 3000:public` by hand again.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(serverDir, '..');
const swipeWebDir = path.join(rootDir, 'swipe-web');
const logDir = path.join(serverDir, '.dev-logs');

const CODESPACE_NAME = process.env.CODESPACE_NAME;
const FORWARDING_DOMAIN = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
const isCodespace = Boolean(CODESPACE_NAME);

function log(msg) {
  console.log(`[dev-up] ${msg}`);
}

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(800);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitFor(fn, { tries = 30, intervalMs = 500 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

async function httpOk(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

// Best-effort diagnostic: warn (don't fail) if whatever is already bound to a
// port looks like a stale `node src/app.mjs` (no --watch) left over from a
// previous session — the exact class of bug this project's README documents
// having re-discovered multiple times.
function psField(pid, field) {
  return execFileSync('ps', ['-p', String(pid), '-o', `${field}=`], { encoding: 'utf8' }).trim();
}

// Node's `--watch` mode runs as a supervisor process whose *child* actually
// binds the port and gets replaced on every file change — the child's own
// cmdline never contains "--watch". So a stale-process check must walk up
// the parent chain, not just look at whoever holds the socket.
function watchAncestorFragmentMatches(pid, fragment, depth = 4) {
  let current = pid;
  for (let i = 0; i < depth; i++) {
    let cmd;
    try {
      cmd = psField(current, 'cmd');
    } catch {
      return false;
    }
    if (cmd.includes(fragment)) return true;
    let ppid;
    try {
      ppid = psField(current, 'ppid');
    } catch {
      return false;
    }
    if (!ppid || ppid === '1' || ppid === current) return false;
    current = ppid;
  }
  return false;
}

function warnIfStaleProcess(port, expectedCmdFragment) {
  try {
    const out = execFileSync('ss', ['-tlnp'], { encoding: 'utf8' });
    const line = out.split('\n').find((l) => l.includes(`:${port} `));
    const pidMatch = line && line.match(/pid=(\d+)/);
    if (!pidMatch) return;
    const pid = pidMatch[1];
    const cmd = psField(pid, 'cmd');
    const looksFresh = !expectedCmdFragment || watchAncestorFragmentMatches(pid, expectedCmdFragment);
    if (!looksFresh) {
      log(
        `WARNING: port ${port} is already held by PID ${pid} (${cmd}), and neither it nor its ` +
          `parent processes look like "${expectedCmdFragment}" — this may be a stale process from ` +
          `an earlier session serving old code. Stop it manually if things look out of date.`,
      );
    } else {
      log(`Port ${port} already serving via PID ${pid} (${cmd}) — reusing it.`);
    }
  } catch {
    // ss/ps not available or parsing failed — non-fatal, this is best-effort only.
  }
}

function updateEnvVar(envPath, key, value) {
  let contents = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const lineRe = new RegExp(`^${key}=.*$`, 'm');
  if (lineRe.test(contents)) {
    if (contents.match(lineRe)[0] === `${key}=${value}`) return false; // already correct
    contents = contents.replace(lineRe, `${key}=${value}`);
  } else {
    if (contents.length && !contents.endsWith('\n')) contents += '\n';
    contents += `${key}=${value}\n`;
  }
  writeFileSync(envPath, contents);
  return true;
}

function mergeTrustedOrigin(envPath, origin) {
  let contents = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const lineRe = /^AUTH_TRUSTED_ORIGINS=(.*)$/m;
  const match = contents.match(lineRe);
  const existing = match ? match[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (existing.includes(origin)) return false;
  const next = [...existing, origin].join(',');
  if (match) {
    contents = contents.replace(lineRe, `AUTH_TRUSTED_ORIGINS=${next}`);
  } else {
    if (contents.length && !contents.endsWith('\n')) contents += '\n';
    contents += `AUTH_TRUSTED_ORIGINS=${next}\n`;
  }
  writeFileSync(envPath, contents);
  return true;
}

async function main() {
  mkdirSync(logDir, { recursive: true });

  // 1. Infra (Postgres + Redis)
  log('Starting Docker infra (postgres + redis)...');
  execFileSync('docker', ['compose', 'up', '-d'], { cwd: serverDir, stdio: 'inherit' });

  // 2. Codespaces-specific fixups, BEFORE starting node/vite so they pick up fresh env.
  if (isCodespace) {
    log(`Detected GitHub Codespace "${CODESPACE_NAME}" — applying forwarding fixups.`);

    // 2a. Make the API port public so background fetch() calls don't hit the
    // GitHub-auth redirect (see file header). The frontend port can stay
    // private: full-page navigation completes the GitHub auth handshake fine.
    try {
      const portsOut = execFileSync('gh', ['codespace', 'ports', '-c', CODESPACE_NAME], {
        encoding: 'utf8',
      });
      const already = /\b3000\s+public\b/.test(portsOut);
      if (!already) {
        execFileSync('gh', ['codespace', 'ports', 'visibility', '3000:public', '-c', CODESPACE_NAME], {
          stdio: 'inherit',
        });
        log('Port 3000 set to public.');
      } else {
        log('Port 3000 already public.');
      }
    } catch (err) {
      log(`WARNING: could not set port 3000 visibility via gh CLI (${err.message}). ` +
        'If the app still shows "failed to fetch", run manually: ' +
        `gh codespace ports visibility 3000:public -c ${CODESPACE_NAME}`);
    }

    const backendUrl = `https://${CODESPACE_NAME}-3000.${FORWARDING_DOMAIN}`;
    const frontendUrl = `https://${CODESPACE_NAME}-5173.${FORWARDING_DOMAIN}`;

    // 2b. Point swipe-web at this Codespace's forwarded backend URL, not localhost
    // (a fresh/rebuilt Codespace gets a new name, so a stale hardcoded value here
    // is exactly the kind of thing that silently breaks fetch again next time).
    const envLocalPath = path.join(swipeWebDir, '.env.local');
    const header =
      '# Local override, gitignored — points at this Codespace\'s forwarded backend URL\n' +
      '# instead of localhost:3000. Regenerated automatically by scripts/dev-up.mjs.\n';
    let current = existsSync(envLocalPath) ? readFileSync(envLocalPath, 'utf8') : '';
    if (!current.includes(`VITE_API_URL=${backendUrl}`)) {
      writeFileSync(envLocalPath, `${header}VITE_API_URL=${backendUrl}\n`);
      log(`Updated swipe-web/.env.local -> VITE_API_URL=${backendUrl}`);
    }

    // 2c. Make sure better-auth trusts this Codespace's frontend origin.
    const envPath = path.join(serverDir, '.env');
    if (mergeTrustedOrigin(envPath, frontendUrl)) {
      log(`Added ${frontendUrl} to AUTH_TRUSTED_ORIGINS in server/.env`);
    }
    if (mergeTrustedOrigin(envPath, 'http://localhost:5173')) {
      log('Added http://localhost:5173 to AUTH_TRUSTED_ORIGINS in server/.env');
    }
  }

  // 3. Backend
  const backendUp = await portOpen(3000);
  if (backendUp) {
    warnIfStaleProcess(3000, '--watch src/app.mjs');
  } else {
    log('Starting backend (node --watch src/app.mjs)...');
    const out = openSync(path.join(logDir, 'server.log'), 'a');
    const err = openSync(path.join(logDir, 'server.log'), 'a');
    const child = spawn('node', ['--watch', 'src/app.mjs'], {
      cwd: serverDir,
      detached: true,
      stdio: ['ignore', out, err],
    });
    child.unref();
  }
  const backendReady = await waitFor(() => httpOk('http://localhost:3000/health'), {
    tries: 30,
    intervalMs: 500,
  });
  log(backendReady ? 'Backend healthy on :3000.' : 'WARNING: backend did not become healthy in time — check server/.dev-logs/server.log');

  // 4. Frontend
  const frontendUp = await portOpen(5173);
  if (frontendUp) {
    warnIfStaleProcess(5173, 'vite');
  } else {
    log('Starting frontend (vite)...');
    const out = openSync(path.join(logDir, 'swipe-web.log'), 'a');
    const err = openSync(path.join(logDir, 'swipe-web.log'), 'a');
    const child = spawn('npm', ['run', 'dev'], {
      cwd: swipeWebDir,
      detached: true,
      stdio: ['ignore', out, err],
    });
    child.unref();
  }
  const frontendReady = await waitFor(() => portOpen(5173), { tries: 30, intervalMs: 500 });
  log(frontendReady ? 'Frontend listening on :5173.' : 'WARNING: frontend did not come up in time — check server/.dev-logs/swipe-web.log');

  // 5. Summary
  log('---');
  log('Local:    http://localhost:5173  (frontend)  ->  http://localhost:3000 (API)');
  if (isCodespace) {
    log(`Codespace: https://${CODESPACE_NAME}-5173.${FORWARDING_DOMAIN}  (frontend, private — GitHub login handles auth on first visit)`);
    log(`           https://${CODESPACE_NAME}-3000.${FORWARDING_DOMAIN}  (API, public — no auth gate for background fetch())`);
  }
  log(`Logs: ${logDir}/server.log, ${logDir}/swipe-web.log`);
  log('Note: this does not start the pipeline worker — run `npm run worker` separately if needed.');
}

main().catch((err) => {
  console.error('[dev-up] FAILED:', err);
  process.exit(1);
});
