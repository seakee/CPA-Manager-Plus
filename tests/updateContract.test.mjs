import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertSupportedVersion,
  assertV2AssetBindings,
  assertV2AssetSet,
  assertV2BetaPublishAllowed,
  assertV2Rehearsal,
  assertV2UpgradeGuideUrl,
  compareVersions,
  expectedV2AssetNames,
  parseVersion,
  resolveChannels,
  resolveV2Channels,
  validateIndex,
  validateV2Index,
  validateInfo,
  v2DockerRoleTag,
  v2DockerVersionTag,
  v2ImageRepositoryName,
  v2ImageRoles,
  v2LegacyPlatforms,
  v2NativeArchiveNames,
  v2Platforms,
  v2SlotArchiveNames,
  v2NativeArchiveName,
  v2ReleaseInfoPath,
  v2SlotArchiveName,
  v2SlotRequiresAsset,
  validateV2Pairing,
  validateV2SlotDistribution,
} from '../bin/release/update-contract.mjs';
import { generateReleaseInfo } from '../bin/release/generate-release-info.mjs';
import {
  buildExpectedReleaseAssets,
  verifyDraftRelease,
  verifyPublishedRelease,
  verifyPublishedReleaseMetadata,
} from '../bin/release/verify-published-release.mjs';
import { resolveAliases, verifyCandidate } from '../bin/release/publish-update-index.mjs';
const corpus = JSON.parse(
  readFileSync(new URL('./fixtures/update-versions.json', import.meta.url), 'utf8')
);
const makeInfo = (tag) =>
  generateReleaseInfo(
    tag,
    'a'.repeat(40),
    '<!-- cpamp-update\n' +
      JSON.stringify({
        summary: { zh: '更新', en: 'Update' },
        update: {
          breaking: false,
          migration_required: false,
          minimum_direct_upgrade_version: null,
          upgrade_guide_url: 'https://github.com/seakee/CPA-Manager-Plus/releases/tag/' + tag,
        },
        compatibility: { minimum_cpa_version: null },
      }) +
      '\n-->'
  );
describe('update contract', () => {
  it('uses the same semantic ordering as the server', () => {
    corpus.ordered
      .slice(1)
      .forEach((tag, i) => expect(compareVersions(corpus.ordered[i], tag)).toBe(-1));
    corpus.equal.forEach(([a, b]) => expect(compareVersions(a, b)).toBe(0));
    corpus.invalid.forEach((tag) => expect(() => parseVersion(tag)).toThrow());
  });
  it('keeps stage and channel distinct and avoids backport alias regression', () => {
    const infos = ['v1.14.7', 'v1.14.8-beta.1', 'v1.13.10'].map(makeInfo);
    expect(resolveChannels(infos)).toEqual({
      stable: { version: 'v1.14.7' },
      rc: { version: 'v1.14.7' },
      beta: { version: 'v1.14.8-beta.1' },
    });
    expect(resolveAliases(infos, []).aliases).toEqual({
      latest: 'v1.14.7',
      preview: 'v1.14.8-beta.1',
      1.14: 'v1.14.7',
      1.13: 'v1.13.10',
    });
    expect(resolveChannels(infos, ['v1.14.8-beta.1']).beta.version).toBe('v1.14.7');
  });
  it('fails closed on invalid identity, distribution and incomplete release', () => {
    const info = makeInfo('v1.14.7');
    expect(() =>
      validateInfo({ ...info, release: { ...info.release, stage: 'rc' } }, 'v1.14.7')
    ).toThrow();
    expect(() =>
      verifyCandidate(
        {
          tag_name: 'v1.14.7',
          draft: false,
          immutable: true,
          published_at: 'now',
          prerelease: false,
          assets: [],
        },
        info,
        'a'.repeat(40)
      )
    ).toThrow();
    expect(() => generateReleaseInfo('v1.14.7', 'a'.repeat(40), 'No metadata')).toThrow();
  });
  it('rejects Manager-only v2 schema1 at the shared validator before channels or generator', () => {
    const historical = makeInfo('v1.14.7');
    const forged = {
      ...historical,
      release: { ...historical.release, version: 'v2.0.0', stage: 'stable' },
      distribution: {
        docker: { ...historical.distribution.docker, version_tag: 'v2.0.0' },
        native: {
          assets: historical.distribution.native.assets.map((asset) =>
            asset.replaceAll('v1.14.7', 'v2.0.0')
          ),
        },
      },
    };
    expect(validateInfo(historical, 'v1.14.7')).toBe(historical);
    expect(() => validateInfo(forged, 'v2.0.0')).toThrow(/v2 Embedded/);
    expect(() => resolveChannels([historical, forged])).toThrow(/v2 Embedded/);
    expect(() => makeInfo('v2.0.0')).toThrow(/v2 Embedded/);
  });
  it('generates recovery metadata from the explicit release SHA independently of the checkout', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'cpamp-release-info-'));
    try {
      const tag = 'v1.14.7',
        sha = 'b'.repeat(40),
        expected = makeInfo(tag);
      mkdirSync(path.join(cwd, 'docs/release-notes'), { recursive: true });
      writeFileSync(
        path.join(cwd, `docs/release-notes/${tag}-zh.md`),
        '<!-- cpamp-update\n' +
          JSON.stringify({
            summary: expected.content.summary,
            update: expected.update,
            compatibility: expected.compatibility,
          }) +
          '\n-->'
      );
      const output = path.join(cwd, 'release-info.json');
      execFileSync(
        process.execPath,
        [
          fileURLToPath(new URL('../bin/release/generate-release-info.mjs', import.meta.url)),
          tag,
          output,
          sha,
        ],
        { cwd }
      );
      expect(JSON.parse(readFileSync(output, 'utf8')).release.source_commit).toBe(sha);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it('keeps schema-1 notes and upgrade_guide_url strictly on the legacy seakee/CPA-Manager-Plus prefix for installed 1.x updaters', () => {
    const info = makeInfo('v1.14.11');
    expect(info.content.notes.zh).toBe(
      'https://github.com/seakee/CPA-Manager-Plus/blob/v1.14.11/docs/release-notes/v1.14.11-zh.md'
    );
    expect(info.content.notes.en).toBe(
      'https://github.com/seakee/CPA-Manager-Plus/blob/v1.14.11/docs/release-notes/v1.14.11-en.md'
    );
    expect(Object.keys(info.content.notes)).toEqual(['zh', 'en']);
    expect(info.content.notes.ja).toBeUndefined();
    expect(() =>
      generateReleaseInfo(
        'v1.14.11',
        'a'.repeat(40),
        '<!-- cpamp-update\n' +
          JSON.stringify({
            summary: { zh: '更新', en: 'Update' },
            update: {
              breaking: false,
              migration_required: false,
              minimum_direct_upgrade_version: null,
              upgrade_guide_url: 'https://github.com/cpamp-hq/cpamp/releases/tag/v1.14.11',
            },
            compatibility: { minimum_cpa_version: null },
          }) +
          '\n-->'
      )
    ).toThrow(/Invalid upgrade guide/);
  });
});

const v2Tag = 'v2.0.0-beta.1';
const v2SourceCommit = '8935bce5ea7ce994185ee97acb8a4fdbd9cdd6cc';
const v2ComposeContent = [
  'name: cpamp',
  'services:',
  '  cpamp:',
  `    image: seakee/cpamp:2.0.0-beta.1-full@sha256:${createHash('sha256').update('full-manifest').digest('hex')}`,
  '',
].join('\n');
const sha256Of = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const v2Pairing = (tag = v2Tag) => ({
  schema_version: 2,
  version: tag,
  source_commit: v2SourceCommit,
  platforms: ['linux/amd64', 'linux/arm64'],
  cpa: {
    version: '8.1.12',
    artifacts: {
      'linux/amd64': {
        artifact_id: 'sha256:7ab39886b124b7841534de2473cb56d2e06f3a645d9833b4e6587beb62f89c74',
      },
      'linux/arm64': {
        artifact_id: 'sha256:6dbfa3b75bdbf6cb7ac082e28e6c81f6824b0a6efb708ef320fe380fe866d385',
      },
    },
  },
  fullweb: {
    manifest_sha256: sha256Of('fullweb-manifest'),
    index_html_sha256: sha256Of('management-html'),
    asset_count: 42,
  },
  api_contract: {
    sha256: sha256Of('embedded-api-contract'),
    contract_id: 'cpamp-r1-embedded-public-api-transport-v1',
  },
  compose: {
    filename: 'docker-compose.v2-embedded.yml',
    sha256: sha256Of(v2ComposeContent),
    size: Buffer.byteLength(v2ComposeContent, 'utf8'),
  },
  images: Object.fromEntries(
    v2ImageRoles.map((role) => [
      role,
      {
        repository: `seakee/${v2ImageRepositoryName}`,
        tag: v2DockerRoleTag(tag, role),
        image_ref: `seakee/${v2ImageRepositoryName}:${v2DockerRoleTag(tag, role)}@${sha256Of(`${role}-manifest`)}`,
        manifest_digest: sha256Of(`${role}-manifest`),
        platforms: {
          'linux/amd64': {
            manifest_digest: sha256Of(`${role}-amd64-manifest`),
            image_config_digest: sha256Of(`${role}-amd64-config`),
            binary_sha256: sha256Of(`${role}-amd64-binary`),
            release_provenance_sha256: sha256Of(`${role}-amd64-provenance`),
          },
          'linux/arm64': {
            manifest_digest: sha256Of(`${role}-arm64-manifest`),
            image_config_digest: sha256Of(`${role}-arm64-config`),
            binary_sha256: sha256Of(`${role}-arm64-binary`),
            release_provenance_sha256: sha256Of(`${role}-arm64-provenance`),
          },
        },
      },
    ])
  ),
});
const v2Notes = (overrides = {}) =>
  '<!-- cpamp-update\n' +
  JSON.stringify({
    summary: {
      zh: '首个 v2 Beta：单镜像双变体（slim/full）、Full Web/API 配对与 linux/amd64 Native 包。',
      en: 'First v2 Beta: single-image dual-variant (slim/full), Full Web/API pairing, and the linux/amd64 Native package.',
      ja: '初の v2 Beta：単一イメージ二変種（slim/full）、Full Web/API ペアリング、linux/amd64 Native パッケージ。',
    },
    update: {
      breaking: false,
      migration_required: false,
      minimum_direct_upgrade_version: 'v2.0.0-beta.1',
      upgrade_guide_url: 'https://cpamp-docs.seakee.dev/next/operations/update.html',
    },
    compatibility: { minimum_cpa_version: 'v8.1.12' },
    ...overrides,
  }) +
  '\n-->';
const makeV2Info = () =>
  generateReleaseInfo(v2Tag, v2SourceCommit, v2Notes(), {
    dryRun: true,
    allowV2Beta: true,
    pairing: v2Pairing(),
  });

describe('v2 beta release contract', () => {
  it('requires explicit opt-in and rejects non-Beta v2 releases', () => {
    expect(() => assertSupportedVersion(v2Tag)).toThrow(/v2 Embedded/);
    expect(() => assertSupportedVersion(v2Tag)).toThrow(/fail-closed/);
    expect(() => generateReleaseInfo(v2Tag, v2SourceCommit, v2Notes())).toThrow(/fail-closed/);
    // A stable v2 release never opens `releases/latest`, with or without opt-in.
    expect(() => assertSupportedVersion('v2.0.0', { allowV2Beta: true })).toThrow(/v2 Embedded/);
    expect(() =>
      generateReleaseInfo('v2.0.0', v2SourceCommit, v2Notes(), { allowV2Beta: true })
    ).toThrow(/v2 Embedded/);
    expect(assertSupportedVersion(v2Tag, { allowV2Beta: true }).stage).toBe('beta');
    expect(assertSupportedVersion('v1.14.10').core[0]).toBe('1');
  });

  it('unlocks v2 Beta for both dry-run and real publish with explicit allowV2Beta while keeping Stable/RC and ephemeral keys fail-closed', () => {
    expect(() => assertV2BetaPublishAllowed(v2Tag, { allowV2Beta: true, dryRun: false })).not.toThrow();
    expect(() => assertV2Rehearsal(v2Tag, { allowV2Beta: true, dryRun: false })).not.toThrow();
    expect(() => assertV2Rehearsal(v2Tag, { allowV2Beta: true, dryRun: true })).not.toThrow();
    expect(() =>
      assertV2BetaPublishAllowed(v2Tag, {
        allowV2Beta: true,
        dryRun: false,
        allowEphemeralSlotKey: true,
      })
    ).toThrow(/requires dryRun === true/);

    for (const options of [{}, { dryRun: true }])
      expect(() => generateReleaseInfo(v2Tag, v2SourceCommit, 'not notes', options)).toThrow(
        /explicit v2 beta opt-in/
      );
    expect(generateReleaseInfo(v2Tag, v2SourceCommit, v2Notes(), {
      allowV2Beta: true,
      dryRun: false,
      pairing: v2Pairing(),
    })).toEqual(makeV2Info());
    for (const forbidden of ['v2.0.0-rc.1', 'v2.0.0']) {
      expect(() =>
        generateReleaseInfo(forbidden, v2SourceCommit, 'not notes', {
          allowV2Beta: true,
          dryRun: false,
        })
      ).toThrow(/only v2.x.y-beta.N is enabled/);
      expect(() =>
        assertV2BetaPublishAllowed(forbidden, { allowV2Beta: true, dryRun: false })
      ).toThrow(/only v2.x.y-beta.N is enabled/);
    }
    expect(() =>
      generateReleaseInfo(v2Tag, v2SourceCommit, v2Notes(), {
        allowV2Beta: 'true',
        dryRun: true,
      })
    ).toThrow(/allowV2Beta must be a boolean/);

    // Asset builder: missing allowV2Beta fails closed before the first readFileSync.
    const directory = mkdtempSync(path.join(tmpdir(), 'cpamp-v2-gate-'));
    try {
      writeFileSync(path.join(directory, 'release-info.json'), '{not json');
      for (const options of [{}, { dryRun: true }, { dryRun: false }])
        expect(() => buildExpectedReleaseAssets(directory, v2Tag, options)).toThrow(
          /fail-closed/
        );
      expect(() =>
        buildExpectedReleaseAssets(directory, v2Tag, {
          allowV2Beta: true,
          dryRun: 'true',
        })
      ).toThrow(/dryRun must be a boolean/);
      expect(() =>
        buildExpectedReleaseAssets(directory, v2Tag, {
          allowV2Beta: true,
          dryRun: false,
          allowEphemeralSlotKey: true,
        })
      ).toThrow(/requires dryRun === true/);
      expect(() =>
        buildExpectedReleaseAssets('/nonexistent-v2-assets', v2Tag, { dryRun: true })
      ).toThrow(/fail-closed/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }

    // Published/draft/metadata verifiers: fail closed without allowV2Beta;
    // enforce the exact six-asset invariant for both dryRun=true and dryRun=false when allowV2Beta=true.
    const release = {
      tag_name: v2Tag,
      draft: false,
      prerelease: true,
      immutable: true,
      published_at: '2026-11-06T00:00:00Z',
      body: '# v2 Beta\n',
      assets: [],
    };
    const base = { release, tag: v2Tag, prerelease: true, body: '# v2 Beta\n' };
    expect(() => verifyPublishedRelease({ ...base, assets: [] })).toThrow(/fail-closed/);
    expect(() => verifyDraftRelease({ ...base, assets: [] })).toThrow(/fail-closed/);
    expect(() => verifyPublishedReleaseMetadata(base)).toThrow(/fail-closed/);
    expect(() => verifyPublishedRelease({ ...base, assets: [], dryRun: true })).toThrow(
      /fail-closed/
    );
    expect(() =>
      verifyPublishedRelease({ ...base, assets: [], allowV2Beta: true, dryRun: false })
    ).toThrow(/asset set mismatch/);
    expect(() =>
      verifyPublishedRelease({ ...base, assets: [], allowV2Beta: true, dryRun: true })
    ).toThrow(/asset set mismatch/);
  });
  it('builds a schema 2 beta record with 4 single-image slim/full references and unprefixed tags', () => {
    expect(v2DockerVersionTag(v2Tag)).toBe('2.0.0-beta.1');
    expect(v2DockerRoleTag(v2Tag, 'slim')).toBe('2.0.0-beta.1');
    expect(v2DockerRoleTag(v2Tag, 'full')).toBe('2.0.0-beta.1-full');
    expect(v2ReleaseInfoPath(v2Tag)).toBe('releases/download/v2.0.0-beta.1/release-info.json');
    expect(() => v2DockerVersionTag('v1.14.10')).toThrow(/Invalid v2 release tag/);
    expect(() => v2DockerRoleTag(v2Tag, 'manager')).toThrow(/Invalid v2 image role/);

    const info = makeV2Info();
    expect(info).toMatchObject({
      schema_version: 2,
      release: { version: v2Tag, stage: 'beta', source_commit: v2SourceCommit },
      update: {
        breaking: false,
        migration_required: false,
        minimum_direct_upgrade_version: 'v2.0.0-beta.1',
        upgrade_guide_url: 'https://cpamp-docs.seakee.dev/next/operations/update.html',
      },
      compatibility: { minimum_cpa_version: 'v8.1.12' },
      supported_modes: ['docker', 'native', 'panel-only'],
      supported_platforms: { docker: ['linux/amd64', 'linux/arm64'], native: ['linux/amd64', 'linux/arm64'] },
    });
    expect(info.content.summary).toEqual({
      zh: '首个 v2 Beta：单镜像双变体（slim/full）、Full Web/API 配对与 linux/amd64 Native 包。',
      en: 'First v2 Beta: single-image dual-variant (slim/full), Full Web/API pairing, and the linux/amd64 Native package.',
      ja: '初の v2 Beta：単一イメージ二変種（slim/full）、Full Web/API ペアリング、linux/amd64 Native パッケージ。',
    });
    expect(info.content.notes).toEqual({
      zh: `https://github.com/cpamp-hq/cpamp/blob/${v2Tag}/docs/release-notes/${v2Tag}-zh.md`,
      en: `https://github.com/cpamp-hq/cpamp/blob/${v2Tag}/docs/release-notes/${v2Tag}-en.md`,
      ja: `https://github.com/cpamp-hq/cpamp/blob/${v2Tag}/docs/release-notes/${v2Tag}-ja.md`,
    });
    expect(info.distribution.docker.version_tag).toBe('2.0.0-beta.1');
    expect(info.distribution.native.assets).toEqual(v2NativeArchiveNames(v2Tag, v2Platforms));
    expect(info.distribution.compose).toEqual({
      filename: 'docker-compose.v2-embedded.yml',
      sha256: sha256Of(v2ComposeContent),
    });
    expect(info.pairing).toMatchObject({
      filename: 'embedded-release-pairing.json',
      source_commit: v2SourceCommit,
      fullweb_manifest_sha256: sha256Of('fullweb-manifest'),
      api_contract_sha256: sha256Of('embedded-api-contract'),
      compose_sha256: sha256Of(v2ComposeContent),
    });
    expect(info.distribution.docker.images).toEqual([
      {
        role: 'slim',
        name: 'seakee/cpamp',
        tag: '2.0.0-beta.1',
        digest: sha256Of('slim-manifest'),
        platforms: ['linux/amd64', 'linux/arm64'],
      },
      {
        role: 'full',
        name: 'seakee/cpamp',
        tag: '2.0.0-beta.1-full',
        digest: sha256Of('full-manifest'),
        platforms: ['linux/amd64', 'linux/arm64'],
      },
      {
        role: 'slim',
        name: 'ghcr.io/cpamp-hq/cpamp',
        tag: '2.0.0-beta.1',
        digest: sha256Of('slim-manifest'),
        platforms: ['linux/amd64', 'linux/arm64'],
      },
      {
        role: 'full',
        name: 'ghcr.io/cpamp-hq/cpamp',
        tag: '2.0.0-beta.1-full',
        digest: sha256Of('full-manifest'),
        platforms: ['linux/amd64', 'linux/arm64'],
      },
    ]);
    expect(validateInfo(info, v2Tag, { allowV2Beta: true })).toBe(info);
    expect(validateInfo(info, v2Tag, { allowV2Beta: true, requireDualArch: true })).toBe(info);

    // null and SemVer strings are valid for minimum_direct_upgrade_version; undefined is rejected.
    const withNullMin = { ...info, update: { ...info.update, migration_required: true, minimum_direct_upgrade_version: null } };
    expect(validateInfo(withNullMin, v2Tag, { allowV2Beta: true })).toBe(withNullMin);
    const omittedMin = { ...info, update: { ...info.update } };
    delete omittedMin.update.minimum_direct_upgrade_version;
    expect(() => validateInfo(omittedMin, v2Tag, { allowV2Beta: true })).toThrow(
      /minimum_direct_upgrade_version/
    );
    expect(() =>
      validateInfo(
        { ...info, update: { ...info.update, minimum_direct_upgrade_version: 'not-semver' } },
        v2Tag,
        { allowV2Beta: true }
      )
    ).toThrow();

    for (const validGuide of [
      `https://github.com/cpamp-hq/cpamp/releases/tag/${v2Tag}`,
      'https://cpamp-docs.seakee.dev/next/operations/update.html',
    ]) {
      expect(assertV2UpgradeGuideUrl(validGuide)).toBe(validGuide);
    }
    for (const badGuide of [
      'http://cpamp-docs.seakee.dev/next/operations/update.html',
      'https://cpamp-docs.seakee.dev/',
      'https://user:pass@cpamp-docs.seakee.dev/next/operations/update.html',
      'https://cpamp-docs.seakee.dev/next/operations/update.html?x=1',
      'https://cpamp-docs.seakee.dev/next/../operations/update.html',
      `https://github.com/seakee/CPA-Manager-Plus/releases/tag/${v2Tag}`,
      'https://github.com/other/repo/releases/tag/v2.0.0-beta.1',
      'https://docs.example.com/update.html',
    ]) {
      expect(() => assertV2UpgradeGuideUrl(badGuide)).toThrow(/Invalid v2 upgrade guide/);
    }

    expect(() =>
      validateInfo(
        {
          ...info,
          distribution: {
            ...info.distribution,
            docker: { ...info.distribution.docker, version_tag: v2Tag },
          },
        },
        v2Tag,
        { allowV2Beta: true }
      )
    ).toThrow(/docker distribution/);
    expect(() =>
      validateInfo({ ...info, schema_version: 1 }, v2Tag, { allowV2Beta: true })
    ).toThrow(/schema_version 2/);
    expect(() =>
      validateInfo({ ...info, compatibility: { minimum_cpa_version: 'v8.0.54' } }, v2Tag, {
        allowV2Beta: true,
      })
    ).toThrow(/CPA/);
    expect(() =>
      validateInfo({ ...info, compatibility: { minimum_cpa_version: 'v8.0.55' } }, v2Tag, {
        allowV2Beta: true,
      })
    ).toThrow(/CPA v8\.1\.12/);
    expect(() =>
      validateInfo(
        {
          ...info,
          distribution: {
            ...info.distribution,
            docker: { ...info.distribution.docker, images: [] },
          },
        },
        v2Tag,
        { allowV2Beta: true }
      )
    ).toThrow(/image set/);
  });

  it('enforces dual-arch linux/amd64 + linux/arm64 v2 assets by default and allows legacy single-arch explicitly', () => {
    const expected = expectedV2AssetNames(v2Tag);
    expect(expected).toHaveLength(7);
    expect(expected).toContain(v2NativeArchiveName(v2Tag, 'amd64'));
    expect(expected).toContain(v2NativeArchiveName(v2Tag, 'arm64'));
    expect(assertV2AssetSet(expected, v2Tag)).toEqual(expected);
    expect(() => assertV2AssetSet([...expected, 'stable-version.txt'], v2Tag)).toThrow(
      /stable-version.txt/
    );
    const replaceNative = (name) =>
      expected.map((asset) => (asset === v2NativeArchiveName(v2Tag, 'amd64') ? name : asset));
    expect(() =>
      assertV2AssetSet(replaceNative(`cpa-manager-plus_${v2Tag}_darwin_arm64.tar.gz`), v2Tag)
    ).toThrow(/1.x native asset/);
    expect(() =>
      assertV2AssetSet(
        replaceNative(`cpamp-native-v2_${v2Tag}_linux_386.tar.gz`),
        v2Tag
      )
    ).toThrow(/Unsupported v2 native platform/);
    expect(() =>
      assertV2AssetSet(
        replaceNative(`cpamp-native-v2_${v2Tag}_windows_amd64.zip`),
        v2Tag
      )
    ).toThrow(/Unsupported v2 native platform/);
    expect(() =>
      assertV2AssetSet(
        expected.filter((asset) => asset !== v2NativeArchiveName(v2Tag, 'arm64')),
        v2Tag
      )
    ).toThrow(/asset set mismatch/);
    expect(() =>
      assertV2AssetSet(
        expected.filter((asset) => asset !== 'management.html'),
        v2Tag
      )
    ).toThrow(/asset set mismatch/);

    const legacyExpected = expectedV2AssetNames(v2Tag, { platforms: v2LegacyPlatforms });
    expect(legacyExpected).toHaveLength(6);
    expect(assertV2AssetSet(legacyExpected, v2Tag, { platforms: v2LegacyPlatforms })).toEqual(
      legacyExpected
    );
    expect(() =>
      assertV2AssetSet(
        [...legacyExpected, v2NativeArchiveName(v2Tag, 'arm64')],
        v2Tag,
        { platforms: v2LegacyPlatforms }
      )
    ).toThrow(/Unsupported v2 native platform/);
  });

  it('binds the compose bytes and pairing record to the release info', () => {
    const info = makeV2Info();
    expect(() =>
      assertV2AssetBindings(info, {
        composeSha256: sha256Of(v2ComposeContent),
        pairing: v2Pairing(),
      })
    ).not.toThrow();
    expect(() =>
      assertV2AssetBindings(info, {
        composeSha256: sha256Of(`${v2ComposeContent}\n`),
        pairing: v2Pairing(),
      })
    ).toThrow(/compose asset digest/);
    const tamperedPairing = v2Pairing();
    tamperedPairing.fullweb.manifest_sha256 = sha256Of('tampered-fullweb');
    expect(() =>
      assertV2AssetBindings(info, {
        composeSha256: sha256Of(v2ComposeContent),
        pairing: tamperedPairing,
      })
    ).toThrow(/Full Web digest/);
    const tamperedImage = v2Pairing();
    tamperedImage.images.slim.manifest_digest = sha256Of('tampered-slim');
    tamperedImage.images.slim.image_ref = `seakee/${v2ImageRepositoryName}:2.0.0-beta.1@${tamperedImage.images.slim.manifest_digest}`;
    expect(() =>
      assertV2AssetBindings(info, {
        composeSha256: sha256Of(v2ComposeContent),
        pairing: tamperedImage,
      })
    ).toThrow(/slim digest/);
    expect(() =>
      assertV2AssetBindings(info, {
        composeSha256: sha256Of(v2ComposeContent),
        composeSize: 99999,
        pairing: v2Pairing(),
      })
    ).toThrow(/compose asset size/);
  });

  it('requires one digest per role across both registries and distinct slim/full roles', () => {
    const info = makeV2Info();
    const diverged = structuredClone(info);
    diverged.distribution.docker.images.find(
      (image) => image.role === 'slim' && image.name === 'ghcr.io/cpamp-hq/cpamp'
    ).digest = sha256Of('other-slim');
    expect(() => validateInfo(diverged, v2Tag, { allowV2Beta: true })).toThrow(
      /registry digest mismatch: slim/
    );
    const collided = structuredClone(info);
    for (const image of collided.distribution.docker.images)
      if (image.role === 'full') image.digest = sha256Of('slim-manifest');
    expect(() => validateInfo(collided, v2Tag, { allowV2Beta: true })).toThrow(/distinct/);
    const pairing = v2Pairing();
    pairing.images.full.manifest_digest = pairing.images.slim.manifest_digest;
    pairing.images.full.image_ref = `seakee/${v2ImageRepositoryName}:2.0.0-beta.1-full@${pairing.images.full.manifest_digest}`;
    expect(() =>
      generateReleaseInfo(v2Tag, v2SourceCommit, v2Notes(), {
        dryRun: true,
        allowV2Beta: true,
        pairing,
      })
    ).toThrow(/distinct/);

    // Unprefixed pairing version and role tags are also accepted.
    const unprefixed = v2Pairing();
    unprefixed.version = '2.0.0-beta.1';
    delete unprefixed.images.slim.platforms['linux/amd64'].binary_sha256;
    delete unprefixed.images.slim.platforms['linux/arm64'].binary_sha256;
    expect(validateV2Pairing(unprefixed, { tag: v2Tag, sourceCommit: v2SourceCommit })).toBe(
      unprefixed
    );

    // Schema v1 and single-arch hybrid fields fail closed in validateV2Pairing.
    expect(() =>
      validateV2Pairing({ ...v2Pairing(), schema_version: 1 }, { tag: v2Tag, sourceCommit: v2SourceCommit })
    ).toThrow(/Invalid v2 pairing record/);
    const withLegacyTopLevel = v2Pairing();
    withLegacyTopLevel.images.slim.image_config_digest = sha256Of('legacy');
    expect(() =>
      validateV2Pairing(withLegacyTopLevel, { tag: v2Tag, sourceCommit: v2SourceCommit })
    ).toThrow(/must not set top-level image_config_digest/);
    const duplicateCpa = v2Pairing();
    duplicateCpa.cpa.artifacts['linux/arm64'].artifact_id =
      duplicateCpa.cpa.artifacts['linux/amd64'].artifact_id;
    expect(() =>
      validateV2Pairing(duplicateCpa, { tag: v2Tag, sourceCommit: v2SourceCommit })
    ).toThrow(/CPA artifact digests must be distinct/);
    const duplicateArchManifest = v2Pairing();
    duplicateArchManifest.images.full.platforms['linux/arm64'].manifest_digest =
      duplicateArchManifest.images.full.platforms['linux/amd64'].manifest_digest;
    expect(() =>
      validateV2Pairing(duplicateArchManifest, { tag: v2Tag, sourceCommit: v2SourceCommit })
    ).toThrow(/per-platform manifest digests must be distinct/);
    const missingArm = v2Pairing();
    delete missingArm.images.slim.platforms['linux/arm64'];
    expect(() =>
      validateV2Pairing(missingArm, { tag: v2Tag, sourceCommit: v2SourceCommit })
    ).toThrow(/platforms mismatch/);
  });

  it('rejects version tags without role normalization and mismatched pinned references', () => {
    const options = { tag: v2Tag, sourceCommit: v2SourceCommit };
    for (const role of v2ImageRoles) {
      const pairing = v2Pairing();
      const image = pairing.images[role];
      image.tag = pairing.version;
      image.image_ref = `${image.repository}:${image.tag}@${image.manifest_digest}`;
      expect(() => validateV2Pairing(pairing, options)).toThrow(/tag mismatch/);
      image.tag = v2DockerRoleTag(v2Tag, role);
      expect(() => validateV2Pairing(pairing, options)).toThrow(/image_ref mismatch/);
    }
  });

  it('requires the v2 notes metadata to declare both upgrade boundaries', () => {
    const withoutField = (mutate) => {
      const metadata = JSON.parse(v2Notes().match(/<!--\s*cpamp-update\s*\n([\s\S]*?)-->/)[1]);
      mutate(metadata);
      return '<!-- cpamp-update\n' + JSON.stringify(metadata) + '\n-->';
    };
    expect(() =>
      generateReleaseInfo(
        v2Tag,
        v2SourceCommit,
        withoutField((metadata) => delete metadata.update.minimum_direct_upgrade_version),
        { dryRun: true, allowV2Beta: true, pairing: v2Pairing() }
      )
    ).toThrow(/must declare minimum_direct_upgrade_version/);
    expect(() =>
      generateReleaseInfo(
        v2Tag,
        v2SourceCommit,
        withoutField((metadata) => delete metadata.compatibility.minimum_cpa_version),
        { dryRun: true, allowV2Beta: true, pairing: v2Pairing() }
      )
    ).toThrow(/must declare minimum_cpa_version/);
  });

  it('requires summary.ja and notes.ja in v2 metadata and schema-2 release-info', () => {
    const withoutSummaryJa = v2Notes({
      summary: {
        zh: '中文摘要',
        en: 'English summary',
      },
    });
    expect(() =>
      generateReleaseInfo(v2Tag, v2SourceCommit, withoutSummaryJa, {
        dryRun: true,
        allowV2Beta: true,
        pairing: v2Pairing(),
      })
    ).toThrow(/Invalid v2 release content/);
    expect(() =>
      generateReleaseInfo(
        v2Tag,
        v2SourceCommit,
        v2Notes({ summary: { zh: '中文摘要', en: 'English summary', ja: '   ' } }),
        { dryRun: true, allowV2Beta: true, pairing: v2Pairing() }
      )
    ).toThrow(/Invalid v2 release content/);
    expect(() =>
      generateReleaseInfo(
        v2Tag,
        v2SourceCommit,
        v2Notes({ summary: { zh: '中文摘要', en: 'English summary', ja: 'あ'.repeat(1366) } }),
        { dryRun: true, allowV2Beta: true, pairing: v2Pairing() }
      )
    ).toThrow(/Invalid v2 release content/);

    const info = makeV2Info();
    const missingSummaryJa = structuredClone(info);
    delete missingSummaryJa.content.summary.ja;
    expect(() => validateInfo(missingSummaryJa, v2Tag, { allowV2Beta: true })).toThrow(
      /Invalid v2 release content/
    );
    const missingNotesJa = structuredClone(info);
    delete missingNotesJa.content.notes.ja;
    expect(() => validateInfo(missingNotesJa, v2Tag, { allowV2Beta: true })).toThrow(
      /Invalid v2 release content/
    );
    const wrongNotesJa = structuredClone(info);
    wrongNotesJa.content.notes.ja = `https://github.com/cpamp-hq/cpamp/blob/${v2Tag}/docs/release-notes/${v2Tag}-en.md`;
    expect(() => validateInfo(wrongNotesJa, v2Tag, { allowV2Beta: true })).toThrow(
      /Invalid v2 release content/
    );
  });

  it('keeps historical v2.0.0-beta.1 single-arch fixture valid under backward compatibility while requiring dual-arch Schema v2 for new generation', () => {
    const fixtureRoot = new URL('./fixtures/', import.meta.url);
    const fixtureBytes = readFileSync(new URL('release-v2.0.0-beta.1-info.json', fixtureRoot));
    const fixtureInfo = JSON.parse(fixtureBytes);
    expect(validateInfo(fixtureInfo, v2Tag, { allowV2Beta: true })).toBe(fixtureInfo);
    expect(() =>
      validateInfo(fixtureInfo, v2Tag, { allowV2Beta: true, requireDualArch: true })
    ).toThrow(/Unsupported v2 platform set/);
    expect(fixtureInfo.compatibility.minimum_cpa_version).toBe('v8.0.55');
    expect(() =>
      validateInfo({ ...fixtureInfo, compatibility: { minimum_cpa_version: 'v8.0.54' } }, v2Tag, {
        allowV2Beta: true,
      })
    ).toThrow(/CPA v8\.1\.12/);

    // Half-baked mix (e.g. dual-arch docker + single-arch native) is always rejected.
    const halfBaked = structuredClone(fixtureInfo);
    halfBaked.supported_platforms.docker = [...v2Platforms];
    expect(() => validateInfo(halfBaked, v2Tag, { allowV2Beta: true })).toThrow(
      /Unsupported v2 platform set/
    );
    const mismatchNative = structuredClone(fixtureInfo);
    mismatchNative.supported_platforms = { docker: [...v2Platforms], native: [...v2Platforms] };
    for (const image of mismatchNative.distribution.docker.images) {
      image.platforms = [...v2Platforms];
    }
    expect(() => validateInfo(mismatchNative, v2Tag, { allowV2Beta: true })).toThrow(
      /Invalid v2 native distribution/
    );

    // Legacy single-arch v2.0.0-beta.2 (1 native + 1 slot) passes validateInfo without requireDualArch
    // and rejects half-baked dual-arch slot mismatch.
    const legacyBeta2 = structuredClone(fixtureInfo);
    legacyBeta2.release.version = 'v2.0.0-beta.2';
    legacyBeta2.release.release_info_path = 'releases/download/v2.0.0-beta.2/release-info.json';
    legacyBeta2.content.notes = Object.fromEntries(
      Object.entries(legacyBeta2.content.notes).map(([lang, url]) => [
        lang,
        url.replaceAll('v2.0.0-beta.1', 'v2.0.0-beta.2'),
      ])
    );
    legacyBeta2.distribution.docker.version_tag = '2.0.0-beta.2';
    legacyBeta2.distribution.docker.images = legacyBeta2.distribution.docker.images.map((image) => ({
      ...image,
      tag: image.role === 'full' ? '2.0.0-beta.2-full' : '2.0.0-beta.2',
    }));
    legacyBeta2.distribution.native.assets = [v2NativeArchiveName('v2.0.0-beta.2', 'amd64')];
    legacyBeta2.distribution.slot = {
      assets: [
        {
          name: v2SlotArchiveName('v2.0.0-beta.2', 'amd64'),
          platform: 'linux/amd64',
          sha256: sha256Of('legacy-beta2-slot'),
          size: 4096,
          min_base_epoch: 1,
          schema_generation: 1,
        },
      ],
    };
    expect(validateInfo(legacyBeta2, 'v2.0.0-beta.2', { allowV2Beta: true })).toBe(legacyBeta2);
    expect(() =>
      validateInfo(legacyBeta2, 'v2.0.0-beta.2', { allowV2Beta: true, requireDualArch: true })
    ).toThrow(/Unsupported v2 platform set/);
    const mismatchedSlotBeta2 = structuredClone(legacyBeta2);
    mismatchedSlotBeta2.distribution.slot.assets.push({
      name: v2SlotArchiveName('v2.0.0-beta.2', 'arm64'),
      platform: 'linux/arm64',
      sha256: sha256Of('legacy-beta2-slot-arm64'),
      size: 4096,
      min_base_epoch: 1,
      schema_generation: 1,
    });
    expect(() =>
      validateInfo(mismatchedSlotBeta2, 'v2.0.0-beta.2', { allowV2Beta: true })
    ).toThrow(/platforms mismatch/);

    const legacyPairingPath = fileURLToPath(new URL('v2-beta-pairing.json', fixtureRoot));
    const notes = readFileSync(new URL(`../docs/release-notes/${v2Tag}-zh.md`, import.meta.url), 'utf8');
    const producer = fileURLToPath(
      new URL('../bin/release/generate-release-info.mjs', import.meta.url)
    );
    const workdir = mkdtempSync(path.join(tmpdir(), 'cpamp-v2-fixture-'));
    try {
      mkdirSync(path.join(workdir, 'docs', 'release-notes'), { recursive: true });
      writeFileSync(
        path.join(workdir, 'docs', 'release-notes', `${fixtureInfo.release.version}-zh.md`),
        notes
      );
      const generate = (output, pairingFile) => {
        execFileSync(
          process.execPath,
          [
            producer,
            fixtureInfo.release.version,
            output,
            fixtureInfo.release.source_commit,
            '--allow-v2-beta',
            '--pairing',
            pairingFile,
          ],
          { cwd: workdir, stdio: 'pipe', env: { ...process.env, DRY_RUN: 'false' } }
        );
        return readFileSync(output);
      };

      // Legacy schema_version 1 pairing is rejected by Schema v2 producer.
      expect(() =>
        generate(path.join(workdir, 'legacy-rejected.json'), legacyPairingPath)
      ).toThrow(/Invalid v2 pairing record/);

      // Schema v2 pairing drives deterministic dual-arch release-info.json generation.
      const schemaV2Pairing = v2Pairing(v2Tag);
      schemaV2Pairing.source_commit = fixtureInfo.release.source_commit;
      const v2PairingPath = path.join(workdir, 'pairing-v2.json');
      writeFileSync(v2PairingPath, JSON.stringify(schemaV2Pairing, null, 2));
      const generatedBytes = generate(path.join(workdir, 'release-info.json'), v2PairingPath);
      const generatedInfo = JSON.parse(generatedBytes);
      expect(generatedInfo.supported_platforms).toEqual({
        docker: ['linux/amd64', 'linux/arm64'],
        native: ['linux/amd64', 'linux/arm64'],
      });
      expect(generatedInfo.distribution.native.assets).toEqual(
        v2NativeArchiveNames(v2Tag, v2Platforms)
      );
      expect(validateInfo(generatedInfo, v2Tag, { allowV2Beta: true, requireDualArch: true })).toEqual(
        generatedInfo
      );

      // Single-field tampering must surface as drift or rejection.
      const tamperedCompose = structuredClone(schemaV2Pairing);
      tamperedCompose.compose.sha256 = sha256Of('tampered-compose');
      const composePath = path.join(workdir, 'tampered-compose-pairing.json');
      writeFileSync(composePath, JSON.stringify(tamperedCompose));
      const driftedCompose = JSON.parse(
        generate(path.join(workdir, 'drifted-compose.json'), composePath)
      );
      expect(driftedCompose.distribution.compose.sha256).toBe(sha256Of('tampered-compose'));
      expect(driftedCompose).not.toEqual(generatedInfo);

      const tamperedImage = structuredClone(schemaV2Pairing);
      tamperedImage.images.full.manifest_digest = sha256Of('tampered-full');
      const imagePath = path.join(workdir, 'tampered-image-pairing.json');
      writeFileSync(imagePath, JSON.stringify(tamperedImage));
      expect(() => generate(path.join(workdir, 'drifted-image.json'), imagePath)).toThrow(
        /full image_ref mismatch/
      );

      const wrongCommit = structuredClone(schemaV2Pairing);
      wrongCommit.source_commit = 'b'.repeat(40);
      const commitPath = path.join(workdir, 'wrong-commit-pairing.json');
      writeFileSync(commitPath, JSON.stringify(wrongCommit));
      expect(() => generate(path.join(workdir, 'wrong-commit.json'), commitPath)).toThrow(
        /source commit mismatch/
      );
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('validates optional --native-archive inputs for both linux/amd64 and linux/arm64 in generate-release-info', () => {
    const workdir = mkdtempSync(path.join(tmpdir(), 'cpamp-v2-native-archives-'));
    const producer = fileURLToPath(
      new URL('../bin/release/generate-release-info.mjs', import.meta.url)
    );
    try {
      mkdirSync(path.join(workdir, 'docs', 'release-notes'), { recursive: true });
      writeFileSync(
        path.join(workdir, 'docs', 'release-notes', `${v2Tag}-zh.md`),
        v2Notes()
      );
      const pairingPath = path.join(workdir, 'pairing.json');
      writeFileSync(pairingPath, JSON.stringify(v2Pairing(v2Tag)));
      const amd64Path = path.join(workdir, v2NativeArchiveName(v2Tag, 'amd64'));
      const arm64Path = path.join(workdir, v2NativeArchiveName(v2Tag, 'arm64'));
      const gzipMagic = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]);
      writeFileSync(amd64Path, gzipMagic);
      writeFileSync(arm64Path, gzipMagic);

      const outPath = path.join(workdir, 'release-info.json');
      execFileSync(
        process.execPath,
        [
          producer,
          v2Tag,
          outPath,
          v2SourceCommit,
          '--allow-v2-beta',
          '--pairing',
          pairingPath,
          '--native-archive',
          arm64Path,
          '--native-archive',
          amd64Path,
        ],
        { cwd: workdir, stdio: 'pipe' }
      );
      const generated = JSON.parse(readFileSync(outPath, 'utf8'));
      expect(generated.distribution.native.assets).toEqual([
        v2NativeArchiveName(v2Tag, 'amd64'),
        v2NativeArchiveName(v2Tag, 'arm64'),
      ]);

      // Missing arm64 fails closed
      expect(() =>
        execFileSync(
          process.execPath,
          [
            producer,
            v2Tag,
            outPath,
            v2SourceCommit,
            '--allow-v2-beta',
            '--pairing',
            pairingPath,
            '--native-archive',
            amd64Path,
          ],
          { cwd: workdir, stdio: 'pipe' }
        )
      ).toThrow(/Missing required native archive/);

      // Non-gzip file fails closed
      const badGzPath = path.join(workdir, 'bad.tar.gz');
      writeFileSync(badGzPath, 'not-gzip');
      expect(() =>
        generateReleaseInfo(v2Tag, v2SourceCommit, v2Notes(), {
          allowV2Beta: true,
          pairing: v2Pairing(v2Tag),
          nativeArchives: [badGzPath, arm64Path],
        })
      ).toThrow(/non-empty gzip tarball/);
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });

  it('keeps 1.x update-index.json and aliases completely unpolluted while emitting update-index-v2.json', () => {
    const fixtureRaw = readFileSync(
      new URL('./fixtures/release-v2.0.0-beta.1-info.json', import.meta.url),
      'utf8'
    );
    const fixtureInfo = JSON.parse(fixtureRaw);
    const fixtureSha = sha256Of(fixtureRaw);
    expect(fixtureInfo.schema_version).toBe(2);
    expect(() => validateInfo(fixtureInfo, v2Tag)).toThrow(/fail-closed/);
    expect(validateInfo(fixtureInfo, v2Tag, { allowV2Beta: true })).toBe(fixtureInfo);

    const infos = [
      makeInfo('v1.14.10'),
      makeInfo('v1.14.11'),
      makeInfo('v1.14.12-beta.1'),
      fixtureInfo,
    ];
    const channels = resolveChannels(infos, [], { allowV2Beta: true });
    expect(channels).toEqual({
      stable: { version: 'v1.14.11' },
      rc: { version: 'v1.14.11' },
      beta: { version: 'v1.14.12-beta.1' },
    });
    expect(() => resolveChannels(infos, [])).toThrow(/fail-closed/);
    expect(() => resolveV2Channels(infos, [])).toThrow(/fail-closed/);

    const aliases = resolveAliases(infos, [], { allowV2Beta: true }).aliases;
    expect(aliases.latest).toBe('v1.14.11');
    expect(aliases.preview).toBe('v1.14.12-beta.1');
    expect(Object.values(aliases)).not.toContain(v2Tag);

    const index = {
      schema_version: 1,
      revision: 3,
      generated_at: '2026-11-06T00:00:00Z',
      channels,
    };
    expect(validateIndex(index, { allowV2Beta: true })).toBe(index);
    // 1.x update-index.json must reject any v2 target even with allowV2Beta: true.
    expect(() =>
      validateIndex(
        { ...index, channels: { ...channels, beta: { version: v2Tag, schema_version: 2 } } },
        { allowV2Beta: true }
      )
    ).toThrow(/only accepts 1\.x versions/);
    expect(() =>
      validateIndex(
        { ...index, channels: { ...channels, beta: { version: v2Tag } } },
        { allowV2Beta: true }
      )
    ).toThrow(/only accepts 1\.x versions/);
    expect(() => validateIndex({ ...index, schema_version: 2 }, { allowV2Beta: true })).toThrow(
      /Invalid update index/
    );

    const channelsV2 = resolveV2Channels(infos, [], {
      allowV2Beta: true,
      releaseInfoDigests: { [v2Tag]: fixtureSha },
    });
    expect(channelsV2).toEqual({
      stable: null,
      rc: null,
      beta: {
        version: v2Tag,
        schema_version: 2,
        release_info_path: `releases/download/${v2Tag}/release-info.json`,
        release_info_sha256: fixtureSha,
      },
    });
    const indexV2 = {
      schema_version: 2,
      revision: 1,
      generated_at: '2026-11-25T00:00:00.000Z',
      channels: channelsV2,
    };
    expect(
      validateV2Index(indexV2, { allowV2Beta: true, requireReleaseInfoSha256: true })
    ).toBe(indexV2);
    expect(() => validateV2Index(indexV2)).toThrow(/dry-run opt-in/);
  });

  it('only accepts v2.x.y-beta.N as the beta channel target in update-index-v2.json', () => {
    const validBeta = {
      version: v2Tag,
      schema_version: 2,
      release_info_path: `releases/download/${v2Tag}/release-info.json`,
      release_info_sha256: sha256Of('release-info'),
    };
    const indexV2 = {
      schema_version: 2,
      revision: 3,
      generated_at: '2026-11-25T00:00:00.000Z',
      channels: { stable: null, rc: null, beta: validBeta },
    };
    expect(validateV2Index(indexV2, { allowV2Beta: true })).toBe(indexV2);
    for (const version of ['v2.0.0', 'v2.0.0-rc.1', 'v2.0.0-BETA.1', 'v2.0.0-beta.1+build', 'v1.14.11-beta.1']) {
      expect(() =>
        validateV2Index(
          {
            ...indexV2,
            channels: {
              stable: null,
              rc: null,
              beta: {
                version,
                schema_version: 2,
                release_info_path: `releases/download/${version}/release-info.json`,
              },
            },
          },
          { allowV2Beta: true }
        )
      ).toThrow();
    }
    expect(() =>
      validateV2Index(
        {
          ...indexV2,
          channels: { ...indexV2.channels, stable: validBeta },
        },
        { allowV2Beta: true }
      )
    ).toThrow(/Invalid v2 update index target|only target the beta channel/);
    expect(() =>
      validateV2Index(
        {
          ...indexV2,
          channels: {
            stable: null,
            rc: null,
            beta: { ...validBeta, release_info_path: `/releases/download/${v2Tag}/release-info.json` },
          },
        },
        { allowV2Beta: true }
      )
    ).toThrow(/release_info_path/);
    expect(() => validateV2Index(indexV2, { allowV2Beta: 'true' })).toThrow(/must be a boolean/);
    expect(() => validateIndex({ schema_version: 1, revision: 1, channels: { stable: null, rc: null, beta: null } }, { allowV2Beta: 'true' })).toThrow(/must be a boolean/);
  });

  it('pins every pairing image to the approved single-image repositories', () => {
    const valid = v2Pairing();
    const expectValid = (pairing) =>
      expect(validateV2Pairing(pairing, { tag: v2Tag, sourceCommit: v2SourceCommit })).toBe(
        pairing
      );
    expectValid(valid);
    const ghcr = structuredClone(valid);
    for (const image of Object.values(ghcr.images)) {
      image.repository = 'ghcr.io/cpamp-hq/cpamp';
      image.image_ref = `${image.repository}:${image.tag}@${image.manifest_digest}`;
    }
    expectValid(ghcr);
    for (const badRepository of [
      'untrusted.example/cpamp',
      'seakee/extra/cpamp',
      'docker.io/seakee/cpamp',
      'cpamp',
      'seakee/cpa-manager-plus',
      'ghcr.io/seakee/cpa-manager-plus',
      'ghcr.io/other/cpamp',
      'seakee/cpamp-ingress',
      'seakee/cpamp-runtime',
    ]) {
      const tampered = structuredClone(valid);
      tampered.images.slim.repository = badRepository;
      expect(() =>
        validateV2Pairing(tampered, { tag: v2Tag, sourceCommit: v2SourceCommit })
      ).toThrow(/unexpected slim repository/);
    }
  });

  it('enforces v2 slot asset naming, beta.1 optionality, and beta.2+ requirement', () => {
    expect(v2SlotArchiveName('v2.0.0-beta.2')).toBe('cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz');
    expect(v2SlotArchiveName('v2.0.0-beta.2', 'arm64')).toBe(
      'cpamp-slot_v2.0.0-beta.2_linux_arm64.tar.gz'
    );
    expect(() => v2SlotArchiveName('v2.0.0-beta.2', '386')).toThrow(/Unsupported v2 slot/);

    expect(v2SlotRequiresAsset('v1.17.1')).toBe(false);
    expect(v2SlotRequiresAsset('v2.0.0-beta.1')).toBe(false);
    expect(v2SlotRequiresAsset('v2.0.0-beta.2')).toBe(true);
    expect(v2SlotRequiresAsset('v2.0.0-beta.3')).toBe(true);

    const beta1Assets = expectedV2AssetNames('v2.0.0-beta.1');
    expect(beta1Assets).toHaveLength(7);
    expect(assertV2AssetSet(beta1Assets, 'v2.0.0-beta.1')).toEqual(beta1Assets);
    const beta1WithSlot = [
      ...beta1Assets,
      ...v2SlotArchiveNames('v2.0.0-beta.1', v2Platforms),
    ].sort();
    expect(assertV2AssetSet(beta1WithSlot, 'v2.0.0-beta.1')).toEqual(beta1WithSlot);

    const beta2Assets = expectedV2AssetNames('v2.0.0-beta.2');
    expect(beta2Assets).toHaveLength(9);
    expect(beta2Assets).toContain('cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz');
    expect(beta2Assets).toContain('cpamp-slot_v2.0.0-beta.2_linux_arm64.tar.gz');
    expect(assertV2AssetSet(beta2Assets, 'v2.0.0-beta.2')).toEqual(beta2Assets);
    expect(() =>
      assertV2AssetSet(
        beta2Assets.filter((name) => !name.startsWith('cpamp-slot_')),
        'v2.0.0-beta.2'
      )
    ).toThrow(/asset set mismatch/);
    expect(() =>
      assertV2AssetSet(
        beta2Assets.filter((name) => name !== 'cpamp-slot_v2.0.0-beta.2_linux_arm64.tar.gz'),
        'v2.0.0-beta.2'
      )
    ).toThrow(/asset set mismatch/);
    expect(() =>
      assertV2AssetSet(
        [
          ...beta2Assets.filter((name) => !name.startsWith('cpamp-slot_')),
          'cpamp-slot_v2.0.0-beta.1_linux_amd64.tar.gz',
          'cpamp-slot_v2.0.0-beta.1_linux_arm64.tar.gz',
        ],
        'v2.0.0-beta.2'
      )
    ).toThrow(/slot asset version mismatch/);
    expect(() =>
      assertV2AssetSet(
        [
          ...beta2Assets.filter((name) => !name.startsWith('cpamp-slot_')),
          'cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz',
          'cpamp-slot_v2.0.0-beta.2_linux_arm64.tar.gz',
          'cpamp-slot_v2.0.0-beta.2_linux_386.tar.gz',
        ],
        'v2.0.0-beta.2'
      )
    ).toThrow(/Unsupported v2 slot platform/);

    // Legacy single-arch beta.2 remains verifiable when explicitly scoped.
    const beta2LegacyAssets = expectedV2AssetNames('v2.0.0-beta.2', {
      platforms: v2LegacyPlatforms,
    });
    expect(beta2LegacyAssets).toHaveLength(7);
    expect(
      assertV2AssetSet(beta2LegacyAssets, 'v2.0.0-beta.2', { platforms: v2LegacyPlatforms })
    ).toEqual(beta2LegacyAssets);
    expect(() =>
      assertV2AssetSet(
        [
          ...beta2LegacyAssets.filter((name) => !name.startsWith('cpamp-slot_')),
          'cpamp-slot_v2.0.0-beta.2_linux_arm64.tar.gz',
        ],
        'v2.0.0-beta.2',
        { platforms: v2LegacyPlatforms }
      )
    ).toThrow(/Unsupported v2 slot platform/);
  });

  it('validates distribution.slot schema and asset bindings across beta.1 and beta.2+', () => {
    const beta2Tag = 'v2.0.0-beta.2';
    const beta2Pairing = () => v2Pairing(beta2Tag);
    const validSlot = {
      assets: [
        {
          name: v2SlotArchiveName(beta2Tag, 'amd64'),
          platform: 'linux/amd64',
          sha256: sha256Of('slot-amd64'),
          size: 4096,
          min_base_epoch: 1,
          schema_generation: 1,
        },
        {
          name: v2SlotArchiveName(beta2Tag, 'arm64'),
          platform: 'linux/arm64',
          sha256: sha256Of('slot-arm64'),
          size: 4097,
          min_base_epoch: 1,
          schema_generation: 1,
        },
      ],
    };

    // beta.2+ fails closed without distribution.slot or with only single-arch slot
    expect(() =>
      generateReleaseInfo(beta2Tag, v2SourceCommit, v2Notes(), {
        dryRun: true,
        allowV2Beta: true,
        pairing: beta2Pairing(),
      })
    ).toThrow(/slot distribution is required/);
    expect(() =>
      generateReleaseInfo(beta2Tag, v2SourceCommit, v2Notes(), {
        dryRun: true,
        allowV2Beta: true,
        pairing: beta2Pairing(),
        slot: { assets: [validSlot.assets[0]] },
      })
    ).toThrow(/platforms mismatch/);

    const infoBeta2 = generateReleaseInfo(beta2Tag, v2SourceCommit, v2Notes(), {
      dryRun: true,
      allowV2Beta: true,
      pairing: beta2Pairing(),
      slot: validSlot,
    });
    expect(infoBeta2.distribution.slot).toEqual(validSlot);
    expect(
      assertV2AssetBindings(infoBeta2, {
        composeSha256: sha256Of(v2ComposeContent),
        composeSize: Buffer.byteLength(v2ComposeContent, 'utf8'),
        pairing: beta2Pairing(),
        slotAssets: [
          {
            name: v2SlotArchiveName(beta2Tag, 'amd64'),
            sha256: sha256Of('slot-amd64'),
            size: 4096,
          },
          {
            name: v2SlotArchiveName(beta2Tag, 'arm64'),
            sha256: sha256Of('slot-arm64'),
            size: 4097,
          },
        ],
      })
    ).toBe(infoBeta2);

    // beta.1 allows omitting distribution.slot, and validates dual-arch or legacy single-arch amd64 slot
    expect(validateV2SlotDistribution(undefined, v2Tag)).toBeUndefined();
    const beta1DualSlot = {
      assets: [
        {
          name: v2SlotArchiveName(v2Tag, 'amd64'),
          platform: 'linux/amd64',
          sha256: sha256Of('slot-amd64'),
          size: 2048,
          min_base_epoch: 1,
          schema_generation: 1,
        },
        {
          name: v2SlotArchiveName(v2Tag, 'arm64'),
          platform: 'linux/arm64',
          sha256: sha256Of('slot-arm64'),
          size: 2049,
          min_base_epoch: 1,
          schema_generation: 1,
        },
      ],
    };
    expect(validateV2SlotDistribution(beta1DualSlot, v2Tag)).toEqual(beta1DualSlot);
    expect(validateV2SlotDistribution({ assets: [beta1DualSlot.assets[0]] }, v2Tag)).toEqual({
      assets: [beta1DualSlot.assets[0]],
    });
    expect(() =>
      validateV2SlotDistribution({ assets: [beta1DualSlot.assets[1]] }, v2Tag)
    ).toThrow(/Unsupported v2 slot distribution platforms/);

    // Invalid slot entries fail closed
    const invalidCases = [
      [{ ...validSlot.assets[0], name: 'cpamp-slot_v2.0.0-beta.1_linux_amd64.tar.gz' }, /version mismatch/],
      [{ ...validSlot.assets[0], platform: 'linux/arm64' }, /platform mismatch/],
      [{ ...validSlot.assets[0], sha256: 'deadbeef' }, /slot asset digest/],
      [{ ...validSlot.assets[0], size: 0 }, /size/],
      [{ ...validSlot.assets[0], min_base_epoch: 0 }, /min_base_epoch/],
      [{ ...validSlot.assets[0], schema_generation: 0 }, /schema_generation/],
    ];
    for (const [badAsset, errorPattern] of invalidCases) {
      expect(() => validateV2SlotDistribution({ assets: [badAsset] }, beta2Tag)).toThrow(
        errorPattern
      );
    }
    expect(() =>
      assertV2AssetBindings(infoBeta2, {
        composeSha256: sha256Of(v2ComposeContent),
        composeSize: Buffer.byteLength(v2ComposeContent, 'utf8'),
        pairing: beta2Pairing(),
        slotAssets: [
          {
            name: v2SlotArchiveName(beta2Tag, 'amd64'),
            sha256: sha256Of('tampered-slot'),
            size: 4096,
          },
        ],
      })
    ).toThrow(/digest does not match/);
  });

  it('rejects --allow-ephemeral-slot-key in generate-release-info CLI when only DRY_RUN=true env is set', () => {
    const producer = fileURLToPath(new URL('../bin/release/generate-release-info.mjs', import.meta.url));
    const workdir = mkdtempSync(path.join(tmpdir(), 'cpamp-ephemeral-env-guard-'));
    try {
      expect(() =>
        execFileSync(
          process.execPath,
          [
            producer,
            v2Tag,
            path.join(workdir, 'release-info.json'),
            '--allow-v2-beta',
            '--allow-ephemeral-slot-key',
          ],
          { cwd: workdir, stdio: 'pipe', env: { ...process.env, DRY_RUN: 'true' } }
        )
      ).toThrow(/--allow-ephemeral-slot-key requires --dry-run/);
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  });
});
