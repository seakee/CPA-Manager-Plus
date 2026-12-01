#!/usr/bin/env node
// Synthetic orchestration only. A private fake Docker executable fails closed
// on unknown commands. No Docker daemon, live deployment or user data is read.
// Run at integration: node --test bin/upgrade/upgrade-cpamp-v2.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '../upgrade-cpamp-v2.sh');
const managerID = 'a'.repeat(64);
const cpaID = 'b'.repeat(64);
const targetID = 'c'.repeat(64);
const imageID = `sha256:${'d'.repeat(64)}`;
const nextImageID = `sha256:${'8'.repeat(64)}`;
const managerImage = `sha256:${'e'.repeat(64)}`;
const cpaImage = `sha256:${'f'.repeat(64)}`;
const revision = '1'.repeat(40);
const operation = `cpamp-v2-${managerID.slice(0, 16)}`;

// Synthetic Docker handler shared by the persistent per-suite UDS worker and standalone Node fallback.
const fakeDockerHandler = String.raw`
function handleFakeDocker(args, statePath, callEnv = {}) {
if (!statePath) throw new Error('Synthetic state required');
const s = JSON.parse(fs.readFileSync(statePath, 'utf8'));
s.calls.push(args);
const recordMutationLock = () => {
  if (s.stateDirForLockCheck) {
    s.locksObserved = s.locksObserved || [];
    s.locksObserved.push({
      op: args[0],
      locked: fs.existsSync(s.stateDirForLockCheck + '/.lock/pid'),
    });
  }
};
const save = () => fs.writeFileSync(statePath, JSON.stringify(s));
const exit = (code, stdout = '', stderr = '') => {
  const err = new Error('FAKE_DOCKER_EXIT');
  err.fakeDockerResult = { exitCode: code, stdout, stderr };
  throw err;
};
const out = value => { save(); exit(0, value !== undefined && value !== '' ? String(value) + '\n' : '', ''); };
const refuse = message => { save(); exit(1, '', String(message) + '\n'); };
const goJSON = value => JSON.stringify(value).replace(/&/g, '\\u0026');
const opt = name => { const idx = args.indexOf(name); return idx >= 0 ? args[idx + 1] : ''; };
const values = name => args.flatMap((v, i) => v === name ? [args[i + 1]] : []);
const container = name => Object.values(s.containers).filter(Boolean).find(c => c.id === name || c.name === name);

const allowedEnvValueReads = new Set([
  'USAGE_DATA_DIR', 'USAGE_DB_PATH', 'CPA_MANAGER_DATA_KEY_PATH',
  'CPA_MANAGER_CONFIG', 'CPA_MANAGER_DATA_KEY_FILE', 'CPAMP_PUBLIC_ORIGIN',
  'CPAMP_UPGRADE_WORKER_SOCKET', 'CPAMP_UPGRADE_SOURCE_ROOT',
  'CPAMP_UPGRADE_CPA_ROOT', 'CPAMP_UPGRADE_CPA_AUTH_ROOT',
  'CPAMP_UPGRADE_CPA_VERSION', 'CPAMP_LEGACY_ROOT', 'CPAMP_RUNTIME_DATA_DIR',
  'CPAMP_STORAGE_ID',
  'CPA_UPSTREAM_URL', 'HTTP_ADDR', 'PANEL_PATH', 'CPA_MANAGEMENT_KEY_FILE',
  'CPA_CONFIG_PATH', 'CPAMP_RUNTIME_TOKEN_FILE', 'HOST', 'PORT', 'TZ',
]);
const forbiddenSecretEnvReads = new Set([
  'CPA_MANAGEMENT_KEY', 'CPA_MANAGER_ADMIN_KEY', 'CPA_MANAGER_DATA_KEY',
]);
const allowedEnvPresenceChecks = new Set(['CPA_MANAGER_DATA_KEY', 'CPAMP_LEGACY_ROOT', 'CPA_MANAGEMENT_KEY']);
const isAllowedInheritedEnvKey = key => (
  !forbiddenSecretEnvReads.has(key) &&
  Array.isArray(s.allowedInheritedEnvKeys) &&
  s.allowedInheritedEnvKeys.includes(key)
);

const parsePublish = spec => {
  if (spec.startsWith('[')) {
    const m = spec.match(/^\[([^\]]+)\]:(\d+):(\d+)$/);
    if (!m) throw new Error('Invalid IPv6 --publish: ' + spec);
    return { ip: m[1], port: m[2], proto: m[3] + '/tcp' };
  }
  const parts = spec.split(':');
  if (parts.length === 3) return { ip: parts[0], port: parts[1], proto: parts[2] + '/tcp' };
  if (parts.length === 2) return { ip: '', port: parts[0], proto: parts[1] + '/tcp' };
  throw new Error('Invalid --publish: ' + spec);
};
const parseMount = value => {
  const parts = value.split(',');
  const fields = {};
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx > 0) fields[part.slice(0, idx)] = part.slice(idx + 1);
  }
  const readonly = parts.includes('readonly') || parts.includes('ro');
  return { type: fields.type, src: fields.src, dst: fields.dst, readonly };
};
const formatGoEnvKeysTemplate = entries => {
  const goQuote = str => {
    let outStr = '"';
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      if (ch === '\\') outStr += '\\\\';
      else if (ch === '"') outStr += '\\"';
      else if (ch === '\n') outStr += '\\n';
      else if (ch === '\r') outStr += '\\r';
      else if (ch === '\t') outStr += '\\t';
      else if (cp < 0x20 || cp === 0x7f) outStr += '\\x' + cp.toString(16).padStart(2, '0');
      else outStr += ch;
    }
    return outStr + '"';
  };
  if (!entries || entries.length === 0) return 'X';
  return entries.map(entry => {
    const eq = entry.indexOf('=');
    if (eq < 0) return 'MALFORMED';
    return 'KEY:' + goQuote(entry.slice(0, eq));
  }).join('\n') + '\nX';
};
const format = (c, t) => {
  if (t === '{{.Id}}') return c.id;
  if (t === '{{.Id}}|{{.State.Running}}') return c.id + '|' + c.running;
  if (t.includes('json .Config.Entrypoint')) return c.processConfig || '["/usr/local/bin/cpamp-launcher"]|null|""';
  if (t.includes('len .HostConfig.CapAdd')) return [Boolean(c.privileged), 0, 0, 0, '', 'private', 0].join('|');
  if (t.includes('println .Source')) return c.mounts.filter(m => m.type === 'bind').map(m => m.src).join('\n');
  if (t === '{{.Image}}') return c.image;
  if (t === '{{.Config.Image}}') return c.imageRef;
  if (t === '{{.State.Running}}') return String(c.running);
  if (t === '{{.State.Running}}|X') {
    if (s.failTargetRunningInspect === c.id) {
      exit(7, '', 'Synthetic running-state inspect failure\n');
    }
    return String(c.running) + '|X';
  }
  if (t === '{{.HostConfig.Privileged}}') return String(Boolean(c.privileged));
  if (t === '{{.HostConfig.NetworkMode}}') return c.networkMode || c.networks[0] || 'bridge';
  if (t === '{{.HostConfig.RestartPolicy.Name}}:{{.HostConfig.RestartPolicy.MaximumRetryCount}}') {
    const rp = c.restartPolicy || { name: 'no', maxRetryCount: 0 };
    return (rp.name || '') + ':' + String(rp.maxRetryCount || 0);
  }
  if (t.includes('.Config.Labels')) {
    const key = t.match(/index \.Config\.Labels "([^"]+)"/)[1];
    return c.labels[key] || '';
  }
  if (t === '{{range .Config.Env}}{{$k := index (split . "=") 0}}{{if eq $k .}}MALFORMED{{else}}{{printf "KEY:%q" $k}}{{end}}{{"\\n"}}{{end}}X') {
    if (s.failContainerEnvKeysInspect === c.id) {
      exit(7, '', 'Synthetic container env keys inspect failure\n');
    }
    const entries = Array.isArray(c.rawEnvEntries)
      ? c.rawEnvEntries
      : Object.entries(c.env || {}).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + v);
    return formatGoEnvKeysTemplate(entries);
  }
  if (t.includes('.Config.Env')) {
    const key = t.match(/\) "([^"]+)"/)[1];
    if (t.includes('println "1"')) {
      if (!allowedEnvPresenceChecks.has(key)) {
        throw new Error('Unapproved env presence check: ' + key);
      }
      if (s.failEnvInspectFor && s.failEnvInspectFor.containerID === c.id && s.failEnvInspectFor.key === key) {
        exit(7, '', 'Synthetic env presence inspect failure\n');
      }
      const hasVal = Array.isArray(c.rawEnvEntries)
        ? c.rawEnvEntries.some(entry => entry.startsWith(key + '=') && entry !== key + '=')
        : (c.env[key] !== undefined && c.env[key] !== '');
      return t.endsWith('X') ? (hasVal ? '1\nX' : 'X') : (hasVal ? '1' : '');
    }
    if (t.endsWith('X')) {
      if (!allowedEnvValueReads.has(key) && !isAllowedInheritedEnvKey(key)) {
        throw new Error('Unapproved env read: ' + key);
      }
      if (s.failEnvInspectFor && s.failEnvInspectFor.containerID === c.id && s.failEnvInspectFor.key === key) {
        exit(7, '', 'Synthetic env inspect failure\n');
      }
      if (Array.isArray(c.rawEnvEntries)) {
        const matches = c.rawEnvEntries.filter(entry => entry.startsWith(key + '='));
        return matches.length > 0 ? matches.join('\n') + '\nX' : 'X';
      }
      if (Object.prototype.hasOwnProperty.call(c.env, key) && c.env[key] !== undefined) {
        return key + '=' + c.env[key] + '\nX';
      }
      return 'X';
    }
    if (!allowedEnvValueReads.has(key) && !isAllowedInheritedEnvKey(key)) {
      throw new Error('Unapproved env read: ' + key);
    }
    return c.env[key] !== undefined && c.env[key] !== '' ? key + '=' + c.env[key] : '';
  }
  if (t.includes('.HostConfig.Tmpfs')) {
    if (s.failTmpfsInspectFor === c.id) {
      exit(7, '', 'Synthetic tmpfs inspect failure\n');
    }
    return Object.keys(c.tmpfs || {}).join('\n');
  }
  if (t.includes('range .Mounts')) {
    const dashEmptySrc = t.includes('if .Source');
    return c.mounts.map(m => [
      m.type,
      m.type === 'volume' ? (m.name || m.src || '-') : '-',
      m.src ? m.src : (dashEmptySrc ? '-' : ''),
      m.dst,
      String(!m.readonly),
    ].join('\t')).join('\n');
  }
  if (t.includes('.NetworkSettings.Ports') || t.includes('.HostConfig.PortBindings')) {
    if (t.includes('.NetworkSettings.Ports') && !c.running) return '';
    if (t.includes('%s\\t%s\\t%s') || t.includes('%s\t%s\t%s')) {
      const hostBindings = c.portBindings ?? c.ports;
      return hostBindings.map(p => (p.proto || '18317/tcp') + '\t' + (p.ip || '') + '\t' + p.port).join('\n');
    }
    if (t.includes('%s=')) {
      const hostBindings = c.portBindings ?? c.ports;
      return hostBindings.map(p => (p.proto || '18317/tcp') + '=' + (p.ip || '0.0.0.0') + ':' + p.port + ';').join('');
    }
    const sourceList = t.includes('.NetworkSettings.Ports') ? c.ports : (c.portBindings ?? c.ports);
    const bindings = sourceList.filter(p => (p.proto || '18317/tcp') === '18317/tcp');
    if (t.includes('%s:%s;')) {
      const publishAllPrefix = t.includes('if .HostConfig.PublishAllPorts') && c.publishAllPorts ? 'publish-all;' : '';
      return publishAllPrefix + bindings.map(p => p.ip + ':' + p.port + ';').join('');
    }
    const fallbackZero = t.includes('else}}0.0.0.0');
    return bindings.map(p => (fallbackZero ? (p.ip || '0.0.0.0') : p.ip) + '\t' + p.port).join('\n');
  }
  if (t.includes('index .NetworkSettings.Networks')) {
    const name = t.match(/Networks "([^"]+)"/)[1];
    return c.networks.includes(name) ? 'yes' : '';
  }
  if (t === '{{range .HostConfig.ExtraHosts}}{{println .}}{{end}}') return (c.extraHosts || []).join('\n');
  if (t === '{{range $name,$n := .NetworkSettings.Networks}}{{println $name}}{{end}}') return (c.networks || []).join('\n');
  if (t.includes('range $name,$network := .NetworkSettings.Networks')) return c.networks.join('\n');
  throw new Error('Unknown inspect format: ' + t);
};

if (args[0] === 'ps') {
  const filters = values('--filter');
  const allContainers = Object.values(s.containers).filter(Boolean);
  const runningOnly = !args.includes('-a') && !args.includes('-aq');
  if (!filters.length) return out(allContainers.filter(c => !runningOnly || c.running).map(c => c.id).join('\n'));
  const idFilter = filters.find(f => f.startsWith('id='));
  if (idFilter) {
    if (s.failIdPsQuery) refuse('Synthetic docker ps id query error');
    const targetId = idFilter.slice('id='.length);
    const matches = allContainers.filter(c => c.id === targetId && (!runningOnly || c.running)).map(c => c.id);
    out(matches.join('\n'));
  }
  const opFilter = filters.find(f => f.startsWith('label=dev.cpamp.upgrade.operation='));
  if (opFilter) {
    const opVal = opFilter.slice('label=dev.cpamp.upgrade.operation='.length);
    if (s.failOpPsQuery) refuse('Synthetic docker ps error');
    const matches = allContainers
      .filter(c => c.labels && c.labels['dev.cpamp.upgrade.operation'] === opVal && (!runningOnly || c.running || s.forceStillRunningInOpPs))
      .map(c => c.id);
    out(matches.join('\n'));
  }
  const projFilter = filters.find(f => f.startsWith('label=com.docker.compose.project='));
  if (projFilter && filters.length === 1) {
    if (s.failProjectPsQuery) refuse('Synthetic docker ps project query error');
    const proj = projFilter.slice('label=com.docker.compose.project='.length);
    const matches = allContainers.filter(c => c.labels && c.labels['com.docker.compose.project'] === proj && (!runningOnly || c.running)).map(c => c.id);
    out(matches.join('\n'));
  }
  if (args.some(a => a === 'label=com.docker.compose.service=cli-proxy-api')) out(s.cpaID || '');
  if (args.some(a => a === 'label=com.docker.compose.service=cpa-manager-plus')) out(s.ambiguous ? s.managerID + '\n' + s.cpaID : s.managerID);
  throw new Error('Unknown container discovery');
}
if (args[0] === 'inspect') {
  const c = container(args.at(-1));
  if (!c) refuse('Error: No such object: ' + args.at(-1));
  const fmt = args.includes('--format') ? opt('--format') : '';
  if (
    fmt === '{{.State.Running}}' &&
    c.id === s.targetID &&
    s.stopTargetAfterCanonicalPolls &&
    (s.canonicalRoutePolls || 0) >= s.stopTargetAfterCanonicalPolls
  ) {
    c.running = false;
  }
  out(fmt ? format(c, fmt) : '[]');
}
if (args[0] === 'image' && args[1] === 'inspect') {
  const ref = args.at(-1);
  const image = s.images[ref];
  if (!image) refuse('No synthetic image');
  const t = opt('--format');
  if (t === '{{.Id}}') out(image.id);
  if (t === '{{range .Config.Env}}{{$k := index (split . "=") 0}}{{if eq $k .}}MALFORMED{{else}}{{printf "KEY:%q" $k}}{{end}}{{"\\n"}}{{end}}X') {
    if (s.failImageEnvKeysInspect) refuse('Synthetic image env keys inspect failure');
    if (s.emptyImageEnvKeysRawOutput) out('');
    const imgEntries = Array.isArray(image.envEntries)
      ? image.envEntries
      : (Array.isArray(image.envKeys) ? image.envKeys.map(k => k + '=1') : ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin']);
    out(formatGoEnvKeysTemplate(imgEntries));
  }
  if (t.includes('json .Config.Entrypoint')) out('["/usr/local/bin/cpamp-launcher"]|null|""');
  const key = t.match(/index \.Config\.Labels "([^"]+)"/)[1];
  out(image.labels[key] || '');
}
if (args[0] === 'pull') {
  const ref = args[1];
  if (!s.pullable[ref]) refuse('Pull failed');
  s.images[ref] = s.pullable[ref];
  s.images[s.pullable[ref].id] = s.pullable[ref];
  out('Synthetic image prefetched');
}
if (args[0] === 'volume') {
  const name = args.at(-1);
  if (args[1] === 'create' && s.unlinkLockPidAndFailOnce) {
    s.unlinkLockPidAndFailOnce = false;
    if (s.stateDirForLockCheck) {
      fs.rmSync(s.stateDirForLockCheck + '/.lock/pid', { force: true });
    }
    refuse('Synthetic interruption before lock pid persistence');
  }
  if (args[1] === 'create') recordMutationLock();
  if (args[1] === 'create') { s.volumes[name] = { operation: opt('--label').split('=')[1] }; out(name); }
  if (!s.volumes[name]) refuse('No synthetic volume');
  out(args.includes('--format') ? (s.volumes[name].operation || '') : '[]');
}
if (args[0] === 'network') {
  if (args[1] === 'inspect') {
    const ref = args.at(-1);
    const alias = s.networkAliases ? s.networkAliases[ref] : undefined;
    const resolved = alias !== undefined ? alias : (s.networks.includes(ref) ? ref : undefined);
    if (resolved === undefined) refuse('No synthetic network');
    if (args.includes('--format')) {
      if (opt('--format') !== '{{.Name}}') throw new Error('Unexpected network inspect format: ' + opt('--format'));
      out(resolved);
    }
    out('[]');
  }
  if (args[1] === 'connect') {
    if (s.failConnectOnce) { s.failConnectOnce = false; refuse('Synthetic network interruption'); }
    recordMutationLock();
    const c = container(args.at(-1));
    if (!c) refuse('No synthetic container');
    if (!c.networks.includes(args[2])) c.networks.push(args[2]);
    out();
  }
}
if (args[0] === 'run') {
  recordMutationLock();
  if (opt('--network') !== 'none') throw new Error('Offline upgrade CLI must run with --network none');
  if (opt('--user') !== '0:0') throw new Error('Offline upgrade CLI must run with --user 0:0');
  const entry = opt('--entrypoint');
  const mounts = values('--mount').map(parseMount);
  if (mounts.some(m => m.dst === '/legacy' || m.dst.startsWith('/legacy/'))) throw new Error('Forbidden /legacy mount');
  if (entry === '/usr/local/bin/cpamp-launcher') {
    if (!s.allowSingleBindMode) throw new Error('Unexpected cpamp-launcher run outside single-bind mode');
    const cmdIdx = args.indexOf('storage-check');
    if (cmdIdx < 0) throw new Error('Unexpected cpamp-launcher subcommand: ' + args.join(' '));
    if (mounts.length !== 1 || mounts[0].dst !== '/data' || mounts[0].type !== 'bind' || mounts[0].readonly) {
      throw new Error('storage-check must mount only RW bind /data: ' + JSON.stringify(mounts));
    }
    const dataSrc = mounts[0].src;
    const scArgs = args.slice(cmdIdx + 1);
    const scOpt = flag => { const idx = scArgs.indexOf(flag); return idx >= 0 ? scArgs[idx + 1] : undefined; };
    if (scOpt('--data-dir') !== '/data') throw new Error('storage-check must target /data');
    s.storageCheckCalls = s.storageCheckCalls || [];
    s.storageCheckCalls.push({ dataSrc, scArgs });
    if (s.failStorageCheck) {
      save();
      exit(1, '', JSON.stringify({ ok: false, dataDir: '/data', error: s.failStorageCheck }) + '\n');
    }
    const idFile = dataSrc + '/.cpamp-storage-id';
    const expectID = scOpt('--expect-storage-id') || '';
    let currentID = fs.existsSync(idFile) ? fs.readFileSync(idFile, 'utf8').trim() : '';
    if (scArgs.includes('--init-storage-id') && expectID && currentID && currentID !== expectID) {
      save();
      exit(1, '', JSON.stringify({ ok: false, dataDir: '/data', error: 'storage identity mismatch' }) + '\n');
    }
    const entries = fs.readdirSync(dataSrc);
    const selfInitOnly = entries.length === 1 &&
      entries[0] === '.cpamp-storage-id' &&
      scArgs.includes('--init-storage-id') &&
      Boolean(expectID) &&
      currentID === expectID;
    if (scArgs.includes('--require-empty') && entries.length > 0 && !selfInitOnly) {
      save();
      exit(1, '', JSON.stringify({ ok: false, dataDir: '/data', error: 'data directory /data is not empty' }) + '\n');
    }
    let initialized = false;
    if (scArgs.includes('--init-storage-id')) {
      if (!currentID) {
        currentID = expectID || 'cpamp-storage-' + 'a'.repeat(32);
        fs.writeFileSync(idFile, currentID + '\n', { mode: 0o644 });
        initialized = true;
      }
    } else if (expectID) {
      if (!currentID || currentID !== expectID) {
        save();
        exit(1, '', JSON.stringify({ ok: false, dataDir: '/data', error: 'storage identity mismatch' }) + '\n');
      }
    }
    out(JSON.stringify({ ok: true, dataDir: '/data', storageId: currentID, storageIdInitialized: initialized }));
  }
  if (entry !== '/usr/local/bin/cpa-manager-plus') throw new Error('Unexpected entrypoint');
  const srcMount = mounts.find(m => m.dst === '/upgrade/source');
  const dataMount = mounts.find(m => m.dst === '/data');
  const backupMount = mounts.find(m => m.dst === '/upgrade/backup');
  if (!srcMount || !srcMount.readonly) throw new Error('Offline source mount must be read-only');
  const validDataMount = dataMount && !dataMount.readonly && (
    dataMount.type === 'volume' || (s.allowSingleBindMode && dataMount.type === 'bind')
  );
  if (!validDataMount) throw new Error('Offline /data mount invalid');
  if (!backupMount || backupMount.readonly || backupMount.type !== 'volume') throw new Error('Offline /upgrade/backup mount must be RW volume');
  const upIdx = args.indexOf('upgrade');
  const subcommand = args[upIdx + 1];
  const subArgs = args.slice(upIdx + 2);
  if (subArgs.some(a => a.startsWith('--acknowledge'))) throw new Error('Forbidden silent acknowledgement flag');
  const subOpt = flag => { const idx = subArgs.indexOf(flag); return idx >= 0 ? subArgs[idx + 1] : undefined; };
  const srcVer = subOpt('--source-version');
  if (srcVer !== undefined && !/^v?1\.14\.(0|[1-9][0-9]{0,2})$/.test(srcVer)) {
    save(); exit(1);
  }
  if (subcommand === 'preflight') {
    if (subOpt('--legacy') !== '/upgrade/source' || subOpt('--target-dir') !== '/data' || subOpt('--target') !== undefined) {
      throw new Error('Invalid upgrade preflight flags: ' + subArgs.join(' '));
    }
    save(); exit(s.exitCodes.preflight || 0);
  }
  if (subcommand === 'run') {
    if (subOpt('--legacy') !== '/upgrade/source' || subOpt('--target') !== '/data' || subOpt('--bundle') !== '/upgrade/backup/bundle' || subOpt('--target-dir') !== undefined) {
      throw new Error('Invalid upgrade run flags: ' + subArgs.join(' '));
    }
    const code = s.exitCodes.run || 0;
    if (code === 0) {
      s.backupVerified = true;
      if (!s.operationStage) {
        s.operationStage = 'copy_in';
        s.copyInMaterializations = (s.copyInMaterializations || 0) + 1;
      }
      if (s.allowSingleBindMode && dataMount.type === 'bind') {
        fs.writeFileSync(dataMount.src + '/usage.sqlite', 'synthetic-v2-db');
      }
    }
    save(); exit(code);
  }
  if (subcommand === 'reconcile') {
    if (subOpt('--legacy') !== '/upgrade/source' || subOpt('--target') !== '/data' || subOpt('--bundle') !== '/upgrade/backup/bundle' || !subArgs.includes('--json')) {
      throw new Error('Invalid upgrade reconcile flags: ' + subArgs.join(' '));
    }
    if (!s.backupVerified) throw new Error('Reconcile requires verified backup from upgrade run');
    const code = s.exitCodes.reconcile || 0;
    if (code === 0) {
      s.operationStage = 'reconcile';
      out(JSON.stringify({
        preflight: { ready: true },
        report: { recorded: true, stage: 'reconcile', unacknowledgedDays: [] },
      }));
    }
    if (code === 1) {
      const preflightReady = s.reconcilePreflightReady !== false;
      const errorCode = s.reconcileErrorCode !== undefined ? s.reconcileErrorCode : 'upgrade_reconcile_mismatch';
      const responseBody = { preflight: { ready: preflightReady } };
      if (preflightReady && errorCode) {
        responseBody.report = {
          recorded: false,
          unacknowledgedDays: errorCode === 'upgrade_reconcile_mismatch' ? ['2026-04-01'] : [],
        };
        responseBody.error = errorCode + ': synthetic reconcile refusal';
        responseBody.errorCode = errorCode;
      } else if (preflightReady) {
        responseBody.error = 'synthetic untyped reconcile refusal';
      }
      save();
      exit(1, JSON.stringify(responseBody) + '\n', '');
    }
    save(); exit(code);
  }
  throw new Error('Unexpected upgrade subcommand: ' + subcommand);
}
if (args[0] === 'create') {
  const labels = Object.fromEntries(values('--label').map(l => { const eq = l.indexOf('='); return [l.slice(0, eq), l.slice(eq + 1)]; }));
  const rawMounts = values('--mount').map(parseMount);
  const hasFullVolumeTopology = ['/data', '/runtime', '/upgrade/backup'].every(dst => {
    const m = rawMounts.find(x => x.dst === dst);
    if (!m || m.type !== 'volume' || !s.volumes[m.src]) return false;
    return dst === '/upgrade/backup' ? m.readonly : !m.readonly;
  }) && rawMounts.some(x => x.dst === '/upgrade/source' && x.readonly);
  const hasSingleBindTopology = Boolean(s.allowSingleBindMode) &&
    !rawMounts.some(x => x.dst === '/runtime') &&
    (() => {
      const d = rawMounts.find(x => x.dst === '/data');
      const b = rawMounts.find(x => x.dst === '/upgrade/backup');
      const src = rawMounts.find(x => x.dst === '/upgrade/source');
      return Boolean(d && d.type === 'bind' && !d.readonly && b && b.type === 'volume' && s.volumes[b.src] && b.readonly && src && src.readonly);
    })();
  const normalizeBind = m => (
    m.type === 'bind' && s.daemonBindPrefix && (hasFullVolumeTopology || hasSingleBindTopology) && !m.src.startsWith(s.daemonBindPrefix + '/')
      ? { ...m, src: s.daemonBindPrefix + m.src }
      : m
  );
  const mounts = rawMounts.map(normalizeBind);
  if (labels['dev.cpamp.upgrade.mount-probe']) {
    if (opt('--network') !== 'none') throw new Error('Mount probe must use --network none');
    if (!hasFullVolumeTopology && !hasSingleBindTopology) throw new Error('Mount probe must match target topology');
    if (mounts.filter(m => m.dst.startsWith('/upgrade/')).some(m => !m.readonly)) {
      throw new Error('Mount probe /upgrade/* mounts must all be read-only');
    }
    const probeID = '7'.repeat(64);
    s.containers.mountProbe = {
      id: probeID, name: '', image: args.at(-1), imageRef: args.at(-1), running: false, privileged: false,
      networkMode: 'none', labels, mounts, networks: ['none'], env: {}, ports: [],
    };
    out(probeID);
  }
  if (s.failTargetCreateOnce) { s.failTargetCreateOnce = false; refuse('Synthetic target create interruption'); }
  recordMutationLock();
  const name = opt('--name');
  if (container(name)) refuse('Synthetic name exists');
  const ports = values('--publish').map(parsePublish);
  const createdImg = args.at(-1);
  const shippingImageDefaultEnv = {
    USAGE_DATA_DIR: '/data',
    CPA_UPSTREAM_URL: 'http://127.0.0.1:8317',
    USAGE_COLLECTOR_MODE: 'auto',
    USAGE_RESP_QUEUE: 'usage',
    USAGE_RESP_POP_SIDE: 'right',
    USAGE_BATCH_SIZE: '100',
    USAGE_POLL_INTERVAL_MS: '500',
    USAGE_QUERY_LIMIT: '50000',
    USAGE_CORS_ORIGINS: '*',
  };
  s.containers.target = {
    id: s.targetID, name, image: createdImg, imageRef: createdImg, running: false, privileged: args.includes('--privileged'),
    restartPolicy: { name: opt('--restart') || 'no', maxRetryCount: 0 },
    networkMode: opt('--network'), extraHosts: values('--add-host'), labels, mounts, networks: [opt('--network')],
    env: {
      ...shippingImageDefaultEnv,
      ...Object.fromEntries(values('--env').map(v => { const eq = v.indexOf('='); return [v.slice(0, eq), v.slice(eq + 1)]; })),
    },
    ports,
  };
  out(s.targetID);
}
if (args[0] === 'update') {
  recordMutationLock();
  if (args.length !== 4 || args[1] !== '--restart') throw new Error('Unexpected docker update flags: ' + args.join(' '));
  const c = container(args[3]);
  if (!c) refuse('No synthetic container');
  if (c.labels['dev.cpamp.upgrade.mount-probe']) throw new Error('Mount probe must never be updated');
  if (s.startOriginalOnUpdate === c.id) {
    s.startOriginalOnUpdate = '';
    c.running = true;
  }
  const spec = args[2];
  if (spec.startsWith('on-failure:')) {
    c.restartPolicy = { name: 'on-failure', maxRetryCount: Number(spec.split(':')[1] || 0) };
  } else {
    c.restartPolicy = { name: spec, maxRetryCount: 0 };
  }
  out(c.id);
}
if (args[0] === 'container' && args[1] === 'rm') {
  if (args.length !== 3) throw new Error('Unexpected container rm flags: ' + args.join(' '));
  const probe = s.containers.mountProbe;
  if (probe && probe.id === args[2] && !probe.running && probe.labels['dev.cpamp.upgrade.mount-probe']) {
    delete s.containers.mountProbe;
    out(probe.id);
  }
  const target = s.containers.target;
  if (s.allowSingleBindMode && target && target.id === args[2] && !target.running) {
    delete s.containers.target;
    out(target.id);
  }
  throw new Error('Forbidden container rm target: ' + args[2]);
}
if (args[0] === 'stop' || args[0] === 'start') {
  recordMutationLock();
  const c = container(args.at(-1));
  if (!c) refuse('No synthetic service');
  if (c.labels['dev.cpamp.upgrade.mount-probe']) throw new Error('Mount probe must never be started or stopped');
  if (args[0] === 'stop' && s.failStopContainerOnce === c.id) {
    s.failStopContainerOnce = '';
    refuse('Synthetic stop interruption');
  }
  if (args[0] === 'start' && s.failStartContainerOnce === c.id) {
    s.failStartContainerOnce = '';
    refuse('Synthetic start interruption');
  }
  c.running = args[0] === 'start';
  out(c.id);
}
if (args[0] === 'exec') {
  const c = container(args[1]);
  if (!c || !c.running) refuse('Target container is not running');
  const cmd = args.slice(2);
  if (cmd[0] === 'wget') {
    if (cmd.includes('--spider')) refuse('HEAD/spider probe rejected; use GET');
    const url = cmd.at(-1);
    if (url === 'http://127.0.0.1:9082/internal/routing/fresh') {
      s.canonicalRoutePolls = (s.canonicalRoutePolls || 0) + 1;
      if (s.canonicalReadyAfterPolls && s.canonicalRoutePolls <= s.canonicalReadyAfterPolls) {
        save(); exit(1);
      }
      if (s.operationStage === 'complete' && s.committedControlPath && !s.hideFreshControlRoute) {
        out(goJSON({
          installationId: 'inst-1', generation: 'gen-1', operationId: 'op-1', revision: 1,
          target: s.freshRouteTarget ?? s.committedControlPath, committed: s.freshRouteCommitted !== false,
        }));
      }
      save(); exit(1);
    }
    if (url.endsWith('/api/v2/bootstrap/identity')) {
      s.identityRoutePolls = (s.identityRoutePolls || 0) + 1;
      if (s.canonicalReadyAfterPolls && s.identityRoutePolls <= s.canonicalReadyAfterPolls) {
        save(); exit(1);
      }
      const expected = s.committedControlPath ? 'http://127.0.0.1:18317' + s.committedControlPath + '/api/v2/bootstrap/identity' : '';
      if (s.operationStage === 'complete' && url === expected && !s.identityProbeFails) out('{}');
      save(); exit(1);
    }
    s.readinessPolls = (s.readinessPolls || 0) + 1;
    if (s.targetUnready || (s.readyAfterPolls && s.readinessPolls <= s.readyAfterPolls)) {
      save(); exit(1);
    }
    // Unfinished upgrade: /.well-known/cpamp-bootstrap/ui is 200 OK while /health legitimately returns 503.
    if (url === 'http://127.0.0.1:18317/.well-known/cpamp-bootstrap/ui') {
      if (s.operationStage !== 'complete' && !s.forgedHealthOnly) out('');
      save(); exit(1);
    }
    if (url === 'http://127.0.0.1:18317/health') {
      if (s.operationStage === 'complete' || s.forgedHealthOnly) out('');
      save(); exit(1);
    }
    save(); exit(1);
  }
  if (cmd[0] === '/usr/local/bin/cpa-manager-plus' && cmd[1] === 'upgrade' && cmd[2] === 'status') {
    if (cmd[cmd.indexOf('--db-path') + 1] !== '/data/usage.sqlite') throw new Error('Unexpected status --db-path');
    if (s.statusTransientFailures && s.statusTransientFailures > 0) {
      s.statusTransientFailures -= 1;
      save(); exit(2);
    }
    if (!s.operationStage) {
      out(cmd.includes('--json') ? JSON.stringify({ recorded: false }) : 'no upgrade operation recorded');
    }
    if (cmd.includes('--json')) {
      out(goJSON({
        recorded: true,
        operation: {
          stage: s.operationStage,
          domainsDone: ['source_copy'],
          routingCommitted: Boolean(s.committedControlPath),
          controlBasePath: s.committedControlPath || '',
        },
      }));
    }
    out('stage: ' + s.operationStage + '\ndomains done: source_copy');
  }
  if (cmd[0] === '/usr/local/bin/cpa-manager-plus' && cmd[1] === 'access' && cmd[2] === 'show') {
    if (cmd[cmd.indexOf('--db-path') + 1] !== '/data/usage.sqlite') throw new Error('Unexpected access show --db-path');
    if (s.accessShowFails) refuse('Cannot read access configuration');
    if (s.committedExternalCpaUrl) {
      out('Console control path: ' + (s.committedControlPath || '/cpamp') + '\nConfigured External CPA base (direct): ' + s.committedExternalCpaUrl);
    }
    out('Inference routing: active in Ingress\nInference base: /inference');
  }
  if (cmd[0] === 'nc' && cmd[1] === '-z') {
    const host = cmd[cmd.length - 2];
    if (host === 'host.docker.internal' && !(c.extraHosts || []).includes('host.docker.internal:host-gateway')) {
      save(); exit(1);
    }
    if (s.failExternalCpaFromCompose && c.id === s.composeID) {
      save(); exit(1);
    }
    out('');
  }
  throw new Error('Unexpected docker exec command: ' + cmd.join(' '));
}
if (args[0] === 'context' && args[1] === 'inspect') out(s.contextHost || 'unix:///synthetic/docker.sock');
if (args[0] === 'compose') {
  if (!s.allowSingleBindMode) throw new Error('Unexpected docker compose call outside single-bind mode');
  if (args[1] === 'version') out('Docker Compose version v2.30.3');
  let i = 1;
  const composeFiles = [];
  let projectName = '';
  let envFile = '';
  while (i < args.length) {
    if (args[i] === '-f') { composeFiles.push(args[i + 1]); i += 2; continue; }
    if (args[i] === '--project-name') { projectName = args[i + 1]; i += 2; continue; }
    if (args[i] === '--env-file') { envFile = args[i + 1]; i += 2; continue; }
    break;
  }
  const sub = args.slice(i);
  s.composeCalls = s.composeCalls || [];
  s.composeCalls.push({ composeFiles, projectName, envFile, sub, seenEnv: callEnv });
  const parsedEnv = {};
  if (envFile && fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const eq = line.indexOf('=');
      const k = line.slice(0, eq);
      let v = line.slice(eq + 1);
      if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
        const body = v.slice(1, -1);
        let unescaped = '';
        for (let idx = 0; idx < body.length; idx++) {
          if (body[idx] === '\\' && idx + 1 < body.length && (body[idx + 1] === '\\' || body[idx + 1] === '"' || body[idx + 1] === '$')) {
            unescaped += body[idx + 1];
            idx++;
          } else {
            unescaped += body[idx];
          }
        }
        v = unescaped;
      } else if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) {
        v = v.slice(1, -1).replace(/\\'/g, "'");
      }
      parsedEnv[k] = v;
    }
  }
  const effectiveVar = key => Object.prototype.hasOwnProperty.call(callEnv, key) ? callEnv[key] : (parsedEnv[key] ?? '');
  for (const cf of composeFiles) {
    if (!fs.existsSync(cf)) refuse('Missing compose file: ' + cf);
  }
  const overrideFile = composeFiles.find(cf => cf.endsWith('compose.handoff.override.yml'));
  const overrideText = overrideFile ? fs.readFileSync(overrideFile, 'utf8') : '';
  const parseOverrideLabels = () => {
    const res = { 'com.docker.compose.project': projectName, 'com.docker.compose.service': 'cpa-manager-plus' };
    const opMatch = overrideText.match(/dev\.cpamp\.upgrade\.operation:\s*'([^']*)'/);
    if (opMatch) res['dev.cpamp.upgrade.operation'] = opMatch[1].replace(/''/g, "'").replace(/\$\$/g, '$');
    return res;
  };
  const parseOverrideExtraHosts = () => {
    return overrideText.includes('host.docker.internal:host-gateway') ? ['host.docker.internal:host-gateway'] : [];
  };
  const parseOverridePorts = () => {
    const pubPort = effectiveVar('CPAMP_PUBLIC_PORT') || '18317';
    if (!overrideText.includes('ports: !override')) {
      return [{ ip: '0.0.0.0', port: pubPort, proto: '18317/tcp', wildcard: true }];
    }
    const matches = [...overrideText.matchAll(/- '(\[[^\]]+\]|[^:']+):(\d+):18317'/g)];
    return matches.map(m => ({ ip: m[1].replace(/^\[|\]$/g, ''), port: m[2], proto: '18317/tcp' }));
  };
  const parseOverrideEnv = () => {
    const res = {
      CPAMP_STORAGE_ID: effectiveVar('CPAMP_STORAGE_ID'),
      CPAMP_PUBLIC_ORIGIN: effectiveVar('CPAMP_PUBLIC_ORIGIN'),
      CPAMP_RUNTIME_TOKEN_FILE: '/data/runtime-secret/token',
      USAGE_DB_PATH: '/data/usage.sqlite',
      CPA_MANAGER_DATA_KEY_PATH: '/data/data.key',
      CPA_CONFIG_PATH: '/data/cpa/config.yaml',
      HOST: '127.0.0.1',
      PORT: '18318',
    };
    const tzMatch = overrideText.match(/^\s{6}TZ:\s*'([^']*)'/m);
    if (tzMatch) res.TZ = tzMatch[1].replace(/''/g, "'").replace(/\$\$/g, '$');
    for (const m of overrideText.matchAll(/^\s{6}([A-Za-z_][A-Za-z0-9_]*):\s*'\$\{([A-Za-z_][A-Za-z0-9_]*)\}'/gm)) {
      res[m[1]] = effectiveVar(m[2]);
    }
    return res;
  };
  const parseOverrideNetworks = () => {
    if (overrideText.includes('network_mode: bridge')) return { mode: 'bridge', list: ['bridge'], isBridgeMode: true };
    const topIdx = overrideText.indexOf('\nnetworks:\n');
    if (topIdx < 0) return { mode: 'bridge', list: [projectName + '_default'], isBridgeMode: false };
    const block = overrideText.slice(topIdx + '\nnetworks:\n'.length);
    const list = [];
    for (const line of block.split('\n')) {
      const m = line.match(/^  ([A-Za-z0-9._-]+):\s*$/);
      if (m) list.push(m[1]);
    }
    return { mode: list[0] || 'bridge', list, isBridgeMode: false };
  };
  const yamlQuote = v => "'" + String(v ?? '').replace(/'/g, "''").replace(/\$/g, '$$') + "'";
  if (sub[0] === 'config') {
    if (s.failComposeConfig) refuse('Synthetic compose config failure');
    if (s.realDockerBin) {
      const cp = require('node:child_process');
      const r = cp.spawnSync(s.realDockerBin, args, {
        encoding: 'utf8',
        env: { ...callEnv, DOCKER_HOST: 'unix:///nonexistent-cpamp-test.sock', PATH: s.realPath || process.env.PATH, HOME: callEnv.HOME || process.env.HOME || '/tmp' },
      });
      save();
      exit(r.status ?? 1, r.stdout || '', r.stderr || '');
    }
    const effDataDir = effectiveVar('CPAMP_DATA_DIR');
    const effSid = effectiveVar('CPAMP_STORAGE_ID');
    const effImg = effectiveVar('CPAMP_IMAGE');
    if (!effDataDir || !effSid || !effImg) {
      refuse('Incomplete compose env file');
    }
    if (s.injectForeignServiceInConfig) {
      out('services:\n  cpa-manager-plus:\n    image: ' + yamlQuote(effImg) + '\n  sidecar:\n    image: alpine:3.21');
    }
    const labels = parseOverrideLabels();
    const envs = parseOverrideEnv();
    const ports = s.injectBadPortInConfig ? [{ ip: '0.0.0.0', port: '9999', proto: '18317/tcp' }] : parseOverridePorts();
    const netCfg = parseOverrideNetworks();
    const rawComposeText = fs.readFileSync(composeFiles[0], 'utf8');
    const hasBuildBlock = /^    (?:'build'|"build"|build):/m.test(rawComposeText);
    const quotedSiblingLines = rawComposeText.match(/^    (?:"[^"]+"|'[^']+')\s*:.*$/gm) || [];
    const lines = [
      'name: ' + projectName,
      'services:',
      '  cpa-manager-plus:',
      ...(hasBuildBlock ? ['    build:', '      context: ' + yamlQuote(require('node:path').dirname(composeFiles[0]))] : []),
      ...quotedSiblingLines,
      '    environment:',
      ...Object.keys(envs).sort().map(k => '      ' + k + ': ' + yamlQuote(envs[k])),
      '    extra_hosts:',
      ...parseOverrideExtraHosts().map(eh => '      - ' + yamlQuote(eh)),
      '    image: ' + yamlQuote(effImg),
      '    labels:',
      ...(labels['dev.cpamp.upgrade.operation'] ? ['      dev.cpamp.upgrade.operation: ' + yamlQuote(labels['dev.cpamp.upgrade.operation'])] : []),
    ];
    if (netCfg.isBridgeMode) {
      lines.push('    network_mode: bridge');
    } else {
      lines.push('    networks:');
      for (const n of netCfg.list) lines.push('      ' + n + ': null');
    }
    lines.push('    ports:');
    for (const p of ports) {
      lines.push('      - mode: ingress');
      if (p.ip && !p.wildcard) lines.push('        host_ip: ' + yamlQuote(p.ip));
      lines.push('        target: 18317');
      lines.push('        published: ' + yamlQuote(p.port));
      lines.push('        protocol: tcp');
    }
    lines.push(
      '    restart: unless-stopped',
      ...(fs.readFileSync(composeFiles[0], 'utf8').match(/^    (?:entrypoint|command|user|privileged|cap_add|cap_drop|devices|security_opt|ipc|pid):.*$/gm) || []),
      '    volumes:',
      '      - type: bind',
      '        source: ' + yamlQuote(effDataDir),
      '        target: /data',
      '        bind: {}',
    );
    if (s.injectRuntimeMountInConfig) {
      lines.push('      - type: volume', '        source: bad-rt', '        target: /runtime');
    }
    if (!netCfg.isBridgeMode) {
      lines.push('networks:');
      for (const n of netCfg.list) lines.push('  ' + n + ':', '    external: true');
    }
    out(lines.join('\n'));
  }
  if (sub[0] === 'up' && (sub.includes('--no-start') || sub.includes('-d'))) {
    if (!sub.includes('--no-deps') || !sub.includes('--no-build') || sub.at(-1) !== 'cpa-manager-plus') {
      throw new Error('Expected scoped compose up --no-deps --no-build ... cpa-manager-plus, got: ' + JSON.stringify(sub));
    }
    if (s.failComposeCreateOnce) { s.failComposeCreateOnce = false; refuse('Synthetic compose create interruption'); }
    if (sub.includes('-d') && s.failComposeUpOnce) { s.failComposeUpOnce = false; refuse('Synthetic compose up interruption'); }
    recordMutationLock();
    const effDataDir = effectiveVar('CPAMP_DATA_DIR');
    const effImg = effectiveVar('CPAMP_IMAGE');
    const bindSrc = (s.daemonBindPrefix && !effDataDir.startsWith(s.daemonBindPrefix + '/'))
      ? s.daemonBindPrefix + effDataDir
      : effDataDir;
    const cid = s.composeID || 'e'.repeat(64);
    const netCfg = parseOverrideNetworks();
    const envs = parseOverrideEnv();
    const containerEnv = { ...envs, ...(s.createdEnvOverrides || {}) };
    const rawEnvEntries = Array.isArray(s.createdRawEnvAppend)
      ? [...Object.entries(containerEnv).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + v), ...s.createdRawEnvAppend]
      : undefined;
    s.containers.composeTarget = {
      id: cid,
      name: projectName + '-cpa-manager-plus-1',
      image: effImg,
      imageRef: effImg,
      running: !sub.includes('--no-start'),
      processConfig: s.createdProcessConfig,
      privileged: false,
      restartPolicy: { name: 'unless-stopped', maxRetryCount: 0 },
      networkMode: netCfg.mode,
      extraHosts: parseOverrideExtraHosts(),
      labels: parseOverrideLabels(),
      mounts: [{ type: 'bind', src: bindSrc, dst: '/data', readonly: false }],
      networks: netCfg.list,
      env: containerEnv,
      ...(rawEnvEntries ? { rawEnvEntries } : {}),
      ports: parseOverridePorts(),
    };
    out('Container ' + projectName + '-cpa-manager-plus-1 Created');
  }
  if (sub[0] === 'start') throw new Error('Start must address the verified full ID');
  if (sub[0] === 'ps' && (sub[1] === '-q' || sub[1] === '-aq') && sub[2] === 'cpa-manager-plus') {
    if (s.failAfterUnrecordedComposeCreate) {
      s.failAfterUnrecordedComposeCreate = false;
      refuse('Synthetic interruption after compose create before recording container ID');
    }
    out(s.containers.composeTarget ? s.containers.composeTarget.id : '');
  }
  throw new Error('Unexpected docker compose call: ' + JSON.stringify(sub));
}
throw new Error('Unknown synthetic Docker call: ' + JSON.stringify(args));
}
`;

const fakeDockerStandalone = `#!/usr/bin/env node
const fs = require('node:fs');
${fakeDockerHandler}
try {
  handleFakeDocker(process.argv.slice(2), process.env.CPAMP_SYNTHETIC_DOCKER_STATE, process.env);
} catch (err) {
  if (err && err.fakeDockerResult) {
    if (err.fakeDockerResult.stdout) process.stdout.write(err.fakeDockerResult.stdout);
    if (err.fakeDockerResult.stderr) process.stderr.write(err.fakeDockerResult.stderr);
    process.exit(err.fakeDockerResult.exitCode);
  }
  throw err;
}
`;

const fakeDockerDaemonSource = `const fs = require('node:fs');
const net = require('node:net');
${fakeDockerHandler}
const expectedToken = process.argv[2];
const daemonDirToClean = process.argv[3];
const server = net.createServer(socket => {
  let buf = Buffer.alloc(0);
  let handled = false;
  const tryHandle = () => {
    if (handled) return;
    let pos = 0;
    const nextField = () => {
      const idx = buf.indexOf(0, pos);
      if (idx < 0) return null;
      const val = buf.subarray(pos, idx).toString('utf8');
      pos = idx + 1;
      return val;
    };
    const token = nextField();
    if (token === null) return;
    if (token === '__PROBE__') {
      handled = true;
      socket.end('OK\\n');
      return;
    }
    if (token !== expectedToken) {
      handled = true;
      socket.destroy();
      return;
    }
    const statePath = nextField();
    const argcStr = nextField();
    if (statePath === null || argcStr === null) return;
    const argc = Number(argcStr);
    if (!Number.isInteger(argc) || argc < 0 || argc > 4096) {
      handled = true;
      socket.destroy();
      return;
    }
    const args = [];
    for (let i = 0; i < argc; i++) {
      const a = nextField();
      if (a === null) return;
      args.push(a);
    }
    const hasEnv = nextField();
    if (hasEnv === null) return;
    const callEnv = {};
    if (hasEnv === '1') {
      while (true) {
        const entry = nextField();
        if (entry === null) return;
        if (entry === '') break;
        const eq = entry.indexOf('=');
        if (eq > 0) callEnv[entry.slice(0, eq)] = entry.slice(eq + 1);
      }
    }
    handled = true;
    try {
      handleFakeDocker(args, statePath, callEnv);
      socket.end('200\\n');
    } catch (err) {
      if (err && err.fakeDockerResult) {
        const { exitCode, stdout, stderr } = err.fakeDockerResult;
        if (stderr) {
          socket.end(String(400 + exitCode) + '\\n' + stderr);
        } else {
          socket.end(String(200 + exitCode) + '\\n' + (stdout || ''));
        }
        return;
      }
      socket.end('401\\n' + (err && err.stack ? err.stack : String(err)) + '\\n');
    }
  };
  socket.on('data', chunk => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    tryHandle();
  });
  socket.on('error', () => {});
});
let exiting = false;
const cleanupAndExit = () => {
  if (exiting) return;
  exiting = true;
  try { server.close(); } catch {}
  if (daemonDirToClean) {
    try { fs.rmSync(daemonDirToClean, { recursive: true, force: true }); } catch {}
  }
  process.exit(0);
};
process.stdin.resume();
process.stdin.on('end', cleanupAndExit);
process.stdin.on('close', cleanupAndExit);
process.stdin.on('error', cleanupAndExit);
process.on('SIGTERM', cleanupAndExit);
process.on('SIGINT', cleanupAndExit);
server.on('error', cleanupAndExit);
server.listen(0, '127.0.0.1', () => process.stdout.write('READY:' + server.address().port + '\\n'));
`;

const fakeDockerTcpShim = [
  '#!/bin/bash',
  'exec 3<>"/dev/tcp/127.0.0.1/__PORT__" || exit 1',
  'if [ "${1:-}" = compose ]; then',
  '  set -f',
  '  {',
  '    printf \'%s\\0%s\\0%d\\0\' "__TOKEN__" __STATE__ "$#"',
  '    [ "$#" -eq 0 ] || printf \'%s\\0\' "$@"',
  '    printf \'1\\0\'',
  '    for _k in $(compgen -e); do',
  '      [[ "$_k" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] && printf \'%s=%s\\0\' "$_k" "${!_k}"',
  '    done',
  '    printf \'\\0\'',
  '  } >&3',
  'else',
  '  printf \'%s\\0%s\\0%d\\0\' "__TOKEN__" __STATE__ "$#" >&3',
  '  [ "$#" -eq 0 ] || printf \'%s\\0\' "$@" >&3',
  '  printf \'0\\0\' >&3',
  'fi',
  'IFS= read -r code <&3 || exit 1',
  'IFS= read -r -d \'\' resp_body <&3 || true',
  'exec 3<&-',
  '[[ "$code" =~ ^[0-9]+$ ]] && [ "$code" -ge 200 ] || exit 1',
  'if [ "$code" -ge 400 ]; then',
  '  [ -z "$resp_body" ] || printf \'%s\' "$resp_body" >&2',
  '  exit $((code - 400))',
  'fi',
  '[ -z "$resp_body" ] || printf \'%s\' "$resp_body"',
  'exit $((code - 200))',
  '',
].join('\n');

let daemonDir = '';
let daemonPort = 0;
let daemonToken = '';
let daemonProc = null;
const stopDaemon = () => {
  if (daemonProc) {
    try { daemonProc.stdin?.destroy(); } catch {}
    try { daemonProc.kill(); } catch {}
    daemonProc = null;
  }
  if (daemonDir) {
    try { rmSync(daemonDir, { recursive: true, force: true }); } catch {}
    daemonDir = '';
  }
  daemonPort = 0;
  daemonToken = '';
};
process.on('exit', stopDaemon);
const detachStartupSignalHandlers = () => {
  process.off('SIGINT', onStartupSigInt);
  process.off('SIGTERM', onStartupSigTerm);
};
const stopDaemonOnSignal = signal => {
  detachStartupSignalHandlers();
  stopDaemon();
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
};
const onStartupSigInt = () => stopDaemonOnSignal('SIGINT');
const onStartupSigTerm = () => stopDaemonOnSignal('SIGTERM');
before(async () => {
  // Catch SIGINT/SIGTERM during async daemon startup before daemon.cjs arms its
  // stdin-EOF watchdog; detach once READY arrives so synchronous spawnSync tests
  // keep SIG_DFL and terminate immediately instead of deferring signals past spawnSync.
  process.once('SIGINT', onStartupSigInt);
  process.once('SIGTERM', onStartupSigTerm);
  try {
    daemonDir = mkdtempSync(join(tmpdir(), 'cpamp-ds-'));
    daemonToken = randomBytes(16).toString('hex');
    const daemonScript = join(daemonDir, 'daemon.cjs');
    writeFileSync(daemonScript, fakeDockerDaemonSource, { mode: 0o600 });
    daemonProc = spawn(process.execPath, [daemonScript, daemonToken, daemonDir], { stdio: ['pipe', 'pipe', 'ignore'] });
    daemonProc.stdin.on('error', () => {});
    const port = await new Promise(resolveReady => {
      let buf = '';
      const timer = setTimeout(() => resolveReady(0), 5_000);
      daemonProc.stdout.on('data', chunk => {
        buf += chunk.toString('utf8');
        const m = buf.match(/READY:(\d+)\n/);
        if (m) {
          clearTimeout(timer);
          resolveReady(Number(m[1]));
        }
      });
      daemonProc.once('exit', () => {
        clearTimeout(timer);
        resolveReady(0);
      });
    });
    if (!port) {
      stopDaemon();
      return;
    }
    const probe = spawnSync(
      '/bin/bash',
      ['-c', 'exec 3<>"/dev/tcp/127.0.0.1/$1" && printf "__PROBE__\\0" >&3 && IFS= read -r r <&3 && [ "$r" = OK ]', '_', String(port)],
      { stdio: 'ignore', timeout: 2_000 },
    );
    if (probe.status !== 0) {
      stopDaemon();
      return;
    }
    daemonPort = port;
  } finally {
    detachStartupSignalHandlers();
  }
});
after(stopDaemon);

function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cpamp-v2-synthetic-'));
  const source = join(root, 'source with spaces; literal-dollar-$value');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const executableDir = join(root, 'executables');
  mkdirSync(executableDir, { mode: 0o700 });
  writeFileSync(join(executableDir, 'package.json'), '{"type":"commonjs"}\n', { mode: 0o600 });
  const statePath = join(root, 'docker-state.json');
  const bashSingleQuote = s => `'${String(s).replace(/'/g, "'\\''")}'`;
  writeFileSync(
    join(executableDir, 'docker'),
    daemonPort
      ? fakeDockerTcpShim
          .replaceAll('__PORT__', String(daemonPort))
          .replaceAll('__TOKEN__', daemonToken)
          .replaceAll('__STATE__', bashSingleQuote(statePath))
      : fakeDockerStandalone.replace('process.env.CPAMP_SYNTHETIC_DOCKER_STATE', JSON.stringify(statePath)),
    { mode: 0o700 }
  );
  writeFileSync(join(executableDir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const cpaRoot = join(root, 'synthetic-cpa');
  const cpaConfigPath = join(cpaRoot, 'config.yaml');
  const cpaAuthDir = join(cpaRoot, 'auths');
  mkdirSync(source, { mode: 0o750 });
  mkdirSync(cpaAuthDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(source, 'usage.sqlite'), 'synthetic metadata harness; not a database', { mode: 0o640 });
  writeFileSync(join(source, 'data.key'), 'synthetic-not-a-credential', { mode: 0o600 });
  writeFileSync(cpaConfigPath, 'synthetic fixture; never opened by orchestration', { mode: 0o600 });
  const manager = {
    id: managerID, name: 'synthetic-manager', image: managerImage, imageRef: 'synthetic/manager:old', running: true,
    labels: { 'com.docker.compose.project': 'synthetic-project', 'com.docker.compose.service': 'cpa-manager-plus' },
    env: {
      CPA_MANAGEMENT_KEY: 'synthetic-cpa-secret-not-for-host-state',
      CPA_MANAGER_ADMIN_KEY: 'synthetic-admin-secret-not-for-host-state',
      ...(overrides.managerEnv || {}),
    },
    mounts: overrides.managerMounts || [{
      type: overrides.bind ? 'bind' : 'volume',
      src: overrides.bind ? source : 'synthetic-manager-data',
      dst: '/data',
      readonly: false,
    }],
    networks: ['synthetic-default', 'synthetic-cpa'],
    ports: [{ ip: '0.0.0.0', port: '38684', proto: '18317/tcp' }],
  };
  const cpa = {
    id: cpaID, name: 'synthetic-cpa', image: cpaImage, imageRef: overrides.cpaImageRef ?? 'synthetic/cpa:v8.0.55', running: true,
    labels: { 'com.docker.compose.project': 'synthetic-project', 'com.docker.compose.service': 'cli-proxy-api' },
    env: {},
    mounts: overrides.cpaMounts || [
      { type: 'bind', src: cpaConfigPath, dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: cpaAuthDir, dst: '/root/.cli-proxy-api', readonly: false },
    ],
    networks: ['synthetic-cpa'],
    ports: [],
  };
  const image = { id: imageID, labels: { 'org.opencontainers.image.version': 'v2.0.0-beta.1', 'org.opencontainers.image.revision': revision } };
  const nextImage = { id: nextImageID, labels: { 'org.opencontainers.image.version': 'v2.0.0-beta.2', 'org.opencontainers.image.revision': '2'.repeat(40) } };
  const cpaLabels = overrides.cpaVersion === null ? {} : { 'org.opencontainers.image.version': overrides.cpaVersion || 'v8.0.55' };
  const managerLabels = overrides.managerLabelVersion ? { 'org.opencontainers.image.version': overrides.managerLabelVersion } : {};
  const state = {
    contextHost: overrides.contextHost || 'unix:///synthetic/docker.sock',
    managerID, cpaID, targetID, imageID,
    networks: ['synthetic-default', 'synthetic-cpa', 'extra-cpa-net'],
    containers: { manager, cpa },
    volumes: {},
    pullable: {
      'synthetic/manager:v2.0.0-beta.1': image,
      'synthetic/manager:v2.0.0-beta.2': nextImage,
    },
    images: {
      [imageID]: image,
      [nextImageID]: nextImage,
      [managerImage]: { id: managerImage, labels: managerLabels },
      [cpaImage]: { id: cpaImage, labels: cpaLabels },
    },
    calls: [],
    exitCodes: overrides.exitCodes || {},
    ambiguous: overrides.ambiguous || false,
    failConnectOnce: overrides.failConnectOnce || false,
    readyAfterPolls: overrides.readyAfterPolls || 0,
    targetUnready: overrides.targetUnready || false,
    forgedHealthOnly: overrides.forgedHealthOnly || false,
    daemonBindPrefix: overrides.daemonBindPrefix || '',
  };
  if (overrides.noCPA) { state.cpaID = ''; delete state.containers.cpa; }
  const stateDir = join(root, 'deployment-state');
  state.stateDirForLockCheck = stateDir;
  writeFileSync(statePath, JSON.stringify(state));
  const invoke = (args = [], fresh = false, options = {}) => {
    const env = { ...process.env, PATH: `${executableDir}:${dirname(process.execPath)}:${process.env.PATH}`, ...(daemonPort ? {} : { CPAMP_SYNTHETIC_DOCKER_STATE: statePath }) };
    delete env.CPAMP_PUBLIC_ORIGIN;
    if (overrides.envPublicOrigin !== undefined) env.CPAMP_PUBLIC_ORIGIN = overrides.envPublicOrigin;
    if (options.env) {
      for (const [k, v] of Object.entries(options.env)) {
        if (v === undefined) delete env[k];
        else env[k] = v;
      }
    }
    const cli = [];
    if (fresh && !args.includes('--image')) cli.push('--image', 'synthetic/manager:v2.0.0-beta.1');
    if (!options.omitStateDir) cli.push('--state-dir', options.stateDir ?? stateDir);
    cli.push(...args);
    return spawnSync('/bin/bash', [options.scriptPath ?? script, ...cli], {
      cwd: options.cwd ?? root,
      encoding: 'utf8',
      timeout: 30_000,
      env,
    });
  };
  const get = () => JSON.parse(readFileSync(statePath, 'utf8'));
  const change = update => { const next = get(); update(next); writeFileSync(statePath, JSON.stringify(next)); };
  return { root, executableDir, source, cpaRoot, cpaConfigPath, cpaAuthDir, stateDir, invoke, get, change };
}

const isProbeCreate = call => call[0] === 'create' && call.some(a => a.startsWith('dev.cpamp.upgrade.mount-probe='));
const isProbeRm = call => call[0] === 'container' && call[1] === 'rm';
const targetCreates = state => state.calls.filter(call => call[0] === 'create' && !isProbeCreate(call));
const commands = state => state.calls.filter(call => {
  if (['run', 'stop', 'start', 'rm', 'rmi', 'kill', 'update'].includes(call[0])) return true;
  if (call[0] === 'volume') return call[1] !== 'inspect';
  if (call[0] === 'create') return !isProbeCreate(call);
  if (call[0] === 'container') return !isProbeRm(call);
  return false;
});
const runs = state => state.calls.filter(call => call[0] === 'run');
const succeeded = result => assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
const manifestMap = stateDir => Object.fromEntries(
  readFileSync(join(stateDir, 'manifest'), 'utf8').trimEnd().split('\n').map(line => {
    const tab = line.indexOf('\t');
    return [line.slice(0, tab), line.slice(tab + 1)];
  }),
);

test('Managed preparation succeeds with bootstrap UI 200 while /health is 503, preserves source permissions, and outputs all three volumes', t => {
  const f = fixture(t, { bind: true });
  const beforeEntries = readdirSync(f.source).sort();
  const beforeSourceMode = statSync(f.source).mode & 0o777;
  const beforeKeyMode = statSync(join(f.source, 'data.key')).mode & 0o777;
  const result = f.invoke(['--confirm'], true);
  succeeded(result);

  const state = f.get();
  assert.deepEqual(state.calls.filter(c => c[0] === 'stop').map(c => c.at(-1)), [managerID, cpaID]);
  assert.equal(state.containers.manager.running, false);
  assert.equal(state.containers.cpa.running, false);
  assert.equal(state.containers.target.running, true);
  const target = state.containers.target;
  assert.equal(target.env.CPAMP_UPGRADE_WORKER_SOCKET, '/run/cpamp-upgrade/worker.sock');
  assert.equal(target.env.CPAMP_UPGRADE_SOURCE_ROOT, '/upgrade/source');
  assert.equal(target.env.CPAMP_LEGACY_ROOT, undefined);
  assert.equal(target.env.CPAMP_UPGRADE_CPA_VERSION, 'v8.0.55');
  assert.deepEqual(
    target.mounts.map(m => [m.dst, m.src, m.readonly]),
    [
      ['/data', `${operation}-data`, false],
      ['/runtime', `${operation}-runtime`, false],
      ['/upgrade/backup', `${operation}-backup`, true],
      ['/upgrade/source', f.source, true],
      ['/upgrade/cpa/config.yaml', f.cpaConfigPath, true],
      ['/upgrade/auths', f.cpaAuthDir, true],
    ],
  );
  assert.deepEqual(readdirSync(f.source).sort(), beforeEntries);
  assert.equal(statSync(f.source).mode & 0o777, beforeSourceMode);
  assert.equal(statSync(join(f.source, 'data.key')).mode & 0o777, beforeKeyMode);
  assert.equal(readFileSync(join(f.source, 'usage.sqlite'), 'utf8'), 'synthetic metadata harness; not a database');
  assert.ok(runs(state).every(c => !c.includes('--source-version') && !c.some(a => a.startsWith('--acknowledge'))));
  assert.ok(state.calls.findIndex(c => c[0] === 'pull') < state.calls.findIndex(c => c[0] === 'stop'));
  const upgradeURL = new URL(result.stdout.match(/^Upgrade UI: (\S+)$/m)[1]);
  assert.equal(upgradeURL.origin, 'http://localhost:38684');
  assert.equal(upgradeURL.pathname, '/.well-known/cpamp-bootstrap/ui');
  assert.match(result.stdout, new RegExp(`${operation}-data`));
  assert.match(result.stdout, new RegExp(`${operation}-backup`));
  assert.match(result.stdout, new RegExp(`${operation}-runtime`));
  const manifest = readFileSync(join(f.stateDir, 'manifest'), 'utf8');
  assert.equal(manifestMap(f.stateDir).target_id, targetID);
  assert.doesNotMatch(manifest, /synthetic-not-a-credential|synthetic-cpa-secret|synthetic-admin-secret|CPA_MANAGEMENT_KEY|Config\.Env/);
});

test('Readiness polls through startup delay, fails closed without auto-rollback when unready, and switches output on activated resume', t => {
  const delayed = fixture(t, { readyAfterPolls: 2 });
  succeeded(delayed.invoke(['--confirm'], true));
  assert.equal(delayed.get().containers.target.running, true);

  // Simulate resume after UI verify + activate retired /.well-known/cpamp-bootstrap/ui and committed /cpamp-admin.
  delayed.change(s => {
    s.operationStage = 'complete';
    s.committedControlPath = '/cpamp-admin';
    s.containers.target.running = false;
  });
  const activatedResume = delayed.invoke();
  succeeded(activatedResume);
  assert.equal(activatedResume.stdout.includes('Upgrade UI:'), false);
  assert.match(activatedResume.stdout, /^Management console: http:\/\/localhost:38684\/cpamp-admin$/m);

  // Fallback through upgrade status --json when internal fresh-routing control read is unavailable.
  delayed.change(s => { s.hideFreshControlRoute = true; });
  const statusFallbackResume = delayed.invoke();
  succeeded(statusFallbackResume);
  assert.equal(statusFallbackResume.stdout.includes('Upgrade UI:'), false);
  assert.match(statusFallbackResume.stdout, /^Management console: http:\/\/localhost:38684\/cpamp-admin$/m);

  // Delayed canonical route publication on port 18317 is polled until active before reporting completion.
  delayed.change(s => {
    s.hideFreshControlRoute = false;
    s.canonicalReadyAfterPolls = 2;
    s.canonicalRoutePolls = 0;
    s.identityRoutePolls = 0;
  });
  const delayedCanonical = delayed.invoke();
  succeeded(delayedCanonical);
  assert.match(delayedCanonical.stdout, /^Management console: http:\/\/localhost:38684\/cpamp-admin$/m);

  // Stage complete without an active verified canonical route fails closed rather than claiming readiness.
  delayed.change(s => { s.canonicalReadyAfterPolls = 0; s.committedControlPath = ''; });
  assert.notEqual(delayed.invoke().status, 0);
  delayed.change(s => { s.committedControlPath = '/cpamp-admin'; s.identityProbeFails = true; });
  assert.notEqual(delayed.invoke().status, 0);
  delayed.change(s => { s.identityProbeFails = false; s.freshRouteTarget = '/mismatched-admin'; });
  assert.notEqual(delayed.invoke().status, 0);
  // Persistent unready target fails closed without starting original services.
  const unready = fixture(t, { targetUnready: true });
  assert.notEqual(unready.invoke(['--confirm'], true).status, 0);
  assert.equal(unready.get().containers.manager.running, false);
  assert.equal(unready.get().containers.cpa.running, false);
  assert.equal(unready.get().calls.some(c => c[0] === 'start' && c.at(-1) === managerID), false);

  // /health 200 without stage: complete in upgrade status is refused.
  const forgedHealth = fixture(t, { forgedHealthOnly: true });
  assert.notEqual(forgedHealth.invoke(['--confirm'], true).status, 0);
});

test('Validated --public-origin and CPAMP_PUBLIC_ORIGIN bind target env, manifest and URLs; malformed origins fail before effects', t => {
  const invalidOrigins = [
    'ftp://cpamp.example.com',
    'https://user:pass@cpamp.example.com',
    'https://cpamp.example.com/console',
    'https://cpamp.example.com//',
    'https://cpamp.example.com?q=1',
    'https://cpamp.example.com#frag',
    'http://0.0.0.0:18317',
    'https://[::]:8443',
    'https://::1:8443',
    'https://[2001:db8::1::2]:8443',
    'http://999.0.0.1:8080',
    'http://127.0.1:8080',
    'https://cpamp.example.com:0',
    'https://cpamp.example.com:70000',
    'https://-bad.example.com',
    'https://bad.999',
  ];
  for (const invalid of invalidOrigins) {
    const f = fixture(t);
    assert.notEqual(f.invoke(['--public-origin', invalid, '--confirm'], true).status, 0, `Expected rejection for ${invalid}`);
    assert.equal(commands(f.get()).length, 0);
    assert.equal(existsSync(f.stateDir), false);
  }

  const envConflict = fixture(t, { envPublicOrigin: 'https://one.example.com' });
  assert.notEqual(envConflict.invoke(['--public-origin', 'https://two.example.com', '--confirm'], true).status, 0);
  assert.equal(commands(envConflict.get()).length, 0);

  const remoteTls = fixture(t, { contextHost: 'tcp://docker.internal:2376' });
  const first = remoteTls.invoke(['--public-origin', 'HTTPS://CPAMP.Example.COM:443/', '--public-host', 'ignored.internal', '--confirm'], true);
  succeeded(first);
  assert.equal(remoteTls.get().containers.target.env.CPAMP_PUBLIC_ORIGIN, 'https://cpamp.example.com');
  assert.equal(manifestMap(remoteTls.stateDir).public_origin, 'https://cpamp.example.com');
  assert.match(first.stdout, /https:\/\/cpamp\.example\.com\//);

  const resumed = remoteTls.invoke();
  succeeded(resumed);
  assert.match(resumed.stdout, /https:\/\/cpamp\.example\.com\//);

  remoteTls.change(s => { s.operationStage = 'complete'; s.committedControlPath = '/console'; });
  const completed = remoteTls.invoke();
  succeeded(completed);
  assert.match(completed.stdout, /^Management console: https:\/\/cpamp\.example\.com\/console$/m);

  const ipv6Origin = fixture(t, { envPublicOrigin: 'https://[2001:DB8::1]:8443/' });
  const ipv6Out = ipv6Origin.invoke(['--confirm'], true);
  succeeded(ipv6Out);
  assert.equal(ipv6Origin.get().containers.target.env.CPAMP_PUBLIC_ORIGIN, 'https://[2001:db8::1]:8443');
  assert.match(ipv6Out.stdout, /https:\/\/\[2001:db8::1\]:8443\//);
});

test('CPA release gate enforces exact v8 SemVer floor and honest image discovery while allowing unknown Manager patch', t => {
  for (const rejected of ['v7.1.18', 'v9.0.0', '10.0.0', 'v8.0.0-rc.1', '8.0.0-alpha.1', 'v8.0.55.1']) {
    const f = fixture(t, { cpaVersion: null, cpaImageRef: 'synthetic/cpa:latest' });
    assert.notEqual(f.invoke(['--cpa-version', rejected, '--source-version', 'v1.14.9', '--confirm'], true).status, 0, `Expected CPA gate rejection for ${rejected}`);
    assert.equal(commands(f.get()).length, 0);
    assert.equal(f.get().containers.manager.running, true);
    assert.equal(f.get().containers.cpa.running, true);
  }

  // Explicit --cpa-version takes precedence over image label.
  const explicitWins = fixture(t, { cpaVersion: 'v8.0.55' });
  assert.notEqual(explicitWins.invoke(['--cpa-version', 'v7.1.18', '--confirm'], true).status, 0);
  assert.equal(commands(explicitWins.get()).length, 0);

  for (const supported of ['v8.0.0', '8.0.0+20261101', 'v8.0.1-rc.1', 'V8.1.0-beta.2+sha.123']) {
    const f = fixture(t, { cpaVersion: null, cpaImageRef: 'synthetic/cpa:latest' });
    succeeded(f.invoke(['--cpa-version', supported, '--confirm'], true));
    assert.equal(f.get().containers.target.env.CPAMP_UPGRADE_CPA_VERSION, supported);
  }

  // Registry port without tag, digest-pinned ref, moving latest, and 4-segment tag do not fabricate a release.
  for (const untrustedRef of [
    'registry.internal:8317/cli-proxy-api',
    'eceasy/cli-proxy-api:v8.0.55@sha256:' + '2'.repeat(64),
    'eceasy/cli-proxy-api@sha256:' + '2'.repeat(64),
    'eceasy/cli-proxy-api:latest',
    'eceasy/cli-proxy-api:v8.0.55.1',
  ]) {
    const f = fixture(t, { cpaVersion: null, cpaImageRef: untrustedRef });
    assert.notEqual(f.invoke(['--confirm'], true).status, 0, `Expected unknown CPA refusal for ${untrustedRef}`);
    assert.equal(commands(f.get()).length, 0);
    succeeded(f.invoke(['--cpa-version', 'v8.0.55', '--confirm'], true));
  }
});

test('Manager OCI version auto-discovery normalizes exact 1.14.x tags and keeps prerelease or build tags undeclared', t => {
  for (const [rawLabel, expectedNormalized, fullRun] of [
    ['V1.14.10', 'v1.14.10', true],
    ['1.14.10', 'v1.14.10', false],
    ['v1.14.10', 'v1.14.10', false],
    ['v1.14.0', 'v1.14.0', false],
  ]) {
    const labeledManager = fixture(t, {
      managerLabelVersion: rawLabel,
      ...(fullRun ? {} : { exitCodes: { preflight: 1 } }),
    });
    const labeledOut = labeledManager.invoke(['--confirm'], true);
    if (fullRun) {
      succeeded(labeledOut);
      assert.equal(manifestMap(labeledManager.stateDir).source_version, expectedNormalized);
    } else {
      assert.notEqual(labeledOut.status, 0);
    }
    assert.match(labeledOut.stdout, new RegExp(`Manager release: ${expectedNormalized.replaceAll('.', '\\.')}$`, 'm'));
    const labeledRuns = runs(labeledManager.get());
    assert.equal(labeledRuns.length, fullRun ? 3 : 1);
    assert.ok(labeledRuns.every(c => {
      const idx = c.indexOf('--source-version');
      return idx >= 0 && c[idx + 1] === expectedNormalized;
    }));
  }

  for (const [unqualifyingLabel, fullRun] of [
    ['v1.14.10-rc1', true],
    ['dev', false],
    ['v1.14.10+custom', false],
    ['v1.14.01', false],
    ['v1.14.1000', false],
    ['V1.13.9', false],
  ]) {
    const unlabeledManager = fixture(t, {
      managerLabelVersion: unqualifyingLabel,
      ...(fullRun ? {} : { exitCodes: { preflight: 1 } }),
    });
    const unlabeledOut = unlabeledManager.invoke(['--confirm'], true);
    if (fullRun) {
      succeeded(unlabeledOut);
      assert.equal(manifestMap(unlabeledManager.stateDir).source_version, '');
    } else {
      assert.notEqual(unlabeledOut.status, 0);
    }
    assert.match(unlabeledOut.stdout, /Manager release: unknown \(engine must qualify source family\)$/m);
    const unlabeledRuns = runs(unlabeledManager.get());
    assert.equal(unlabeledRuns.length, fullRun ? 3 : 1);
    assert.ok(unlabeledRuns.every(c => !c.includes('--source-version')));
  }

  // Explicit CLI --source-version is preserved and forwarded to the engine even when OCI label differs.
  const explicitValid = fixture(t, { managerLabelVersion: 'v1.14.10' });
  succeeded(explicitValid.invoke(['--source-version', 'v1.14.4', '--confirm'], true));
  assert.equal(manifestMap(explicitValid.stateDir).source_version, 'v1.14.4');
  assert.ok(runs(explicitValid.get()).every(c => c[c.indexOf('--source-version') + 1] === 'v1.14.4'));

  const explicitUnsupported = fixture(t, { managerLabelVersion: 'v1.14.10' });
  assert.notEqual(explicitUnsupported.invoke(['--source-version', 'v1.13.9', '--confirm'], true).status, 0);
  const unsupportedRuns = runs(explicitUnsupported.get());
  assert.equal(unsupportedRuns.length, 1);
  assert.equal(unsupportedRuns[0][unsupportedRuns[0].indexOf('--source-version') + 1], 'v1.13.9');
});

test('Confirmation, unique Manager discovery, and config-driven or external-secret Manager paths fail closed before effects', t => {
  const unconfirmed = fixture(t);
  assert.notEqual(unconfirmed.invoke([], true).status, 0);
  assert.equal(commands(unconfirmed.get()).length, 0);
  assert.equal(unconfirmed.get().calls.some(c => c[0] === 'pull' || c[0] === 'create' || c[0] === 'container'), false);
  assert.equal(existsSync(unconfirmed.stateDir), false);
  const ambiguous = fixture(t, { ambiguous: true });
  assert.notEqual(ambiguous.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(ambiguous.get()).length, 0);

  const configEnv = fixture(t, { managerEnv: { CPA_MANAGER_CONFIG: '/etc/cpamp/config.json' } });
  assert.notEqual(configEnv.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(configEnv.get()).length, 0);

  const secretKeyEnv = fixture(t, { managerEnv: { CPA_MANAGER_DATA_KEY: 'raw-key-secret' } });
  const secretOut = secretKeyEnv.invoke(['--confirm'], true);
  assert.notEqual(secretOut.status, 0);
  assert.equal(secretOut.stdout.includes('raw-key-secret'), false);
  assert.equal(secretOut.stderr.includes('raw-key-secret'), false);
  assert.equal(commands(secretKeyEnv.get()).length, 0);

  const mountedConfig = fixture(t);
  mountedConfig.change(s => {
    s.containers.manager.mounts.push({ type: 'bind', name: '', src: join(mountedConfig.root, 'config.json'), dst: '/app/config.json', readonly: true });
  });
  assert.notEqual(mountedConfig.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(mountedConfig.get()).length, 0);

  // Configured custom data root via USAGE_DATA_DIR and via documented --source-mount both select exact mount.
  const customEnv = fixture(t, { bind: true });
  customEnv.change(s => { s.containers.manager.env.USAGE_DATA_DIR = '/custom-data'; s.containers.manager.mounts[0].dst = '/custom-data'; });
  succeeded(customEnv.invoke(['--confirm'], true));
  assert.equal(customEnv.get().containers.target.mounts.find(m => m.dst === '/upgrade/source').src, customEnv.source);

  const customFlag = fixture(t, { bind: true });
  customFlag.change(s => { s.containers.manager.mounts[0].dst = '/srv/cpamp-data'; });
  succeeded(customFlag.invoke(['--source-mount', '/srv/cpamp-data', '--confirm'], true));
  assert.equal(customFlag.get().containers.target.mounts.find(m => m.dst === '/upgrade/source').src, customFlag.source);
});

test('Source and CPA bind paths reject overlapping default or explicit state directories across symlinks, dot segments and resume', t => {
  const f = fixture(t, { bind: true });
  const beforeSourceEntries = readdirSync(f.source).sort();
  const beforeAuthEntries = readdirSync(f.cpaAuthDir).sort();

  assert.notEqual(f.invoke(['--confirm'], true, { cwd: f.source, omitStateDir: true }).status, 0);
  assert.equal(commands(f.get()).length, 0);
  assert.deepEqual(readdirSync(f.source).sort(), beforeSourceEntries);

  assert.notEqual(f.invoke(['--confirm'], true, { cwd: f.cpaAuthDir, omitStateDir: true }).status, 0);
  assert.equal(commands(f.get()).length, 0);
  assert.deepEqual(readdirSync(f.cpaAuthDir).sort(), beforeAuthEntries);

  const sourceAlias = join(f.root, 'source-alias');
  symlinkSync(f.source, sourceAlias);
  const overlappingDirs = [
    f.source,
    join(f.source, 'nested', 'state'),
    join(f.source, '..', 'source with spaces; literal-dollar-$value', 'state'),
    join(sourceAlias, 'nested-state'),
    f.root,
    f.cpaConfigPath,
    join(f.cpaAuthDir, 'nested-state'),
  ];
  for (const badDir of overlappingDirs) {
    assert.notEqual(f.invoke(['--confirm'], true, { stateDir: badDir }).status, 0, `Expected overlap refusal for ${badDir}`);
    assert.equal(commands(f.get()).length, 0);
  }
  assert.deepEqual(readdirSync(f.source).sort(), beforeSourceEntries);

  succeeded(f.invoke(['--confirm'], true));
  const relocated = join(f.source, '.relocated-state');
  mkdirSync(relocated, { mode: 0o700 });
  writeFileSync(join(relocated, 'manifest'), readFileSync(join(f.stateDir, 'manifest')));
  f.change(s => { s.calls = []; });
  assert.notEqual(f.invoke([], false, { stateDir: relocated }).status, 0);
  assert.equal(commands(f.get()).length, 0);
});

test('Strict manifest validation and CLI conflict checks reject tampered state and conflicting resume/rollback flags', t => {
  const f = fixture(t, { bind: true });
  succeeded(f.invoke(['--public-origin', 'https://cpamp.example.com', '--confirm'], true));
  const originalManifest = readFileSync(join(f.stateDir, 'manifest'), 'utf8');
  const replaceField = (key, val) => {
    const lines = originalManifest.trimEnd().split('\n').map(line => line.startsWith(`${key}\t`) ? `${key}\t${val}` : line);
    writeFileSync(join(f.stateDir, 'manifest'), `${lines.join('\n')}\n`, { mode: 0o600 });
  };

  const tamperedCases = [
    ['cpa_config_source', `${f.cpaConfigPath},rw`],
    ['cpa_config_type', 'volume'],
    ['cpa_auth_source', `${f.cpaAuthDir},rw`],
    ['cpa_auth_type', 'tmpfs'],
    ['manager_running', '1'],
    ['cpa_running', 'yes'],
    ['target_id', ''],
    ['cpa_version', ''],
    ['public_origin', 'https://cpamp.example.com/subpath'],
  ];
  for (const [key, val] of tamperedCases) {
    replaceField(key, val);
    f.change(s => { s.calls = []; });
    assert.notEqual(f.invoke().status, 0, `Expected manifest validation failure for ${key}=${val}`);
    assert.equal(commands(f.get()).length, 0);
  }
  writeFileSync(join(f.stateDir, 'manifest'), originalManifest, { mode: 0o600 });

  // Matching resolved identities succeed on resume.
  succeeded(f.invoke(['--manager', 'synthetic-manager', '--cpa', 'synthetic-cpa', '--image', imageID, '--mode', 'managed', '--public-origin', 'https://cpamp.example.com']));

  // Conflicting CLI flags and environment origin fail closed on both resume and rollback.
  const conflicts = [
    ['--mode', 'external'],
    ['--image', nextImageID],
    ['--source-mount', '/other'],
    ['--source-version', 'v1.14.9'],
    ['--cpa-version', 'v8.0.54'],
    ['--network', 'extra-cpa-net'],
    ['--public-origin', 'https://other.example.com'],
  ];
  for (const conflictArgs of conflicts) {
    f.change(s => { s.calls = []; });
    assert.notEqual(f.invoke(conflictArgs).status, 0, `Expected resume conflict for ${conflictArgs.join(' ')}`);
    assert.notEqual(f.invoke([...conflictArgs, '--rollback', '--confirm']).status, 0, `Expected rollback conflict for ${conflictArgs.join(' ')}`);
    assert.equal(commands(f.get()).length, 0);
  }
  assert.notEqual(f.invoke([], false, { env: { CPAMP_PUBLIC_ORIGIN: 'https://other.example.com' } }).status, 0);

  // Pre-existing 33-key manifest without public_origin is accepted ONLY when deployed target has empty CPAMP_PUBLIC_ORIGIN.
  const legacyLines = originalManifest.trimEnd().split('\n').filter(l => !l.startsWith('public_origin\t'));
  writeFileSync(join(f.stateDir, 'manifest'), `${legacyLines.join('\n')}\n`, { mode: 0o600 });
  assert.notEqual(f.invoke().status, 0);
  f.change(s => { delete s.containers.target.env.CPAMP_PUBLIC_ORIGIN; });
  succeeded(f.invoke());
  assert.notEqual(f.invoke(['--public-origin', 'https://cpamp.example.com']).status, 0);
});

test('Target identity enforces RW/RO mount access modes, /legacy absence, canonical env and published port before stop/start', t => {
  const f = fixture(t, { bind: true });
  succeeded(f.invoke(['--confirm'], true));
  const baseline = JSON.stringify(f.get().containers.target);
  const restore = () => f.change(s => { s.containers.target = JSON.parse(baseline); s.containers.target.running = false; s.calls = []; });

  const mutations = [
    ['data RO', tObj => { tObj.mounts.find(m => m.dst === '/data').readonly = true; }],
    ['runtime RO', tObj => { tObj.mounts.find(m => m.dst === '/runtime').readonly = true; }],
    ['source RW', tObj => { tObj.mounts.find(m => m.dst === '/upgrade/source').readonly = false; }],
    ['backup RW', tObj => { tObj.mounts.find(m => m.dst === '/upgrade/backup').readonly = false; }],
    ['cpa config RW', tObj => { tObj.mounts.find(m => m.dst === '/upgrade/cpa/config.yaml').readonly = false; }],
    ['cpa auth RW', tObj => { tObj.mounts.find(m => m.dst === '/upgrade/auths').readonly = false; }],
    ['/legacy mount', tObj => { tObj.mounts.push({ type: 'bind', src: f.source, dst: '/legacy', readonly: true }); }],
    ['CPAMP_LEGACY_ROOT env', tObj => { tObj.env.CPAMP_LEGACY_ROOT = '/upgrade/source'; }],
    ['worker socket env', tObj => { tObj.env.CPAMP_UPGRADE_WORKER_SOCKET = '/tmp/other.sock'; }],
    ['source root env', tObj => { tObj.env.CPAMP_UPGRADE_SOURCE_ROOT = '/data'; }],
    ['USAGE_DATA_DIR env', tObj => { tObj.env.USAGE_DATA_DIR = '/upgrade/source'; }],
    ['published port drift', tObj => { tObj.ports = [{ ip: '0.0.0.0', port: '39999', proto: '18317/tcp' }]; }],
    ['privileged target', tObj => { tObj.privileged = true; }],
    ['replaced target ID', tObj => { tObj.id = '9'.repeat(64); }],
  ];
  for (const [label, mutate] of mutations) {
    restore();
    f.change(s => mutate(s.containers.target));
    assert.notEqual(f.invoke().status, 0, `Expected target identity refusal on resume for ${label}`);
    assert.notEqual(f.invoke(['--rollback', '--confirm']).status, 0, `Expected target identity refusal on rollback for ${label}`);
    assert.equal(commands(f.get()).length, 0, `Expected zero mutations for ${label}`);
  }
});

test('External mode, local digest image, stopped Manager, interrupted create/reconcile/preflight, foreign volume and rollback boundaries', t => {
  // External mode retains CPA running and attaches all original Docker networks.
  const ext = fixture(t);
  succeeded(ext.invoke(['--confirm', '--mode', 'external'], true));
  assert.deepEqual(ext.get().calls.filter(c => c[0] === 'stop').map(c => c.at(-1)), [managerID]);
  assert.equal(ext.get().containers.cpa.running, true);
  assert.deepEqual(ext.get().containers.target.networks, ['synthetic-default', 'synthetic-cpa']);
  assert.equal(ext.get().containers.target.env.CPAMP_UPGRADE_CPA_ROOT, undefined);

  // External deployment without associated CPA sets no fabricated CPA version.
  const noCpa = fixture(t, { noCPA: true });
  succeeded(noCpa.invoke(['--confirm'], true));
  assert.equal(noCpa.get().containers.target.env.CPAMP_UPGRADE_CPA_VERSION, undefined);
  assert.equal(manifestMap(noCpa.stateDir).mode, 'external');

  // Already-local immutable image ID needs no pull.
  const localDigest = fixture(t);
  succeeded(localDigest.invoke(['--confirm', '--image', imageID], true));
  assert.equal(localDigest.get().calls.some(c => c[0] === 'pull'), false);
  assert.equal(localDigest.get().containers.target.image, imageID);

  // Stopped Manager preserves configured publication and stays stopped across rollback.
  const stoppedMgr = fixture(t);
  stoppedMgr.change(s => { s.containers.manager.running = false; s.containers.manager.ports[0].ip = ''; });
  succeeded(stoppedMgr.invoke(['--confirm'], true));
  succeeded(stoppedMgr.invoke(['--rollback', '--confirm']));
  assert.equal(stoppedMgr.get().containers.manager.running, false);

  // Foreign pre-existing volume is refused before stopping original containers.
  const foreignVol = fixture(t);
  foreignVol.change(s => { s.volumes[`${operation}-data`] = { operation: 'unrelated-synthetic-operation' }; });
  assert.notEqual(foreignVol.invoke(['--confirm'], true).status, 0);
  assert.equal(foreignVol.get().containers.manager.running, true);
  assert.equal(runs(foreignVol.get()).length, 0);

  // Failed preflight preserves stopped originals and resumes the same operation.
  const preflightFail = fixture(t, { exitCodes: { preflight: 1 } });
  assert.notEqual(preflightFail.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(preflightFail.stateDir).phase, 'stopped');
  assert.equal(preflightFail.get().containers.manager.running, false);
  assert.equal(preflightFail.get().calls.some(c => c[0] === 'start'), false);
  preflightFail.change(s => { s.exitCodes = {}; });
  succeeded(preflightFail.invoke());
  assert.equal(targetCreates(preflightFail.get()).length, 1);

  // Reconcile exit 2 holds deployment; resume re-verifies idempotently without repeating copy-in materialization; reconcile exit 1 opens UI without --acknowledge.
  const reconcileFlow = fixture(t, { exitCodes: { reconcile: 2 } });
  assert.notEqual(reconcileFlow.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(reconcileFlow.stateDir).phase, 'copied-in');
  assert.equal(reconcileFlow.get().copyInMaterializations, 1);
  assert.equal(targetCreates(reconcileFlow.get()).length, 0);
  assert.equal(reconcileFlow.get().calls.some(c => c[0] === 'start'), false);
  reconcileFlow.change(s => { s.exitCodes = { reconcile: 1 }; });
  succeeded(reconcileFlow.invoke());
  assert.equal(reconcileFlow.get().copyInMaterializations, 1);
  assert.equal(reconcileFlow.get().containers.target.running, true);
  assert.ok(runs(reconcileFlow.get()).every(c => !c.some(a => a.startsWith('--acknowledge'))));

  // Deployed resume never repeats offline run/reconcile; changed source port prevents resume; interrupted network connect captures target_id on create.
  const interruptedNet = fixture(t, { failConnectOnce: true });
  assert.notEqual(interruptedNet.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(interruptedNet.stateDir).target_id, targetID);
  assert.equal(manifestMap(interruptedNet.stateDir).phase, 'deployed');
  const runsBeforeResume = runs(interruptedNet.get()).length;
  succeeded(interruptedNet.invoke());
  assert.equal(runs(interruptedNet.get()).length, runsBeforeResume);
  assert.deepEqual(interruptedNet.get().containers.target.networks, ['synthetic-default', 'synthetic-cpa']);

  interruptedNet.change(s => { s.containers.manager.ports[0].port = '38685'; s.calls = []; });
  assert.notEqual(interruptedNet.invoke().status, 0);
  assert.equal(commands(interruptedNet.get()).length, 0);
  interruptedNet.change(s => { s.containers.manager.ports[0].port = '38684'; });

  interruptedNet.change(s => { s.containers.manager.mounts[0].src = 'different-synthetic-source'; s.calls = []; });
  assert.notEqual(interruptedNet.invoke(['--rollback', '--confirm']).status, 0);
  assert.equal(commands(interruptedNet.get()).length, 0);
  interruptedNet.change(s => { s.containers.manager.mounts[0].src = 'synthetic-manager-data'; });

  const rolledBack = interruptedNet.invoke(['--rollback', '--confirm']);
  succeeded(rolledBack);
  assert.equal(interruptedNet.get().containers.target.running, false);
  assert.equal(interruptedNet.get().containers.manager.running, true);
  assert.equal(interruptedNet.get().containers.cpa.running, true);
  assert.equal(Object.keys(interruptedNet.get().volumes).length, 3);
  assert.match(rolledBack.stdout, new RegExp(`${operation}-data`));
  assert.match(rolledBack.stdout, new RegExp(`${operation}-backup`));
  assert.match(rolledBack.stdout, new RegExp(`${operation}-runtime`));
  assert.notEqual(interruptedNet.invoke().status, 0);
});

test('Daemon bind normalization (/host_mnt on Docker Desktop) binds exact probe-normalized target paths without prefix-stripping shortcuts', t => {
  // Named-volume Manager + bind-mounted CPA under /host_mnt daemon normalization (exact Docker Desktop baseline failure shape).
  const namedDesktop = fixture(t, { daemonBindPrefix: '/host_mnt' });
  succeeded(namedDesktop.invoke(['--confirm'], true));
  assert.equal(namedDesktop.get().containers.mountProbe, undefined);
  assert.equal(namedDesktop.get().containers.target.running, true);
  const namedManifest = manifestMap(namedDesktop.stateDir);
  assert.equal(namedManifest.cpa_config_source, namedDesktop.cpaConfigPath);
  assert.equal(namedManifest.target_cpa_config_source, `/host_mnt${namedDesktop.cpaConfigPath}`);
  assert.equal(namedManifest.target_cpa_auth_source, `/host_mnt${namedDesktop.cpaAuthDir}`);
  succeeded(namedDesktop.invoke());

  // Tampering target mount to even the un-prefixed host path or another /host_mnt path is strictly rejected (no blind /host_mnt stripping).
  namedDesktop.change(s => {
    s.containers.target.running = false;
    s.containers.target.mounts.find(m => m.dst === '/upgrade/cpa/config.yaml').src = namedDesktop.cpaConfigPath;
    s.calls = [];
  });
  assert.notEqual(namedDesktop.invoke().status, 0);
  assert.equal(commands(namedDesktop.get()).length, 0);
  namedDesktop.change(s => {
    s.containers.target.mounts.find(m => m.dst === '/upgrade/cpa/config.yaml').src = `/host_mnt${namedDesktop.cpaConfigPath}`;
  });
  succeeded(namedDesktop.invoke(['--rollback', '--confirm']));

  // Bind-mounted Manager + bind-mounted CPA under /host_mnt daemon normalization, plus resume from legacy 33-key reconciled manifest.
  const bindDesktop = fixture(t, { bind: true, daemonBindPrefix: '/host_mnt' });
  succeeded(bindDesktop.invoke(['--confirm'], true));
  assert.equal(manifestMap(bindDesktop.stateDir).source_source, bindDesktop.source);
  assert.equal(manifestMap(bindDesktop.stateDir).target_source_source, `/host_mnt${bindDesktop.source}`);

  // Simulate interrupted pre-fix 33-key reconciled manifest where target was created with /host_mnt mounts before phase=deployed.
  const legacyLines = readFileSync(join(bindDesktop.stateDir, 'manifest'), 'utf8')
    .trimEnd()
    .split('\n')
    .filter(l => !l.startsWith('public_origin\t') && !l.startsWith('cpa_auth_destination\t') && !l.startsWith('target_source_source\t') && !l.startsWith('target_cpa_config_source\t') && !l.startsWith('target_cpa_auth_source\t'))
    .map(l => l.startsWith('phase\t') ? 'phase\treconciled' : (l.startsWith('target_id\t') ? 'target_id\t' : l));
  writeFileSync(join(bindDesktop.stateDir, 'manifest'), `${legacyLines.join('\n')}\n`, { mode: 0o600 });
  // Legacy resume must strictly verify existing operation volumes rather than auto-creating or adopting missing/foreign volumes.
  bindDesktop.change(s => {
    s.containers.target.running = false;
    delete s.volumes[`${operation}-runtime`];
    s.calls = [];
  });
  assert.notEqual(bindDesktop.invoke().status, 0);
  assert.equal(commands(bindDesktop.get()).length, 0);
  assert.equal(bindDesktop.get().volumes[`${operation}-runtime`], undefined);

  bindDesktop.change(s => {
    s.volumes[`${operation}-runtime`] = { operation: 'foreign-operation' };
    s.calls = [];
  });
  assert.notEqual(bindDesktop.invoke().status, 0);
  assert.equal(commands(bindDesktop.get()).length, 0);

  bindDesktop.change(s => {
    s.volumes[`${operation}-runtime`] = { operation };
  });
  succeeded(bindDesktop.invoke());
  assert.equal(manifestMap(bindDesktop.stateDir).phase, 'deployed');
  assert.equal(manifestMap(bindDesktop.stateDir).target_id, targetID);
  assert.equal(manifestMap(bindDesktop.stateDir).target_cpa_config_source, `/host_mnt${bindDesktop.cpaConfigPath}`);

  // Pre-existing 33-key phase=deployed manifest on Docker Desktop succeeds across both resume and rollback via exact topology probe + conservative overlap.
  const deployedLegacyLines = readFileSync(join(bindDesktop.stateDir, 'manifest'), 'utf8')
    .trimEnd()
    .split('\n')
    .filter(l => !l.startsWith('public_origin\t') && !l.startsWith('cpa_auth_destination\t') && !l.startsWith('target_source_source\t') && !l.startsWith('target_cpa_config_source\t') && !l.startsWith('target_cpa_auth_source\t'));
  writeFileSync(join(bindDesktop.stateDir, 'manifest'), `${deployedLegacyLines.join('\n')}\n`, { mode: 0o600 });
  // Relocating that legacy deployed manifest under the local host source path is conservatively rejected before mutations.
  const overlappingLegacyDir = join(bindDesktop.source, 'legacy-desktop-overlap');
  mkdirSync(overlappingLegacyDir, { mode: 0o700 });
  writeFileSync(join(overlappingLegacyDir, 'manifest'), `${deployedLegacyLines.join('\n')}\n`, { mode: 0o600 });
  bindDesktop.change(s => { s.calls = []; });
  assert.notEqual(bindDesktop.invoke([], false, { stateDir: overlappingLegacyDir }).status, 0);
  assert.equal(commands(bindDesktop.get()).length, 0);
  rmSync(overlappingLegacyDir, { recursive: true, force: true });

  succeeded(bindDesktop.invoke());
  assert.equal(manifestMap(bindDesktop.stateDir).target_source_source, `/host_mnt${bindDesktop.source}`);
  assert.equal(manifestMap(bindDesktop.stateDir).target_cpa_config_source, `/host_mnt${bindDesktop.cpaConfigPath}`);
  // Re-write 33-key deployed manifest and prove --rollback also probes exact normalized topology before stopping v2.
  writeFileSync(join(bindDesktop.stateDir, 'manifest'), `${deployedLegacyLines.join('\n')}\n`, { mode: 0o600 });
  succeeded(bindDesktop.invoke(['--rollback', '--confirm']));
  assert.equal(bindDesktop.get().containers.target.running, false);
  assert.equal(bindDesktop.get().containers.manager.running, true);
});

test('State directory isolation rejects local host paths when mixed volume+bind sources already carry /host_mnt prefixes', t => {
  const mixed = fixture(t, { daemonBindPrefix: '/host_mnt' });
  mixed.change(s => {
    s.containers.manager.mounts = [
      { type: 'bind', src: `/host_mnt${mixed.source}`, dst: '/data', readonly: false },
      { type: 'volume', src: 'legacy-aux-volume', dst: '/aux', readonly: true },
    ];
    s.containers.cpa.mounts = [
      { type: 'bind', src: `/host_mnt${mixed.cpaConfigPath}`, dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: `/host_mnt${mixed.cpaAuthDir}`, dst: '/root/.cli-proxy-api', readonly: false },
    ];
  });
  const beforeSourceEntries = readdirSync(mixed.source).sort();
  const beforeAuthEntries = readdirSync(mixed.cpaAuthDir).sort();
  const sourceAlias = join(mixed.root, 'host-source-link');
  symlinkSync(mixed.source, sourceAlias);

  // Running inside local source (default state_dir), nested under local source, via symlink, or inside local CPA auth dir must fail closed before mkdir/pull/stop.
  assert.notEqual(mixed.invoke(['--confirm'], true, { cwd: mixed.source, omitStateDir: true }).status, 0);
  assert.notEqual(mixed.invoke(['--confirm'], true, { stateDir: join(mixed.source, 'nested-state') }).status, 0);
  assert.notEqual(mixed.invoke(['--confirm'], true, { stateDir: join(sourceAlias, 'via-link-state') }).status, 0);
  assert.notEqual(mixed.invoke(['--confirm'], true, { stateDir: join(mixed.cpaAuthDir, 'nested-auth-state') }).status, 0);
  assert.equal(commands(mixed.get()).length, 0);
  assert.equal(mixed.get().calls.some(c => c[0] === 'pull'), false);
  assert.deepEqual(readdirSync(mixed.source).sort(), beforeSourceEntries);
  assert.deepEqual(readdirSync(mixed.cpaAuthDir).sort(), beforeAuthEntries);

  // Isolated external state_dir succeeds cleanly while keeping exact /host_mnt source mount strings.
  succeeded(mixed.invoke(['--confirm'], true));
  assert.equal(manifestMap(mixed.stateDir).source_source, `/host_mnt${mixed.source}`);
  assert.equal(manifestMap(mixed.stateDir).target_source_source, `/host_mnt${mixed.source}`);
});

test('Typed reconcile refusal admits only upgrade_reconcile_mismatch and fails closed on other typed or untyped exit-1 errors', t => {
  const nonWaivableCodes = [
    'upgrade_reconcile_target_incomplete',
    'upgrade_reconcile_nothing_compared',
    'upgrade_reconcile_not_copied_in',
    'upgrade_reconcile_stage_closed',
    'upgrade_reconcile_record_incomplete',
    'source_busy',
    'upgrade_target_locked',
    '',
  ];
  for (const code of nonWaivableCodes) {
    const f = fixture(t, { exitCodes: { reconcile: 1 } });
    f.change(s => { s.reconcileErrorCode = code; });
    assert.notEqual(f.invoke(['--confirm'], true).status, 0, `Expected fail-closed reconcile for errorCode=${JSON.stringify(code)}`);
    assert.equal(manifestMap(f.stateDir).phase, 'copied-in');
    assert.equal(targetCreates(f.get()).length, 0);
  }

  // Blocked preflight inside reconcile (exit 1 without errorCode) also fails closed.
  const blockedPreflight = fixture(t, { exitCodes: { reconcile: 1 } });
  blockedPreflight.change(s => { s.reconcilePreflightReady = false; });
  assert.notEqual(blockedPreflight.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(blockedPreflight.stateDir).phase, 'copied-in');
  assert.equal(targetCreates(blockedPreflight.get()).length, 0);

  // Exact typed upgrade_reconcile_mismatch advances to reconciled and deploys Upgrade-only UI.
  const mismatch = fixture(t, { exitCodes: { reconcile: 1 } });
  mismatch.change(s => { s.reconcileErrorCode = 'upgrade_reconcile_mismatch'; });
  const out = mismatch.invoke(['--confirm'], true);
  succeeded(out);
  assert.match(out.stdout, /upgrade_reconcile_mismatch/);
  assert.equal(manifestMap(mismatch.stateDir).phase, 'deployed');
});

test('Exclusive state lock covers fresh, resume and rollback operations and rejects concurrent holders cleanly', t => {
  const f = fixture(t);
  succeeded(f.invoke(['--confirm'], true));
  assert.equal(existsSync(join(f.stateDir, '.lock')), false);
  assert.ok(f.get().locksObserved.length > 0);
  assert.ok(f.get().locksObserved.every(entry => entry.locked === true));

  // Active lock holder blocks both resume and rollback with zero Docker mutations and preserves holder lock.
  const lockDir = join(f.stateDir, '.lock');
  mkdirSync(lockDir, { mode: 0o700 });
  writeFileSync(join(lockDir, 'pid'), '424242\n', { mode: 0o600 });
  f.change(s => { s.calls = []; s.locksObserved = []; });
  assert.notEqual(f.invoke().status, 0);
  assert.notEqual(f.invoke(['--rollback', '--confirm']).status, 0);
  assert.equal(commands(f.get()).length, 0);
  assert.equal(readFileSync(join(lockDir, 'pid'), 'utf8'), '424242\n');
  rmSync(lockDir, { recursive: true, force: true });

  // Rollback acquires the exclusive lock for all mutations and releases it on exit.
  f.change(s => { s.locksObserved = []; });
  succeeded(f.invoke(['--rollback', '--confirm']));
  assert.ok(f.get().locksObserved.length > 0);
  assert.ok(f.get().locksObserved.every(entry => entry.locked === true));
  assert.equal(existsSync(lockDir), false);
});

test('Recorded target identity and original stopped posture are enforced across resume and rollback', t => {
  // Renamed or missing recorded target container is refused on both resume and rollback so originals never start alongside a live target.
  const renamed = fixture(t);
  succeeded(renamed.invoke(['--confirm'], true));
  renamed.change(s => { s.containers.target.name = 'renamed-v2-container'; s.calls = []; });
  assert.notEqual(renamed.invoke().status, 0);
  assert.notEqual(renamed.invoke(['--rollback', '--confirm']).status, 0);
  assert.equal(commands(renamed.get()).length, 0);
  assert.equal(renamed.get().containers.target.running, true);
  assert.equal(renamed.get().containers.manager.running, false);

  renamed.change(s => { delete s.containers.target; s.calls = []; });
  assert.notEqual(renamed.invoke().status, 0);
  assert.notEqual(renamed.invoke(['--rollback', '--confirm']).status, 0);
  assert.equal(commands(renamed.get()).length, 0);

  // Originally stopped Manager and CPA avoid redundant stop calls, reject unexpected restarts during upgrade or before rollback, and remain stopped after rollback.
  const stoppedBoth = fixture(t);
  stoppedBoth.change(s => {
    s.containers.manager.running = false;
    s.containers.manager.ports[0].ip = '';
    s.containers.cpa.running = false;
  });
  succeeded(stoppedBoth.invoke(['--confirm'], true));
  assert.equal(stoppedBoth.get().calls.some(c => c[0] === 'stop' && c.at(-1) === managerID), false);
  assert.equal(stoppedBoth.get().calls.some(c => c[0] === 'stop' && c.at(-1) === cpaID), false);

  // Unexpectedly started original container is refused on rollback instead of leaving it running.
  stoppedBoth.change(s => { s.containers.cpa.running = true; s.calls = []; });
  assert.notEqual(stoppedBoth.invoke(['--rollback', '--confirm']).status, 0);
  assert.equal(commands(stoppedBoth.get()).length, 0);
  stoppedBoth.change(s => { s.containers.cpa.running = false; });
  succeeded(stoppedBoth.invoke(['--rollback', '--confirm']));
  assert.equal(stoppedBoth.get().containers.manager.running, false);
  assert.equal(stoppedBoth.get().containers.cpa.running, false);

  // Restarting a stopped source container mid-upgrade (at phase=stopped) fails closed on resume instead of silently stopping it again.
  const restartedSource = fixture(t, { exitCodes: { preflight: 1 } });
  assert.notEqual(restartedSource.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(restartedSource.stateDir).phase, 'stopped');
  restartedSource.change(s => { s.exitCodes = {}; s.containers.cpa.running = true; s.calls = []; });
  assert.notEqual(restartedSource.invoke().status, 0);
  assert.equal(commands(restartedSource.get()).length, 0);
});

test('tmpfs empty Source column and /run/secrets directory or data-key mounts are handled accurately', t => {
  // Benign tmpfs at /tmp plus individual /run/secrets/cpamp_admin_key mount succeed without column shifting.
  const allowedSecrets = fixture(t, {
    managerMounts: [
      { type: 'volume', src: 'synthetic-manager-data', dst: '/data', readonly: false },
      { type: 'tmpfs', src: '', dst: '/tmp', readonly: false },
      { type: 'bind', src: '/host/secrets/cpamp_admin_key', dst: '/run/secrets/cpamp_admin_key', readonly: true },
    ],
  });
  succeeded(allowedSecrets.invoke(['--confirm'], true));

  // tmpfs or directory /run/secrets, /run/secrets/cpa_data_key, and nested /data/cache tmpfs fail closed before effects.
  const rejectedMountLayouts = [
    [
      { type: 'volume', src: 'synthetic-manager-data', dst: '/data', readonly: false },
      { type: 'tmpfs', src: '', dst: '/run/secrets', readonly: true },
    ],
    [
      { type: 'volume', src: 'synthetic-manager-data', dst: '/data', readonly: false },
      { type: 'tmpfs', src: '', dst: '/run/secrets/cpa_data_key', readonly: true },
    ],
    [
      { type: 'volume', src: 'synthetic-manager-data', dst: '/data', readonly: false },
      { type: 'tmpfs', src: '', dst: '/data/cache', readonly: false },
    ],
  ];
  for (const managerMounts of rejectedMountLayouts) {
    const rejected = fixture(t, { managerMounts });
    assert.notEqual(rejected.invoke(['--confirm'], true).status, 0);
    assert.equal(commands(rejected.get()).length, 0);
  }

  // HostConfig.Tmpfs entries at /run/secrets or under /data also fail closed.
  for (const tmpfsPath of ['/run/secrets', '/data/ephemeral']) {
    const hostTmpfs = fixture(t);
    hostTmpfs.change(s => { s.containers.manager.tmpfs = { [tmpfsPath]: '' }; });
    assert.notEqual(hostTmpfs.invoke(['--confirm'], true).status, 0);
    assert.equal(commands(hostTmpfs.get()).length, 0);
  }
});

test('CPA ~/auth-dir (/root/auth-dir) mount is discovered, isolated, verified and rejected when ambiguous', t => {
  const tildeAuth = fixture(t, { bind: true });
  tildeAuth.change(s => {
    s.containers.cpa.mounts = [
      { type: 'bind', src: tildeAuth.cpaConfigPath, dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: tildeAuth.cpaAuthDir, dst: '/root/auth-dir', readonly: false },
    ];
  });
  // Overlapping state-dir inside ~/auth-dir bind path is rejected before effects.
  assert.notEqual(tildeAuth.invoke(['--confirm'], true, { stateDir: join(tildeAuth.cpaAuthDir, 'nested-state') }).status, 0);
  assert.equal(commands(tildeAuth.get()).length, 0);

  succeeded(tildeAuth.invoke(['--confirm'], true));
  const m = manifestMap(tildeAuth.stateDir);
  assert.equal(m.mode, 'managed');
  assert.equal(m.cpa_auth_destination, '/root/auth-dir');
  assert.equal(m.cpa_auth_source, tildeAuth.cpaAuthDir);
  assert.equal(tildeAuth.get().containers.target.mounts.find(x => x.dst === '/upgrade/auths').src, tildeAuth.cpaAuthDir);
  succeeded(tildeAuth.invoke());
  succeeded(tildeAuth.invoke(['--rollback', '--confirm']));

  // Ambiguous /root/.cli-proxy-api + /root/auth-dir fails closed in auto/managed mode and allows explicit --mode external.
  const dualAuth = fixture(t);
  dualAuth.change(s => {
    s.containers.cpa.mounts.push({ type: 'bind', src: join(dualAuth.cpaRoot, 'second-auths'), dst: '/root/auth-dir', readonly: false });
  });
  assert.notEqual(dualAuth.invoke(['--confirm'], true).status, 0);
  assert.notEqual(dualAuth.invoke(['--mode', 'managed', '--confirm'], true).status, 0);
  assert.equal(commands(dualAuth.get()).length, 0);
  succeeded(dualAuth.invoke(['--mode', 'external', '--confirm'], true));
  assert.equal(manifestMap(dualAuth.stateDir).mode, 'external');
});

test('--public-host validation, remote pre-stop check and Docker -P (PublishAllPorts) lifecycle succeed cleanly', t => {
  const badPublicHosts = [
    'https://cpamp.internal',
    'cpamp.internal:8080',
    '0.0.0.0',
    '::',
    '[::]',
    '999.999.999.999',
    '-bad.internal',
    'bad..internal',
  ];
  for (const host of badPublicHosts) {
    const bad = fixture(t);
    assert.notEqual(bad.invoke(['--public-host', host, '--confirm'], true).status, 0, `Expected rejection for --public-host ${host}`);
    assert.equal(commands(bad.get()).length, 0);
    assert.equal(existsSync(bad.stateDir), false);
  }

  // Remote Docker daemon with wildcard bind IP fails BEFORE pull, mkdir or container stop when --public-host/--public-origin are absent.
  const remoteMissingHost = fixture(t, { contextHost: 'tcp://docker.internal:2376' });
  assert.notEqual(remoteMissingHost.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(remoteMissingHost.get()).length, 0);
  assert.equal(remoteMissingHost.get().calls.some(c => c[0] === 'pull'), false);
  assert.equal(existsSync(remoteMissingHost.stateDir), false);

  // Bracketed uppercase IPv6 --public-host normalizes cleanly and enforces resume/rollback conflict checks.
  const remoteIpv6Host = fixture(t, { contextHost: 'tcp://docker.internal:2376' });
  const hostOut = remoteIpv6Host.invoke(['--public-host', '[2001:DB8::42]', '--confirm'], true);
  succeeded(hostOut);
  assert.equal(manifestMap(remoteIpv6Host.stateDir).public_host, '2001:db8::42');
  assert.match(hostOut.stdout, /http:\/\/\[2001:db8::42\]:38684\/\.well-known\/cpamp-bootstrap\/ui/);
  assert.notEqual(remoteIpv6Host.invoke(['--public-host', 'other.internal']).status, 0);
  assert.notEqual(remoteIpv6Host.invoke(['--public-host', 'other.internal', '--rollback', '--confirm']).status, 0);

  // Running Manager published via Docker -P (PublishAllPorts=true, empty HostConfig.PortBindings) upgrades, resumes and rolls back cleanly.
  const publishAll = fixture(t);
  publishAll.change(s => {
    s.containers.manager.publishAllPorts = true;
    s.containers.manager.portBindings = [];
    s.containers.manager.ports = [{ ip: '0.0.0.0', port: '49153', proto: '18317/tcp' }];
  });
  const pubOut = publishAll.invoke(['--confirm'], true);
  succeeded(pubOut);
  assert.equal(manifestMap(publishAll.stateDir).published_ports, 'publish-all;');
  assert.equal(manifestMap(publishAll.stateDir).host_port, '49153');
  assert.match(pubOut.stdout, /http:\/\/localhost:49153\/\.well-known\/cpamp-bootstrap\/ui/);
  succeeded(publishAll.invoke());
  succeeded(publishAll.invoke(['--rollback', '--confirm']));

  // Stopped -P container with no concrete allocated port fails closed before effects.
  const stoppedPublishAll = fixture(t);
  stoppedPublishAll.change(s => {
    s.containers.manager.running = false;
    s.containers.manager.publishAllPorts = true;
    s.containers.manager.portBindings = [];
    s.containers.manager.ports = [];
  });
  assert.notEqual(stoppedPublishAll.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(stoppedPublishAll.get()).length, 0);
  assert.equal(existsSync(stoppedPublishAll.stateDir), false);
});

test('Duplicate /data mounts and invalid CPA mounts without --mode fail closed before pull or stop under set -e', t => {
  const dupData = fixture(t, {
    managerMounts: [
      { type: 'volume', src: 'synthetic-manager-data-1', dst: '/data', readonly: false },
      { type: 'volume', src: 'synthetic-manager-data-2', dst: '/data', readonly: false },
    ],
  });
  const dupRes = dupData.invoke(['--confirm'], true);
  assert.notEqual(dupRes.status, 0);
  assert.match(dupRes.stderr, /Multiple mounts at \/data/);
  assert.equal(commands(dupData.get()).length, 0);
  assert.equal(dupData.get().calls.some(c => c[0] === 'pull'), false);
  assert.equal(dupData.get().containers.manager.running, true);

  const invalidCpaMounts = [
    [
      { type: 'tmpfs', src: '', dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: '/valid/auths', dst: '/root/.cli-proxy-api', readonly: false },
    ],
    [
      { type: 'bind', src: '/valid/config.yaml', dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'tmpfs', src: '', dst: '/root/.cli-proxy-api', readonly: false },
    ],
    [
      { type: 'bind', src: '/bad,comma/config.yaml', dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: '/valid/auths', dst: '/root/.cli-proxy-api', readonly: false },
    ],
    [
      { type: 'bind', src: '/valid/config.yaml', dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: '/bad,comma/auths', dst: '/root/.cli-proxy-api', readonly: false },
    ],
    [
      { type: 'bind', src: '/valid/config-1.yaml', dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: '/valid/config-2.yaml', dst: '/CLIProxyAPI/config.yaml', readonly: false },
      { type: 'bind', src: '/valid/auths', dst: '/root/.cli-proxy-api', readonly: false },
    ],
  ];
  for (const cpaMounts of invalidCpaMounts) {
    const badCpa = fixture(t, { cpaMounts });
    const res = badCpa.invoke(['--confirm'], true);
    assert.notEqual(res.status, 0);
    assert.equal(commands(badCpa.get()).length, 0);
    assert.equal(badCpa.get().calls.some(c => c[0] === 'pull'), false);
    assert.equal(badCpa.get().containers.manager.running, true);
    assert.equal(badCpa.get().containers.cpa.running, true);
  }
});

test('Legacy 33-key manifest on /host_mnt resumed from phase=preflighted preserves unprobed state across reconcile exit 2 and succeeds on second resume', t => {
  const f = fixture(t, { bind: true, daemonBindPrefix: '/host_mnt', exitCodes: { run: 1 } });
  assert.notEqual(f.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(f.stateDir).phase, 'preflighted');

  // Rewrite manifest as a legacy 33-key manifest at phase=preflighted (without target_*_source, public_origin, cpa_auth_destination).
  const legacyOptionalPrefixes = [
    'public_origin\t', 'cpa_auth_destination\t',
    'target_source_source\t', 'target_cpa_config_source\t', 'target_cpa_auth_source\t',
    'manager_restart_policy\t', 'cpa_restart_policy\t',
    'host_ips\t', 'manager_tz\t', 'inherited_env_names\t',
  ];
  const legacyPreflightedLines = readFileSync(join(f.stateDir, 'manifest'), 'utf8')
    .trimEnd()
    .split('\n')
    .filter(l => !legacyOptionalPrefixes.some(prefix => l.startsWith(prefix)));
  assert.equal(legacyPreflightedLines.length, 33);
  writeFileSync(join(f.stateDir, 'manifest'), `${legacyPreflightedLines.join('\n')}\n`, { mode: 0o600 });

  // First resume advances from preflighted -> copied-in and fails at reconcile (exit 2); write_state must NOT persist unprobed target_*_source keys.
  f.change(s => { s.exitCodes = { reconcile: 2 }; });
  assert.notEqual(f.invoke().status, 0);
  const afterFirstResume = manifestMap(f.stateDir);
  assert.equal(afterFirstResume.phase, 'copied-in');
  assert.equal('target_source_source' in afterFirstResume, false);
  assert.equal('target_cpa_config_source' in afterFirstResume, false);
  assert.equal('target_cpa_auth_source' in afterFirstResume, false);

  // Second resume runs probe_daemon_bind_sources resume, persists /host_mnt target_*_source keys, and deploys cleanly.
  f.change(s => { s.exitCodes = {}; });
  succeeded(f.invoke());
  const afterSecondResume = manifestMap(f.stateDir);
  assert.equal(afterSecondResume.phase, 'deployed');
  assert.equal(afterSecondResume.target_source_source, `/host_mnt${f.source}`);
  assert.equal(afterSecondResume.target_cpa_config_source, `/host_mnt${f.cpaConfigPath}`);
  assert.equal(afterSecondResume.target_cpa_auth_source, `/host_mnt${f.cpaAuthDir}`);
  assert.equal(f.get().containers.target.running, true);
});

test('Checkpointing distinguishes phase=reconcile-pending from phase=reconciled and validates target_id boundaries', t => {
  // Reconcile exit 1 (upgrade_reconcile_mismatch) checkpoints phase=reconcile-pending before docker create.
  const pending = fixture(t, { exitCodes: { reconcile: 1 } });
  pending.change(s => {
    s.reconcileErrorCode = 'upgrade_reconcile_mismatch';
    s.failTargetCreateOnce = true;
  });
  assert.notEqual(pending.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(pending.stateDir).phase, 'reconcile-pending');
  assert.equal(manifestMap(pending.stateDir).target_id, '');

  // Non-empty target_id in manifest at phase=reconcile-pending is rejected before effects.
  const pendingManifest = readFileSync(join(pending.stateDir, 'manifest'), 'utf8');
  writeFileSync(
    join(pending.stateDir, 'manifest'),
    pendingManifest.replace('target_id\t', `target_id\t${targetID}`),
    { mode: 0o600 },
  );
  pending.change(s => { s.calls = []; });
  assert.notEqual(pending.invoke().status, 0);
  assert.equal(commands(pending.get()).length, 0);
  writeFileSync(join(pending.stateDir, 'manifest'), pendingManifest, { mode: 0o600 });

  // Resuming from phase=reconcile-pending when target container was not yet created re-runs idempotent run+reconcile and deploys.
  succeeded(pending.invoke());
  assert.equal(manifestMap(pending.stateDir).phase, 'deployed');
  assert.equal(manifestMap(pending.stateDir).target_id, targetID);

  // Interrupted right after docker create at phase=reconcile-pending (target exists in Docker, target_id empty in manifest) is accepted on resume and rollback.
  writeFileSync(join(pending.stateDir, 'manifest'), pendingManifest, { mode: 0o600 });
  pending.change(s => { s.containers.target.running = false; });
  succeeded(pending.invoke());
  assert.equal(manifestMap(pending.stateDir).phase, 'deployed');
  writeFileSync(join(pending.stateDir, 'manifest'), pendingManifest, { mode: 0o600 });
  succeeded(pending.invoke(['--rollback', '--confirm']));
  assert.equal(manifestMap(pending.stateDir).phase, 'rolled-back');

  // Reconcile exit 0 (recorded:true) checkpoints phase=reconciled before docker create and resumes cleanly.
  const cleanReconcile = fixture(t);
  cleanReconcile.change(s => { s.failTargetCreateOnce = true; });
  assert.notEqual(cleanReconcile.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(cleanReconcile.stateDir).phase, 'reconciled');
  assert.equal(manifestMap(cleanReconcile.stateDir).target_id, '');
  succeeded(cleanReconcile.invoke());
  assert.equal(manifestMap(cleanReconcile.stateDir).phase, 'deployed');
});

test('--network rejects host/none before pull or stop, canonicalizes network IDs to .Name, and deduplicates existing Manager networks', t => {
  for (const forbidden of ['host', 'none', 'alias-to-host', 'alias-to-none', 'alias-to-empty']) {
    const f = fixture(t);
    f.change(s => {
      s.networkAliases = {
        'alias-to-host': 'host',
        'alias-to-none': 'none',
        'alias-to-empty': '',
      };
    });
    const res = f.invoke(['--network', forbidden, '--confirm'], true);
    assert.notEqual(res.status, 0, `Expected rejection for --network ${forbidden}`);
    assert.equal(commands(f.get()).length, 0);
    assert.equal(f.get().calls.some(c => c[0] === 'pull'), false);
    assert.equal(existsSync(f.stateDir), false);
    assert.equal(f.get().containers.manager.running, true);
  }

  // Canonicalize network ID to .Name and deduplicate both original Manager networks and already-present extra_network.
  const dedup = fixture(t);
  dedup.change(s => {
    s.containers.manager.networks = ['synthetic-default', 'synthetic-cpa', 'synthetic-default'];
    s.networkAliases = {
      'net-id-existing-cpa': 'synthetic-cpa',
      'net-id-extra-cpa': 'extra-cpa-net',
    };
  });
  const existingNetOut = dedup.invoke(['--network', 'net-id-existing-cpa', '--confirm'], true);
  succeeded(existingNetOut);
  assert.equal(manifestMap(dedup.stateDir).networks, 'synthetic-default,synthetic-cpa');
  assert.equal(manifestMap(dedup.stateDir).extra_network, 'synthetic-cpa');
  assert.match(existingNetOut.stdout, /networks: synthetic-default,synthetic-cpa$/m);
  assert.deepEqual(dedup.get().containers.target.networks, ['synthetic-default', 'synthetic-cpa']);
  // Resuming with either the canonical name or the network ID succeeds; a different network conflicts.
  succeeded(dedup.invoke(['--network', 'synthetic-cpa']));
  succeeded(dedup.invoke(['--network', 'net-id-existing-cpa']));
  assert.notEqual(dedup.invoke(['--network', 'extra-cpa-net']).status, 0);

  // Tampering extra_network in manifest to host or none fails closed in load_state before effects.
  const baseManifest = readFileSync(join(dedup.stateDir, 'manifest'), 'utf8');
  for (const badNet of ['host', 'none']) {
    writeFileSync(
      join(dedup.stateDir, 'manifest'),
      baseManifest.replace('extra_network\tsynthetic-cpa', `extra_network\t${badNet}`),
      { mode: 0o600 },
    );
    dedup.change(s => { s.calls = []; });
    assert.notEqual(dedup.invoke().status, 0);
    assert.notEqual(dedup.invoke(['--rollback', '--confirm']).status, 0);
    assert.equal(commands(dedup.get()).length, 0);
  }
  writeFileSync(join(dedup.stateDir, 'manifest'), baseManifest, { mode: 0o600 });

  // Network ID for a distinct extra network canonicalizes to extra-cpa-net and attaches once.
  const extraId = fixture(t);
  extraId.change(s => {
    s.networkAliases = { 'net-id-extra-cpa': 'extra-cpa-net' };
  });
  const extraOut = extraId.invoke(['--network', 'net-id-extra-cpa', '--confirm'], true);
  succeeded(extraOut);
  assert.equal(manifestMap(extraId.stateDir).extra_network, 'extra-cpa-net');
  assert.match(extraOut.stdout, /networks: synthetic-default,synthetic-cpa,extra-cpa-net$/m);
  assert.deepEqual(extraId.get().containers.target.networks, ['synthetic-default', 'synthetic-cpa', 'extra-cpa-net']);
});

test('release_state_lock cleans up .lock and uncommitted state_dir when interrupted before pid file is present', t => {
  const f = fixture(t, { bind: true });
  f.change(s => { s.unlinkLockPidAndFailOnce = true; });
  assert.notEqual(f.invoke(['--confirm'], true).status, 0);
  assert.equal(existsSync(join(f.stateDir, '.lock')), false);
  assert.equal(existsSync(f.stateDir), false);

  // Subsequent retry on the same state_dir succeeds without being blocked by an orphaned .lock directory.
  succeeded(f.invoke(['--confirm'], true));
  assert.equal(manifestMap(f.stateDir).phase, 'deployed');
});

test('Explicit --mode external skips Managed-only CPA nested auth and tmpfs overlay checks without stopping CPA', t => {
  // Nested child mount under /root/.cli-proxy-api refuses auto/managed mode, while --mode external succeeds untouched.
  const nested = fixture(t);
  nested.change(s => {
    s.containers.cpa.mounts.push({ type: 'bind', src: join(nested.cpaRoot, 'sub'), dst: '/root/.cli-proxy-api/sub', readonly: false });
  });
  const nestedDefault = nested.invoke(['--confirm'], true);
  assert.notEqual(nestedDefault.status, 0);
  assert.match(nestedDefault.stderr, /Nested CPA auth mounts are unsupported/);
  const nestedManaged = nested.invoke(['--mode', 'managed', '--confirm'], true);
  assert.notEqual(nestedManaged.status, 0);
  assert.match(nestedManaged.stderr, /Nested CPA auth mounts are unsupported/);
  assert.equal(commands(nested.get()).length, 0);
  assert.equal(nested.get().containers.manager.running, true);
  assert.equal(nested.get().containers.cpa.running, true);

  succeeded(nested.invoke(['--mode', 'external', '--confirm'], true));
  const nestedManifest = manifestMap(nested.stateDir);
  assert.equal(nestedManifest.mode, 'external');
  assert.equal(nestedManifest.cpa_config_type, '');
  assert.equal(nestedManifest.cpa_config_source, '');
  assert.equal(nestedManifest.cpa_auth_destination, '');
  assert.equal(nestedManifest.cpa_auth_type, '');
  assert.equal(nestedManifest.cpa_auth_source, '');
  assert.equal(nested.get().containers.cpa.running, true);
  assert.deepEqual(nested.get().calls.filter(c => c[0] === 'stop').map(c => c.at(-1)), [managerID]);
  assert.equal(nested.get().containers.target.mounts.some(m => m.dst === '/upgrade/cpa/config.yaml' || m.dst === '/upgrade/auths'), false);
  succeeded(nested.invoke());

  // tmpfs overlay on /root/.cli-proxy-api refuses auto/managed mode, while --mode external succeeds untouched.
  const tmpfsOverlay = fixture(t);
  tmpfsOverlay.change(s => {
    s.containers.cpa.tmpfs = { '/root/.cli-proxy-api': '' };
  });
  const tmpfsDefault = tmpfsOverlay.invoke(['--confirm'], true);
  assert.notEqual(tmpfsDefault.status, 0);
  assert.match(tmpfsDefault.stderr, /CPA auth directory cannot be backed or overlaid by tmpfs/);
  const tmpfsManaged = tmpfsOverlay.invoke(['--mode', 'managed', '--confirm'], true);
  assert.notEqual(tmpfsManaged.status, 0);
  assert.match(tmpfsManaged.stderr, /CPA auth directory cannot be backed or overlaid by tmpfs/);
  assert.equal(commands(tmpfsOverlay.get()).length, 0);
  assert.equal(tmpfsOverlay.get().containers.manager.running, true);
  assert.equal(tmpfsOverlay.get().containers.cpa.running, true);

  succeeded(tmpfsOverlay.invoke(['--mode', 'external', '--confirm'], true));
  const tmpfsManifest = manifestMap(tmpfsOverlay.stateDir);
  assert.equal(tmpfsManifest.mode, 'external');
  assert.equal(tmpfsManifest.cpa_config_type, '');
  assert.equal(tmpfsManifest.cpa_config_source, '');
  assert.equal(tmpfsManifest.cpa_auth_destination, '');
  assert.equal(tmpfsManifest.cpa_auth_type, '');
  assert.equal(tmpfsManifest.cpa_auth_source, '');
  assert.equal(tmpfsOverlay.get().containers.cpa.running, true);
  assert.deepEqual(tmpfsOverlay.get().calls.filter(c => c[0] === 'stop').map(c => c.at(-1)), [managerID]);
  assert.equal(tmpfsOverlay.get().containers.target.mounts.some(m => m.dst === '/upgrade/cpa/config.yaml' || m.dst === '/upgrade/auths'), false);
  succeeded(tmpfsOverlay.invoke());
});

test('Activated v2 resume accepts canonical $ and & control prefixes including Go JSON \\u0026 escaping', t => {
  const f = fixture(t);
  succeeded(f.invoke(['--confirm'], true));
  for (const prefix of ['/ops$admin', '/ops&admin', '/ops&a&b$1']) {
    f.change(s => {
      s.operationStage = 'complete';
      s.committedControlPath = prefix;
      s.hideFreshControlRoute = false;
      s.stopTargetAfterCanonicalPolls = 0;
      s.canonicalRoutePolls = 0;
      s.identityRoutePolls = 0;
      s.containers.target.running = false;
    });
    const resumed = f.invoke();
    succeeded(resumed);
    assert.equal(resumed.stdout.includes('Upgrade UI:'), false);
    assert.equal(
      resumed.stdout.split('\n').includes(`Management console: http://localhost:38684${prefix}`),
      true,
      `Expected exact Management console line for ${prefix}, got:\n${resumed.stdout}`,
    );

    // Fallback through upgrade status --json when internal fresh-routing control read is unavailable.
    f.change(s => { s.hideFreshControlRoute = true; });
    const fallback = f.invoke();
    succeeded(fallback);
    assert.equal(fallback.stdout.includes('Upgrade UI:'), false);
    assert.equal(
      fallback.stdout.split('\n').includes(`Management console: http://localhost:38684${prefix}`),
      true,
      `Expected exact fallback Management console line for ${prefix}, got:\n${fallback.stdout}`,
    );
  }

  // Non-canonical characters remain rejected even after JSON decoding.
  // Stop the synthetic target on the post-check State.Running inspect after 1 canonical poll so each
  // case exits deterministically with status 1 instead of spinning 30 polls into spawnSync ETIMEDOUT.
  for (const invalid of ['/ops\\admin', '/ops?admin', '/ops#admin', '/ops admin', '/ops/../admin']) {
    f.change(s => {
      s.operationStage = 'complete';
      s.committedControlPath = invalid;
      s.hideFreshControlRoute = false;
      s.canonicalRoutePolls = 0;
      s.identityRoutePolls = 0;
      s.readinessPolls = 0;
      s.stopTargetAfterCanonicalPolls = 1;
      s.containers.target.running = false;
    });
    const res = f.invoke();
    assert.equal(res.error, undefined, `Expected clean exit without spawn error for ${invalid}: ${res.error}`);
    assert.equal(res.status, 1, `Expected exit 1 for invalid control prefix ${invalid}, got ${res.status}\n${res.stderr}`);
    assert.match(
      res.stderr,
      /Target UI or committed canonical management route is not ready/,
      `Expected readiness refusal stderr for invalid control prefix ${invalid}, got:\n${res.stderr}`,
    );
    const after = f.get();
    assert.equal(after.canonicalRoutePolls, 1, `Expected bounded canonical route poll for ${invalid}`);
    assert.equal(after.identityRoutePolls || 0, 0, `Expected valid_control_prefix to block identity wget for ${invalid}`);
  }
});

test('External mode resume and rollback allow an associated CPA recorded as stopped to start later', t => {
  // Deployed external upgrade: associated CPA starts stopped (cpa_running=false) and is started later.
  const ext = fixture(t);
  ext.change(s => { s.containers.cpa.running = false; });
  succeeded(ext.invoke(['--mode', 'external', '--confirm'], true));
  const deployedManifest = manifestMap(ext.stateDir);
  assert.equal(deployedManifest.mode, 'external');
  assert.equal(deployedManifest.cpa_id, cpaID);
  assert.equal(deployedManifest.cpa_running, 'false');
  assert.equal(deployedManifest.phase, 'deployed');
  assert.equal(ext.get().containers.cpa.running, false);

  // Operator starts the external CPA after preparation; resume must succeed without stopping CPA.
  ext.change(s => {
    s.containers.cpa.running = true;
    s.containers.target.running = false;
    s.calls = [];
  });
  succeeded(ext.invoke());
  assert.equal(ext.get().containers.target.running, true);
  assert.equal(ext.get().containers.cpa.running, true);
  assert.equal(ext.get().calls.some(c => c[0] === 'stop' && c.at(-1) === cpaID), false);

  // Explicit rollback must also succeed while the external CPA is running and leave it untouched.
  ext.change(s => { s.calls = []; });
  succeeded(ext.invoke(['--rollback', '--confirm']));
  assert.equal(manifestMap(ext.stateDir).phase, 'rolled-back');
  assert.equal(ext.get().containers.target.running, false);
  assert.equal(ext.get().containers.manager.running, true);
  assert.equal(ext.get().containers.cpa.running, true);
  assert.equal(ext.get().calls.some(c => (c[0] === 'stop' || c[0] === 'start') && c.at(-1) === cpaID), false);

  // Mid-upgrade resume from phase=stopped also succeeds when the associated external CPA starts later.
  const mid = fixture(t, { exitCodes: { preflight: 1 } });
  mid.change(s => { s.containers.cpa.running = false; });
  const failedPreflight = mid.invoke(['--mode', 'external', '--confirm'], true);
  assert.equal(failedPreflight.error, undefined);
  assert.notEqual(failedPreflight.status, 0);
  assert.equal(manifestMap(mid.stateDir).phase, 'stopped');
  assert.equal(manifestMap(mid.stateDir).cpa_running, 'false');

  mid.change(s => {
    s.exitCodes = {};
    s.containers.cpa.running = true;
    s.calls = [];
  });
  succeeded(mid.invoke());
  assert.equal(manifestMap(mid.stateDir).phase, 'deployed');
  assert.equal(mid.get().containers.cpa.running, true);
  assert.equal(mid.get().calls.some(c => c[0] === 'stop' && c.at(-1) === cpaID), false);
  succeeded(mid.invoke(['--rollback', '--confirm']));
  assert.equal(manifestMap(mid.stateDir).phase, 'rolled-back');
  assert.equal(mid.get().containers.manager.running, true);
  assert.equal(mid.get().containers.cpa.running, true);
});

test('Managed cutover clears --restart always before stop, detects live policy drift, supports legacy manifests, and restores on rollback', t => {
  const alwaysManaged = fixture(t);
  alwaysManaged.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'always', maxRetryCount: 0 };
  });
  succeeded(alwaysManaged.invoke(['--confirm'], true));
  const deployedManifest = manifestMap(alwaysManaged.stateDir);
  assert.equal(deployedManifest.manager_restart_policy, 'always');
  assert.equal(deployedManifest.cpa_restart_policy, 'always');
  assert.equal(alwaysManaged.get().containers.manager.restartPolicy.name, 'no');
  assert.equal(alwaysManaged.get().containers.cpa.restartPolicy.name, 'no');
  // --restart always was cleared before docker stop on original containers.
  const firstUpdateIdx = alwaysManaged.get().calls.findIndex(c => c[0] === 'update');
  const firstStopIdx = alwaysManaged.get().calls.findIndex(c => c[0] === 'stop');
  assert.ok(firstUpdateIdx >= 0 && firstUpdateIdx < firstStopIdx);

  // Unconfirmed rollback on a legacy manifest without target_*_source performs zero mount-probe or lock mutations.
  const rawBeforeRollbackPrompt = readFileSync(join(alwaysManaged.stateDir, 'manifest'), 'utf8');
  const strippedTargetMountLines = rawBeforeRollbackPrompt
    .trimEnd()
    .split('\n')
    .filter(l => !l.startsWith('target_source_source\t') && !l.startsWith('target_cpa_config_source\t') && !l.startsWith('target_cpa_auth_source\t'));
  writeFileSync(join(alwaysManaged.stateDir, 'manifest'), `${strippedTargetMountLines.join('\n')}\n`, { mode: 0o600 });
  alwaysManaged.change(s => { s.calls = []; s.locksObserved = []; });
  assert.notEqual(alwaysManaged.invoke(['--rollback']).status, 0);
  assert.equal(commands(alwaysManaged.get()).length, 0);
  assert.equal(alwaysManaged.get().calls.some(c => c[0] === 'create' || c[0] === 'container' || c[0] === 'pull'), false);
  assert.equal(existsSync(join(alwaysManaged.stateDir, '.lock')), false);

  succeeded(alwaysManaged.invoke(['--rollback', '--confirm']));
  assert.equal(manifestMap(alwaysManaged.stateDir).phase, 'rolled-back');
  assert.equal(alwaysManaged.get().containers.manager.restartPolicy.name, 'always');
  assert.equal(alwaysManaged.get().containers.cpa.restartPolicy.name, 'always');
  assert.equal(alwaysManaged.get().containers.manager.running, true);
  assert.equal(alwaysManaged.get().containers.cpa.running, true);

  // Crash window 1: interrupted in phase=prepared AFTER docker update --restart no and BEFORE phase=stopped.
  // Both resume AND rollback must accept live 'no' for recorded 'always' and recover cleanly.
  const crashPreparedResume = fixture(t);
  crashPreparedResume.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.failStopContainerOnce = managerID;
  });
  assert.notEqual(crashPreparedResume.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(crashPreparedResume.stateDir).phase, 'prepared');
  assert.equal(crashPreparedResume.get().containers.manager.restartPolicy.name, 'no');
  assert.equal(crashPreparedResume.get().containers.cpa.restartPolicy.name, 'no');
  succeeded(crashPreparedResume.invoke());
  assert.equal(manifestMap(crashPreparedResume.stateDir).phase, 'deployed');
  assert.equal(crashPreparedResume.get().containers.manager.restartPolicy.name, 'no');

  const crashPreparedRollback = fixture(t);
  crashPreparedRollback.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.failStopContainerOnce = managerID;
  });
  assert.notEqual(crashPreparedRollback.invoke(['--confirm'], true).status, 0);
  assert.equal(manifestMap(crashPreparedRollback.stateDir).phase, 'prepared');
  assert.equal(crashPreparedRollback.get().containers.manager.restartPolicy.name, 'no');
  succeeded(crashPreparedRollback.invoke(['--rollback', '--confirm']));
  assert.equal(manifestMap(crashPreparedRollback.stateDir).phase, 'rolled-back');
  assert.equal(crashPreparedRollback.get().containers.manager.restartPolicy.name, 'always');
  assert.equal(crashPreparedRollback.get().containers.cpa.restartPolicy.name, 'always');

  // Crash window 2: rollback writes phase=rolled-back before restore/start; retry after start failure or pre-restore crash succeeds.
  const crashRollbackRetry = fixture(t);
  crashRollbackRetry.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'always', maxRetryCount: 0 };
  });
  succeeded(crashRollbackRetry.invoke(['--confirm'], true));
  crashRollbackRetry.change(s => { s.failStartContainerOnce = managerID; });
  assert.notEqual(crashRollbackRetry.invoke(['--rollback', '--confirm']).status, 0);
  assert.equal(manifestMap(crashRollbackRetry.stateDir).phase, 'rolled-back');
  // Also simulate crash before restore_always_restart_policies finished (live still 'no' at phase=rolled-back).
  crashRollbackRetry.change(s => {
    s.containers.manager.restartPolicy = { name: 'no', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'no', maxRetryCount: 0 };
    s.containers.cpa.running = false;
  });
  succeeded(crashRollbackRetry.invoke(['--rollback', '--confirm']));
  assert.equal(crashRollbackRetry.get().containers.manager.restartPolicy.name, 'always');
  assert.equal(crashRollbackRetry.get().containers.cpa.restartPolicy.name, 'always');
  assert.equal(crashRollbackRetry.get().containers.manager.running, true);
  assert.equal(crashRollbackRetry.get().containers.cpa.running, true);

  // Legacy 33-key and 38-key manifests: direct rollback omits unhydrated restart keys and remains retryable after start failure.
  for (const legacyKind of ['33', '38']) {
    const legRb = fixture(t);
    succeeded(legRb.invoke(['--confirm'], true));
    const legLines = readFileSync(join(legRb.stateDir, 'manifest'), 'utf8')
      .trimEnd()
      .split('\n')
      .filter(l => {
        if (['manager_restart_policy\t', 'cpa_restart_policy\t', 'host_ips\t', 'manager_tz\t', 'inherited_env_names\t'].some(p => l.startsWith(p))) return false;
        if (legacyKind === '33' && ['public_origin\t', 'cpa_auth_destination\t', 'target_source_source\t', 'target_cpa_config_source\t', 'target_cpa_auth_source\t'].some(p => l.startsWith(p))) return false;
        return true;
      });
    assert.equal(legLines.length, Number(legacyKind));
    writeFileSync(join(legRb.stateDir, 'manifest'), `${legLines.join('\n')}\n`, { mode: 0o600 });
    legRb.change(s => { s.failStartContainerOnce = managerID; });
    assert.notEqual(legRb.invoke(['--rollback', '--confirm']).status, 0);
    const afterFailedStart = manifestMap(legRb.stateDir);
    assert.equal(afterFailedStart.phase, 'rolled-back');
    assert.equal('manager_restart_policy' in afterFailedStart, false);
    assert.equal('cpa_restart_policy' in afterFailedStart, false);
    succeeded(legRb.invoke(['--rollback', '--confirm']));
    assert.equal(legRb.get().containers.manager.running, true);
  }

  // Legacy manifest resumed when original containers still had --restart always hydrates and clears them safely.
  const legacyAlways = fixture(t, { exitCodes: { run: 1 } });
  assert.notEqual(legacyAlways.invoke(['--confirm'], true).status, 0);
  const stripRestartLines = readFileSync(join(legacyAlways.stateDir, 'manifest'), 'utf8')
    .trimEnd()
    .split('\n')
    .filter(l => !l.startsWith('manager_restart_policy\t') && !l.startsWith('cpa_restart_policy\t'));
  writeFileSync(join(legacyAlways.stateDir, 'manifest'), `${stripRestartLines.join('\n')}\n`, { mode: 0o600 });
  legacyAlways.change(s => {
    s.exitCodes = {};
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'always', maxRetryCount: 0 };
  });
  succeeded(legacyAlways.invoke());
  assert.equal(manifestMap(legacyAlways.stateDir).manager_restart_policy, 'always');
  assert.equal(legacyAlways.get().containers.manager.restartPolicy.name, 'no');
  assert.equal(legacyAlways.get().containers.cpa.restartPolicy.name, 'no');

  // If an original starts during restart-policy neutralization on either resume branch, resume fails closed before starting target or running migration.
  const startedDuringExistingTargetResume = fixture(t);
  startedDuringExistingTargetResume.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
  });
  succeeded(startedDuringExistingTargetResume.invoke(['--confirm'], true));
  startedDuringExistingTargetResume.change(s => {
    s.containers.target.running = false;
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.startOriginalOnUpdate = managerID;
    s.calls = [];
  });
  assert.notEqual(startedDuringExistingTargetResume.invoke().status, 0);
  assert.equal(startedDuringExistingTargetResume.get().containers.target.running, false);

  const startedDuringOfflineResume = fixture(t, { exitCodes: { run: 1 } });
  startedDuringOfflineResume.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
  });
  assert.notEqual(startedDuringOfflineResume.invoke(['--confirm'], true).status, 0);
  startedDuringOfflineResume.change(s => {
    s.exitCodes = {};
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.startOriginalOnUpdate = managerID;
    s.calls = [];
  });
  assert.notEqual(startedDuringOfflineResume.invoke().status, 0);
  assert.equal(runs(startedDuringOfflineResume.get()).length, 0);

  // Unexpected live policy mutation (recorded no -> live always, or recorded always -> live unless-stopped) fails closed on resume.
  const driftedPolicy = fixture(t);
  succeeded(driftedPolicy.invoke(['--confirm'], true));
  driftedPolicy.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.calls = [];
  });
  assert.notEqual(driftedPolicy.invoke().status, 0);
  assert.equal(commands(driftedPolicy.get()).length, 0);

  // External mode clears --restart always on Manager only, leaving associated CPA untouched.
  const alwaysExt = fixture(t);
  alwaysExt.change(s => {
    s.containers.manager.restartPolicy = { name: 'always', maxRetryCount: 0 };
    s.containers.cpa.restartPolicy = { name: 'always', maxRetryCount: 0 };
  });
  succeeded(alwaysExt.invoke(['--mode', 'external', '--confirm'], true));
  assert.equal(alwaysExt.get().containers.manager.restartPolicy.name, 'no');
  assert.equal(alwaysExt.get().containers.cpa.restartPolicy.name, 'always');
  assert.equal(alwaysExt.get().calls.some(c => c[0] === 'update' && c.at(-1) === cpaID), false);
});

test('Multi-IP and wildcard address families, canonical IPv6 deduplication, strict TZ, and credential-safe --inherit-env work end to end', t => {
  const proxySecret = 'http://proxy-user:proxy-secret-token@proxy.internal:8080';
  const multi = fixture(t, {
    managerEnv: {
      TZ: 'Asia/Shanghai',
      HTTP_PROXY: proxySecret,
      HTTPS_PROXY: proxySecret,
      NO_PROXY: 'localhost,127.0.0.1,.internal',
      EMPTY_CUSTOM_TAG: '',
    },
  });
  multi.change(s => {
    s.allowedInheritedEnvKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'EMPTY_CUSTOM_TAG'];
    s.containers.manager.ports = [
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
      { ip: '2001:0DB8:0:0:0:0:0:0005', port: '38684', proto: '18317/tcp' },
      { ip: '2001:db8::5', port: '38684', proto: '18317/tcp' },
    ];
  });
  const out = multi.invoke([
    '--inherit-env', 'HTTP_PROXY',
    '--inherit-env', 'HTTPS_PROXY',
    '--inherit-env', 'NO_PROXY',
    '--inherit-env', 'EMPTY_CUSTOM_TAG',
    '--confirm',
  ], true);
  succeeded(out);
  assert.equal(out.stdout.includes('proxy-secret-token'), false);
  assert.equal(out.stderr.includes('proxy-secret-token'), false);

  const rawManifest = readFileSync(join(multi.stateDir, 'manifest'), 'utf8');
  assert.equal(rawManifest.includes('proxy-secret-token'), false);
  const m = manifestMap(multi.stateDir);
  assert.equal(m.host_ip, '10.0.0.5');
  assert.equal(m.host_ips, '10.0.0.5,2001:db8::5');
  assert.equal(m.manager_tz, 'Asia/Shanghai');
  assert.equal(m.inherited_env_names, 'HTTP_PROXY,HTTPS_PROXY,NO_PROXY,EMPTY_CUSTOM_TAG');

  const target = multi.get().containers.target;
  assert.deepEqual(target.ports, [
    { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
    { ip: '2001:db8::5', port: '38684', proto: '18317/tcp' },
  ]);
  assert.equal(target.env.TZ, 'Asia/Shanghai');
  assert.equal(target.env.HTTP_PROXY, proxySecret);
  assert.equal(target.env.HTTPS_PROXY, proxySecret);
  assert.equal(target.env.NO_PROXY, 'localhost,127.0.0.1,.internal');
  assert.equal(target.env.EMPTY_CUSTOM_TAG, '');
  assert.equal(target.env.CPA_UPSTREAM_URL, 'http://127.0.0.1:8317');

  // Reordered equivalent bindings AND non-compressed IPv6 in HostConfig.PortBindings pass target_identity;
  // missing, extra, or duplicate bindings and tampered CPA_UPSTREAM_URL fail closed.
  multi.change(s => {
    s.containers.target.portBindings = [
      { ip: '2001:db8:0:0:0:0:0:5', port: '38684', proto: '18317/tcp' },
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
    ];
  });
  succeeded(multi.invoke());
  assert.notEqual(multi.invoke(['--inherit-env', 'HTTP_PROXY']).status, 0);

  for (const badPortBindings of [
    [{ ip: '10.0.0.5', port: '38684', proto: '18317/tcp' }],
    [
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
      { ip: '2001:db8::5', port: '38684', proto: '18317/tcp' },
      { ip: '192.168.1.9', port: '38684', proto: '18317/tcp' },
    ],
    [
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
    ],
  ]) {
    multi.change(s => { s.containers.target.portBindings = badPortBindings; s.calls = []; });
    assert.notEqual(multi.invoke().status, 0);
    assert.equal(commands(multi.get()).length, 0);
  }
  multi.change(s => {
    s.containers.target.portBindings = [
      { ip: '2001:db8::5', port: '38684', proto: '18317/tcp' },
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
    ];
    s.containers.target.env.CPA_UPSTREAM_URL = 'http://cli-proxy-api:8317';
    s.calls = [];
  });
  assert.notEqual(multi.invoke().status, 0);
  assert.equal(commands(multi.get()).length, 0);
  multi.change(s => { s.containers.target.env.CPA_UPSTREAM_URL = 'http://127.0.0.1:8317'; });
  succeeded(multi.invoke(['--rollback', '--confirm']));
  // Dual-stack wildcard (0.0.0.0 + ::) and IPv6-only wildcard (::) preserve exact address families.
  const dualWildcard = fixture(t);
  dualWildcard.change(s => {
    s.containers.manager.ports = [
      { ip: '0.0.0.0', port: '38684', proto: '18317/tcp' },
      { ip: '::', port: '38684', proto: '18317/tcp' },
    ];
  });
  succeeded(dualWildcard.invoke(['--confirm'], true));
  assert.equal(manifestMap(dualWildcard.stateDir).host_ips, '0.0.0.0,::');
  assert.deepEqual(dualWildcard.get().containers.target.ports, [
    { ip: '0.0.0.0', port: '38684', proto: '18317/tcp' },
    { ip: '::', port: '38684', proto: '18317/tcp' },
  ]);
  succeeded(dualWildcard.invoke());

  const v6Wildcard = fixture(t);
  v6Wildcard.change(s => {
    s.containers.manager.ports = [{ ip: '::', port: '38684', proto: '18317/tcp' }];
  });
  succeeded(v6Wildcard.invoke(['--confirm'], true));
  assert.equal(manifestMap(v6Wildcard.stateDir).host_ip, '::');
  assert.equal(manifestMap(v6Wildcard.stateDir).host_ips, '::');
  assert.deepEqual(v6Wildcard.get().containers.target.ports, [
    { ip: '::', port: '38684', proto: '18317/tcp' },
  ]);

  // Reserved / Manager / CPA / runtime variables are rejected before pull or stop.
  for (const forbidden of [
    'CPA_MANAGEMENT_KEY', 'CPA_MANAGEMENT_KEY_FILE', 'CPA_UPSTREAM_URL',
    'CPA_MANAGER_ADMIN_KEY', 'HTTP_ADDR', 'PANEL_PATH', 'PORT', 'HOST',
    'USAGE_DB_PATH', 'CPAMP_PUBLIC_ORIGIN', 'GOFLAGS', 'LD_PRELOAD', 'TZ',
  ]) {
    const bad = fixture(t);
    const res = bad.invoke(['--inherit-env', forbidden, '--confirm'], true);
    assert.notEqual(res.status, 0, `Expected rejection for --inherit-env ${forbidden}`);
    assert.equal(commands(bad.get()).length, 0);
    assert.equal(bad.get().calls.some(c => c[0] === 'pull'), false);
  }

  // Multiline env value, duplicate env key, and empty TZ= fail closed without echoing secret payloads.
  const multilineSecret = fixture(t, { managerEnv: { CUSTOM_PROXY: 'line1-secret\nEVIL=1' } });
  multilineSecret.change(s => { s.allowedInheritedEnvKeys = ['CUSTOM_PROXY']; });
  const mlOut = multilineSecret.invoke(['--inherit-env', 'CUSTOM_PROXY', '--confirm'], true);
  assert.notEqual(mlOut.status, 0);
  assert.equal(mlOut.stdout.includes('line1-secret'), false);
  assert.equal(mlOut.stderr.includes('line1-secret'), false);
  assert.equal(commands(multilineSecret.get()).length, 0);

  const emptyTz = fixture(t, { managerEnv: { TZ: '' } });
  assert.notEqual(emptyTz.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(emptyTz.get()).length, 0);

  const invalidTz = fixture(t, { managerEnv: { TZ: '../bad-tz-token' } });
  const tzOut = invalidTz.invoke(['--confirm'], true);
  assert.notEqual(tzOut.status, 0);
  assert.equal(tzOut.stderr.includes('bad-tz-token'), false);

  // Failed TZ inspect on original Manager or unset-TZ target container fails closed instead of silently treating TZ as unset.
  const failedSourceTzInspect = fixture(t, { managerEnv: { TZ: 'Asia/Shanghai' } });
  failedSourceTzInspect.change(s => { s.failEnvInspectFor = { containerID: managerID, key: 'TZ' }; });
  assert.notEqual(failedSourceTzInspect.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(failedSourceTzInspect.get()).length, 0);

  const failedTargetTzInspect = fixture(t);
  succeeded(failedTargetTzInspect.invoke(['--confirm'], true));
  failedTargetTzInspect.change(s => {
    s.failEnvInspectFor = { containerID: targetID, key: 'TZ' };
    s.calls = [];
  });
  assert.notEqual(failedTargetTzInspect.invoke().status, 0);
  assert.equal(commands(failedTargetTzInspect.get()).length, 0);

  // Mixed wildcard + concrete IP binding fails closed before pull or stop.
  const mixedIp = fixture(t);
  mixedIp.change(s => {
    s.containers.manager.ports = [
      { ip: '0.0.0.0', port: '38684', proto: '18317/tcp' },
      { ip: '10.0.0.5', port: '38684', proto: '18317/tcp' },
    ];
  });
  assert.notEqual(mixedIp.invoke(['--confirm'], true).status, 0);
  assert.equal(commands(mixedIp.get()).length, 0);
});

test('--target-data-dir validates emptiness, symlinks, overlaps and storage-check pre-stop before touching originals', t => {
  const nonExistent = fixture(t);
  nonExistent.change(s => { s.allowSingleBindMode = true; });
  const missingDir = join(nonExistent.root, 'does-not-exist');
  const rMissing = nonExistent.invoke(['--target-data-dir', missingDir, '--confirm'], true);
  assert.notEqual(rMissing.status, 0);
  assert.match(rMissing.stderr, /does not exist/);
  assert.equal(commands(nonExistent.get()).length, 0);

  const symlinkFix = fixture(t);
  symlinkFix.change(s => { s.allowSingleBindMode = true; });
  const realEmpty = join(symlinkFix.root, 'real-empty');
  const linkTarget = join(symlinkFix.root, 'link-target');
  mkdirSync(realEmpty, { mode: 0o755 });
  symlinkSync(realEmpty, linkTarget);
  const rSym = symlinkFix.invoke(['--target-data-dir', linkTarget, '--confirm'], true);
  assert.notEqual(rSym.status, 0);
  assert.match(rSym.stderr, /symlink/);
  assert.equal(commands(symlinkFix.get()).length, 0);

  const nonEmptyFix = fixture(t);
  nonEmptyFix.change(s => { s.allowSingleBindMode = true; });
  const populated = join(nonEmptyFix.root, 'populated');
  mkdirSync(populated, { mode: 0o755 });
  writeFileSync(join(populated, '.keep'), 'existing');
  const rNonEmpty = nonEmptyFix.invoke(['--target-data-dir', populated, '--confirm'], true);
  assert.notEqual(rNonEmpty.status, 0);
  assert.match(rNonEmpty.stderr, /not empty/);
  assert.equal(commands(nonEmptyFix.get()).length, 0);

  // Overlap with state-dir and with 1.x source/CPA bind paths (including /host_mnt normalization) fail closed before stop.
  const stateOverlap = fixture(t);
  stateOverlap.change(s => { s.allowSingleBindMode = true; });
  const targetOverlapDir = join(stateOverlap.root, 'target-overlap');
  mkdirSync(targetOverlapDir, { mode: 0o755 });
  const nestedStateDir = join(targetOverlapDir, 'nested-state');
  const rStateOverlap = stateOverlap.invoke(['--target-data-dir', targetOverlapDir, '--confirm'], true, { stateDir: nestedStateDir });
  assert.notEqual(rStateOverlap.status, 0);
  assert.match(rStateOverlap.stderr, /overlaps target data directory/);
  assert.equal(commands(stateOverlap.get()).length, 0);

  const sourceOverlap = fixture(t, { bind: true });
  sourceOverlap.change(s => { s.allowSingleBindMode = true; });
  const nestedInSource = join(sourceOverlap.source, 'sub-target');
  mkdirSync(nestedInSource, { mode: 0o755 });
  const rSrcOverlap = sourceOverlap.invoke(['--target-data-dir', nestedInSource, '--confirm'], true);
  assert.notEqual(rSrcOverlap.status, 0);
  assert.match(rSrcOverlap.stderr, /overlaps original Manager source bind path/);
  assert.equal(commands(sourceOverlap.get()).length, 0);
  rmSync(nestedInSource, { recursive: true, force: true });

  // Pre-stop storage-check failure aborts BEFORE stopping originals and leaves target dir empty and state dir cleaned up.
  const storageFail = fixture(t, { bind: true });
  storageFail.change(s => {
    s.allowSingleBindMode = true;
    s.failStorageCheck = 'filesystem did not persist POSIX ownership/mode (NTFS)';
  });
  const hostDataDir = join(storageFail.root, 'host-data');
  mkdirSync(hostDataDir, { mode: 0o755 });
  const rProbeFail = storageFail.invoke(['--target-data-dir', hostDataDir, '--confirm'], true);
  assert.notEqual(rProbeFail.status, 0);
  assert.match(rProbeFail.stderr, /storage-check/);
  const postState = storageFail.get();
  assert.equal(postState.containers.manager.running, true);
  assert.equal(postState.containers.cpa.running, true);
  assert.equal(postState.calls.some(c => c[0] === 'stop'), false);
  assert.equal(existsSync(join(storageFail.stateDir, 'manifest')), false);
  assert.equal(readdirSync(hostDataDir).length, 0);
});

test('--target-data-dir writes manifest_version=2, runs single-bind-data topology, and executes hardened Compose handoff', t => {
  const fx = fixture(t, {
    bind: true,
    daemonBindPrefix: '/host_mnt',
    managerEnv: { TZ: 'Asia/Shanghai', CUSTOM_PROXY: 'http://proxy.internal:8080' },
  });
  const badPath = fx.invoke(['--target-data-dir', join(fx.root, 'quoted"path')], true);
  assert.notEqual(badPath.status, 0);
  assert.match(badPath.stderr, /double-quote/);
  assert.equal(fx.get().calls.length, 0);
  fx.change(s => {
    s.allowSingleBindMode = true;
    s.allowedInheritedEnvKeys = ['CUSTOM_PROXY'];
    s.containers.manager.ports = [{ ip: '127.0.0.1', port: '38684', proto: '18317/tcp' }];
    s.composeID = '9'.repeat(64);
  });
  // Host dir includes spaces, '$', '#', single-quote, and backslash to prove lossless dotenv escaping.
  const hostDataDir = join(fx.root, "v2-data $dir #1 'q' \\back");
  mkdirSync(hostDataDir, { mode: 0o755 });

  // P1-2: --inherit-env forbids DOCKER_* and COMPOSE_* client control variables.
  assert.notEqual(fx.invoke(['--target-data-dir', hostDataDir, '--inherit-env', 'DOCKER_HOST', '--confirm'], true).status, 0);
  assert.notEqual(fx.invoke(['--target-data-dir', hostDataDir, '--inherit-env', 'COMPOSE_PROJECT_NAME', '--confirm'], true).status, 0);

  const upRes = fx.invoke([
    '--target-data-dir', hostDataDir,
    '--network', 'extra-cpa-net',
    '--inherit-env', 'CUSTOM_PROXY',
    '--public-origin', 'https://cpamp.example.com',
    '--confirm',
  ], true);
  succeeded(upRes);

  const m = manifestMap(fx.stateDir);
  assert.equal(m.manifest_version, '2');
  assert.equal(m.target_topology, 'single-bind-data');
  assert.ok(m.target_data_daemon_source.startsWith('/host_mnt/'));
  assert.match(m.target_storage_id, /^cpamp-storage-[a-f0-9]{32}$/);
  assert.equal(m.target_volume, '');
  assert.equal(m.runtime_volume, '');
  assert.equal(m.backup_volume, `${operation}-backup`);
  assert.equal(m.phase, 'deployed');
  assert.equal(readFileSync(join(m.target_data_dir, '.cpamp-storage-id'), 'utf8').trim(), m.target_storage_id);

  const stateAfterUp = fx.get();
  assert.equal(Boolean(stateAfterUp.volumes[`${operation}-data`]), false);
  assert.equal(Boolean(stateAfterUp.volumes[`${operation}-runtime`]), false);
  assert.equal(Boolean(stateAfterUp.volumes[`${operation}-backup`]), true);
  assert.equal(stateAfterUp.containers.target.mounts.some(mt => mt.dst === '/runtime'), false);
  const targetDataMount = stateAfterUp.containers.target.mounts.find(mt => mt.dst === '/data');
  assert.equal(targetDataMount.type, 'bind');
  assert.equal(targetDataMount.src, m.target_data_daemon_source);
  assert.equal(stateAfterUp.containers.target.env.CPAMP_STORAGE_ID, m.target_storage_id);

  // Conflicting --target-data-dir on resume fails closed.
  const otherDir = join(fx.root, 'other-dir');
  mkdirSync(otherDir, { mode: 0o755 });
  assert.notEqual(fx.invoke(['--target-data-dir', otherDir]).status, 0);

  // Before UI activation completes, --handoff-compose fails closed without touching target.
  const prematureHandoff = fx.invoke(['--handoff-compose', '--confirm']);
  assert.notEqual(prematureHandoff.status, 0);
  assert.match(prematureHandoff.stderr, /not completed reconciliation and activation/);
  assert.equal(manifestMap(fx.stateDir).phase, 'deployed');

  // Simulate Upgrade UI completing activation.
  fx.change(s => { s.operationStage = 'complete'; s.committedControlPath = '/cpamp-ops'; });
  const noUrl = fx.invoke(['--handoff-compose', '--confirm']);
  assert.notEqual(noUrl.status, 0);
  assert.match(noUrl.stderr, /Cannot verify CPA/);
  assert.equal(fx.get().containers.target.running, true);
  fx.change(s => {
    s.operationStage = 'complete';
    s.committedControlPath = '/cpamp-ops';
    s.committedExternalCpaUrl = 'http://host.docker.internal:8317';
  });

  // P1-5: Refuse symlinked (including default compose.bind.env symlink), reserved, trailing-slash, or pre-existing unmanaged --handoff-env-file before touching target.
  const preExistingEnv = join(fx.root, 'user-secrets.env');
  writeFileSync(preExistingEnv, 'API_KEY=keep-me\n', { mode: 0o600 });
  assert.notEqual(fx.invoke(['--handoff-compose', '--handoff-env-file', preExistingEnv, '--confirm']).status, 0);
  assert.equal(readFileSync(preExistingEnv, 'utf8'), 'API_KEY=keep-me\n');

  const symlinkEnv = join(fx.root, 'link.env');
  symlinkSync(preExistingEnv, symlinkEnv);
  assert.notEqual(fx.invoke(['--handoff-compose', '--handoff-env-file', symlinkEnv, '--confirm']).status, 0);
  assert.notEqual(fx.invoke(['--handoff-compose', '--handoff-env-file', `${symlinkEnv}/`, '--confirm']).status, 0);
  assert.notEqual(fx.invoke(['--handoff-compose', '--handoff-env-file', join(fx.stateDir, 'manifest'), '--confirm']).status, 0);
  assert.notEqual(fx.invoke(['--handoff-compose', '--handoff-env-file', join(fx.stateDir, 'extra.env'), '--confirm']).status, 0);
  assert.notEqual(fx.invoke(['--handoff-compose', '--handoff-env-file', join(fx.root, 'creds.json'), '--confirm']).status, 0);

  // Default compose.bind.env replaced by a symlink is rejected BEFORE path resolution without touching target file.
  const defaultEnvLink = join(fx.stateDir, 'compose.bind.env');
  symlinkSync(preExistingEnv, defaultEnvLink);
  assert.notEqual(fx.invoke(['--handoff-compose', '--confirm']).status, 0);
  assert.equal(readFileSync(preExistingEnv, 'utf8'), 'API_KEY=keep-me\n');
  rmSync(defaultEnvLink);

  const custom = join(fx.root, 'custom.yml');
  for (const field of ['entrypoint: [other]', 'command: [other]', 'user: nobody', 'privileged: true', 'cap_add: [ALL]', 'cap_drop: [ALL]', 'devices: [/dev/null]', 'security_opt: [no-new-privileges]', 'ipc: host', 'pid: host']) {
    writeFileSync(custom, 'services:\n  cpa-manager-plus:\n    ' + field + '\n');
    const result = fx.invoke(['--handoff-compose', '--compose-file', custom, '--confirm']);
    assert.notEqual(result.status, 0, field);
    assert.match(result.stderr, /override|privileged/);
    assert.equal(fx.get().containers.target.running, true);
  }
  // P2 #2: Quoted sibling keys ("command":, 'entrypoint':) right after build: are NOT stripped by strip_compose_service_build_block and trigger rejection.
  for (const quotedLine of ['    "command": ["sh", "-c", "override"]', "    'entrypoint': ['/bin/sh']", '    "unknown_prop": true']) {
    writeFileSync(custom, 'services:\n  cpa-manager-plus:\n    build:\n      context: .\n' + quotedLine + '\n');
    const quotedRes = fx.invoke(['--handoff-compose', '--compose-file', custom, '--confirm']);
    assert.notEqual(quotedRes.status, 0, quotedLine);
    assert.match(quotedRes.stderr, /override|Unexpected Compose service field|differs from the baseline bind contract/);
    assert.equal(fx.get().containers.target.running, true);
  }
  // P1: Passing --compose-file pointing to state_dir/compose.baseline.bind.yml (or tampered/symlinked baseline) fails closed without modifying operator file.
  const reservedBaseline = join(fx.stateDir, 'compose.baseline.bind.yml');
  const operatorComposeContent = '# operator custom file — must never be overwritten\nservices:\n  cpa-manager-plus:\n    image: custom:tag\n';
  writeFileSync(reservedBaseline, operatorComposeContent, { mode: 0o600 });
  const collideRes = fx.invoke(['--handoff-compose', '--compose-file', reservedBaseline, '--confirm']);
  assert.notEqual(collideRes.status, 0);
  assert.match(collideRes.stderr, /collides with a reserved upgrade state file/);
  assert.equal(readFileSync(reservedBaseline, 'utf8'), operatorComposeContent);
  // Tampered pre-existing baseline file fails closed without being overwritten even when --compose-file is not colliding.
  const tamperedBaselineRes = fx.invoke(['--handoff-compose', '--confirm']);
  assert.notEqual(tamperedBaselineRes.status, 0);
  assert.match(tamperedBaselineRes.stderr, /Refusing to reuse or overwrite modified or unmanaged Compose baseline file/);
  assert.equal(readFileSync(reservedBaseline, 'utf8'), operatorComposeContent);
  rmSync(reservedBaseline);
  // Symlinked baseline file fails closed without modifying target.
  symlinkSync(preExistingEnv, reservedBaseline);
  const symlinkBaselineRes = fx.invoke(['--handoff-compose', '--confirm']);
  assert.notEqual(symlinkBaselineRes.status, 0);
  assert.match(symlinkBaselineRes.stderr, /symlink/);
  assert.equal(readFileSync(preExistingEnv, 'utf8'), 'API_KEY=keep-me\n');
  rmSync(reservedBaseline);
  // P1-2: Foreign service, /runtime mount, or mismatched port in rendered compose config fails closed BEFORE stopping target container.
  for (const [faultKey, expectedPattern] of [
    ['injectForeignServiceInConfig', /must define only the cpa-manager-plus service/],
    ['injectRuntimeMountInConfig', /Compose volume #2 must be type=bind|must define exactly 1 bind mount/],
    ['injectBadPortInConfig', /published port/],
  ]) {
    fx.change(s => { s[faultKey] = true; });
    const badCfg = fx.invoke(['--handoff-compose', '--confirm'], false, {
      env: { CPAMP_DATA_DIR: '/hijacked/dir', CPAMP_STORAGE_ID: 'cpamp-storage-00000000', COMPOSE_PROJECT_NAME: 'hijacked' },
    });
    assert.notEqual(badCfg.status, 0);
    assert.match(badCfg.stderr, expectedPattern);
    assert.equal(fx.get().containers.target.running, true);
    assert.equal(manifestMap(fx.stateDir).phase, 'deployed');
    fx.change(s => { s[faultKey] = false; });
  }

  // Compose handoff completes deployed -> handoff-prepared -> handoff-stopped -> handed-off even with hijacked caller ambient env.
  const handoffRes = fx.invoke(['--handoff-compose', '--confirm'], false, {
    env: {
      CPAMP_DATA_DIR: '/hijacked/dir',
      CPAMP_STORAGE_ID: 'cpamp-storage-00000000',
      COMPOSE_PROJECT_NAME: 'hijacked',
      TZ: 'UTC',
      CUSTOM_PROXY: 'evil-override',
    },
  });
  succeeded(handoffRes);
  assert.match(handoffRes.stdout, /Compose handoff complete/);

  const mHanded = manifestMap(fx.stateDir);
  assert.equal(mHanded.phase, 'handed-off');
  assert.equal(mHanded.target_id, '');
  assert.equal(mHanded.handoff_container_id, '9'.repeat(64));
  assert.ok(mHanded.handoff_compose_file.endsWith('docker-compose.bind.yml'));
  assert.equal(mHanded.handoff_project, `cpamp-${managerID.slice(0, 12)}`);

  const postHandoff = fx.get();
  // Verify caller ambient CPAMP_*/COMPOSE_*/TZ vars were stripped and CUSTOM_PROXY came from Manager rather than caller shell.
  const upCall = postHandoff.composeCalls.find(c => c.sub[0] === 'up');
  assert.ok(upCall);
  assert.equal(Object.prototype.hasOwnProperty.call(upCall.seenEnv, 'CPAMP_DATA_DIR'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(upCall.seenEnv, 'CPAMP_STORAGE_ID'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(upCall.seenEnv, 'COMPOSE_PROJECT_NAME'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(upCall.seenEnv, 'TZ'), false);
  assert.equal(upCall.seenEnv.CUSTOM_PROXY, 'http://proxy.internal:8080');

  const envFileContent = readFileSync(mHanded.handoff_env_file, 'utf8');
  assert.match(envFileContent, /^# Managed by CPA Manager Plus /);
  const expectedEscapedDir = mHanded.target_data_dir.replace(/([\\"$])/g, '\\$1');
  assert.ok(envFileContent.includes(`CPAMP_DATA_DIR="${expectedEscapedDir}"`));
  assert.ok(envFileContent.includes(`CPAMP_STORAGE_ID="${mHanded.target_storage_id}"`));
  assert.equal(envFileContent.includes('http://proxy.internal:8080'), false);

  const overridePath = join(fx.stateDir, 'compose.handoff.override.yml');
  const overrideContent = readFileSync(overridePath, 'utf8');
  const baselineComposePath = join(fx.stateDir, 'compose.baseline.bind.yml');
  assert.equal(readFileSync(baselineComposePath, 'utf8'), readFileSync(resolve(dirname(script), '../docker-compose.bind.yml'), 'utf8'));
  assert.match(overrideContent, /dev\.cpamp\.upgrade\.operation:/);
  assert.match(overrideContent, /host\.docker\.internal:host-gateway/);
  assert.match(overrideContent, /127\.0\.0\.1:38684:18317/);
  assert.match(overrideContent, /TZ: 'Asia\/Shanghai'/);
  assert.match(overrideContent, /CUSTOM_PROXY: '\$\{CUSTOM_PROXY\}'/);
  assert.match(overrideContent, /networks: !override/);
  assert.match(overrideContent, /extra-cpa-net:/);

  assert.equal(Boolean(postHandoff.containers.target), false);
  assert.equal(postHandoff.containers.composeTarget.running, true);
  assert.equal(postHandoff.containers.composeTarget.env.CPAMP_STORAGE_ID, mHanded.target_storage_id);
  assert.equal(postHandoff.containers.composeTarget.env.TZ, 'Asia/Shanghai');
  assert.equal(postHandoff.containers.composeTarget.env.CUSTOM_PROXY, 'http://proxy.internal:8080');
  assert.ok(postHandoff.composeCalls.some(c => c.sub[0] === 'up' && c.sub.includes('--no-deps') && c.sub.includes('--no-build') && c.sub.includes('--no-start')));
  assert.ok(!postHandoff.composeCalls.some(c => c.sub[0] === 'start'));
  assert.ok(postHandoff.calls.some(a => a[0] === 'start' && a[1] === mHanded.handoff_container_id));

  // Real Docker Compose v2 CLI check against the exact generated compose.bind.env + compose.handoff.override.yml (if installed on host).
  const realDockerProbe = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (realDockerProbe.status === 0) {
    const realCfg = spawnSync('docker', [
      'compose',
      '-f', mHanded.handoff_compose_file,
      '-f', overridePath,
      '--project-name', mHanded.handoff_project,
      '--env-file', mHanded.handoff_env_file,
      'config', '--format', 'json',
    ], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME || '/tmp', CUSTOM_PROXY: 'http://proxy.internal:8080' },
    });
    assert.equal(realCfg.status, 0, realCfg.stderr);
    const parsedReal = JSON.parse(realCfg.stdout);
    const realSvc = parsedReal.services['cpa-manager-plus'];
    assert.equal(realSvc.volumes.length, 1);
    assert.equal(realSvc.volumes[0].type, 'bind');
    assert.equal(realSvc.volumes[0].source.replace(/\$\$/g, '$'), mHanded.target_data_dir);
    assert.equal(realSvc.environment.CPAMP_STORAGE_ID, mHanded.target_storage_id);
    assert.equal(realSvc.environment.CUSTOM_PROXY, 'http://proxy.internal:8080');
    assert.equal(realSvc.environment.TZ, 'Asia/Shanghai');
  }

  // Idempotent repeat of --handoff-compose verifies active Compose service cleanly.
  const repeatHandoff = fx.invoke(['--handoff-compose']);
  succeeded(repeatHandoff);
  assert.match(repeatHandoff.stdout, /already complete/);

  // Plain resume after handed-off fails closed instead of recreating transient container.
  assert.notEqual(fx.invoke().status, 0);
});

test('Checkpointed Compose handoff resumes and rolls back cleanly from every boundary and verifies external CPA reachability', t => {
  // Helper to advance a fresh single-bind-data fixture to deployed + activated state.
  const makeReadyHandoffFixture = (overrides = {}) => {
    const fx = fixture(t, overrides);
    fx.change(s => {
      s.allowSingleBindMode = true;
      s.composeID = '9'.repeat(64);
    });
    const hostDir = join(fx.root, 'v2-data');
    mkdirSync(hostDir, { mode: 0o755 });
    succeeded(fx.invoke(['--target-data-dir', hostDir, '--confirm'], true));
    fx.change(s => {
      s.operationStage = 'complete';
      s.committedControlPath = '/cpamp-ops';
    });
    return { fx, hostDir };
  };

  // 1. Rollback from handoff-prepared stops temporary target container and restarts 1.x originals.
  {
    const { fx } = makeReadyHandoffFixture();
    fx.change(s => { s.failStopContainerOnce = targetID; });
    const prepInterrupt = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(prepInterrupt.status, 0);
    assert.equal(manifestMap(fx.stateDir).phase, 'handoff-prepared', prepInterrupt.stderr);
    for (const fault of [{accessShowFails: true}, {committedExternalCpaUrl: 'not-a-url'}]) {
      fx.change(s => Object.assign(s, fault));
      const result = fx.invoke(['--handoff-compose', '--confirm']);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Cannot verify CPA/);
      assert.equal(fx.get().containers.target.running, true);
      fx.change(s => { delete s.accessShowFails; delete s.committedExternalCpaUrl; });
    }
    succeeded(fx.invoke(['--rollback', '--confirm']));
    assert.equal(manifestMap(fx.stateDir).phase, 'rolled-back');
    assert.equal(fx.get().containers.target.running, false);
    assert.equal(fx.get().containers.manager.running, true);
    assert.equal(fx.get().containers.cpa.running, true);
  }

  // 2. Rollback from handoff-stopped after unrecorded `compose up --no-start` stops operation-labeled container and restarts 1.x.
  {
    const { fx } = makeReadyHandoffFixture();
    fx.change(s => { s.failAfterUnrecordedComposeCreate = true; });
    assert.notEqual(fx.invoke(['--handoff-compose', '--confirm']).status, 0);
    assert.equal(manifestMap(fx.stateDir).phase, 'handoff-stopped');
    assert.equal(manifestMap(fx.stateDir).handoff_container_id, '');
    fx.change(s => { s.containers.composeTarget.running = true; });
    succeeded(fx.invoke(['--rollback', '--confirm']));
    assert.equal(manifestMap(fx.stateDir).phase, 'rolled-back');
    assert.equal(fx.get().containers.composeTarget.running, false);
    assert.equal(fx.get().containers.manager.running, true);
  }

  // 3. Full checkpoint progression (handoff-prepared -> handoff-stopped -> handed-off) + rollback edge cases (deleted temp container with stale target_id, deleted compose/env files, disappeared compose container, ps failure).
  {
    const { fx, hostDir } = makeReadyHandoffFixture();
    fx.change(s => { s.failStopContainerOnce = targetID; });
    assert.notEqual(fx.invoke(['--handoff-compose', '--confirm']).status, 0);
    assert.equal(manifestMap(fx.stateDir).phase, 'handoff-prepared');

    fx.change(s => { s.failComposeCreateOnce = true; });
    assert.notEqual(fx.invoke(['--handoff-compose', '--confirm']).status, 0);
    assert.equal(manifestMap(fx.stateDir).phase, 'handoff-stopped');
    assert.equal(manifestMap(fx.stateDir).handoff_container_id, '');

    fx.change(s => { s.createdProcessConfig = '[]|["unexpected"]|""'; });
    const mismatch = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /entrypoint, command or user/);
    assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));
    // P2 #1: inspect failures on env_nonempty / tmpfs_destinations and container-level env overrides/unexpected keys fail closed before docker start.
    fx.change(s => { delete s.createdProcessConfig; delete s.containers.composeTarget; s.failEnvInspectFor = { containerID: '9'.repeat(64), key: 'CPA_MANAGEMENT_KEY' }; });
    const envPresenceFail = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(envPresenceFail.status, 0);
    assert.match(envPresenceFail.stderr, /Cannot inspect environment presence/);
    assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));

    fx.change(s => { delete s.failEnvInspectFor; delete s.containers.composeTarget; s.failTmpfsInspectFor = '9'.repeat(64); });
    const tmpfsInspectFail = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(tmpfsInspectFail.status, 0);
    assert.match(tmpfsInspectFail.stderr, /Cannot inspect Compose container tmpfs mounts/);
    assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));

    fx.change(s => { delete s.failTmpfsInspectFor; delete s.containers.composeTarget; s.failContainerEnvKeysInspect = '9'.repeat(64); });
    const envKeysFail = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(envKeysFail.status, 0);
    assert.match(envKeysFail.stderr, /Cannot inspect Compose container environment keys/);
    assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));

    fx.change(s => { delete s.failContainerEnvKeysInspect; delete s.containers.composeTarget; s.failImageEnvKeysInspect = true; });
    const imgEnvKeysFail = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(imgEnvKeysFail.status, 0);
    assert.match(imgEnvKeysFail.stderr, /Cannot inspect pinned image environment keys/);
    assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));

    fx.change(s => { delete s.failImageEnvKeysInspect; delete s.containers.composeTarget; s.emptyImageEnvKeysRawOutput = true; });
    const emptyImgRawFail = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(emptyImgRawFail.status, 0);
    assert.match(emptyImgRawFail.stderr, /Cannot inspect pinned image environment keys/);
    fx.change(s => { delete s.emptyImageEnvKeysRawOutput; });

    // P2 #3: (a) bare env entry without '=', (b) duplicate non-scalar env key, (c) env key containing newline, and (d) empty image .Config.Env ([]).
    for (const [rawAppend, expectedErr] of [
      [['BARE_ENTRY_WITHOUT_EQUALS'], /malformed environment entry without =/],
      [['CPAMP_DRAIN_TIMEOUT=90s', 'CPAMP_DRAIN_TIMEOUT=90s'], /duplicate environment variable entry/],
      [['PATH=/usr/bin', 'PATH=/bin'], /duplicate environment variable entry/],
      [['PATH\nEXTRA_KEY=1'], /invalid environment variable key/],
    ]) {
      fx.change(s => { delete s.containers.composeTarget; s.createdRawEnvAppend = rawAppend; });
      const rawEnvFail = fx.invoke(['--handoff-compose', '--confirm']);
      assert.notEqual(rawEnvFail.status, 0);
      assert.match(rawEnvFail.stderr, expectedErr);
      assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));
    }
    fx.change(s => { delete s.createdRawEnvAppend; });

    for (const [overrideEnv, expectedErr] of [
      [{ UNEXPECTED_RUNTIME_FLAG: '1' }, /unexpected environment variable: UNEXPECTED_RUNTIME_FLAG/],
      [{ HOST: '0.0.0.0' }, /Compose container HOST was modified/],
      [{ PORT: '9999' }, /Compose container PORT was modified/],
      [{ CPA_CONFIG_PATH: '/tmp/other.yaml' }, /Compose container CPA_CONFIG_PATH was modified/],
      [{ CPAMP_RUNTIME_TOKEN_FILE: '/tmp/other.token' }, /Compose container CPAMP_RUNTIME_TOKEN_FILE was modified/],
    ]) {
      fx.change(s => { delete s.failTmpfsInspectFor; delete s.containers.composeTarget; s.createdEnvOverrides = overrideEnv; });
      const envFail = fx.invoke(['--handoff-compose', '--confirm']);
      assert.notEqual(envFail.status, 0);
      assert.match(envFail.stderr, expectedErr);
      assert.ok(!fx.get().calls.some(a => a[0] === 'start' && a[1] === '9'.repeat(64)));
    }
    // Empty image .Config.Env ([]) still rejects unapproved image keys and accepts approved Compose keys cleanly.
    fx.change(s => {
      delete s.containers.composeTarget;
      s.images[imageID].envKeys = [];
      s.createdEnvOverrides = { PATH: '/usr/bin' };
    });
    const emptyImageExtraFail = fx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(emptyImageExtraFail.status, 0);
    assert.match(emptyImageExtraFail.stderr, /unexpected environment variable: PATH/);
    fx.change(s => { delete s.createdEnvOverrides; delete s.containers.composeTarget; });
    fx.change(s => { delete s.createdProcessConfig; s.failStartContainerOnce = '9'.repeat(64); });
    assert.notEqual(fx.invoke(['--handoff-compose', '--confirm']).status, 0);
    assert.equal(manifestMap(fx.stateDir).phase, 'handoff-stopped');
    assert.equal(manifestMap(fx.stateDir).handoff_container_id, '9'.repeat(64));

    succeeded(fx.invoke(['--handoff-compose', '--confirm']));
    assert.equal(manifestMap(fx.stateDir).phase, 'handed-off');
    assert.equal(fx.get().containers.composeTarget.running, true);

    // Simulate interruption right AFTER `docker container rm $target_id` and BEFORE `target_id=''` was persisted, AND delete compose/env files on disk.
    const manifestPath = join(fx.stateDir, 'manifest');
    const manifestWithStaleTarget = readFileSync(manifestPath, 'utf8').replace(/^target_id\t$/m, `target_id\t${targetID}`);
    writeFileSync(manifestPath, manifestWithStaleTarget, { mode: 0o600 });
    assert.equal(manifestMap(fx.stateDir).target_id, targetID);
    rmSync(join(fx.stateDir, 'compose.bind.env'), { force: true });
    rmSync(join(fx.stateDir, 'compose.handoff.override.yml'), { force: true });

    // Rollback fails closed if docker ps fails or if an operation container remains running.
    fx.change(s => { s.failOpPsQuery = true; });
    assert.notEqual(fx.invoke(['--rollback', '--confirm']).status, 0);
    assert.equal(fx.get().containers.manager.running, false);
    fx.change(s => { s.failOpPsQuery = false; s.forceStillRunningInOpPs = true; });
    assert.notEqual(fx.invoke(['--rollback', '--confirm']).status, 0);
    assert.equal(fx.get().containers.manager.running, false);
    fx.change(s => { s.forceStillRunningInOpPs = false; });

    // Rollback fails closed if recorded handoff_container_id disappeared (e.g. replaced out-of-band).
    const savedComposeTarget = fx.get().containers.composeTarget;
    fx.change(s => { s.containers.composeTarget.running = true; delete s.containers.composeTarget; });
    assert.notEqual(fx.invoke(['--rollback', '--confirm']).status, 0);
    assert.equal(fx.get().containers.manager.running, false);
    const replacement = '7'.repeat(64);
    fx.change(s => { s.containers.composeTarget = { ...savedComposeTarget, id: replacement, running: true, restartPolicy: { name: 'always' } }; });
    fx.change(s => { s.containers.composeTarget.mounts[0].src = '/different'; });
    const wrongBind = fx.invoke(['--rollback', '--confirm']);
    assert.match(wrongBind.stderr, /Unexpected Compose rollback bind mount/);
    assert.equal(fx.get().containers.composeTarget.running, true);
    fx.change(s => { s.containers.composeTarget.mounts = savedComposeTarget.mounts; });

    // Normal Compose recreation changes the ID but preserves ownership and the /data bind.
    succeeded(fx.invoke(['--rollback', '--confirm']));
    const rbManifest = manifestMap(fx.stateDir);
    assert.equal(rbManifest.phase, 'rolled-back');
    assert.equal(rbManifest.target_id, '');
    const finalState = fx.get();
    assert.equal(finalState.containers.composeTarget.running, false);
    assert.equal(finalState.containers.manager.running, true);
    assert.equal(finalState.containers.cpa.running, true);
    assert.ok(existsSync(join(hostDir, '.cpamp-storage-id')));
    assert.ok(finalState.calls.some(c => c[0] === 'stop' && c.at(-1) === replacement));
    assert.equal(finalState.containers.composeTarget.restartPolicy.name, 'no');
  }

  // 4. P1-4: Committed External CPA base from `access show` (even when CLI started in managed mode!) + external mode reachability enforced post-handoff.
  {
    const { fx: extUiFx } = makeReadyHandoffFixture();
    extUiFx.change(s => {
      s.committedExternalCpaUrl = 'http://host.docker.internal:8317';
      s.failExternalCpaFromCompose = true;
    });
    const extFail = extUiFx.invoke(['--handoff-compose', '--confirm']);
    assert.notEqual(extFail.status, 0);
    assert.match(extFail.stderr, /not reachable from external CPA/);
    assert.equal(manifestMap(extUiFx.stateDir).phase, 'handoff-stopped');

    extUiFx.change(s => { s.failExternalCpaFromCompose = false; });
    succeeded(extUiFx.invoke(['--handoff-compose', '--confirm']));
    assert.equal(manifestMap(extUiFx.stateDir).phase, 'handed-off');
    extUiFx.change(s => {
      s.containers.other = {...s.containers.composeTarget, id: '6'.repeat(64), labels: {}};
      delete s.containers.composeTarget;
    });
    const held = extUiFx.invoke(['--rollback', '--confirm-v2-removed', '--confirm']);
    assert.match(held.stderr, /holds the target bind/);
    assert.equal(extUiFx.get().containers.manager.running, false);
    extUiFx.change(s => { delete s.containers.other; });
    const refusal = extUiFx.invoke(['--rollback', '--confirm']);
    assert.match(refusal.stderr, /--confirm-v2-removed/);
    assert.equal(extUiFx.get().containers.manager.running, false);
    succeeded(extUiFx.invoke(['--rollback', '--confirm-v2-removed', '--confirm']));
    assert.equal(extUiFx.get().containers.manager.running, true);
  }

  // 5. P2 #2: --rollback --confirm-v2-removed from phase=handoff-stopped when handoff_container_id was removed out-of-band while stopped $target_id still exists.
  {
    const { fx: stoppedRbFx } = makeReadyHandoffFixture();
    stoppedRbFx.change(s => { s.failStartContainerOnce = '9'.repeat(64); });
    assert.notEqual(stoppedRbFx.invoke(['--handoff-compose', '--confirm']).status, 0);
    assert.equal(manifestMap(stoppedRbFx.stateDir).phase, 'handoff-stopped');
    assert.equal(manifestMap(stoppedRbFx.stateDir).handoff_container_id, '9'.repeat(64));
    assert.equal(manifestMap(stoppedRbFx.stateDir).target_id, targetID);
    assert.equal(stoppedRbFx.get().containers.target.running, false);

    // Out-of-band removal of recorded Compose container while stopped $target_id still exists on disk.
    stoppedRbFx.change(s => { delete s.containers.composeTarget; });
    const noFlag = stoppedRbFx.invoke(['--rollback', '--confirm']);
    assert.notEqual(noFlag.status, 0);
    assert.match(noFlag.stderr, /--confirm-v2-removed/);
    assert.equal(stoppedRbFx.get().containers.manager.running, false);

    // Foreign container holding target bind still fails closed even with --confirm-v2-removed.
    stoppedRbFx.change(s => {
      s.containers.foreignHolder = { ...s.containers.target, id: '5'.repeat(64), labels: {}, running: false };
    });
    const foreignHeld = stoppedRbFx.invoke(['--rollback', '--confirm-v2-removed', '--confirm']);
    assert.notEqual(foreignHeld.status, 0);
    assert.match(foreignHeld.stderr, /holds the target bind/);
    stoppedRbFx.change(s => { delete s.containers.foreignHolder; });

    // P2 #4: --rollback --confirm-v2-removed refuses while $target_id is still running (or if running-state inspect fails), and succeeds once stopped.
    stoppedRbFx.change(s => { s.containers.target.running = true; });
    const runningTargetRefusal = stoppedRbFx.invoke(['--rollback', '--confirm-v2-removed', '--confirm']);
    assert.notEqual(runningTargetRefusal.status, 0);
    assert.match(runningTargetRefusal.stderr, /while upgrade target container .* is still running/);
    assert.equal(stoppedRbFx.get().containers.manager.running, false);

    stoppedRbFx.change(s => { s.containers.target.running = false; s.failTargetRunningInspect = targetID; });
    const inspectRunningFail = stoppedRbFx.invoke(['--rollback', '--confirm-v2-removed', '--confirm']);
    assert.notEqual(inspectRunningFail.status, 0);
    assert.match(inspectRunningFail.stderr, /Cannot inspect upgrade target container running state/);
    stoppedRbFx.change(s => { delete s.failTargetRunningInspect; });

    // Stopped $target_id belonging to this operation is permitted; rollback succeeds and restarts 1.x.
    const okRollback = stoppedRbFx.invoke(['--rollback', '--confirm-v2-removed', '--confirm']);
    succeeded(okRollback);
    assert.equal(manifestMap(stoppedRbFx.stateDir).phase, 'rolled-back');
    assert.equal(stoppedRbFx.get().containers.target.running, false);
    assert.equal(stoppedRbFx.get().containers.manager.running, true);
    assert.equal(stoppedRbFx.get().containers.cpa.running, true);
  }
});

test('P2 resume from prepared re-runs daemon-side storage-check before stopping 1.x and fails on unreadable target directory', t => {
  const fx = fixture(t);
  fx.change(s => {
    s.allowSingleBindMode = true;
    s.failStopContainerOnce = managerID;
  });
  const hostDir = join(fx.root, 'resume-v2-data');
  mkdirSync(hostDir, { mode: 0o755 });

  // Interrupt during initial stop so manifest remains at phase=prepared.
  const interrupted = fx.invoke(['--target-data-dir', hostDir, '--confirm'], true);
  assert.notEqual(interrupted.status, 0);
  assert.equal(manifestMap(fx.stateDir).phase, 'prepared');
  assert.equal(fx.get().containers.manager.running, true);
  const probeCallsBefore = fx.get().storageCheckCalls.length;

  // Foreign file appearing on daemon side before resume fails BEFORE stopping 1.x.
  fx.change(s => { s.failStorageCheck = 'data directory /data is not empty'; });
  const resumeDaemonFail = fx.invoke();
  assert.notEqual(resumeDaemonFail.status, 0);
  assert.equal(fx.get().containers.manager.running, true);
  assert.ok(fx.get().storageCheckCalls.length > probeCallsBefore);
  fx.change(s => { s.failStorageCheck = ''; });

  // Unreadable directory (when non-root) fails `find` instead of silently passing as empty.
  if (typeof process.geteuid === 'function' && process.geteuid() !== 0) {
    chmodSync(hostDir, 0o000);
    try {
      const unreadableRes = fx.invoke();
      assert.notEqual(unreadableRes.status, 0);
      assert.equal(fx.get().containers.manager.running, true);
    } finally {
      chmodSync(hostDir, 0o755);
    }
  }

  // Clean directory resumes cleanly from prepared -> deployed.
  succeeded(fx.invoke());
  assert.equal(manifestMap(fx.stateDir).phase, 'deployed');
});

test('Real docker compose config validates isolated --compose-file copies, runtime-only files omitting build, and standalone script execution', t => {
  const whichRes = spawnSync('/bin/sh', ['-c', 'command -v docker'], { encoding: 'utf8' });
  const realDockerBin = (whichRes.stdout || '').trim();
  if (!realDockerBin || spawnSync(realDockerBin, ['compose', 'version'], { stdio: 'ignore' }).status !== 0) {
    t.skip('docker compose CLI is not installed on this host');
    return;
  }
  const repoBindCompose = readFileSync(resolve(dirname(script), '../docker-compose.bind.yml'), 'utf8');
  const runtimeOnlyCompose = repoBindCompose.replace(/^    build:\n(?:      .*\n)*/m, '');
  assert.notEqual(runtimeOnlyCompose, repoBindCompose);

  const runRealComposeScenario = (composeContent, standaloneNoComposeFlag = false) => {
    const fx = fixture(t);
    const standaloneDir = join(fx.root, 'standalone-script-dir');
    const standaloneWorkDir = join(fx.root, 'operator-workdir');
    mkdirSync(standaloneDir, { mode: 0o700 });
    mkdirSync(standaloneWorkDir, { mode: 0o700 });
    const standaloneScript = join(standaloneDir, 'upgrade-cpamp-v2.sh');
    writeFileSync(standaloneScript, readFileSync(script, 'utf8'), { mode: 0o700 });

    const hostDir = join(fx.root, 'real-compose-data');
    mkdirSync(hostDir, { mode: 0o755 });
    fx.change(s => {
      s.allowSingleBindMode = true;
      s.composeID = '8'.repeat(64);
      s.realDockerBin = realDockerBin;
      s.realPath = process.env.PATH;
    });
    succeeded(fx.invoke(['--target-data-dir', hostDir, '--confirm'], true, { scriptPath: standaloneScript, cwd: standaloneWorkDir }));
    fx.change(s => {
      s.operationStage = 'complete';
      s.committedControlPath = '/cpamp-ops';
    });
    if (standaloneNoComposeFlag) {
      return { fx, standaloneScript, standaloneWorkDir, res: fx.invoke(['--handoff-compose', '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir }) };
    }
    const customPath = join(standaloneWorkDir, 'custom-bind.yml');
    writeFileSync(customPath, composeContent, { mode: 0o600 });
    return { fx, standaloneScript, standaloneWorkDir, customPath, res: fx.invoke(['--handoff-compose', '--compose-file', customPath, '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir }) };
  };

  // 1. Unmodified copy of docker-compose.bind.yml in isolated operator directory (where build.context resolves to operator-workdir) passes real docker compose config.
  {
    const { fx, res } = runRealComposeScenario(repoBindCompose);
    succeeded(res);
    assert.equal(manifestMap(fx.stateDir).phase, 'handed-off');
    assert.equal(readFileSync(join(fx.stateDir, 'compose.baseline.bind.yml'), 'utf8'), repoBindCompose);
  }

  // 2. Runtime-only Compose file omitting build: passes real docker compose config, while runtime mutations fail closed before stopping target.
  {
  // Direct unit check on strip_compose_service_build_block: quoted sibling keys immediately after build: are preserved verbatim.
  {
    const stripProbe = spawnSync(
      '/bin/bash',
      [
        '-c',
        'eval "$(awk \'/^strip_compose_service_build_block\\(\\)/,/^}$/\' "$1")" && strip_compose_service_build_block',
        '_',
        script,
      ],
      {
        encoding: 'utf8',
        input: [
          'services:',
          '  cpa-manager-plus:',
          '    build:',
          '      context: /isolated/dir',
          '      dockerfile: Dockerfile',
          '    "command": ["sh", "-c", "override"]',
          "    'entrypoint': ['/bin/sh']",
          '    image: example:latest',
          '',
        ].join('\n'),
      },
    );
    assert.equal(stripProbe.status, 0, stripProbe.stderr);
    assert.equal(
      stripProbe.stdout,
      [
        'services:',
        '  cpa-manager-plus:',
        '    "command": ["sh", "-c", "override"]',
        "    'entrypoint': ['/bin/sh']",
        '    image: example:latest',
        '',
      ].join('\n'),
    );
  }
  // Direct unit check on publish_file_no_replace: exact-destination non-replacing link refuses directories,
  // symlinks-to-directories, and existing regular files without writing inside directories or overwriting files.
  {
    const pubDir = mkdtempSync(join(tmpdir(), 'cpamp-publish-noreplace-'));
    try {
      const src = join(pubDir, 'src.yml');
      const subDir = join(pubDir, 'existing-dir');
      const symDir = join(pubDir, 'sym-to-dir');
      const existingFile = join(pubDir, 'existing.yml');
      const freshFile = join(pubDir, 'fresh.yml');
      writeFileSync(src, 'canonical-bytes\n', { mode: 0o600 });
      mkdirSync(subDir, { mode: 0o700 });
      symlinkSync(subDir, symDir);
      writeFileSync(existingFile, 'keep-existing\n', { mode: 0o600 });
      const runPub = dst =>
        spawnSync(
          '/bin/bash',
          [
            '-c',
            'eval "$(awk \'/^publish_file_no_replace\\(\\)/,/^}$/\' "$1")" && publish_file_no_replace "$2" "$3"',
            '_',
            script,
            src,
            dst,
          ],
          { encoding: 'utf8' },
        );
      assert.notEqual(runPub(subDir).status, 0, 'publish_file_no_replace must refuse an existing directory');
      assert.deepEqual(readdirSync(subDir), [], 'existing directory must remain untouched (no link created inside)');
      assert.notEqual(runPub(symDir).status, 0, 'publish_file_no_replace must refuse a symlink to directory');
      assert.deepEqual(readdirSync(subDir), [], 'symlinked directory must remain untouched (no link created inside)');
      assert.notEqual(runPub(existingFile).status, 0, 'publish_file_no_replace must refuse an existing regular file');
      assert.equal(readFileSync(existingFile, 'utf8'), 'keep-existing\n');
      assert.equal(runPub(freshFile).status, 0, 'publish_file_no_replace must publish to a fresh path');
      assert.equal(readFileSync(freshFile, 'utf8'), 'canonical-bytes\n');
    } finally {
      rmSync(pubDir, { recursive: true, force: true });
    }
  }

    const fx = fixture(t);
    const standaloneDir = join(fx.root, 'standalone-script-dir');
    const standaloneWorkDir = join(fx.root, 'operator-workdir');
    mkdirSync(standaloneDir, { mode: 0o700 });
    mkdirSync(standaloneWorkDir, { mode: 0o700 });
    const standaloneScript = join(standaloneDir, 'upgrade-cpamp-v2.sh');
    writeFileSync(standaloneScript, readFileSync(script, 'utf8'), { mode: 0o700 });
    const hostDir = join(fx.root, 'real-compose-runtime-only');
    mkdirSync(hostDir, { mode: 0o755 });
    fx.change(s => {
      s.allowSingleBindMode = true;
      s.composeID = '8'.repeat(64);
      s.realDockerBin = realDockerBin;
      s.realPath = process.env.PATH;
    });
    succeeded(fx.invoke(['--target-data-dir', hostDir, '--confirm'], true, { scriptPath: standaloneScript, cwd: standaloneWorkDir }));
    fx.change(s => { s.operationStage = 'complete'; s.committedControlPath = '/cpamp-ops'; });

    const customPath = join(standaloneWorkDir, 'runtime-only.yml');
    for (const [mutated, pattern] of [
      [runtimeOnlyCompose.replace("    restart: unless-stopped\n", "    restart: unless-stopped\n    entrypoint: ['/bin/sh']\n"), /override: entrypoint/],
      [runtimeOnlyCompose.replace("    restart: unless-stopped\n", "    restart: unless-stopped\n    privileged: true\n"), /privileged/],
      [runtimeOnlyCompose.replace("      USAGE_CORS_ORIGINS: '*'\n", "      USAGE_CORS_ORIGINS: '*'\n      UNEXPECTED_ENV: '1'\n"), /unexpected variable: UNEXPECTED_ENV/],
      [runtimeOnlyCompose.replace("      retries: 3", "      retries: 9"), /differs from the baseline bind contract/],
    ]) {
      writeFileSync(customPath, mutated, { mode: 0o600 });
      const bad = fx.invoke(['--handoff-compose', '--compose-file', customPath, '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir });
      assert.notEqual(bad.status, 0);
      assert.match(bad.stderr, pattern);
      assert.equal(fx.get().containers.target.running, true);
      assert.equal(manifestMap(fx.stateDir).phase, 'deployed');
    }

    writeFileSync(customPath, runtimeOnlyCompose, { mode: 0o600 });
    succeeded(fx.invoke(['--handoff-compose', '--compose-file', customPath, '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir }));
    assert.equal(manifestMap(fx.stateDir).phase, 'handed-off');
  }

  // 3. P2 #1: Standalone execution with no repo checkout and no --compose-file refuses unmanaged state_dir/docker-compose.bind.yml,
  //    is retryable after pre-checkpoint compose config failure, and materializes state_dir/docker-compose.bind.yml without replacement.
  {
    const fx = fixture(t);
    const standaloneDir = join(fx.root, 'standalone-script-dir');
    const standaloneWorkDir = join(fx.root, 'operator-workdir');
    mkdirSync(standaloneDir, { mode: 0o700 });
    mkdirSync(standaloneWorkDir, { mode: 0o700 });
    const standaloneScript = join(standaloneDir, 'upgrade-cpamp-v2.sh');
    writeFileSync(standaloneScript, readFileSync(script, 'utf8'), { mode: 0o700 });
    const hostDir = join(fx.root, 'real-compose-standalone-retry');
    mkdirSync(hostDir, { mode: 0o755 });
    fx.change(s => {
      s.allowSingleBindMode = true;
      s.composeID = '8'.repeat(64);
      s.realDockerBin = realDockerBin;
      s.realPath = process.env.PATH;
    });
    succeeded(fx.invoke(['--target-data-dir', hostDir, '--confirm'], true, { scriptPath: standaloneScript, cwd: standaloneWorkDir }));
    fx.change(s => { s.operationStage = 'complete'; s.committedControlPath = '/cpamp-ops'; });

    const standaloneComposePath = join(fx.stateDir, 'docker-compose.bind.yml');
    const unmanagedContent = repoBindCompose + '\n# operator modification\n';
    writeFileSync(standaloneComposePath, unmanagedContent, { mode: 0o600 });
    const unmanagedRefusal = fx.invoke(['--handoff-compose', '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir });
    assert.notEqual(unmanagedRefusal.status, 0);
    assert.match(unmanagedRefusal.stderr, /Refusing to reuse or overwrite modified or unmanaged Standalone default Compose file/);
    assert.equal(readFileSync(standaloneComposePath, 'utf8'), unmanagedContent);
    rmSync(standaloneComposePath);

    const symlinkTarget = join(fx.root, 'outside-compose.yml');
    writeFileSync(symlinkTarget, repoBindCompose, { mode: 0o600 });
    symlinkSync(symlinkTarget, standaloneComposePath);
    const symlinkRefusal = fx.invoke(['--handoff-compose', '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir });
    assert.notEqual(symlinkRefusal.status, 0);
    assert.match(symlinkRefusal.stderr, /symlink/);
    rmSync(standaloneComposePath);

    // Force pre-checkpoint compose config failure AFTER standalone file materialization; untouched retry with identical args must succeed!
    fx.change(s => { s.failComposeConfig = true; });
    const preCheckpointFail = fx.invoke(['--handoff-compose', '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir });
    assert.notEqual(preCheckpointFail.status, 0);
    assert.equal(manifestMap(fx.stateDir).phase, 'deployed');
    assert.equal(readFileSync(standaloneComposePath, 'utf8'), repoBindCompose);

    fx.change(s => { s.failComposeConfig = false; });
    const retryOk = fx.invoke(['--handoff-compose', '--confirm'], false, { scriptPath: standaloneScript, cwd: standaloneWorkDir });
    succeeded(retryOk);
    const m = manifestMap(fx.stateDir);
    assert.equal(m.phase, 'handed-off');
    assert.equal(m.handoff_compose_file, join(realpathSync(fx.stateDir), 'docker-compose.bind.yml'));
    assert.equal(readFileSync(m.handoff_compose_file, 'utf8'), repoBindCompose);
  }
});
