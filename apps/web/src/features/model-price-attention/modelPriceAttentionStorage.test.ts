import { describe, expect, it } from 'vitest';
import {
  MODEL_PRICE_ATTENTION_STORAGE_KEY,
  loadAcknowledgedModels,
  normalizeModelPriceAttentionScope,
  readModelPriceAttentionStorage,
  saveAcknowledgedModels,
} from './modelPriceAttentionStorage';

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
};

describe('modelPriceAttentionStorage', () => {
  it('normalizes scopes consistently', () => {
    expect(normalizeModelPriceAttentionScope('http://localhost:18317/')).toBe(
      'http://localhost:18317'
    );
    expect(normalizeModelPriceAttentionScope('HTTP://LOCALHOST:18317/v0/management/')).toBe(
      'http://localhost:18317'
    );
  });

  it('isolates acknowledged models per scope', () => {
    const storage = createMemoryStorage();
    saveAcknowledgedModels('http://server-a:18317', ['gpt-5', 'claude-4'], storage);
    saveAcknowledgedModels('http://server-b:18317', ['gemini-3'], storage);

    expect(loadAcknowledgedModels('http://server-a:18317/', storage)).toEqual([
      'gpt-5',
      'claude-4',
    ]);
    expect(loadAcknowledgedModels('http://server-b:18317', storage)).toEqual(['gemini-3']);
    expect(loadAcknowledgedModels('http://server-c:18317', storage)).toEqual([]);
  });

  it('gracefully handles corrupt JSON and invalid schemas', () => {
    const storage = createMemoryStorage();
    storage.setItem(MODEL_PRICE_ATTENTION_STORAGE_KEY, '{invalid json');
    expect(readModelPriceAttentionStorage(storage)).toEqual({ version: 1, scopes: {} });

    storage.setItem(MODEL_PRICE_ATTENTION_STORAGE_KEY, JSON.stringify({ version: 99, scopes: {} }));
    expect(readModelPriceAttentionStorage(storage)).toEqual({ version: 1, scopes: {} });
  });

  it('deduplicates and trims model lists', () => {
    const storage = createMemoryStorage();
    saveAcknowledgedModels('http://server-a', [' gpt-5 ', 'gpt-5', '', '  ', 'claude-4'], storage);
    expect(loadAcknowledgedModels('http://server-a', storage)).toEqual(['gpt-5', 'claude-4']);
  });

  it('isolates acknowledged models per managementKey on the same base without storing raw keys', () => {
    const storage = createMemoryStorage();
    saveAcknowledgedModels('http://server-a:18317', ['gpt-5'], storage, 'secret-key-alpha');
    saveAcknowledgedModels('http://server-a:18317', ['claude-4'], storage, 'secret-key-beta');

    expect(loadAcknowledgedModels('http://server-a:18317', storage, 'secret-key-alpha')).toEqual([
      'gpt-5',
    ]);
    expect(loadAcknowledgedModels('http://server-a:18317', storage, 'secret-key-beta')).toEqual([
      'claude-4',
    ]);
    expect(loadAcknowledgedModels('http://server-a:18317', storage)).toEqual([]);

    const raw = storage.getItem(MODEL_PRICE_ATTENTION_STORAGE_KEY) ?? '';
    expect(raw).not.toContain('secret-key-alpha');
    expect(raw).not.toContain('secret-key-beta');
  });
});
