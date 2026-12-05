import type { TFunction } from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAUDE_CONFIG } from '@/components/quota/quotaConfigs';
import { fetchClaudeQuota } from './providerRequests';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/services/api/apiCall', () => ({
  apiCallApi: { request: mocks.request },
  getApiCallErrorMessage: () => 'request failed',
}));
const t = ((key: string) => key) as TFunction;
const file = { name: 'claude.json', type: 'claude', authIndex: 'claude-1' };

beforeEach(() => mocks.request.mockReset());

describe('Claude quota reset evidence propagation', () => {
  it('requests and preserves reset grants from usage through the credential-scoped quota state', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        body: {
          five_hour: { utilization: 100, resets_at: '2026-12-05T00:00:00Z' },
          cedar_ember: {
            eligible: true,
            at_limit: true,
            grants: [{ id: 'winter', resets_total: 3, resets_left: 2, usable_now: true }],
          },
        },
      })
      .mockResolvedValueOnce({ statusCode: 200, body: {} });
    const data = await fetchClaudeQuota(file, t);
    expect(mocks.request.mock.calls[0][0].url).toContain('cedar_ember=1');
    expect(mocks.request.mock.calls[0][0].header['User-Agent']).toBe(
      'claude-cli/2.1.280 (external, cli)'
    );
    expect(data.resetStatus?.grants[0].resetsLeft).toBe(2);
    expect(CLAUDE_CONFIG.buildSuccessState(data, file).resetStatus).toEqual(data.resetStatus);
  });

  it('keeps usage data when reset rights are absent, without inventing a zero count', async () => {
    mocks.request
      .mockResolvedValueOnce({
        statusCode: 200,
        body: {
          five_hour: { utilization: 23, resets_at: '2026-12-05T00:00:00Z' },
        },
      })
      .mockResolvedValueOnce({ statusCode: 200, body: {} });
    const data = await fetchClaudeQuota(file, t);
    expect(data.windows[0].usedPercent).toBe(23);
    expect(data.resetStatus).toBeNull();
  });
});
