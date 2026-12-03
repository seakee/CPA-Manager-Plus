import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflow = readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
const recovery = readFileSync(path.join(repoRoot, '.github', 'workflows', 'release-publish-recovery.yml'), 'utf8');
const updateIndex = readFileSync(path.join(repoRoot, '.github', 'workflows', 'update-index-publish.yml'), 'utf8');
const authorization = readFileSync(
  path.join(repoRoot, 'bin', 'release', 'authorize-release-dispatch.mjs'),
  'utf8'
);

const indexOfRequired = (text, value) => {
  const index = text.indexOf(value);
  expect(index, `missing expected release workflow contract: ${value}`).toBeGreaterThanOrEqual(0);
  return index;
};

describe('web release publish workflow', () => {
  it('exposes explicit dry-run and publish dispatch inputs', () => {
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('mode:');
    expect(workflow).toContain('- dry-run');
    expect(workflow).toContain('- publish');
    expect(workflow).toContain('expected_sha:');
    expect(workflow).toContain('dry_run_id:');
    expect(workflow).toContain('confirm_publish:');
    expect(workflow).toContain("Release dispatch must run from main");
  });

  it('binds publish authorization to the exact main SHA and successful prior dry-run', () => {
    expect(authorization).toContain('Publish dispatch requires expected_sha to match the exact main SHA');
    expect(authorization).toContain('Publish dispatch requires a successful dry_run_id');
    expect(authorization).toContain('The supplied run is not the expected successful dry-run');
    expect(authorization).toContain("run?.head_branch !== 'main'");
    expect(authorization).toContain("run?.path !== releaseWorkflowPath");
    expect(authorization).toContain('confirmPublish !== true');
  });

  it('creates the tag inside the publish run instead of depending on recursive tag events', () => {
    expect(authorization).toContain("mode === 'publish' ? 'create-tag' : 'validate'");
    expect(authorization).toContain("ref: `refs/tags/${releaseTag}`");
    expect(authorization).toContain("method: 'POST'");
    expect(authorization).toContain('validateTagRef({ ref: verifiedTag, releaseTag, releaseSha })');
  });

  it('allows reruns to reuse only the exact tag created by the original publish attempt', () => {
    expect(authorization).toContain('Release workflow attempt must be a positive integer');
    expect(authorization).toContain('Release tag already exists before first publish attempt');
    expect(authorization).toContain('currentAttempt === 1');
    expect(authorization).toContain('tagReused: true');
    expect(authorization).toContain('does not point directly to');
  });

  it('pins OCI provenance to the release SHA and version', () => {
    expect(workflow).toContain('org.opencontainers.image.revision=${{ env.RELEASE_SHA }}');
    expect(workflow).toContain('org.opencontainers.image.version=${{ env.RELEASE_VERSION }}');
    expect(workflow).toContain('org.opencontainers.image.source=${{ github.server_url }}/${{ github.repository }}');
  });

  it('verifies pushed image provenance before publishing the draft GitHub Release', () => {
    const verifyIndex = indexOfRequired(workflow, "import { verifyImage } from './bin/release/publish-update-index.mjs';");
    const publishIndex = indexOfRequired(workflow, 'Publish verified draft GitHub Release');
    expect(verifyIndex).toBeLessThan(publishIndex);
    expect(workflow).toContain('Registry digest mismatch');
  });

  it('uses the package owner credential only for the legacy registry in all publication paths', () => {
    for (const source of [workflow, recovery, updateIndex]) {
      expect(source).toContain('username: seakee');
      expect(source).toContain('password: ${{ secrets.LEGACY_GHCR_TOKEN }}');
      expect(source).toContain('GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}');
      expect(source).not.toContain('password: ${{ secrets.GITHUB_TOKEN }}');
    }
    expect(recovery).toContain('--user "seakee:${LEGACY_GHCR_TOKEN}"');
    expect(recovery).not.toContain('--user "${GITHUB_ACTOR}:${GITHUB_TOKEN}"');
  });

  it('restricts recovery to a failed tagged push or the exact authorized publish dispatch', () => {
    expect(recovery).toContain('[ "${run_event}" = "workflow_dispatch" ]');
    expect(recovery).toContain('[ "${run_head_branch}" = "main" ]');
    expect(recovery).toContain('[ "${run_title}" = "Build and Release · publish · ${RELEASE_TAG}" ]');
    expect(recovery).toContain('[ "${run_head_sha}" != "${release_sha}" ]');
    expect(recovery).toContain('[ "${authorize_job_result}" != "success" ]');
    expect(recovery).toContain('[ "${inspect_job_result}" = "success" ] && [ "${docker_job_result}" = "failure" ]');
    expect(recovery).toContain('Docker registries contain a partial release tag set; automatic recovery is unsafe.');
    expect(recovery).toContain("needs.publish_update_index.result == 'success'");
  });

  it.skipIf(spawnSync('jq', ['--version']).error?.code === 'ENOENT' && !process.env.CI)(
    'executes the actual final recovery jq asset check and rejects inconsistent release metadata',
    () => {
      const filter = recovery.match(/jq -e --argjson expected "\$\{EXPECTED_ASSET_MANIFEST\}" '([\s\S]*?)' "\$\{release_json\}" >\/dev\/null/)?.[1];
      expect(filter).toBeDefined();
      const expected = [
        { name: 'a', size: 12, digest: 'sha256:' + 'a'.repeat(64) },
        { name: 'b', size: 34, digest: 'sha256:' + 'b'.repeat(64) },
      ];
      const assets = expected.map((asset) => ({ ...asset, state: 'uploaded' }));
      const run = (release) =>
        spawnSync('jq', ['-e', '--argjson', 'expected', JSON.stringify(expected), filter], {
          input: JSON.stringify(release),
          encoding: 'utf8',
        });

      const valid = run({ draft: false, assets });
      expect(valid.error).toBeUndefined();
      expect(valid.stderr).toBe('');
      expect(valid.status).toBe(0);
      expect(valid.stdout.trim()).toBe('true');

      for (const invalid of [
        { draft: true, assets },
        { draft: false, assets: assets.slice(0, 1) },
        { draft: false, assets: [{ ...assets[0], size: 13 }, assets[1]] },
        { draft: false, assets: [{ ...assets[0], digest: 'sha256:wrong' }, assets[1]] },
        { draft: false, assets: [{ ...assets[0], state: 'new' }, assets[1]] },
        { draft: false, assets: [{ ...assets[0], name: 'foreign' }, assets[1]] },
      ]) {
        const result = run(invalid);
        expect(result.stderr).toBe('');
        expect(result.status).toBe(1);
        expect(result.stdout.trim()).toBe('false');
      }
    }
  );

  it('keeps Telegram non-idempotent delivery out of release reruns', () => {
    expect(workflow).toContain('github.run_attempt == 1');
    expect(workflow).toContain('bash bin/release/send-telegram-release.sh');
  });
});