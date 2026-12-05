import type { ClaudeResetGrant, ClaudeResetStatus } from '@/types/quota';
import { isRecord } from '@/utils/helpers';

const GRANT_ID = /^[a-z0-9_-]{1,40}$/;
const WINDOW_IDS = ['five_hour', 'seven_day', 'seven_day_overage_included'];
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const dateValue = (value: unknown): string | null | undefined =>
  value == null
    ? null
    : typeof value === 'string' && Number.isFinite(Date.parse(value))
      ? value
      : undefined;
const boolValue = (value: unknown, fallback: boolean): boolean | undefined =>
  value == null ? fallback : typeof value === 'boolean' ? value : undefined;

const parseGrant = (raw: unknown): ClaudeResetGrant | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !GRANT_ID.test(raw.id)) return null;
  if (!isCount(raw.resets_total) || !isCount(raw.resets_left) || raw.resets_left > raw.resets_total)
    return null;
  const startsAt = dateValue(raw.starts_at);
  const endsAt = dateValue(raw.ends_at);
  const paused = boolValue(raw.paused, false);
  const usableNow = boolValue(raw.usable_now, false);
  const useRequiresLimit = boolValue(raw.use_requires_limit, true);
  const givesBackWeekly = boolValue(raw.gives_back_weekly, false);
  if ([startsAt, endsAt, paused, usableNow, useRequiresLimit, givesBackWeekly].includes(undefined))
    return null;
  if (raw.clears != null && !Array.isArray(raw.clears)) return null;
  const percentages = isRecord(raw.percent_used) ? Object.entries(raw.percent_used) : [];
  const validPercentages = percentages.every(
    ([, value]) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
  );
  return {
    id: raw.id,
    label:
      typeof raw.label === 'string'
        ? raw.label
            .replace(/\p{Cc}/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120)
        : '',
    resetsTotal: raw.resets_total,
    resetsLeft: raw.resets_left,
    startsAt: startsAt!,
    endsAt: endsAt!,
    paused: paused!,
    usableNow: usableNow!,
    useRequiresLimit: useRequiresLimit!,
    givesBackWeekly: givesBackWeekly!,
    clears: WINDOW_IDS.filter((window) => Array.isArray(raw.clears) && raw.clears.includes(window)),
    percentUsed: validPercentages
      ? (Object.fromEntries(percentages) as Record<string, number>)
      : {},
    resetType:
      raw.type === 'weekly' || raw.type === 'session' || raw.type === 'full' ? raw.type : null,
  };
};

export const parseClaudeResetStatus = (raw: unknown): ClaudeResetStatus | null => {
  if (!isRecord(raw) || typeof raw.eligible !== 'boolean') return null;
  const values = raw.grants ?? [];
  if (!Array.isArray(values)) return null;
  const grants: ClaudeResetGrant[] = [];
  for (const value of values) {
    const grant = parseGrant(value);
    if (!grant || grants.some((existing) => existing.id === grant.id)) return null;
    grants.push(grant);
  }
  const atLimit = boolValue(raw.at_limit, false);
  const cooldownUntil = dateValue(raw.cooldown_until);
  if (atLimit === undefined || cooldownUntil === undefined) return null;
  return {
    eligible: raw.eligible,
    atLimit,
    grants,
    cooldownUntil,
    nextGrantId:
      typeof raw.next_grant_id === 'string' &&
      grants.some((grant) => grant.id === raw.next_grant_id)
        ? raw.next_grant_id
        : null,
  };
};

const isActiveGrant = (grant: ClaudeResetGrant, now: number): boolean =>
  (!grant.startsAt || Date.parse(grant.startsAt) <= now) &&
  (!grant.endsAt || Date.parse(grant.endsAt) > now);

export const getClaudeResetsRemaining = (
  status: ClaudeResetStatus | null | undefined,
  now = Date.now()
): number | null =>
  status
    ? status.grants.reduce(
        (sum, grant) => sum + (isActiveGrant(grant, now) ? grant.resetsLeft : 0),
        0
      )
    : null;

export const getClaudeResetBlockReason = (
  status: ClaudeResetStatus,
  grantId: string,
  now = Date.now()
): string | null => {
  if (!status.eligible) return 'ineligible';
  const grant = status.grants.find((item) => item.id === grantId);
  if (!grant) return 'unknown_grant';
  if (!isActiveGrant(grant, now)) return 'expired';
  if (grant.paused) return 'paused';
  if (!grant.usableNow) return 'not_usable';
  if (grant.resetsLeft <= 0) return 'exhausted';
  if (status.cooldownUntil && Date.parse(status.cooldownUntil) > now) return 'cooldown';
  if (grant.useRequiresLimit && !status.atLimit) return 'not_limited';
  const usage = Object.values(grant.percentUsed);
  if (grant.givesBackWeekly && usage.length > 0 && usage.every((value) => value === 0))
    return 'no_usage';
  return null;
};
