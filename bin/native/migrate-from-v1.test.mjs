import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const ctlScript = path.join(repoRoot, 'bin/native/cpampctl.sh');
const launcherScript = path.join(repoRoot, 'bin/native/cpamp-native-launcher');
const systemdUnitTemplate = path.join(repoRoot, 'bin/native/cpamp.service');

const cleanupDirs = [];

function makeTempDir(prefix) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanupDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

function snapshotTreeHashes(rootDir) {
  const out = {};
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) {
        out[rel] = `symlink`;
      } else if (st.isDirectory()) {
        out[rel] = `dir`;
        walk(full);
      } else {
        const hash = createHash('sha256').update(readFileSync(full)).digest('hex');
        out[rel] = `file:${st.size}:${hash}`;
      }
    }
  };
  walk(rootDir);
  return out;
}

function createMockSystemctl(baseDir, initialUnits = {}) {
  const statePath = path.join(baseDir, 'systemctl-state.json');
  const logPath = path.join(baseDir, 'systemctl.log');
  const binPath = path.join(baseDir, 'mock-systemctl');
  writeFileSync(statePath, JSON.stringify(initialUnits, null, 2));
  writeFileSync(logPath, '');

  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const statePath = ${JSON.stringify(statePath)};
const logPath = ${JSON.stringify(logPath)};
const args = process.argv.slice(2);
fs.appendFileSync(logPath, args.join(" ") + "\\n");

const load = () => JSON.parse(fs.readFileSync(statePath, "utf8"));
const save = (s) => fs.writeFileSync(statePath, JSON.stringify(s, null, 2));

const cmd = args[0];
const unit = args[1] || "";

if (cmd === "daemon-reload") {
  process.exit(0);
}

const state = load();
const ensureUnit = (name) => {
  if (!state[name]) {
    state[name] = { loaded: false, active: false, substate: "dead", enabled: false };
  }
  return state[name];
};

if (cmd === "show") {
  const target = args[args.length - 1];
  const u = state[target] || { loaded: false, active: false, substate: "dead", enabled: false };
  const loadState = u.loaded ? "loaded" : "not-found";
  const activeState = u.active ? "active" : "inactive";
  const subState = u.active ? (u.substate || "running") : "dead";
  if (args.includes("--value")) {
    process.stdout.write(loadState + "\\n" + activeState + "\\n" + subState + "\\n");
  } else {
    process.stdout.write("LoadState=" + loadState + "\\nActiveState=" + activeState + "\\nSubState=" + subState + "\\n");
  }
  process.exit(0);
}

if (cmd === "is-enabled") {
  const u = state[unit];
  if (u && u.enabled) {
    process.stdout.write("enabled\\n");
    process.exit(0);
  }
  process.stdout.write("disabled\\n");
  process.exit(1);
}

if (cmd === "enable") {
  const u = ensureUnit(unit);
  u.loaded = true;
  u.enabled = true;
  save(state);
  process.exit(0);
}

if (cmd === "disable") {
  const u = ensureUnit(unit);
  u.enabled = false;
  save(state);
  process.exit(0);
}

if (cmd === "start") {
  const u = ensureUnit(unit);
  u.loaded = true;
  u.active = true;
  u.substate = "running";
  save(state);
  process.exit(0);
}

if (cmd === "stop") {
  const u = ensureUnit(unit);
  u.active = false;
  u.substate = "dead";
  save(state);
  process.exit(0);
}

if (cmd === "is-active") {
  const target = args[args.length - 1];
  const quiet = args.includes("--quiet");
  const u = state[target];
  if (u && u.active) {
    if (!quiet) process.stdout.write("active\\n");
    process.exit(0);
  }
  if (!quiet) process.stdout.write("inactive\\n");
  process.exit(3);
}

process.stderr.write("Unsupported mock systemctl command: " + args.join(" ") + "\\n");
process.exit(2);
`;

  writeFileSync(binPath, script, { mode: 0o755 });
  chmodSync(binPath, 0o755);
  return {
    binPath,
    logPath,
    statePath,
    readLog: () =>
      readFileSync(logPath, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean),
    readState: () => JSON.parse(readFileSync(statePath, 'utf8')),
  };
}

function createV1Home(baseDir, options = {}) {
  const fromHome = options.fromHome || path.join(baseDir, 'opt-cpa-manager-plus');
  const fromDataDir = options.fromDataDir || path.join(fromHome, 'data');
  const archivesDir = path.join(fromDataDir, 'usage-archives');
  mkdirSync(fromHome, { recursive: true });
  mkdirSync(archivesDir, { recursive: true });
  writeFileSync(path.join(fromDataDir, 'usage.sqlite'), options.sqliteBytes || 'sqlite-v1-data-bytes\n');
  writeFileSync(path.join(fromDataDir, 'data.key'), options.keyBytes || '0123456789abcdef0123456789abcdef');
  writeFileSync(path.join(archivesDir, '2026-01.jsonl'), '{"id":1}\n');

  if (options.withCpa) {
    const cpaDir = options.cpaDir || path.join(fromHome, 'cpa');
    mkdirSync(path.join(cpaDir, 'auths'), { recursive: true });
    writeFileSync(
      path.join(cpaDir, 'config.yaml'),
      'port: 8317\nauth-dir: ./auths\napi-keys:\n  - key-1\n'
    );
    writeFileSync(path.join(cpaDir, 'auths', 'cred.json'), '{"provider":"codex"}\n');
  }

  if (options.withRunSh) {
    writeFileSync(
      path.join(fromHome, 'run.sh'),
      [
        '#!/usr/bin/env bash',
        `export USAGE_DATA_DIR="${fromDataDir}"`,
        `export USAGE_DB_PATH="${path.join(fromDataDir, 'usage.sqlite')}"`,
        `export CPA_MANAGER_DATA_KEY_PATH="${path.join(fromDataDir, 'data.key')}"`,
        'exec ./cpa-manager-plus',
        '',
      ].join('\n'),
      { mode: 0o755 }
    );
  }

  return { fromHome, fromDataDir };
}

function createStubCpampBinary(binPath, behavior = {}) {
  const logPath = behavior.logPath;
  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const logPath = ${JSON.stringify(logPath)};
if (logPath) {
  fs.appendFileSync(logPath, "cpamp " + args.join(" ") + "\\n");
}

const flagValue = (name) => {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : "";
};

if (args[0] === "upgrade" && args[1] === "preflight") {
  const mode = process.env.STUB_PREFLIGHT_MODE || "ok";
  if (mode === "block") {
    process.stdout.write(JSON.stringify({ ready: false, blocker: "legacy_db_corrupt" }) + "\\n");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify({ ready: true, cpaDir: flagValue("--cpa-dir") || null }) + "\\n");
  process.exit(0);
}

if (args[0] === "upgrade" && args[1] === "run") {
  const legacy = flagValue("--legacy");
  const target = flagValue("--target");
  const bundle = flagValue("--bundle");
  if (process.env.STUB_RUN_FAIL === "1") {
    process.stderr.write("stub upgrade run failed\\n");
    process.exit(1);
  }
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(path.join(legacy, "usage.sqlite"), path.join(target, "usage.sqlite"));
  if (fs.existsSync(path.join(legacy, "data.key"))) {
    fs.copyFileSync(path.join(legacy, "data.key"), path.join(target, "data.key"));
  }
  fs.mkdirSync(bundle, { recursive: true });
  fs.writeFileSync(path.join(bundle, "manifest.json"), JSON.stringify({ legacy, target }) + "\\n");
  process.exit(0);
}

if (args[0] === "upgrade" && args[1] === "reconcile") {
  const mode = process.env.STUB_RECONCILE_MODE || "ok";
  if (mode === "mismatch") {
    process.stdout.write(JSON.stringify({
      ready: true,
      recorded: false,
      errorCode: "upgrade_reconcile_mismatch"
    }) + "\\n");
    process.exit(1);
  }
  if (mode === "error") {
    process.stdout.write(JSON.stringify({
      ready: false,
      recorded: false,
      errorCode: "upgrade_reconcile_failed"
    }) + "\\n");
    process.exit(2);
  }
  process.stdout.write(JSON.stringify({
    ready: true,
    recorded: true,
    cpaDir: flagValue("--cpa-dir") || null
  }) + "\\n");
  process.exit(0);
}

process.stderr.write("Unexpected cpamp invocation: " + args.join(" ") + "\\n");
process.exit(2);
`;
  writeFileSync(binPath, script, { mode: 0o755 });
  chmodSync(binPath, 0o755);
}

function createV2TargetOrBundle(dir, options = {}) {
  const binDir = path.join(dir, 'bin');
  const shareDir = path.join(dir, 'share/cpamp/runtime');
  mkdirSync(binDir, { recursive: true });
  mkdirSync(shareDir, { recursive: true });

  const cpampLog = options.cpampLog || path.join(dir, 'cpamp.log');
  if (!existsSync(cpampLog)) {
    writeFileSync(cpampLog, '');
  }
  createStubCpampBinary(path.join(binDir, 'cpamp'), { logPath: cpampLog });

  for (const name of ['cpamp-ingress', 'cpamp-runtime-supervisor', 'cli-proxy-api']) {
    const p = path.join(binDir, name);
    writeFileSync(p, '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    chmodSync(p, 0o755);
  }
  copyFileSync(launcherScript, path.join(binDir, 'cpamp-native-launcher'));
  chmodSync(path.join(binDir, 'cpamp-native-launcher'), 0o755);
  copyFileSync(launcherScript, path.join(dir, 'cpamp-native-launcher'));
  chmodSync(path.join(dir, 'cpamp-native-launcher'), 0o755);
  copyFileSync(ctlScript, path.join(dir, 'cpampctl'));
  chmodSync(path.join(dir, 'cpampctl'), 0o755);
  copyFileSync(systemdUnitTemplate, path.join(dir, 'cpamp.service'));
  chmodSync(path.join(dir, 'cpamp.service'), 0o644);
  writeFileSync(path.join(dir, 'share/cpamp/provenance.json'), '{"schemaVersion":1}\n');
  writeFileSync(path.join(shareDir, 'seed-lineage.json'), '{"schemaVersion":1}\n');

  return { binDir, cpampLog };
}

describe('cpampctl migrate-from-v1', () => {
  it('prints a read-only migration plan on dry-run without touching 1.x service or files', () => {
    const baseDir = makeTempDir('cpamp-mig-dry-');
    const customData = path.join(baseDir, 'custom-v1-data');
    const { fromHome } = createV1Home(baseDir, {
      fromDataDir: customData,
      withRunSh: true,
      withCpa: true,
    });
    const beforeHashes = snapshotTreeHashes(fromHome);
    const beforeDataHashes = snapshotTreeHashes(customData);

    const v2Home = path.join(baseDir, 'v2-home');
    const { cpampLog } = createV2TargetOrBundle(v2Home, {
      cpampLog: path.join(baseDir, 'cpamp.log'),
    });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });

    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });

    const res = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--public-origin',
        'https://proxy.example.com/',
      ],
      {
        env: {
          ...process.env,
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
        },
        encoding: 'utf8',
      }
    );

    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.match(res.stdout, /Dry-run migration plan/);
    assert.match(res.stdout, new RegExp(`1\\.x home:\\s+${fromHome}`));
    assert.match(res.stdout, new RegExp(`1\\.x data dir:\\s+${customData}`));
    assert.match(res.stdout, new RegExp(`1\\.x CPA dir:\\s+${path.join(fromHome, 'cpa')}`));
    assert.match(res.stdout, /Public origin:\s+https:\/\/proxy\.example\.com/);
    assert.match(res.stdout, /--cpa-dir/);

    // Must not mutate 1.x service or disk or state dir or run cpamp upgrade.
    assert.equal(existsSync(stateDir), false);
    assert.equal(existsSync(path.join(v2Home, 'data')), false);
    assert.equal(existsSync(path.join(v2Home, 'cpamp.env')), false);
    assert.equal(readFileSync(cpampLog, 'utf8'), '');
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, true);
    assert.deepEqual(
      systemctl
        .readLog()
        .filter(
          (line) =>
            !line.startsWith('show ') &&
            !line.startsWith('is-enabled ') &&
            !line.startsWith('is-active ')
        ),
      []
    );
    assert.deepEqual(snapshotTreeHashes(fromHome), beforeHashes);
    assert.deepEqual(snapshotTreeHashes(customData), beforeDataHashes);
  });

  it('executes full --confirm migration, passes --cpa-dir, writes 0600 manifest & cpamp.env, installs v2, and preserves 1.x byte-for-byte', () => {
    const baseDir = makeTempDir('cpamp-mig-full-');
    const { fromHome, fromDataDir } = createV1Home(baseDir, {
      withCpa: true,
      withRunSh: true,
    });
    const beforeHashes = snapshotTreeHashes(fromHome);

    const v2Home = path.join(baseDir, 'v2-home');
    const { cpampLog } = createV2TargetOrBundle(v2Home, {
      cpampLog: path.join(baseDir, 'cpamp.log'),
    });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });

    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });

    const res = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--public-origin',
        'https://cpamp.example.com:8443/',
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
        },
        encoding: 'utf8',
      }
    );

    assert.equal(res.status, 0, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    assert.match(
      res.stdout,
      /Upgrade UI: https:\/\/cpamp\.example\.com:8443\/\.well-known\/cpamp-bootstrap\/ui/
    );
    assert.match(res.stdout, /migrate-from-v1 --state-dir .* --rollback/);

    // Verify cpamp upgrade sequence & --cpa-dir forwarding.
    const cpampCalls = readFileSync(cpampLog, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean);
    assert.equal(cpampCalls.length, 3);
    const v2DataDir = path.join(v2Home, 'data');
    const cpaDir = path.join(fromHome, 'cpa');
    const bundleDir = path.join(v2DataDir, 'upgrade-backup');
    assert.match(
      cpampCalls[0],
      new RegExp(
        `^cpamp upgrade preflight --legacy ${fromDataDir} --target-dir ${v2DataDir} --source-version v1\\.14\\.10 --cpa-dir ${cpaDir} --json$`
      )
    );
    assert.match(
      cpampCalls[1],
      new RegExp(
        `^cpamp upgrade run --legacy ${fromDataDir} --target ${v2DataDir} --bundle ${bundleDir} --source-version v1\\.14\\.10 --cpa-dir ${cpaDir}$`
      )
    );
    assert.match(
      cpampCalls[2],
      new RegExp(
        `^cpamp upgrade reconcile --legacy ${fromDataDir} --target ${v2DataDir} --bundle ${bundleDir} --source-version v1\\.14\\.10 --cpa-dir ${cpaDir} --json$`
      )
    );

    // Verify 1.x files untouched byte-for-byte.
    assert.deepEqual(snapshotTreeHashes(fromHome), beforeHashes);

    // Verify migrated data files survived cpampctl install.
    assert.equal(
      readFileSync(path.join(v2DataDir, 'usage.sqlite'), 'utf8'),
      readFileSync(path.join(fromDataDir, 'usage.sqlite'), 'utf8')
    );
    assert.equal(
      readFileSync(path.join(v2DataDir, 'data.key'), 'utf8'),
      readFileSync(path.join(fromDataDir, 'data.key'), 'utf8')
    );

    // Verify 0600 manifest.
    const manifestPath = path.join(stateDir, 'manifest');
    assert.equal(existsSync(manifestPath), true);
    assert.equal(statSync(manifestPath).mode & 0o777, 0o600);
    const manifestText = readFileSync(manifestPath, 'utf8');
    assert.match(manifestText, /^phase\tdeployed$/m);
    assert.match(manifestText, /^from_service_was_active\ttrue$/m);
    assert.match(manifestText, /^from_service_was_enabled\ttrue$/m);
    assert.match(manifestText, new RegExp(`^from_cpa_dir\\t${cpaDir}$`, 'm'));

    // Verify 0600 cpamp.env.
    const envPath = path.join(v2Home, 'cpamp.env');
    assert.equal(existsSync(envPath), true);
    assert.equal(statSync(envPath).mode & 0o777, 0o600);
    const envText = readFileSync(envPath, 'utf8');
    assert.match(
      envText,
      new RegExp(`^CPAMP_UPGRADE_WORKER_SOCKET=${path.join(v2Home, 'run/cpamp-upgrade/worker.sock')}$`, 'm')
    );
    assert.match(envText, new RegExp(`^CPAMP_UPGRADE_SOURCE_ROOT=${fromDataDir}$`, 'm'));
    assert.match(envText, new RegExp(`^CPAMP_UPGRADE_BUNDLE_DIR=${bundleDir}$`, 'm'));
    assert.match(envText, new RegExp(`^CPAMP_UPGRADE_CPA_ROOT=${cpaDir}$`, 'm'));
    assert.match(envText, /^CPAMP_UPGRADE_MANAGER_UID=0$/m);
    assert.match(envText, /^CPAMP_UPGRADE_MANAGER_GID=0$/m);
    assert.match(envText, /^CPAMP_PUBLIC_ORIGIN=https:\/\/cpamp\.example\.com:8443$/m);
    assert.doesNotMatch(envText, /^CPAMP_LEGACY_ROOT=/m);

    // Verify systemd states: 1.x stopped & disabled, v2 enabled & active, lock removed.
    const svcState = systemctl.readState();
    assert.equal(svcState['cpa-manager-plus.service'].active, false);
    assert.equal(svcState['cpa-manager-plus.service'].enabled, false);
    assert.equal(svcState['cpamp.service'].enabled, true);
    assert.equal(svcState['cpamp.service'].active, true);
    assert.equal(existsSync(path.join(systemdDir, 'cpamp.service')), true);
    assert.equal(existsSync(path.join(stateDir, '.lock')), false);
  });

  it('installs from an external unpacked v2 bundle and proceeds on upgrade_reconcile_mismatch', () => {
    const baseDir = makeTempDir('cpamp-mig-bundle-');
    const { fromHome } = createV1Home(baseDir, { withCpa: false });
    const bundleSrc = path.join(baseDir, 'release-bundle');
    const cpampLog = path.join(baseDir, 'cpamp.log');
    createV2TargetOrBundle(bundleSrc, { cpampLog });

    const v2Home = path.join(baseDir, 'fresh-opt-cpamp');
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const systemctl = createMockSystemctl(baseDir, {});

    const res = spawnSync(
      'bash',
      [
        path.join(bundleSrc, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
          STUB_RECONCILE_MODE: 'mismatch',
        },
        encoding: 'utf8',
      }
    );

    assert.equal(res.status, 0, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    assert.match(res.stdout, /upgrade_reconcile_mismatch/);
    assert.equal(existsSync(path.join(v2Home, 'bin/cpamp')), true);
    assert.equal(existsSync(path.join(v2Home, 'cpampctl')), true);
    assert.equal(existsSync(path.join(v2Home, 'data/usage.sqlite')), true);
    assert.equal(systemctl.readState()['cpamp.service'].active, true);

    const envText = readFileSync(path.join(v2Home, 'cpamp.env'), 'utf8');
    assert.doesNotMatch(envText, /^CPAMP_UPGRADE_CPA_ROOT=/m);
  });

  it('restarts stopped 1.x service and exits non-zero when preflight blocks', () => {
    const baseDir = makeTempDir('cpamp-mig-preflight-block-');
    const { fromHome } = createV1Home(baseDir);
    const beforeHashes = snapshotTreeHashes(fromHome);

    const v2Home = path.join(baseDir, 'v2-home');
    const { cpampLog } = createV2TargetOrBundle(v2Home, {
      cpampLog: path.join(baseDir, 'cpamp.log'),
    });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });

    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });

    const res = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
          STUB_PREFLIGHT_MODE: 'block',
        },
        encoding: 'utf8',
      }
    );

    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /Upgrade preflight failed or blocked migration/);
    assert.match(res.stderr, /Restarting previously active 1\.x service/);

    // Verify stop -> preflight -> start order and restored active 1.x unit.
    const systemctlLog = systemctl.readLog();
    assert.equal(systemctlLog.includes('stop cpa-manager-plus.service'), true);
    assert.equal(systemctlLog.includes('start cpa-manager-plus.service'), true);
    assert.ok(
      systemctlLog.indexOf('stop cpa-manager-plus.service') <
        systemctlLog.indexOf('start cpa-manager-plus.service')
    );
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, true);
    assert.equal(existsSync(path.join(v2Home, 'data')), false);
    assert.equal(existsSync(path.join(stateDir, 'manifest')), false);
    assert.deepEqual(snapshotTreeHashes(fromHome), beforeHashes);
    assert.match(readFileSync(cpampLog, 'utf8'), /^cpamp upgrade preflight /);
    assert.doesNotMatch(readFileSync(cpampLog, 'utf8'), /upgrade run/);
  });

  it('fails closed on overlapping paths, symlinks, non-root --user, and active lock contention', () => {
    const baseDir = makeTempDir('cpamp-mig-guards-');
    const { fromHome, fromDataDir } = createV1Home(baseDir, { withCpa: true });
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });
    const env = {
      ...process.env,
      CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
      CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
    };

    // 1. Overlapping --home inside --from-home
    const overlap1 = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        path.join(fromHome, 'v2'),
        '--state-dir',
        stateDir,
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(overlap1.status, 0);
    assert.match(overlap1.stderr, /Refusing overlapping/);

    // 2. Overlapping --state-dir inside --home
    const overlap2 = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        path.join(v2Home, 'state'),
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(overlap2.status, 0);
    assert.match(overlap2.stderr, /Refusing overlapping/);

    // 3. Symlinked --from-cpa-dir
    const symCpa = path.join(baseDir, 'sym-cpa');
    symlinkSync(path.join(fromHome, 'cpa'), symCpa);
    const symlinkRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--from-data-dir',
        fromDataDir,
        '--from-cpa-dir',
        symCpa,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(symlinkRes.status, 0);
    assert.match(symlinkRes.stderr, /Refusing symlinked/);

    // 4. Non-root --user rejected
    const badUserRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--user',
        'nobody',
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(badUserRes.status, 0);
    assert.match(badUserRes.stderr, /migrate-from-v1 --user nobody is not supported/);

    // 5. Active lock contention fails closed without stopping 1.x service
    const lockDir = path.join(stateDir, '.lock');
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(path.join(lockDir, 'pid'), `${process.pid}\n`);
    const lockRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(lockRes.status, 0);
    assert.match(lockRes.stderr, /another migration is active/);
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, true);
  });

  it('supports --rollback cleanly and fails closed on missing or corrupt manifest', () => {
    const baseDir = makeTempDir('cpamp-mig-rollback-');
    const { fromHome } = createV1Home(baseDir);
    const beforeHashes = snapshotTreeHashes(fromHome);
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });
    const env = {
      ...process.env,
      CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
      CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
    };

    // Missing state dir -> fail closed
    const missingRollback = spawnSync(
      'bash',
      [path.join(v2Home, 'cpampctl'), 'migrate-from-v1', '--state-dir', stateDir, '--rollback'],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(missingRollback.status, 0);
    assert.match(missingRollback.stderr, /Rollback refused: state directory does not exist/);

    // Complete forward migration first
    execFileSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      { env, encoding: 'utf8' }
    );
    assert.equal(systemctl.readState()['cpamp.service'].active, true);
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, false);

    // Corrupt manifest check (test in separate state dir)
    const corruptStateDir = path.join(baseDir, 'corrupt-state');
    mkdirSync(corruptStateDir, { recursive: true });
    writeFileSync(path.join(corruptStateDir, 'manifest'), 'not-a-valid-tab-line\n', { mode: 0o600 });
    const corruptRollback = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--state-dir',
        corruptStateDir,
        '--rollback',
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(corruptRollback.status, 0);
    assert.match(corruptRollback.stderr, /Corrupt migration manifest/);

    // Run real --rollback
    const rollbackRes = spawnSync(
      'bash',
      [path.join(v2Home, 'cpampctl'), 'migrate-from-v1', '--state-dir', stateDir, '--rollback'],
      { env, encoding: 'utf8' }
    );
    assert.equal(rollbackRes.status, 0, `stderr:\n${rollbackRes.stderr}`);
    assert.match(rollbackRes.stdout, /Rollback complete:/);
    assert.match(rollbackRes.stdout, /v2 service \(cpamp\.service\): stopped and disabled/);
    assert.match(rollbackRes.stdout, /1\.x service \(cpa-manager-plus\.service\): restored and started/);

    const afterState = systemctl.readState();
    assert.equal(afterState['cpamp.service'].active, false);
    assert.equal(afterState['cpamp.service'].enabled, false);
    assert.equal(afterState['cpa-manager-plus.service'].active, true);
    assert.equal(afterState['cpa-manager-plus.service'].enabled, true);
    assert.match(readFileSync(path.join(stateDir, 'manifest'), 'utf8'), /^phase\trolled-back$/m);
    assert.deepEqual(snapshotTreeHashes(fromHome), beforeHashes);
  });

  it('auto-detects 1.x data dir from systemd unit, preserves existing CPAMP_PUBLIC_ORIGIN, and rejects non-empty target data or conflicting flags', () => {
    const baseDir = makeTempDir('cpamp-mig-unit-detect-');
    const externalV1Data = path.join(baseDir, 'ext-v1-data');
    const { fromHome } = createV1Home(baseDir, {
      fromDataDir: externalV1Data,
      withRunSh: false,
      withCpa: false,
    });
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    writeFileSync(
      path.join(v2Home, 'cpamp.env'),
      'CUSTOM_KEEP=yes\nCPAMP_PUBLIC_ORIGIN=https://preserved.example.com\n',
      { mode: 0o600 }
    );
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    writeFileSync(
      path.join(systemdDir, 'cpa-manager-plus.service'),
      [
        '[Unit]',
        'Description=1.x CPAMP',
        '[Service]',
        `Environment="USAGE_DATA_DIR=${externalV1Data}"`,
        'ExecStart=/opt/cpa-manager-plus/cpa-manager-plus',
        '',
      ].join('\n')
    );
    const systemctl = createMockSystemctl(baseDir, {});
    const env = {
      ...process.env,
      CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
      CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
    };

    // Reject --confirm + --rollback combined
    const conflictRes = spawnSync(
      'bash',
      [path.join(v2Home, 'cpampctl'), 'migrate-from-v1', '--confirm', '--rollback'],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(conflictRes.status, 0);
    assert.match(conflictRes.stderr, /cannot be combined/);

    // Reject --home /
    const rootHomeRes = spawnSync(
      'bash',
      [path.join(v2Home, 'cpampctl'), 'migrate-from-v1', '--from-home', fromHome, '--home', '/'],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(rootHomeRes.status, 0);

    // Successful migration auto-detecting externalV1Data from systemd unit & preserving CPAMP_PUBLIC_ORIGIN
    const okRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      { env, encoding: 'utf8' }
    );
    assert.equal(okRes.status, 0, `stderr:\n${okRes.stderr}`);
    assert.match(okRes.stdout, /https:\/\/preserved\.example\.com\/\.well-known\/cpamp-bootstrap\/ui/);
    const envText = readFileSync(path.join(v2Home, 'cpamp.env'), 'utf8');
    assert.match(envText, /^CUSTOM_KEEP=yes$/m);
    assert.match(envText, /^CPAMP_PUBLIC_ORIGIN=https:\/\/preserved\.example\.com$/m);
    assert.match(envText, new RegExp(`^CPAMP_UPGRADE_SOURCE_ROOT=${externalV1Data}$`, 'm'));

    // Second migration into now-non-empty v2 data directory fails closed
    const stateDir2 = path.join(baseDir, 'upgrade-state-2');
    const nonEmptyRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir2,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      { env, encoding: 'utf8' }
    );
    assert.notEqual(nonEmptyRes.status, 0);
    assert.match(nonEmptyRes.stderr, /target v2 data directory is not empty/);
  });

  it('falls back to in-process install_service when target_home/cpampctl is absent and pins USAGE_DB_PATH', () => {
    const baseDir = makeTempDir('cpamp-mig-fallback-install-');
    const { fromHome } = createV1Home(baseDir, { withCpa: false });
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    rmSync(path.join(v2Home, 'cpampctl'), { force: true });
    rmSync(path.join(v2Home, 'cpamp-native-launcher'), { force: true });

    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });

    const res = spawnSync(
      'bash',
      [
        ctlScript,
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
          USAGE_DB_PATH: '/tmp/stale-caller/usage.sqlite',
        },
        encoding: 'utf8',
      }
    );

    assert.equal(res.status, 0, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
    assert.doesNotMatch(res.stderr, /Unknown install option/);
    assert.equal(existsSync(path.join(v2Home, 'cpampctl')), false);
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, false);
    assert.equal(systemctl.readState()['cpamp.service'].active, true);

    const unitPath = path.join(systemdDir, 'cpamp.service');
    assert.equal(existsSync(unitPath), true);
    const unitText = readFileSync(unitPath, 'utf8');
    assert.match(
      unitText,
      new RegExp(`^Environment="USAGE_DB_PATH=${path.join(v2Home, 'data/usage.sqlite')}"$`, 'm')
    );
    assert.match(
      unitText,
      new RegExp(`^Environment="CPAMP_RUN_DIR=${path.join(v2Home, 'run')}"$`, 'm')
    );
  });

  it('rejects data or run directories under /home, /root, or /run/user for ProtectHome before stopping 1.x service', () => {
    const baseDir = makeTempDir('cpamp-mig-protect-home-');
    const { fromHome } = createV1Home(baseDir, { withCpa: false });
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const systemctl = createMockSystemctl(baseDir, {
      'cpa-manager-plus.service': {
        loaded: true,
        active: true,
        substate: 'running',
        enabled: true,
      },
    });

    const badDataRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
          USAGE_DATA_DIR: '/root/cpamp-v2-data',
        },
        encoding: 'utf8',
      }
    );
    assert.notEqual(badDataRes.status, 0);
    assert.match(badDataRes.stderr, /ProtectHome=true/);
    assert.match(badDataRes.stderr, /relocate .* outside \/home, \/root, and \/run\/user/);
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, true);
    assert.equal(systemctl.readLog().includes('stop cpa-manager-plus.service'), false);

    const badRunRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
          CPAMP_RUN_DIR: '/run/user/1000/cpamp-v2-run',
        },
        encoding: 'utf8',
      }
    );
    assert.notEqual(badRunRes.status, 0);
    assert.match(badRunRes.stderr, /ProtectHome=true/);
    assert.equal(systemctl.readState()['cpa-manager-plus.service'].active, true);
    assert.equal(systemctl.readLog().includes('stop cpa-manager-plus.service'), false);

    const noSystemctlDryRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--no-systemctl',
      ],
      {
        env: {
          ...process.env,
          USAGE_DATA_DIR: '/root/cpamp-v2-data',
        },
        encoding: 'utf8',
      }
    );
    assert.equal(noSystemctlDryRes.status, 0, `stderr:\n${noSystemctlDryRes.stderr}`);
  });

  it('canonicalizes trailing-slash CPAMP_RUN_DIR for worker socket and pins USAGE_DB_PATH over stale caller env', () => {
    const baseDir = makeTempDir('cpamp-mig-run-dir-pin-');
    const { fromHome } = createV1Home(baseDir, { withCpa: true });
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    const customRunDir = path.join(baseDir, 'custom-v2-run');
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const systemctl = createMockSystemctl(baseDir, {});

    // Symlinked CPAMP_RUN_DIR and overlapping CPAMP_RUN_DIR inside 1.x home must fail closed.
    const symRunDir = path.join(baseDir, 'sym-run');
    mkdirSync(customRunDir, { recursive: true });
    symlinkSync(customRunDir, symRunDir);
    const symRunRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
      ],
      {
        env: { ...process.env, CPAMP_RUN_DIR: symRunDir },
        encoding: 'utf8',
      }
    );
    assert.notEqual(symRunRes.status, 0);
    assert.match(symRunRes.stderr, /Refusing symlinked/);

    const overlapRunRes = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
      ],
      {
        env: { ...process.env, CPAMP_RUN_DIR: path.join(fromHome, 'run') },
        encoding: 'utf8',
      }
    );
    assert.notEqual(overlapRunRes.status, 0);
    assert.match(overlapRunRes.stderr, /Refusing overlapping/);

    const res = spawnSync(
      'bash',
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
        '--confirm',
      ],
      {
        env: {
          ...process.env,
          CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
          CPAMP_SYSTEMCTL_BIN: systemctl.binPath,
          CPAMP_RUN_DIR: `${customRunDir}/`,
          USAGE_DB_PATH: '/tmp/stale-caller/usage.sqlite',
        },
        encoding: 'utf8',
      }
    );
    assert.equal(res.status, 0, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);

    const envText = readFileSync(path.join(v2Home, 'cpamp.env'), 'utf8');
    const socketMatch = envText.match(/^CPAMP_UPGRADE_WORKER_SOCKET=(.+)$/m);
    assert.ok(socketMatch, `missing CPAMP_UPGRADE_WORKER_SOCKET in:\n${envText}`);
    assert.equal(socketMatch[1], `${customRunDir}/cpamp-upgrade/worker.sock`);
    assert.equal(socketMatch[1].includes('//'), false);

    const unitText = readFileSync(path.join(systemdDir, 'cpamp.service'), 'utf8');
    assert.match(unitText, new RegExp(`^Environment="CPAMP_RUN_DIR=${customRunDir}"$`, 'm'));
    assert.match(
      unitText,
      new RegExp(`^Environment="USAGE_DB_PATH=${path.join(v2Home, 'data/usage.sqlite')}"$`, 'm')
    );
  });

  it('runs dry-run without 1.x cpa/ dir cleanly on /bin/bash and fails closed on unreadable target data dir', () => {
    const baseDir = makeTempDir('cpamp-mig-bash32-empty-cpa-');
    const { fromHome } = createV1Home(baseDir, { withCpa: false });
    const v2Home = path.join(baseDir, 'v2-home');
    createV2TargetOrBundle(v2Home, { cpampLog: path.join(baseDir, 'cpamp.log') });
    const stateDir = path.join(baseDir, 'upgrade-state');
    const systemdDir = path.join(baseDir, 'systemd');
    mkdirSync(systemdDir, { recursive: true });
    const shellBin = existsSync('/bin/bash') ? '/bin/bash' : 'bash';

    const dryRes = spawnSync(
      shellBin,
      [
        path.join(v2Home, 'cpampctl'),
        'migrate-from-v1',
        '--from-home',
        fromHome,
        '--home',
        v2Home,
        '--state-dir',
        stateDir,
        '--unit-dir',
        systemdDir,
      ],
      { env: process.env, encoding: 'utf8' }
    );
    assert.equal(dryRes.status, 0, `stderr:\n${dryRes.stderr}`);
    assert.match(dryRes.stdout, /Dry-run migration plan/);
    assert.match(dryRes.stdout, /1\.x CPA dir:\s+none/);

    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      const unreadableDataDir = path.join(v2Home, 'data');
      mkdirSync(unreadableDataDir, { recursive: true });
      chmodSync(unreadableDataDir, 0o000);
      try {
        const unreadableRes = spawnSync(
          shellBin,
          [
            path.join(v2Home, 'cpampctl'),
            'migrate-from-v1',
            '--from-home',
            fromHome,
            '--home',
            v2Home,
            '--state-dir',
            stateDir,
            '--unit-dir',
            systemdDir,
            '--no-systemctl',
            '--confirm',
          ],
          {
            env: {
              ...process.env,
              CPAMP_TEST_ALLOW_NON_ROOT_UPGRADE: '1',
            },
            encoding: 'utf8',
          }
        );
        assert.notEqual(unreadableRes.status, 0);
        assert.match(unreadableRes.stderr, /target v2 data directory is not empty/);
      } finally {
        chmodSync(unreadableDataDir, 0o700);
      }
    }
  });
});
