const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const OTP = '847291';

function dummyEnv(nodeEnv) {
  return {
    ...process.env,
    NODE_ENV: nodeEnv,
    DATABASE_URL: process.env.DATABASE_URL || 'mysql://u:p@127.0.0.1:3306/scosha',
    JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || 'test-access-secret-16',
    JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-16',
    LOG_LEVEL: 'info',
  };
}

function runOtpLogProbe(nodeEnv) {
  const script = `
    const logger = require('./src/utils/logger');
    const messages = [];
    logger.info = (msg) => { messages.push(String(msg)); };
    const { logDevEmailOtp, logDevPhoneOtp, canLogDevOtp } = require('./src/utils/devOtpLog');
    logDevEmailOtp('secret-user@example.com', '${OTP}');
    logDevPhoneOtp('15551234567', '${OTP}');
    process.stdout.write(JSON.stringify({ canLog: canLogDevOtp(), messages }));
  `;
  return spawnSync(process.execPath, ['-e', script], {
    cwd: BACKEND_ROOT,
    env: dummyEnv(nodeEnv),
    encoding: 'utf8',
  });
}

test('OTP is not logged when NODE_ENV=production', () => {
  const result = runOtpLogProbe('production');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.canLog, false);
  assert.deepEqual(payload.messages, []);
  assert.equal(result.stdout.includes(OTP), false);
  assert.doesNotMatch(result.stderr, new RegExp(OTP));
});

test('OTP is logged only in development', () => {
  const result = runOtpLogProbe('development');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.canLog, true);
  assert.equal(payload.messages.length, 2);
  assert.match(payload.messages[0], /\[DEV OTP\]/);
  assert.match(payload.messages[1], /\[DEV PHONE OTP\]/);
  assert.equal(payload.messages.join('\n').includes(OTP), true);
});

test('OTP is not logged when NODE_ENV=test', () => {
  const result = runOtpLogProbe('test');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.canLog, false);
  assert.deepEqual(payload.messages, []);
});

test('auth service does not write OTP codes to the log without the dev gate', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../services/auth.service.js'), 'utf8');
  assert.doesNotMatch(source, /logger\.(info|warn|error|debug)\([^)]*\[DEV (PHONE )?OTP\]/);
  assert.match(source, /logDevEmailOtp/);
  assert.match(source, /logDevPhoneOtp/);
});

test('backend source never logs reset tokens', () => {
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) files.push(full);
    }
  }
  walk(path.resolve(__dirname, '..'));
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      source,
      /(?:console|logger)\.(?:log|info|warn|error|debug)\([^)]*reset(?:Password)?Token/,
      file
    );
  }
});
