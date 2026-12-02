import { normalizeApiBase } from '@/utils/connection';
import type { ModelPriceAttentionStorageData } from './modelPriceAttentionTypes';

export const MODEL_PRICE_ATTENTION_STORAGE_KEY = 'cpamp-model-price-attention-v1';

const hashManagementKeyScope = (managementKey: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < managementKey.length; i += 1) {
    const ch = managementKey.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
};

export const normalizeModelPriceAttentionScope = (base: string, managementKey?: string): string => {
  const normalizedBase = normalizeApiBase(base).trim().toLowerCase();
  if (!normalizedBase) return '';
  const trimmedKey = managementKey?.trim();
  if (!trimmedKey) return normalizedBase;
  return `${normalizedBase}#key:${hashManagementKeyScope(trimmedKey)}`;
};
const sanitizeModelList = (models: unknown): string[] => {
  if (!Array.isArray(models)) return [];
  const seen = new Set<string>();
  const list: string[] = [];
  models.forEach((item) => {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
  });
  return list;
};

export const readModelPriceAttentionStorage = (
  storage?: Storage
): ModelPriceAttentionStorageData => {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!targetStorage) {
    return { version: 1, scopes: {} };
  }

  try {
    const raw = targetStorage.getItem(MODEL_PRICE_ATTENTION_STORAGE_KEY);
    if (!raw) {
      return { version: 1, scopes: {} };
    }
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== 1 ||
      !parsed.scopes ||
      typeof parsed.scopes !== 'object'
    ) {
      return { version: 1, scopes: {} };
    }

    const sanitizedScopes: Record<string, { acknowledgedModels: string[] }> = {};
    for (const [scopeKey, scopeValue] of Object.entries(parsed.scopes)) {
      if (scopeValue && typeof scopeValue === 'object' && 'acknowledgedModels' in scopeValue) {
        const models = sanitizeModelList(scopeValue.acknowledgedModels);
        sanitizedScopes[scopeKey] = { acknowledgedModels: models };
      } else if (scopeValue && typeof scopeValue === 'object') {
        sanitizedScopes[scopeKey] = { acknowledgedModels: [] };
      }
    }

    return { version: 1, scopes: sanitizedScopes };
  } catch {
    return { version: 1, scopes: {} };
  }
};

export const writeModelPriceAttentionStorage = (
  data: ModelPriceAttentionStorageData,
  storage?: Storage
): void => {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!targetStorage) return;

  try {
    targetStorage.setItem(MODEL_PRICE_ATTENTION_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Gracefully ignore write failures (e.g. quota exceeded or restricted)
  }
};

export const loadAcknowledgedModels = (
  base: string,
  storage?: Storage,
  managementKey?: string
): string[] => {
  const scope = normalizeModelPriceAttentionScope(base, managementKey);
  if (!scope) return [];
  const data = readModelPriceAttentionStorage(storage);
  return data.scopes[scope]?.acknowledgedModels ?? [];
};

export const saveAcknowledgedModels = (
  base: string,
  acknowledgedModels: string[],
  storage?: Storage,
  managementKey?: string
): void => {
  const scope = normalizeModelPriceAttentionScope(base, managementKey);
  if (!scope) return;
  const data = readModelPriceAttentionStorage(storage);
  const sanitized = sanitizeModelList(acknowledgedModels);
  data.scopes[scope] = { acknowledgedModels: sanitized };
  writeModelPriceAttentionStorage(data, storage);
};
