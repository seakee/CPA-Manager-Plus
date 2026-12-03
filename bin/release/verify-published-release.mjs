import { createHash } from 'node:crypto';
import {
  validateInfo,
  assertSupportedVersion,
  assertV2Rehearsal,
  assertV2AssetBindings,
  assertV2AssetSet,
  assertBooleanOption,
  expectedV2AssetNames,
  isV2Version,
  parseVersion,
  v2EmbeddedComposeFilename,
  v2PairingFilename,
  v2Platforms,
  v2SlotArchiveNames,
  v2SlotRequiresAsset,
} from './update-contract.mjs';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReleaseTag } from './validate-release.mjs';
import { extractSlotMetadataFromArchive } from './generate-release-info.mjs';
import { resolveSlotPublicKeyHex } from './cpamp-slot-sign.mjs';

const fail = (message) => {
  throw new Error(message);
};

const normalizeBody = (body) =>
  String(body ?? '')
    .replace(/\r\n?/g, '\n')
    .trimEnd();
const sha256DigestPattern = /^sha256:[0-9a-f]{64}$/i;

export const expectedReleaseAssetNames = (tag, options = {}) => {
  parseReleaseTag(tag);
  if (assertSupportedVersion(tag, options).core[0] === '2')
    return expectedV2AssetNames(tag, {
      ...(options.platforms !== undefined ? { platforms: options.platforms } : {}),
    });
  const prefix = `cpa-manager-plus_${tag}`;
  return [
    'checksums.txt',
    'release-info.json',
    `${prefix}_darwin_amd64.tar.gz`,
    `${prefix}_darwin_arm64.tar.gz`,
    `${prefix}_linux_amd64.tar.gz`,
    `${prefix}_linux_arm64.tar.gz`,
    `${prefix}_windows_amd64.zip`,
    `${prefix}_windows_arm64.zip`,
    'management.html',
  ].sort((left, right) => left.localeCompare(right));
};

const sha256File = (filePath) =>
  `sha256:${createHash('sha256').update(readFileSync(filePath)).digest('hex')}`;

const assetRecord = (filePath) => {
  const stats = statSync(filePath);
  if (!stats.isFile() || stats.size === 0) fail(`Expected a non-empty release asset: ${filePath}`);

  return {
    name: path.basename(filePath),
    size: stats.size,
    digest: sha256File(filePath),
    filePath,
  };
};

const buildExpectedV2ReleaseAssets = (assetsDir, tag, { requireOptionalSlot = false } = {}) => {
  const expected = [...expectedV2AssetNames(tag)];
  if (!v2SlotRequiresAsset(tag)) {
    const optionalSlotNames = v2SlotArchiveNames(tag, v2Platforms);
    const optionalSlotExists = optionalSlotNames.some(
      (slotName) =>
        existsSync(path.join(assetsDir, slotName)) ||
        existsSync(path.join(assetsDir, 'native', slotName))
    );
    if (requireOptionalSlot || optionalSlotExists) {
      expected.push(...optionalSlotNames);
      expected.sort();
    }
  }
  const locate = (name) => {
    const candidates = [path.join(assetsDir, name), path.join(assetsDir, 'native', name)].filter(
      (candidate) => existsSync(candidate)
    );
    if (candidates.length === 0) fail(`Missing expected v2 release asset: ${name}`);
    if (candidates.length > 1) fail(`Duplicate v2 release asset: ${name}`);
    return assetRecord(candidates[0]);
  };
  const collectNames = (directory, { root }) => {
    if (!existsSync(directory)) return [];
    const names = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (root && entry.name === 'native') {
          names.push(...collectNames(path.join(directory, entry.name), { root: false }));
          continue;
        }
        fail(`Unexpected v2 release asset directory: ${entry.name}`);
      }
      if (!entry.isFile()) fail(`Unexpected v2 release asset entry: ${entry.name}`);
      // release.yml stages the reviewed notes for `--body-path`; like 1.x it is
      // never part of the published asset set.
      if (root && entry.name === 'release-notes.md') continue;
      names.push(entry.name);
    }
    return names;
  };
  const unexpected = collectNames(assetsDir, { root: true }).filter(
    (name) => !expected.includes(name)
  );
  if (unexpected.length > 0)
    fail(`v2 release assets directory contains unexpected assets: ${unexpected.sort().join(', ')}`);

  return expected.map(locate).sort((left, right) => left.name.localeCompare(right.name));
};

export const buildExpectedReleaseAssets = (assetsDir, tag, options = {}) => {
  // Live v2 verification is Beta-only and requires an explicit opt-in.
  assertV2Rehearsal(tag, options);
  const dryRun = assertBooleanOption(options, 'dryRun');
  const allowEphemeralSlotKey = assertBooleanOption(options, 'allowEphemeralSlotKey');
  if (allowEphemeralSlotKey && !dryRun) {
    fail('--allow-ephemeral-slot-key requires --dry-run');
  }
  if (assertSupportedVersion(tag, options).core[0] === '2') {
    const info = JSON.parse(readFileSync(path.join(assetsDir, 'release-info.json'), 'utf8'));
    validateInfo(info, tag, { ...options, requireDualArch: true });
    const assets = buildExpectedV2ReleaseAssets(assetsDir, tag, {
      requireOptionalSlot: info.distribution?.slot !== undefined,
    });
    const byName = new Map(assets.map((asset) => [asset.name, asset]));
    const compose = byName.get(v2EmbeddedComposeFilename);
    const pairingRecord = byName.get(v2PairingFilename);
    if (!compose || !pairingRecord) fail('v2 release assets are missing the compose pairing');
    const slotFileAssets = assets.filter((asset) =>
      /^cpamp-slot_.+_linux_(amd64|arm64)\.tar\.gz$/.test(asset.name)
    );
    const slotAssets = slotFileAssets.map((asset) => ({
      name: asset.name,
      sha256: asset.digest,
      size: asset.size,
    }));
    assertV2AssetBindings(info, {
      composeSha256: compose.digest,
      composeSize: compose.size,
      pairing: JSON.parse(readFileSync(pairingRecord.filePath, 'utf8')),
      slotAssets,
    });
    const slotPubHex =
      options.slotPublicKeyHex !== undefined && options.slotPublicKeyHex !== null
        ? options.slotPublicKeyHex
        : options.publicKeyHex;
    if (
      options.slotPublicKeyHex !== undefined &&
      options.slotPublicKeyHex !== null &&
      options.publicKeyHex !== undefined &&
      options.publicKeyHex !== null &&
      String(options.slotPublicKeyHex).trim().toLowerCase() !==
        String(options.publicKeyHex).trim().toLowerCase()
    ) {
      fail('slotPublicKeyHex and publicKeyHex disagree');
    }
    for (const asset of slotFileAssets) {
      const extracted = extractSlotMetadataFromArchive(asset.filePath, tag, {
        dryRun,
        allowEphemeralSlotKey,
        ...(slotPubHex !== undefined ? { publicKeyHex: slotPubHex } : {}),
      });
      const declared = info.distribution?.slot?.assets?.find((entry) => entry.name === asset.name);
      if (
        !declared ||
        declared.platform !== extracted.platform ||
        declared.min_base_epoch !== extracted.min_base_epoch ||
        declared.schema_generation !== extracted.schema_generation
      ) {
        fail(`Slot archive ${asset.name} manifest metadata does not match release-info.json`);
      }
    }
    return assets;
  }
  validateInfo(JSON.parse(readFileSync(path.join(assetsDir, 'release-info.json'), 'utf8')), tag);
  const managementPath = path.join(assetsDir, 'management.html');
  const nativeDir = path.join(assetsDir, 'native');
  const nativeAssets = readdirSync(nativeDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => assetRecord(path.join(nativeDir, entry.name)));
  const assets = [
    assetRecord(managementPath),
    assetRecord(path.join(assetsDir, 'release-info.json')),
    ...nativeAssets,
  ].sort((left, right) => left.name.localeCompare(right.name));
  const actualNames = assets.map(({ name }) => name);
  const expectedNames = expectedReleaseAssetNames(tag);
  if (
    actualNames.length !== expectedNames.length ||
    actualNames.some((name, index) => name !== expectedNames[index])
  ) {
    fail(
      `Built release asset set mismatch: expected ${expectedNames.join(', ')}, received ${actualNames.join(', ')}`
    );
  }
  return assets;
};

export const verifyLocalReleaseAssets = ({
  tag,
  assetsDir,
  dryRun = false,
  allowV2Beta = false,
  allowEphemeralSlotKey = false,
  slotPublicKeyHex,
  publicKeyHex,
}) => {
  const assets = buildExpectedReleaseAssets(assetsDir, tag, {
    dryRun,
    allowV2Beta,
    allowEphemeralSlotKey,
    ...(slotPublicKeyHex !== undefined ? { slotPublicKeyHex } : {}),
    ...(publicKeyHex !== undefined ? { publicKeyHex } : {}),
  });
  const checksums = assets.find((asset) => asset.name === 'checksums.txt');
  const relativeAssetPath = (asset) =>
    path.relative(assetsDir, asset.filePath).replaceAll('\\', '/');
  const expected = new Map(
    assets
      .filter((asset) => asset !== checksums)
      .map((asset) => [relativeAssetPath(asset), asset])
  );
  const seen = new Set();
  for (const line of readFileSync(checksums.filePath, 'utf8').trimEnd().split(/\r?\n/)) {
    const match = /^([0-9a-f]{64}) [ *]((?:native\/)?([^/\\]+))$/.exec(line);
    const relativePath = match?.[2];
    const asset = relativePath ? expected.get(relativePath) : undefined;
    if (
      !asset ||
      relativeAssetPath(asset) !== relativePath ||
      seen.has(relativePath) ||
      asset.digest !== `sha256:${match[1]}`
    )
      fail(
        'Release checksums must list every other asset at its exact relative path once with its actual SHA-256'
      );
    seen.add(relativePath);
  }
  if (seen.size !== expected.size) fail('Release checksums are missing expected assets');
  return { tag, mode: 'assets', complete: true, expectedAssets: assets.length, assets };
};

const verifyReleaseIdentity = ({ release, tag, prerelease, body, draft, allowV2Beta = false }) => {
  parseReleaseTag(tag);
  const version = assertSupportedVersion(tag, { allowV2Beta });
  if (version.core[0] === '2') {
    // Scope 9: the v2 first Beta is a GitHub Prerelease and must never take the
    // `releases/latest` pointer, so CPA's latest/download/management.html path
    // keeps serving the newest 1.x stable asset.
    if (prerelease !== true) fail(`v2 Beta ${tag} must be published as a GitHub Prerelease`);
    if (release?.make_latest === 'true' || release?.make_latest === true)
      fail(`v2 Beta ${tag} must not be made Latest`);
  }
  if (!release || typeof release !== 'object') fail('GitHub Release response must be an object');
  if (release.tag_name !== tag) {
    fail(`Existing GitHub Release tag mismatch: expected ${tag}, received ${release.tag_name}`);
  }
  if (release.draft !== draft) {
    fail(
      `Existing GitHub Release ${tag} draft mismatch: expected ${draft}, received ${release.draft}`
    );
  }
  if (release.prerelease !== prerelease) {
    fail(
      `Existing GitHub Release prerelease mismatch: expected ${prerelease}, received ${release.prerelease}`
    );
  }
  if (draft) {
    if (release.published_at !== null) {
      fail(`Existing GitHub Release ${tag} draft has an unexpected published_at value`);
    }
  } else if (typeof release.published_at !== 'string' || release.published_at.trim() === '') {
    fail(`Existing GitHub Release ${tag} is not published`);
  }
  if (normalizeBody(release.body) !== normalizeBody(body)) {
    fail(`Existing GitHub Release ${tag} body differs from the checked release notes`);
  }
};

const sortedPublishedAssets = (release) => {
  if (!Array.isArray(release.assets)) fail('Existing GitHub Release assets must be an array');
  const assets = [...release.assets].sort((left, right) =>
    String(left.name).localeCompare(String(right.name))
  );
  for (let index = 1; index < assets.length; index += 1) {
    if (assets[index - 1].name === assets[index].name) {
      fail(`Existing GitHub Release contains duplicate asset name: ${assets[index].name}`);
    }
  }
  return assets;
};

const verifyUploadedAssetMetadata = (asset) => {
  if (asset.state !== 'uploaded') {
    fail(`Existing GitHub Release asset ${asset.name || '<unnamed>'} is not uploaded`);
  }
  if (!Number.isInteger(asset.size) || asset.size <= 0) {
    fail(`Existing GitHub Release asset ${asset.name || '<unnamed>'} has an invalid size`);
  }
  if (typeof asset.digest !== 'string' || !sha256DigestPattern.test(asset.digest)) {
    fail(`Existing GitHub Release asset ${asset.name || '<unnamed>'} has no valid SHA-256 digest`);
  }
};

const verifyReleaseAssets = ({ release, tag, assets, allowMissingAssets }) => {
  const actualAssets = sortedPublishedAssets(release);
  if (isV2Version(tag)) {
    // Live v2 Beta publishes the exact bundle, including its signed slot when
    // required by the tag. The 1.x mutable-release resume relaxation does not apply.
    if (allowMissingAssets === true) fail('v2 release verification does not allow missing assets');
    assertV2AssetSet(
      assets.map((asset) => asset.name),
      tag
    );
    assertV2AssetSet(
      actualAssets.map((asset) => asset.name),
      tag
    );
  }
  const expectedByName = new Map(assets.map((asset) => [asset.name, asset]));

  for (const actual of actualAssets) {
    const expected = expectedByName.get(actual.name);
    if (!expected) fail(`Existing GitHub Release contains unexpected asset: ${actual.name}`);
    verifyUploadedAssetMetadata(actual);
    if (actual.size !== expected.size) {
      fail(
        `Existing GitHub Release asset ${actual.name} size mismatch: expected ${expected.size}, received ${actual.size}`
      );
    }
    if (actual.digest !== expected.digest) {
      fail(
        `Existing GitHub Release asset ${actual.name} digest mismatch: expected ${expected.digest}, received ${actual.digest}`
      );
    }
  }

  const actualNames = new Set(actualAssets.map(({ name }) => name));
  const missingAssets = assets
    .filter(({ name }) => !actualNames.has(name))
    .map(({ name, filePath }) => ({ name, filePath }));
  if (missingAssets.length > 0 && !allowMissingAssets) {
    fail(
      `Existing GitHub Release asset count mismatch: expected ${assets.length}, received ${actualAssets.length}`
    );
  }
  if (missingAssets.length > 0 && release.immutable === true) {
    fail(`Existing GitHub Release ${tag} is immutable and cannot resume missing assets`);
  }

  return {
    expectedAssets: assets.length,
    publishedAssets: actualAssets.length,
    missingAssets,
    complete: missingAssets.length === 0,
    immutable: release.immutable === true,
  };
};

export const verifyPublishedRelease = ({
  release,
  tag,
  prerelease,
  body,
  assets,
  allowMissingAssets = false,
  allowV2Beta = false,
  dryRun = false,
}) => {
  // Verify opted-in Beta releases as prereleases, never as v2 Stable or RC.
  assertV2Rehearsal(tag, { allowV2Beta, dryRun });
  allowMissingAssets = assertBooleanOption({ allowMissingAssets }, 'allowMissingAssets');
  verifyReleaseIdentity({ release, tag, prerelease, body, draft: false, allowV2Beta });
  return verifyReleaseAssets({ release, tag, assets, allowMissingAssets });
};

export const verifyDraftRelease = ({
  release,
  tag,
  prerelease,
  body,
  assets,
  allowMissingAssets = false,
  allowV2Beta = false,
  dryRun = false,
}) => {
  assertV2Rehearsal(tag, { allowV2Beta, dryRun });
  allowMissingAssets = assertBooleanOption({ allowMissingAssets }, 'allowMissingAssets');
  verifyReleaseIdentity({ release, tag, prerelease, body, draft: true, allowV2Beta });
  return verifyReleaseAssets({
    release,
    tag,
    assets,
    allowMissingAssets,
  });
};

export const verifyPublishedReleaseMetadata = ({
  release,
  tag,
  prerelease,
  body,
  allowV2Beta = false,
  dryRun = false,
}) => {
  assertV2Rehearsal(tag, { allowV2Beta, dryRun });
  verifyReleaseIdentity({ release, tag, prerelease, body, draft: false, allowV2Beta });
  const actualAssets = sortedPublishedAssets(release);
  const expectedNames = isV2Version(tag)
    ? assertV2AssetSet(
        actualAssets.map((asset) => asset.name),
        tag
      )
    : expectedReleaseAssetNames(tag, { allowV2Beta });
  if (actualAssets.length !== expectedNames.length) {
    fail(
      `Existing GitHub Release asset count mismatch: expected ${expectedNames.length}, received ${actualAssets.length}`
    );
  }

  for (let index = 0; index < expectedNames.length; index += 1) {
    const actual = actualAssets[index];
    if (actual.name !== expectedNames[index]) {
      fail(
        `Existing GitHub Release asset mismatch: expected ${expectedNames[index]}, received ${actual.name}`
      );
    }
    verifyUploadedAssetMetadata(actual);
  }

  return {
    expectedAssets: expectedNames.length,
    publishedAssets: actualAssets.length,
    missingAssets: [],
    complete: true,
    immutable: release.immutable === true,
  };
};

const parseArguments = (argumentsList) => {
  const options = {};
  for (let index = 0; index < argumentsList.length; index += 1) {
    const name = argumentsList[index];
    if (!name?.startsWith('--')) fail('Expected --name value arguments');
    const key = name.slice(2);
    if (options[key] !== undefined) fail(`Duplicate argument: ${name}`);
    const next = argumentsList[index + 1];
    if (
      ['dry-run', 'allow-v2-beta', 'allow-ephemeral-slot-key'].includes(key) &&
      (next === undefined || next.startsWith('--'))
    )
      options[key] = 'true';
    else {
      if (next === undefined || next.startsWith('--')) fail(`Missing value for ${name}`);
      options[key] = next;
      index += 1;
    }
  }
  return options;
};

const requiredOption = (options, name) => {
  if (options[name] === undefined) fail(`Missing required argument: --${name}`);
  return options[name];
};

const booleanOption = (options, name, fallback = false) => {
  const value = options[name];
  if (value === undefined) return fallback;
  if (value !== 'true' && value !== 'false') fail(`--${name} must be true or false`);
  return value === 'true';
};

const runCli = () => {
  const options = parseArguments(process.argv.slice(2));
  const allowed = new Set([
    'tag',
    'assets-dir',
    'body-path',
    'release-json',
    'prerelease',
    'mode',
    'allow-missing-assets',
    'allow-v2-beta',
    'allow-ephemeral-slot-key',
    'slot-public-key',
    'dry-run',
    'result-path',
  ]);
  const unknown = Object.keys(options).filter((key) => !allowed.has(key));
  if (unknown.length > 0) fail(`Unknown arguments: ${unknown.map((key) => `--${key}`).join(', ')}`);

  const tag = requiredOption(options, 'tag');
  const allowV2Beta = booleanOption(options, 'allow-v2-beta');
  const dryRun = booleanOption(options, 'dry-run', process.env.DRY_RUN === 'true');
  const explicitDryRun = options['dry-run'] === true || options['dry-run'] === 'true';
  const allowEphemeralSlotKey = booleanOption(options, 'allow-ephemeral-slot-key');
  if (allowEphemeralSlotKey && !explicitDryRun) {
    fail('--allow-ephemeral-slot-key requires --dry-run');
  }
  if (parseVersion(tag).core[0] === '2') {
    if (!allowV2Beta) {
      fail('v2 Beta release verification is fail-closed; --allow-v2-beta is required');
    }
    assertSupportedVersion(tag, { allowV2Beta });
  }
  const slotPublicKeyHex =
    options['slot-public-key'] !== undefined
      ? resolveSlotPublicKeyHex(options['slot-public-key'])
      : undefined;
  if (options.mode === 'assets') {
    const result = verifyLocalReleaseAssets({
      tag,
      assetsDir: requiredOption(options, 'assets-dir'),
      dryRun,
      allowV2Beta,
      allowEphemeralSlotKey,
      ...(slotPublicKeyHex !== undefined ? { slotPublicKeyHex } : {}),
    });
    if (options['result-path']) {
      writeFileSync(options['result-path'], `${JSON.stringify(result, null, 2)}\n`);
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  const bodyPath = requiredOption(options, 'body-path');
  const releaseJsonPath = requiredOption(options, 'release-json');
  const prerelease = booleanOption(options, 'prerelease');
  const mode = options.mode || 'artifact';
  if (mode !== 'artifact' && mode !== 'published' && mode !== 'draft' && mode !== 'metadata') {
    fail('--mode must be assets, artifact, published, draft, or metadata');
  }

  const release = JSON.parse(readFileSync(releaseJsonPath, 'utf8'));
  const body = readFileSync(bodyPath, 'utf8');
  const result =
    mode === 'metadata'
      ? verifyPublishedReleaseMetadata({ release, tag, prerelease, body, allowV2Beta, dryRun })
      : mode === 'draft'
        ? verifyDraftRelease({
            release,
            tag,
            prerelease,
            body,
            assets: buildExpectedReleaseAssets(requiredOption(options, 'assets-dir'), tag, {
              allowV2Beta,
              dryRun,
              allowEphemeralSlotKey,
              ...(slotPublicKeyHex !== undefined ? { slotPublicKeyHex } : {}),
            }),
            allowMissingAssets: booleanOption(options, 'allow-missing-assets'),
            allowV2Beta,
            dryRun,
          })
        : verifyPublishedRelease({
            release,
            tag,
            prerelease,
            body,
            assets: buildExpectedReleaseAssets(requiredOption(options, 'assets-dir'), tag, {
              allowV2Beta,
              dryRun,
              allowEphemeralSlotKey,
              ...(slotPublicKeyHex !== undefined ? { slotPublicKeyHex } : {}),
            }),
            allowMissingAssets: booleanOption(options, 'allow-missing-assets'),
            allowV2Beta,
            dryRun,
          });

  if (options['result-path']) {
    writeFileSync(options['result-path'], `${JSON.stringify(result, null, 2)}\n`);
  }
  console.log(
    `Existing GitHub Release ${tag} has ${result.publishedAssets}/${result.expectedAssets} checked assets${
      result.complete ? '' : `; ${result.missingAssets.length} may be resumed`
    }${result.immutable ? ' and is immutable' : ''}.`
  );
  if (!result.immutable) {
    console.warn(
      `::warning::GitHub Release ${tag} is mutable; enable Immutable Releases before the next production tag.`
    );
  }
};

const entryPoint = process.argv[1]
  ? fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
  : false;
if (entryPoint) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
