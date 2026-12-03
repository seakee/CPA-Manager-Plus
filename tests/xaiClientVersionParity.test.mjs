import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webConstantsPath = path.join(repoRoot, 'apps/web/src/utils/quota/constants.ts');
const goModelPath = path.join(repoRoot, 'apps/manager-server/internal/model/codex_inspection.go');
const goProbePath = path.join(
  repoRoot,
  'apps/manager-server/internal/service/codexinspection/xai_probe.go'
);

const MIN_SUPPORTED_GROK_CLIENT_VERSION = '1.0.13';
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

const compareSemver = (left, right) => {
  const leftParts = left.split('.').map((part) => Number.parseInt(part, 10));
  const rightParts = right.split('.').map((part) => Number.parseInt(part, 10));
  const length = Math.max(leftParts.length, rightParts.length);

  for (let index = 0; index < length; index += 1) {
    const a = leftParts[index] ?? 0;
    const b = rightParts[index] ?? 0;
    if (a !== b) return a > b ? 1 : -1;
  }
  return 0;
};

const stripGoComments = (source) =>
  source.replace(/"(?:\\.|[^"\\])*"|`[^`]*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) =>
    match.startsWith('//') || match.startsWith('/*') ? '' : match
  );

describe('xAI Grok client version parity (Web <-> Go)', () => {
  it('keeps Web and Go on the exact same Grok client version >= 1.0.13', () => {
    const webSource = readFileSync(webConstantsPath, 'utf8');
    const goModelSource = stripGoComments(readFileSync(goModelPath, 'utf8'));

    const webVersionMatch = webSource.match(
      /export\s+const\s+XAI_GROK_CLIENT_VERSION\s*=\s*['"]([^'"]+)['"]/
    );
    const goVersionMatch = goModelSource.match(
      /DefaultXAIGrokClientVersion\s*=\s*"([^"]+)"/
    );

    expect(webVersionMatch?.[1], 'Missing Web XAI_GROK_CLIENT_VERSION').toBeTruthy();
    expect(goVersionMatch?.[1], 'Missing Go DefaultXAIGrokClientVersion').toBeTruthy();

    const webVersion = webVersionMatch[1];
    const goVersion = goVersionMatch[1];

    expect(webVersion).toMatch(SEMVER_PATTERN);
    expect(goVersion).toMatch(SEMVER_PATTERN);
    expect(compareSemver(webVersion, MIN_SUPPORTED_GROK_CLIENT_VERSION)).toBeGreaterThanOrEqual(0);
    expect(compareSemver(goVersion, MIN_SUPPORTED_GROK_CLIENT_VERSION)).toBeGreaterThanOrEqual(0);
    expect(webVersion).toBe(goVersion);
  });

  it('derives Grok and inference User-Agents from the single version constant in both Web and Go', () => {
    const webSource = readFileSync(webConstantsPath, 'utf8');
    const goModelSource = stripGoComments(readFileSync(goModelPath, 'utf8'));

    expect(webSource).toMatch(
      /export\s+const\s+XAI_GROK_USER_AGENT\s*=\s*`grok-pager\/\$\{XAI_GROK_CLIENT_VERSION\} grok-shell\/\$\{XAI_GROK_CLIENT_VERSION\} \(macos; aarch64\)`/
    );
    expect(webSource).toMatch(
      /export\s+const\s+XAI_INFERENCE_USER_AGENT\s*=\s*`xai-grok-workspace\/\$\{XAI_GROK_CLIENT_VERSION\}`/
    );

    expect(goModelSource).toMatch(
      /DefaultXAIGrokUserAgent\s*=\s*"grok-pager\/"\s*\+\s*DefaultXAIGrokClientVersion\s*\+\s*" grok-shell\/"\s*\+\s*DefaultXAIGrokClientVersion\s*\+\s*" \(macos; aarch64\)"/
    );
    expect(goModelSource).toMatch(
      /DefaultXAIInferenceUserAgent\s*=\s*"xai-grok-workspace\/"\s*\+\s*DefaultXAIGrokClientVersion/
    );
  });

  it('references model constants in Go xai_probe.go without hardcoded legacy version literals', () => {
    const goProbeSource = stripGoComments(readFileSync(goProbePath, 'utf8'));

    expect(goProbeSource).toContain('model.DefaultXAIGrokClientVersion');
    expect(goProbeSource).toContain('model.DefaultXAIGrokUserAgent');
    expect(goProbeSource).toContain('model.DefaultXAIInferenceUserAgent');

    const stringLiterals = [
      ...goProbeSource.matchAll(/"((?:\\.|[^"\\])*)"|`([^`]*)`/g),
    ].map((match) => match[1] ?? match[2] ?? '');

    for (const literal of stringLiterals) {
      expect(literal).not.toMatch(/\b(?:0\.2\.101|0\.2\.93|1\.0\.44)\b/);
    }
    expect(goProbeSource).not.toMatch(/\b(?:0\.2\.101|0\.2\.93|1\.0\.44)\b/);
  });

  it('keeps legacy built-in inference User-Agent upgrade allowlists aligned between Web and Go', () => {
    const webSource = readFileSync(webConstantsPath, 'utf8');
    const goModelSource = stripGoComments(readFileSync(goModelPath, 'utf8'));

    const webAllowlistMatch = webSource.match(
      /export\s+const\s+LEGACY_DEFAULT_XAI_INFERENCE_USER_AGENTS\s*=\s*\[([\s\S]*?)\]\s*as\s*const/
    );
    expect(webAllowlistMatch?.[1]).toBeTruthy();

    const webAllowlist = [
      ...webAllowlistMatch[1].matchAll(/['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);

    expect(webAllowlist).toEqual([
      'xai-grok-workspace/0.2.101',
      'xai-grok-workspace/1.0.44',
    ]);

    expect(goModelSource).toMatch(/\bfunc\s+NormalizeXAIInferenceUserAgent\s*\(/);

    const goAllowlist = Array.from(
      new Set(
        [...goModelSource.matchAll(/"(xai-grok-workspace\/[^"]+)"/g)].map((match) => match[1])
      )
    ).sort();

    expect(goAllowlist).toEqual([...webAllowlist].sort());
  });
});
