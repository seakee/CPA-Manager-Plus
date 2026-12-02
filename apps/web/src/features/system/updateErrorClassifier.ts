import type { UpdateStatus } from './managerUpdateApi';

export type CheckErrorKind =
  | 'index_not_found'
  | 'release_not_found'
  | 'network_error'
  | 'upstream_error'
  | 'invalid_metadata'
  | 'unknown_version'
  | 'persistence_failed'
  | 'unknown';

export type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

const KNOWN_CHECK_ERROR_KINDS: Record<Exclude<CheckErrorKind, 'unknown'>, true> = {
  index_not_found: true,
  release_not_found: true,
  network_error: true,
  upstream_error: true,
  invalid_metadata: true,
  unknown_version: true,
  persistence_failed: true,
};

export function classifyCheckError(
  status: Pick<UpdateStatus, 'last_error' | 'last_error_code'> | null,
  transportErrorCode?: string | null
): CheckErrorKind {
  const transportCode = transportErrorCode?.trim();
  if (
    transportCode &&
    Object.prototype.hasOwnProperty.call(KNOWN_CHECK_ERROR_KINDS, transportCode)
  ) {
    return transportCode as CheckErrorKind;
  }
  const code = status?.last_error_code?.trim();
  if (code && Object.prototype.hasOwnProperty.call(KNOWN_CHECK_ERROR_KINDS, code)) {
    return code as CheckErrorKind;
  }

  const message = status?.last_error?.trim() ?? '';
  if (!message) {
    return 'unknown';
  }

  if (/unknown\s+running\s+version|unknown_version/i.test(message)) {
    return 'unknown_version';
  }
  if (/HTTP\s+404\b/i.test(message)) {
    return 'index_not_found';
  }
  if (/HTTP\s+\d{3}\b/i.test(message)) {
    return 'upstream_error';
  }
  if (/json|digest|metadata|revision|sha256|schema/i.test(message)) {
    return 'invalid_metadata';
  }
  if (/network|download|timeout|fetch|unreachable|connect|dial|eof|tls|dns/i.test(message)) {
    return 'network_error';
  }
  if (/persist|persistence|sqlite|chmod|rename|mkdir|disk/i.test(message)) {
    return 'persistence_failed';
  }

  return 'unknown';
}

export interface SelfUpdateErrorGuidance {
  text: string;
  suggestManualUpgrade: boolean;
}

const SELF_UPDATE_ERROR_KEYS: Record<
  string,
  { key: string; suggestManualUpgrade: boolean }
> = {
  signature_invalid: {
    key: 'manager_updates.slot_error_signature_invalid',
    suggestManualUpgrade: false,
  },
  min_base_epoch_not_met: {
    key: 'manager_updates.slot_error_min_base_epoch',
    suggestManualUpgrade: true,
  },
  trial_hold_active: {
    key: 'manager_updates.slot_error_trial_hold',
    suggestManualUpgrade: false,
  },
  launcher_unavailable: {
    key: 'manager_updates.slot_error_launcher_unavailable',
    suggestManualUpgrade: true,
  },
  version_conflict: {
    key: 'manager_updates.slot_error_version_conflict',
    suggestManualUpgrade: false,
  },
  slot_conflict: {
    key: 'manager_updates.slot_error_slot_conflict',
    suggestManualUpgrade: false,
  },
  download_failed: {
    key: 'manager_updates.slot_error_download_failed',
    suggestManualUpgrade: false,
  },
  archive_invalid: {
    key: 'manager_updates.slot_error_archive_invalid',
    suggestManualUpgrade: false,
  },
  sha256_mismatch: {
    key: 'manager_updates.slot_error_sha256_mismatch',
    suggestManualUpgrade: false,
  },
  archive_too_large: {
    key: 'manager_updates.slot_error_archive_too_large',
    suggestManualUpgrade: false,
  },
  slot_busy: {
    key: 'manager_updates.slot_error_slot_busy',
    suggestManualUpgrade: false,
  },
};

export function resolveSelfUpdateErrorGuidance(
  code: string,
  message: string,
  t: TranslateFn
): SelfUpdateErrorGuidance {
  const normalizedCode = code.trim() || 'request_failed';
  const trimmedMessage = message.trim();
  const normalizedMessage = trimmedMessage || normalizedCode || t('common.unknown_error');
  const mapped = Object.prototype.hasOwnProperty.call(SELF_UPDATE_ERROR_KEYS, normalizedCode)
    ? SELF_UPDATE_ERROR_KEYS[normalizedCode]
    : undefined;
  if (mapped) {
    return {
      text: t(mapped.key, { code: normalizedCode, message: normalizedMessage }),
      suggestManualUpgrade: mapped.suggestManualUpgrade,
    };
  }
  if (!trimmedMessage || trimmedMessage === normalizedCode) {
    return {
      text: t('manager_updates.slot_error_failed_code_only', {
        code: normalizedCode,
      }),
      suggestManualUpgrade: false,
    };
  }
  return {
    text: t('manager_updates.slot_error_failed', {
      code: normalizedCode,
      message: normalizedMessage,
    }),
    suggestManualUpgrade: false,
  };
}

const GITHUB_GUIDE_PREFIX = '/cpamp-hq/cpamp/';

export function isSafeGuideUrl(raw?: string | null): boolean {
  if (typeof raw !== 'string' || raw === '' || raw.trim() !== raw) {
    return false;
  }
  if (/[\\#?\r\n\t ]/.test(raw) || !raw.startsWith('https://')) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return false;
  }
  const afterScheme = raw.slice('https://'.length);
  const slashIndex = afterScheme.indexOf('/');
  if (slashIndex === -1) {
    return false;
  }
  const rawAuthority = afterScheme.slice(0, slashIndex);
  if (rawAuthority !== parsed.hostname || parsed.host !== parsed.hostname) {
    return false;
  }
  const rawPath = afterScheme.slice(slashIndex);
  if (/%2e|%2f/i.test(rawPath)) {
    return false;
  }
  if (rawPath.split('/').some((seg) => seg === '.' || seg === '..')) {
    return false;
  }
  if (parsed.hostname === 'github.com') {
    return (
      parsed.pathname.startsWith(GITHUB_GUIDE_PREFIX) &&
      parsed.pathname.length > GITHUB_GUIDE_PREFIX.length
    );
  }
  if (parsed.hostname === 'cpamp-docs.seakee.dev') {
    return parsed.pathname.startsWith('/') && parsed.pathname !== '/';
  }
  return false;
}
