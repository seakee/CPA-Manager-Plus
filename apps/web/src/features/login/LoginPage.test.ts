import { describe, expect, it } from 'vitest';
import { resolveUsageServiceLoginMode } from './loginMode';
import {
  readLastUsageServiceCpaBase,
  USAGE_SERVICE_LAST_CPA_BASE_KEY,
} from '@/services/api/usageService';

describe('resolveUsageServiceLoginMode', () => {
  it('keeps CPA-hosted panels on the regular login flow', () => {
    expect(resolveUsageServiceLoginMode(undefined)).toEqual({
      hostedByUsageService: false,
      usageServiceNeedsSetup: false,
    });
    expect(resolveUsageServiceLoginMode({ service: 'cli-proxy-api' })).toEqual({
      hostedByUsageService: false,
      usageServiceNeedsSetup: false,
    });
  });

  it('uses setup only for unconfigured Usage Service hosted panels', () => {
    expect(resolveUsageServiceLoginMode({ service: 'cpamp', configured: false })).toEqual({
      hostedByUsageService: true,
      usageServiceNeedsSetup: true,
    });
  });

  it('uses regular login for configured Usage Service hosted panels', () => {
    expect(resolveUsageServiceLoginMode({ service: 'cpamp', configured: true })).toEqual({
      hostedByUsageService: true,
      usageServiceNeedsSetup: false,
    });
  });

  it.each(['cpa-manager-plus', 'cpa-manager'])('still recognizes legacy service ID %s', (service) => {
    expect(resolveUsageServiceLoginMode({ service, configured: true })).toEqual({
      hostedByUsageService: true,
      usageServiceNeedsSetup: false,
    });
  });
});

describe('readLastUsageServiceCpaBase', () => {
  it.each(['cpa-manager-plus:last-cpa-base', 'cpa-manager:last-cpa-base'])(
    'reads %s only when the primary key is absent',
    (legacyKey) => {
      const values = new Map([[legacyKey, 'http://legacy.local:8317']]);
      const storage = { getItem: (key: string) => values.get(key) ?? null };

      expect(USAGE_SERVICE_LAST_CPA_BASE_KEY).toBe('cpamp:last-cpa-base');
      expect(readLastUsageServiceCpaBase(storage)).toBe('http://legacy.local:8317');
      values.set(USAGE_SERVICE_LAST_CPA_BASE_KEY, 'http://current.local:8317');
      expect(readLastUsageServiceCpaBase(storage)).toBe('http://current.local:8317');
      values.set(USAGE_SERVICE_LAST_CPA_BASE_KEY, '');
      expect(readLastUsageServiceCpaBase(storage)).toBe('');
    }
  );
});
