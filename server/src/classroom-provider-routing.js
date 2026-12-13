'use strict';

const GROUPS = Object.freeze({
  '9/1': 'group-1',
  '9/2': 'group-1',
  '8/1': 'group-1',
  '9/3': 'group-2',
  '8/2': 'group-2',
  '7/2': 'group-2',
  '7/1': 'group-3',
  '7/3': 'group-3',
  '7/4': 'group-3',
});

const PROVIDERS = new Set(['livekit', 'hehllo', 'zoho_meeting', 'ringcentral_video']);
const GROUP_KEYS = Object.freeze({
  'group-1': 'CLASSROOM_GROUP_1_PROVIDER',
  'group-2': 'CLASSROOM_GROUP_2_PROVIDER',
  'group-3': 'CLASSROOM_GROUP_3_PROVIDER',
});
const URL_KEYS = Object.freeze({
  hehllo: 'CLASSROOM_HEHLL0_MEETING_URL',
  zoho_meeting: 'CLASSROOM_ZOHO_MEETING_URL',
  ringcentral_video: 'CLASSROOM_RINGCENTRAL_MEETING_URL',
});

function normalizeClassCode(value) {
  return String(value ?? '').trim().replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/\s+/g, '').replace(/-/g, '/');
}

function getAllowedHosts(env) {
  return String(env.CLASSROOM_PROVIDER_ALLOWED_HOSTS || '')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean);
}

function validateMeetingUrl(value, env) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch {
    throw new Error('Meeting URL is missing or invalid.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Meeting URL must use HTTPS and must not contain embedded credentials.');
  }
  const allowedHosts = getAllowedHosts(env);
  if (!allowedHosts.length || !allowedHosts.includes(parsed.hostname.toLowerCase())) {
    throw new Error('Meeting URL host is not allowlisted by the school administrator.');
  }
  return parsed.toString();
}

/**
 * Resolve a provider route from a trusted class code read by the server.
 * Never pass a browser-supplied group/provider/URL directly to this function.
 * All groups remain on LiveKit unless an administrator explicitly configures
 * an allowlisted hosted meeting URL for that group.
 */
function resolveClassroomProviderRoute({ gradeClass, env = process.env } = {}) {
  const classCode = normalizeClassCode(gradeClass);
  const groupId = GROUPS[classCode];
  if (!groupId) throw new Error('Class is not assigned to a configured classroom group.');

  const providerKey = GROUP_KEYS[groupId];
  const provider = String(env[providerKey] || 'livekit').trim().toLowerCase();
  if (!PROVIDERS.has(provider)) throw new Error('Configured classroom provider is not supported.');

  if (provider === 'livekit') {
    return Object.freeze({ groupId, providerId: provider, joinMode: 'livekit' });
  }

  if (provider === 'hehllo' || provider === 'zoho_meeting' || provider === 'ringcentral_video') {
    const urlKey = URL_KEYS[provider];
    const meetingUrl = validateMeetingUrl(env[urlKey], env);
    return Object.freeze({ groupId, providerId: provider, joinMode: 'hosted_link', meetingUrl });
  }

  throw new Error('This provider has no verified classroom adapter.');
}

module.exports = {
  GROUPS,
  PROVIDERS,
  normalizeClassCode,
  resolveClassroomProviderRoute,
};
