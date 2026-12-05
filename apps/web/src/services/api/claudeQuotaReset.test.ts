import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeResetSession, readClaudeResetStatus } from './claudeQuotaReset';

const mocks = vi.hoisted(() => ({ request: vi.fn(), resetQuota: vi.fn() }));
vi.mock('./apiCall', () => ({ apiCallApi: { request: mocks.request } }));
vi.mock('./authFiles', () => ({ authFilesApi: { resetQuota: mocks.resetQuota } }));

const organizationId = '11111111-2222-4333-8444-555555555555';
const scope = { apiBase: 'https://manager.test', managementKey: 'test-only-management-key' };
const grant = { id: 'winter', resets_total: 2, resets_left: 1, usable_now: true };
const entitlement = { eligible: true, at_limit: true, grants: [grant] };
const response = (body: unknown, statusCode = 200) => ({ statusCode, body });
const params = () => ({
  authIndex: 'claude-1',
  grantId: 'winter',
  requestScope: scope,
  isCurrent: () => true,
});
const arrangeReads = (status: unknown = entitlement) => {
  mocks.request
    .mockResolvedValueOnce(response({ organization: { uuid: organizationId } }))
    .mockResolvedValueOnce(response({ cedar_ember: status }));
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockReset();
  mocks.resetQuota.mockResolvedValue({ status: 'ok', auth_index: 'claude-1', models: [] });
});

describe('Claude reset API contract', () => {
  it('reads the reset program with its opt-in query and a captured management scope', async () => {
    mocks.request.mockResolvedValueOnce(response({ cedar_ember: entitlement }));
    expect((await readClaudeResetStatus('claude-1', scope)).grants[0].resetsLeft).toBe(1);
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        authIndex: 'claude-1',
        method: 'GET',
        url: 'https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1',
      }),
      expect.objectContaining({ baseURL: expect.any(String), cpampScopedRequest: true })
    );
  });

  it.each([401, 403, 429, 500])('fails closed on entitlement HTTP %s', async (code) => {
    mocks.request.mockResolvedValueOnce(response({}, code));
    await expect(readClaudeResetStatus('claude-1', scope)).rejects.toThrow();
  });

  it('does not treat malformed entitlement evidence as an available reset', async () => {
    mocks.request.mockResolvedValueOnce(
      response({ cedar_ember: { eligible: true, grants: [{}] } })
    );
    await expect(readClaudeResetStatus('claude-1', scope)).rejects.toThrow();
  });
});

describe('Claude reset persistent browser guards', () => {
  const makeGuards = () => {
    const records = new Map<string, string>();
    const storage = {
      getItem: vi.fn((key: string) => records.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        records.set(key, value);
      }),
      removeItem: vi.fn((key: string) => {
        records.delete(key);
      }),
    } as unknown as Storage;
    const request = vi.fn(
      async (_name: string, _options: unknown, run: (lock: Lock | null) => unknown) =>
        run({ name: 'test' } as Lock)
    );
    return {
      storage,
      storageKey: 'cpamp:claude-reset:hashed-scope:credential',
      locks: { request } as unknown as LockManager,
      request,
    };
  };

  it('restores the original unknown request after reload rather than generating another claim', async () => {
    const guards = makeGuards();
    arrangeReads();
    mocks.request.mockRejectedValueOnce(new Error('lost response'));
    await expect(new ClaudeResetSession(guards).redeem(params())).rejects.toThrow('unknown');
    const original = mocks.request.mock.calls[2][0];
    const restored = new ClaudeResetSession(guards);
    mocks.request.mockResolvedValueOnce(response({ result: 'already_used' }));
    expect(
      await restored.redeem({ ...params(), expectedRequestId: restored.pending?.requestId })
    ).toBe('already_used');
    expect(mocks.request.mock.calls[3][0]).toEqual(original);
    expect(guards.storage.getItem(guards.storageKey)).toBeNull();
  });

  it('does not submit if the pending request cannot be durably recorded', async () => {
    const guards = makeGuards();
    vi.mocked(guards.storage.setItem).mockImplementation(() => {
      throw new Error('storage denied');
    });
    arrangeReads();
    await expect(new ClaudeResetSession(guards).redeem(params())).rejects.toThrow('storage_error');
    expect(mocks.request.mock.calls.some(([request]) => request.method === 'POST')).toBe(false);
  });

  it('does not submit or read the upstream when another tab holds the lock', async () => {
    const guards = makeGuards();
    guards.request.mockImplementationOnce(async (_name, _options, run) => run(null));
    await expect(new ClaudeResetSession(guards).redeem(params())).rejects.toThrow('busy');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('does not discard a malformed existing operation journal', async () => {
    const guards = makeGuards();
    guards.storage.setItem(guards.storageKey, '{"requestId":"untrusted"}');
    await expect(new ClaudeResetSession(guards).redeem(params())).rejects.toThrow('storage_error');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('refuses a stale retry after another tab has completed and removed the original claim', async () => {
    const guards = makeGuards();
    arrangeReads();
    mocks.request.mockRejectedValueOnce(new Error('unknown response'));
    const first = new ClaudeResetSession(guards);
    await expect(first.redeem(params())).rejects.toThrow('unknown');
    const originalRequestId = first.pending!.requestId;
    mocks.request.mockResolvedValueOnce(response({ result: 'already_used' }));
    await first.redeem({ ...params(), expectedRequestId: originalRequestId });
    const staleTab = new ClaudeResetSession(guards);
    arrangeReads();
    mocks.request.mockResolvedValueOnce(response({ result: 'reset' }));
    await expect(
      staleTab.redeem({ ...params(), expectedRequestId: originalRequestId })
    ).rejects.toThrow('request_changed');
    expect(mocks.request).toHaveBeenCalledTimes(4);
  });

  it('does not consume a second grant based on a confirmation from before another reset', async () => {
    arrangeReads();
    await expect(
      new ClaudeResetSession().redeem({ ...params(), expectedRemaining: 2 })
    ).rejects.toThrow('eligibility_changed');
    expect(mocks.request.mock.calls.some(([request]) => request.method === 'POST')).toBe(false);
  });
});

describe('Claude reset session safety', () => {
  it('rechecks organization and eligibility before consuming exactly one selected grant', async () => {
    arrangeReads();
    mocks.request.mockResolvedValueOnce(response({ result: 'reset' }));
    const session = new ClaudeResetSession();
    expect(await session.redeem(params())).toBe('reset');
    const claim = mocks.request.mock.calls[2];
    expect(claim[0]).toMatchObject({
      authIndex: 'claude-1',
      method: 'POST',
      url: `https://api.anthropic.com/api/organizations/${organizationId}/reset_rate_limits`,
    });
    expect(JSON.parse(claim[0].data)).toEqual({
      program: 'cedar_ember',
      grant_id: 'winter',
      request_id: expect.stringMatching(/^[A-Za-z0-9_-]{1,64}$/),
    });
    expect(claim[1]).toMatchObject({ cpampScopedRequest: true, timeout: 25000 });
    expect(mocks.resetQuota).toHaveBeenCalledWith('claude-1', scope);
    expect(session.pending).toBeNull();
  });

  it('never submits a grant that stopped being eligible since the dialog opened', async () => {
    arrangeReads({ ...entitlement, at_limit: false });
    await expect(new ClaudeResetSession().redeem(params())).rejects.toThrow('not_limited');
    expect(mocks.request.mock.calls.some(([request]) => request.method === 'POST')).toBe(false);
    expect(mocks.resetQuota).not.toHaveBeenCalled();
  });

  it('refuses malformed organization identifiers before constructing a mutation URL', async () => {
    mocks.request.mockResolvedValueOnce(response({ organization: { uuid: '../unsafe' } }));
    await expect(new ClaudeResetSession().redeem(params())).rejects.toThrow();
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it('stops if the active credential/connection changes during the preliminary reads', async () => {
    arrangeReads();
    let reads = 0;
    await expect(
      new ClaudeResetSession().redeem({ ...params(), isCurrent: () => ++reads < 3 })
    ).rejects.toThrow('connection_changed');
    expect(mocks.request.mock.calls.some(([request]) => request.method === 'POST')).toBe(false);
  });

  it('rejects concurrent confirmation instead of sending a second request', async () => {
    let finish!: (value: unknown) => void;
    mocks.request.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const session = new ClaudeResetSession();
    const first = session.redeem(params());
    await expect(session.redeem(params())).rejects.toThrow('busy');
    finish(response({ organization: { uuid: '../invalid' } }));
    await expect(first).rejects.toThrow();
  });

  it('retains an unknown outcome and retries only the same request ID without new reads', async () => {
    arrangeReads();
    mocks.request.mockRejectedValueOnce(new Error('timeout'));
    const session = new ClaudeResetSession();
    await expect(session.redeem(params())).rejects.toThrow('unknown');
    const original = mocks.request.mock.calls[2][0];
    expect(session.pending?.grantId).toBe('winter');
    expect(mocks.resetQuota).not.toHaveBeenCalled();
    await expect(session.redeem({ ...params(), grantId: 'different' })).rejects.toThrow('pending');
    mocks.request.mockResolvedValueOnce(response({ result: 'already_used' }));
    expect(
      await session.redeem({ ...params(), expectedRequestId: session.pending?.requestId })
    ).toBe('already_used');
    expect(mocks.request).toHaveBeenCalledTimes(4);
    expect(mocks.request.mock.calls[3][0]).toEqual(original);
  });

  it('blocks an expired unknown-outcome retry without generating a fresh claim', async () => {
    arrangeReads();
    mocks.request.mockResolvedValueOnce(response({ unexpected: true }));
    const session = new ClaudeResetSession();
    await expect(session.redeem({ ...params(), now: () => 1000 })).rejects.toThrow('unknown');
    await expect(
      session.redeem({
        ...params(),
        expectedRequestId: session.pending?.requestId,
        now: () => 602000,
      })
    ).rejects.toThrow('retry_expired');
    expect(mocks.request).toHaveBeenCalledTimes(3);
  });

  it.each(['not_limited', 'cooldown', 'ineligible', 'unavailable'])(
    'does not clear gateway state for %s',
    async (result) => {
      arrangeReads();
      mocks.request.mockResolvedValueOnce(response({ result }));
      expect(await new ClaudeResetSession().redeem(params())).toBe(result);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
    }
  );

  it('recovers only gateway synchronization after the grant was consumed', async () => {
    arrangeReads();
    mocks.request.mockResolvedValueOnce(response({ result: 'reset' }));
    mocks.resetQuota.mockRejectedValueOnce(new Error('gateway unavailable'));
    const session = new ClaudeResetSession();
    expect(await session.redeem(params())).toBe('cooldown_clear_failed');
    expect(session.pending).toMatchObject({ phase: 'sync', outcome: 'reset' });
    expect(
      await session.redeem({ ...params(), expectedRequestId: session.pending?.requestId })
    ).toBe('reset');
    expect(session.pending).toBeNull();
    expect(mocks.request).toHaveBeenCalledTimes(3);
    expect(mocks.resetQuota).toHaveBeenCalledTimes(2);
  });

  it('retains a sync-only recovery record if the account is left while the claim is in flight', async () => {
    arrangeReads();
    let active = true;
    mocks.request.mockImplementationOnce(async () => {
      active = false;
      return response({ result: 'reset' });
    });
    const session = new ClaudeResetSession();
    expect(await session.redeem({ ...params(), isCurrent: () => active })).toBe(
      'cooldown_clear_failed'
    );
    expect(session.pending).toMatchObject({ phase: 'sync', outcome: 'reset' });
    expect(mocks.resetQuota).not.toHaveBeenCalled();
    active = true;
    expect(
      await session.redeem({
        ...params(),
        expectedRequestId: session.pending?.requestId,
        now: () => Date.now() + 20 * 60 * 1000,
      })
    ).toBe('reset');
    expect(mocks.request).toHaveBeenCalledTimes(3);
    expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
  });

  it('does not clear a different gateway credential on a mismatched sync response', async () => {
    arrangeReads();
    mocks.request.mockResolvedValueOnce(response({ result: 'reset' }));
    mocks.resetQuota.mockResolvedValueOnce({ status: 'ok', auth_index: 'other-account' });
    expect(await new ClaudeResetSession().redeem(params())).toBe('cooldown_clear_failed');
  });
});
