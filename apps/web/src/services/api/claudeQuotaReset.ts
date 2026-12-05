import type { ClaudeResetStatus } from '@/types/quota';
import { isRecord } from '@/utils/helpers';
import { getClaudeResetBlockReason, parseClaudeResetStatus } from '@/utils/quota/claudeReset';
import {
  CLAUDE_PROFILE_URL,
  CLAUDE_REQUEST_HEADERS,
  CLAUDE_RESET_STATUS_URL,
} from '@/utils/quota/constants';
import { apiCallApi } from './apiCall';
import { authFilesApi } from './authFiles';
import { createScopedApiRequestConfig, type ApiClientRequestScope } from './client';

const ORGANIZATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GRANT_ID = /^[a-z0-9_-]{1,40}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RETRY_MS = 10 * 60 * 1000;
const RESULTS = [
  'reset',
  'already_used',
  'not_limited',
  'cooldown',
  'ineligible',
  'unavailable',
] as const;
export type ClaudeResetResult =
  | (typeof RESULTS)[number]
  | 'cooldown_clear_failed'
  | 'auth_error'
  | 'rate_limited';
export type ClaudeResetPending = {
  authIndex: string;
  organizationId: string;
  grantId: string;
  requestId: string;
  createdAt: number;
} & ({ phase: 'claim' } | { phase: 'sync'; outcome: 'reset' | 'already_used' });

type SessionGuards = { storage: Storage; storageKey: string; locks: LockManager };
type RedeemParams = {
  authIndex: string;
  grantId: string;
  expectedRemaining?: number;
  expectedRequestId?: string;
  requestScope: ApiClientRequestScope;
  isCurrent: () => boolean;
  now?: () => number;
};

const readBody = async (authIndex: string, url: string, scope: ApiClientRequestScope) => {
  const result = await apiCallApi.request(
    { authIndex, method: 'GET', url, header: { ...CLAUDE_REQUEST_HEADERS } },
    { ...createScopedApiRequestConfig(scope), timeout: 12000 }
  );
  if (result.statusCode === 401 || result.statusCode === 403) throw new Error('auth_error');
  if (result.statusCode === 429) throw new Error('rate_limited');
  if (result.statusCode < 200 || result.statusCode >= 300 || !isRecord(result.body))
    throw new Error('read_error');
  return result.body;
};

export const readClaudeResetStatus = async (
  authIndex: string,
  scope: ApiClientRequestScope
): Promise<ClaudeResetStatus> => {
  const body = await readBody(authIndex, CLAUDE_RESET_STATUS_URL, scope);
  const status = parseClaudeResetStatus(body.cedar_ember);
  if (!status) throw new Error('read_error');
  return status;
};

const secureRequestId = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  if (typeof globalThis.crypto?.getRandomValues !== 'function')
    throw new Error('safety_unavailable');
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
};

const parsePending = (value: unknown): ClaudeResetPending => {
  if (
    !isRecord(value) ||
    typeof value.authIndex !== 'string' ||
    !value.authIndex ||
    typeof value.organizationId !== 'string' ||
    !ORGANIZATION_ID.test(value.organizationId) ||
    typeof value.grantId !== 'string' ||
    !GRANT_ID.test(value.grantId) ||
    typeof value.requestId !== 'string' ||
    !REQUEST_ID.test(value.requestId) ||
    typeof value.createdAt !== 'number' ||
    !Number.isFinite(value.createdAt) ||
    (value.phase !== 'claim' && value.phase !== 'sync') ||
    (value.phase === 'sync' && value.outcome !== 'reset' && value.outcome !== 'already_used')
  )
    throw new Error('storage_error');
  return value as ClaudeResetPending;
};

export class ClaudeResetSession {
  private inFlight = false;
  private memoryPending: ClaudeResetPending | null = null;

  constructor(
    private readonly guards?: SessionGuards,
    private readonly guardError?: string
  ) {}

  get pending(): ClaudeResetPending | null {
    if (!this.guards) return this.memoryPending;
    try {
      const raw = this.guards.storage.getItem(this.guards.storageKey);
      return raw ? parsePending(JSON.parse(raw)) : null;
    } catch {
      throw new Error('storage_error');
    }
  }

  private savePending(value: ClaudeResetPending | null): void {
    if (this.guards) {
      try {
        if (value) this.guards.storage.setItem(this.guards.storageKey, JSON.stringify(value));
        else this.guards.storage.removeItem(this.guards.storageKey);
      } catch {
        throw new Error('storage_error');
      }
    }
    this.memoryPending = value;
  }

  async redeem(params: RedeemParams): Promise<ClaudeResetResult> {
    if (this.guardError) throw new Error(this.guardError);
    if (this.inFlight) throw new Error('busy');
    this.inFlight = true;
    try {
      if (!this.guards) return await this.execute(params);
      return await this.guards.locks.request(
        this.guards.storageKey,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) throw new Error('busy');
          return this.execute(params);
        }
      );
    } finally {
      this.inFlight = false;
    }
  }

  private async prepare(params: RedeemParams): Promise<ClaudeResetPending> {
    const assertCurrent = () => {
      if (!params.isCurrent()) throw new Error('connection_changed');
    };
    assertCurrent();
    const profile = await readBody(params.authIndex, CLAUDE_PROFILE_URL, params.requestScope);
    assertCurrent();
    const organizationId = isRecord(profile.organization) ? profile.organization.uuid : null;
    if (typeof organizationId !== 'string' || !ORGANIZATION_ID.test(organizationId))
      throw new Error('organization_error');
    const status = await readClaudeResetStatus(params.authIndex, params.requestScope);
    assertCurrent();
    const reason = getClaudeResetBlockReason(status, params.grantId, (params.now ?? Date.now)());
    if (reason) throw new Error(reason);
    const remaining = status.grants.find((grant) => grant.id === params.grantId)?.resetsLeft;
    if (params.expectedRemaining !== undefined && remaining !== params.expectedRemaining)
      throw new Error('eligibility_changed');
    return {
      authIndex: params.authIndex,
      organizationId: organizationId.toLowerCase(),
      grantId: params.grantId,
      requestId: secureRequestId(),
      createdAt: (params.now ?? Date.now)(),
      phase: 'claim',
    };
  }

  private async execute(params: RedeemParams): Promise<ClaudeResetResult> {
    if (!params.isCurrent()) throw new Error('connection_changed');
    let pending = this.pending;
    if (params.expectedRequestId !== undefined) {
      if (!pending || pending.requestId !== params.expectedRequestId)
        throw new Error('request_changed');
    } else if (pending) {
      throw new Error('pending');
    }
    if (pending) {
      if (pending.authIndex !== params.authIndex || pending.grantId !== params.grantId)
        throw new Error('pending');
      if (pending.phase === 'sync') return this.synchronize(pending, params);
      const age = (params.now ?? Date.now)() - pending.createdAt;
      if (age < 0 || age >= RETRY_MS) throw new Error('retry_expired');
    } else {
      pending = await this.prepare(params);
      this.savePending(pending); // Persist before submission so reloads cannot create a new request ID.
    }
    if (!params.isCurrent()) throw new Error('connection_changed');
    const result = await this.claim(pending, params.requestScope);
    // Authentication/rate-limit errors are not proof of an earlier retry's outcome.
    if (result === 'auth_error' || result === 'rate_limited') return result;
    if (result === 'reset' || result === 'already_used') {
      const recovery = { ...pending, phase: 'sync' as const, outcome: result };
      this.savePending(recovery);
      return this.synchronize(recovery, params);
    }
    this.savePending(null);
    return result;
  }

  private async synchronize(
    pending: Extract<ClaudeResetPending, { phase: 'sync' }>,
    params: RedeemParams
  ): Promise<ClaudeResetResult> {
    if (!params.isCurrent()) return 'cooldown_clear_failed';
    try {
      const sync = await authFilesApi.resetQuota(pending.authIndex, params.requestScope);
      if (sync.status !== 'ok' || sync.auth_index !== pending.authIndex)
        return 'cooldown_clear_failed';
    } catch {
      return 'cooldown_clear_failed';
    }
    this.savePending(null);
    return pending.outcome;
  }

  private async claim(
    pending: ClaudeResetPending,
    scope: ApiClientRequestScope
  ): Promise<ClaudeResetResult> {
    try {
      const result = await apiCallApi.request(
        {
          authIndex: pending.authIndex,
          method: 'POST',
          url: `https://api.anthropic.com/api/organizations/${pending.organizationId}/reset_rate_limits`,
          header: { ...CLAUDE_REQUEST_HEADERS },
          data: JSON.stringify({
            program: 'cedar_ember',
            grant_id: pending.grantId,
            request_id: pending.requestId,
          }),
        },
        { ...createScopedApiRequestConfig(scope), timeout: 25000 }
      );
      if (result.statusCode === 401 || result.statusCode === 403) return 'auth_error';
      if (result.statusCode === 429) return 'rate_limited';
      const code = isRecord(result.body) ? result.body.result : null;
      if (
        result.statusCode >= 200 &&
        result.statusCode < 300 &&
        RESULTS.includes(code as (typeof RESULTS)[number])
      ) {
        return code as (typeof RESULTS)[number];
      }
    } catch {
      /* A transport error cannot prove whether the grant was consumed. */
    }
    throw new Error('unknown');
  }
}

const sessions = new Map<string, ClaudeResetSession>();

export const getClaudeResetSession = (
  scopeKey: string,
  credentialKey: string
): ClaudeResetSession => {
  // scopeKey is the existing non-secret connection fingerprint, never a management key.
  const key = `cpamp:claude-reset:${scopeKey}:${credentialKey}`;
  const existing = sessions.get(key);
  if (existing) return existing;
  let session: ClaudeResetSession;
  try {
    if (!scopeKey || !globalThis.navigator?.locks || !globalThis.localStorage)
      throw new Error('unavailable');
    session = new ClaudeResetSession({
      storage: globalThis.localStorage,
      storageKey: key,
      locks: navigator.locks,
    });
  } catch {
    session = new ClaudeResetSession(undefined, 'safety_unavailable');
  }
  sessions.set(key, session);
  return session;
};
