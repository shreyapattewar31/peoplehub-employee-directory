import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import express from 'express';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({
  client_email: 'push@peoplehub-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  project_id: 'peoplehub-test',
});

const { createMeRouter } = await import('../src/routes/me.js');
const { createErrorHandler } = await import('../src/middleware/errorHandler.js');
const { isFcmConfigured, notifyUser } = await import('../src/fcm.js');

const employee = { id: 7, employee_id: 7, name: 'Jordan Lee', email: 'jordan@example.com', role: 'user', status: 'active' };

function createMockDatabase(results = []) {
  const calls = [];
  const queue = [...results];

  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      const result = queue.shift();
      if (result instanceof Error) throw result;
      if (!result) throw new Error(`Unexpected database query: ${sql}`);
      return result;
    },
  };
}

async function withServer(database, run) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use((req, res, next) => {
    req.user = employee;
    next();
  });
  app.use('/api/me', createMeRouter(database));
  app.use(createErrorHandler(database));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('device token registration upserts the token for the signed-in account', async () => {
  const database = createMockDatabase([[{ affectedRows: 1 }]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/me/device-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'fcm-token-1', platform: 'android' }),
    });
    assert.equal(response.status, 201);
    assert.match(database.calls[0].sql, /INSERT INTO device_tokens/);
    assert.match(database.calls[0].sql, /ON DUPLICATE KEY UPDATE/);
    assert.deepEqual(database.calls[0].params, [7, 'fcm-token-1', 'android']);
  });
});

test('device token registration rejects a missing token', async () => {
  const database = createMockDatabase();
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/me/device-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'android' }),
    });
    assert.equal(response.status, 400);
    assert.equal(database.calls.length, 0);
  });
});

test('device token removal is scoped to the signed-in account', async () => {
  const database = createMockDatabase([[{ affectedRows: 1 }]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/me/device-token`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'fcm-token-1' }),
    });
    assert.equal(response.status, 204);
    assert.match(database.calls[0].sql, /DELETE FROM device_tokens WHERE user_id = \? AND token = \?/);
    assert.deepEqual(database.calls[0].params, [7, 'fcm-token-1']);
  });
});

test('notifyUser sends FCM HTTP v1 messages and prunes unregistered tokens', async () => {
  assert.equal(isFcmConfigured(), true);
  const database = createMockDatabase([
    [[{ token: 'good-token' }, { token: 'stale-token' }]],
    [{ affectedRows: 1 }],
  ]);
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    if (url === 'https://oauth2.googleapis.com/token') {
      return { ok: true, status: 200, json: async () => ({ access_token: 'oauth-token', expires_in: 3600 }) };
    }
    const stale = JSON.parse(options.body).message.token === 'stale-token';
    return { ok: !stale, status: stale ? 404 : 200, json: async () => ({}) };
  };

  const result = await notifyUser(
    database,
    7,
    { title: 'Leave approved', body: 'casual leave was approved.', data: { type: 'leave_decision', leaveId: '3' } },
    { fetchImpl },
  );

  assert.equal(result.sent, 1);
  assert.deepEqual(result.invalid, ['stale-token']);
  const sends = requests.filter((request) => request.url.includes('messages:send'));
  assert.equal(sends.length, 2);
  assert.equal(sends[0].url, 'https://fcm.googleapis.com/v1/projects/peoplehub-test/messages:send');
  assert.equal(sends[0].options.headers.Authorization, 'Bearer oauth-token');
  const message = JSON.parse(sends[0].options.body).message;
  assert.equal(message.notification.title, 'Leave approved');
  assert.equal(message.data.type, 'leave_decision');
  assert.equal(message.android.priority, 'high');
  assert.match(database.calls[1].sql, /DELETE FROM device_tokens/);
  assert.deepEqual(database.calls[1].params, [7, 'stale-token']);
});

test('notifyUser skips delivery when the account has no registered devices', async () => {
  const database = createMockDatabase([[[]]]);
  let fetchCalls = 0;
  const result = await notifyUser(database, 7, { title: 'x', body: 'y' }, {
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  assert.equal(result.skipped, true);
  assert.equal(result.sent, 0);
  assert.equal(fetchCalls, 0);
});