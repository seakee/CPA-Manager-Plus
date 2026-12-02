import { describe, expect, it } from 'vitest';
import enLocale from '@/i18n/locales/en.json';
import ruLocale from '@/i18n/locales/ru.json';
import zhCNLocale from '@/i18n/locales/zh-CN.json';
import zhTWLocale from '@/i18n/locales/zh-TW.json';
import { resolveSelfUpdateErrorGuidance } from './updateErrorClassifier';

const mockT = (key: string, options?: Record<string, unknown>) => {
  if (!options || Object.keys(options).length === 0) return key;
  const serialized = Object.entries(options)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(',');
  return `${key}[${serialized}]`;
};

describe('resolveSelfUpdateErrorGuidance', () => {
  it('maps download_failed and integrity/busy slot errors to dedicated localized keys', () => {
    expect(resolveSelfUpdateErrorGuidance('download_failed', 'download_failed', mockT)).toEqual({
      text: 'manager_updates.slot_error_download_failed[code=download_failed,message=download_failed]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('archive_invalid', 'archive_invalid', mockT)).toEqual({
      text: 'manager_updates.slot_error_archive_invalid[code=archive_invalid,message=archive_invalid]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('sha256_mismatch', '', mockT)).toEqual({
      text: 'manager_updates.slot_error_sha256_mismatch[code=sha256_mismatch,message=sha256_mismatch]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('archive_too_large', '', mockT)).toEqual({
      text: 'manager_updates.slot_error_archive_too_large[code=archive_too_large,message=archive_too_large]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('slot_busy', '', mockT)).toEqual({
      text: 'manager_updates.slot_error_slot_busy[code=slot_busy,message=slot_busy]',
      suggestManualUpgrade: false,
    });
  });

  it('uses code-only fallback when an unmapped error has no distinct message', () => {
    expect(resolveSelfUpdateErrorGuidance('unexpected_failure', '', mockT)).toEqual({
      text: 'manager_updates.slot_error_failed_code_only[code=unexpected_failure]',
      suggestManualUpgrade: false,
    });
    expect(
      resolveSelfUpdateErrorGuidance('unexpected_failure', 'unexpected_failure', mockT)
    ).toEqual({
      text: 'manager_updates.slot_error_failed_code_only[code=unexpected_failure]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('', '', mockT)).toEqual({
      text: 'manager_updates.slot_error_failed_code_only[code=request_failed]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('', 'request_failed', mockT)).toEqual({
      text: 'manager_updates.slot_error_failed_code_only[code=request_failed]',
      suggestManualUpgrade: false,
    });
  });

  it('ignores prototype property names as error codes', () => {
    expect(resolveSelfUpdateErrorGuidance('toString', '', mockT)).toEqual({
      text: 'manager_updates.slot_error_failed_code_only[code=toString]',
      suggestManualUpgrade: false,
    });
    expect(resolveSelfUpdateErrorGuidance('constructor', 'unexpected detail', mockT)).toEqual({
      text: 'manager_updates.slot_error_failed[code=constructor,message=unexpected detail]',
      suggestManualUpgrade: false,
    });
  });

  it('includes both message and code when an unmapped error carries distinct detail', () => {
    expect(resolveSelfUpdateErrorGuidance('internal_error', 'disk full', mockT)).toEqual({
      text: 'manager_updates.slot_error_failed[code=internal_error,message=disk full]',
      suggestManualUpgrade: false,
    });
  });

  it('defines all self-update slot error keys across en, zh-CN, zh-TW, and ru locales', () => {
    const requiredKeys = [
      'slot_error_failed',
      'slot_error_failed_code_only',
      'slot_error_signature_invalid',
      'slot_error_min_base_epoch',
      'slot_error_trial_hold',
      'slot_error_launcher_unavailable',
      'slot_error_version_conflict',
      'slot_error_slot_conflict',
      'slot_error_download_failed',
      'slot_error_archive_invalid',
      'slot_error_sha256_mismatch',
      'slot_error_archive_too_large',
      'slot_error_slot_busy',
    ] as const;

    const locales = [
      ['en', enLocale.manager_updates],
      ['zh-CN', zhCNLocale.manager_updates],
      ['zh-TW', zhTWLocale.manager_updates],
      ['ru', ruLocale.manager_updates],
    ] as const;

    for (const [name, dict] of locales) {
      for (const key of requiredKeys) {
        const value = dict[key];
        expect(typeof value, `${name}.manager_updates.${key} must be a string`).toBe('string');
        expect(value.trim().length, `${name}.manager_updates.${key} must be non-empty`).toBeGreaterThan(0);
      }
    }
  });
});
