'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeClassCode,
  resolveClassroomProviderRoute,
} = require('../src/classroom-provider-routing');

const allowedEnv = {
  CLASSROOM_PROVIDER_ALLOWED_HOSTS: 'meet.example.edu, meetings.example.org',
  CLASSROOM_GROUP_1_PROVIDER: 'hehllo',
  CLASSROOM_HEHLLO_MEETING_URL: 'https://meet.example.edu/session/abc',
};

test('normalizes Persian digits and maps the nine school classes to three fixed groups', () => {
  assert.equal(normalizeClassCode('۹ / ۱'), '9/1');
  assert.equal(resolveClassroomProviderRoute({ gradeClass: '۹/۱', env: {} }).groupId, 'group-1');
  assert.equal(resolveClassroomProviderRoute({ gradeClass: '8/2', env: {} }).groupId, 'group-2');
  assert.equal(resolveClassroomProviderRoute({ gradeClass: '۷-۴', env: {} }).groupId, 'group-3');
});

test('keeps every group on LiveKit by default', () => {
  for (const gradeClass of ['9/1', '9/2', '8/1', '9/3', '8/2', '7/2', '7/1', '7/3', '7/4']) {
    assert.deepEqual(resolveClassroomProviderRoute({ gradeClass, env: {} }), {
      groupId: gradeClass === '9/1' || gradeClass === '9/2' || gradeClass === '8/1'
        ? 'group-1'
        : gradeClass === '9/3' || gradeClass === '8/2' || gradeClass === '7/2'
          ? 'group-2'
          : 'group-3',
      providerId: 'livekit',
      joinMode: 'livekit',
    });
  }
});

test('allows an administrator-configured hosted meeting only on an allowlisted HTTPS host', () => {
  assert.deepEqual(resolveClassroomProviderRoute({ gradeClass: '9/1', env: allowedEnv }), {
    groupId: 'group-1',
    providerId: 'hehllo',
    joinMode: 'hosted_link',
    meetingUrl: 'https://meet.example.edu/session/abc',
  });
});

test('rejects unknown classes and unsupported provider identifiers', () => {
  assert.throws(() => resolveClassroomProviderRoute({ gradeClass: '6/1', env: {} }), /not assigned/);
  assert.throws(() => resolveClassroomProviderRoute({
    gradeClass: '9/1',
    env: { CLASSROOM_GROUP_1_PROVIDER: 'arbitrary-provider' },
  }), /not supported/);
});

test('rejects missing URLs, non-HTTPS URLs, credentials, and unapproved hosts', () => {
  for (const meetingUrl of [
    '',
    'http://meet.example.edu/session/abc',
    'https://user:pass@meet.example.edu/session/abc',
    'https://attacker.example/session/abc',
  ]) {
    assert.throws(() => resolveClassroomProviderRoute({
      gradeClass: '9/1',
      env: { ...allowedEnv, CLASSROOM_HEHLLO_MEETING_URL: meetingUrl },
    }));
  }
});

test('does not allow a hosted provider to route without an administrator host allowlist', () => {
  assert.throws(() => resolveClassroomProviderRoute({
    gradeClass: '9/1',
    env: {
      CLASSROOM_GROUP_1_PROVIDER: 'hehllo',
      CLASSROOM_HEHLLO_MEETING_URL: 'https://meet.example.edu/session/abc',
    },
  }), /allowlisted/);
});
