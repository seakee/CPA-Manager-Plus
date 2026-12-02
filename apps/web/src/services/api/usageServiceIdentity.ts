// Shared by the Manager API and the Panel Lite stub; no transport dependencies.
export const USAGE_SERVICE_ID = 'cpamp';
export const LEGACY_USAGE_SERVICE_ID = 'cpa-manager';
export const LEGACY_USAGE_SERVICE_IDS = [
  'cpa-manager-plus',
  LEGACY_USAGE_SERVICE_ID,
  'cpa-usage-service',
] as const;

export const USAGE_SERVICE_LAST_CPA_BASE_KEY = 'cpamp:last-cpa-base';
export const LEGACY_USAGE_SERVICE_LAST_CPA_BASE_KEY = 'cpa-manager:last-cpa-base';
export const LEGACY_USAGE_SERVICE_LAST_CPA_BASE_KEYS = [
  'cpa-manager-plus:last-cpa-base',
  LEGACY_USAGE_SERVICE_LAST_CPA_BASE_KEY,
  'cpa-usage-service:last-cpa-base',
] as const;

export const isUsageServiceId = (service?: string): boolean =>
  service === USAGE_SERVICE_ID || LEGACY_USAGE_SERVICE_IDS.some((legacy) => legacy === service);

export function readLastUsageServiceCpaBase(storage: Pick<Storage, 'getItem'>): string {
  const current = storage.getItem(USAGE_SERVICE_LAST_CPA_BASE_KEY);
  if (current !== null) return current;

  for (const key of LEGACY_USAGE_SERVICE_LAST_CPA_BASE_KEYS) {
    const legacy = storage.getItem(key);
    if (legacy) return legacy;
  }
  return '';
}
