import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createRateLimiters } from '../src/middleware/rateLimiters.js';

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

async function withServer(database, run, role) {
  const server = createApp(database, {
    authMiddleware: (req, res, next) => {
      req.user = { id: 2, name: 'Staff', email: 'staff@example.com', role };
      next();
    },
    turnstileMiddleware: (req, res, next) => next(),
    rateLimiters: createRateLimiters({ enabled: false }),
  }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const json = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' };

test('managers can read the directory but cannot create employees', async () => {
  const readDatabase = createMockDatabase([[[{ total: 0 }]], [[]]]);
  await withServer(readDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/employees`);
    assert.equal(response.status, 200);
  }, 'manager');

  const writeDatabase = createMockDatabase([]);
  await withServer(writeDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/employees`, json);
    assert.equal(response.status, 403);
    assert.equal(writeDatabase.calls.length, 0);
  }, 'manager');
});

test('assistants cannot modify employees or decide leave', async () => {
  const employeeDatabase = createMockDatabase([]);
  await withServer(employeeDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/employees`, json);
    assert.equal(response.status, 403);
    assert.equal(employeeDatabase.calls.length, 0);
  }, 'assistant');

  const leaveDatabase = createMockDatabase([]);
  await withServer(leaveDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave/1/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(response.status, 403);
    assert.equal(leaveDatabase.calls.length, 0);
  }, 'assistant');
});

test('directors can read settings and exports but cannot change settings or team access', async () => {
  const settingsDatabase = createMockDatabase([[[
    { setting_key: 'admin.timezone', setting_value: 'UTC' },
    { setting_key: 'admin.date_format', setting_value: 'short' },
    { setting_key: 'admin.time_format', setting_value: '12h' },
  ]]]);
  await withServer(settingsDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/settings`);
    assert.equal(response.status, 200);
  }, 'director');

  const writeDatabase = createMockDatabase([]);
  await withServer(writeDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timezone: 'UTC', dateFormat: 'short', timeFormat: '12h' }),
    });
    assert.equal(response.status, 403);
    assert.equal(writeDatabase.calls.length, 0);
  }, 'director');

  const usersDatabase = createMockDatabase([]);
  await withServer(usersDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users`);
    assert.equal(response.status, 403);
    assert.equal(usersDatabase.calls.length, 0);
  }, 'director');
});

test('HR reads the audit log while assistants are denied', async () => {
  const hrDatabase = createMockDatabase([[[{ total: 0 }]], [[]]]);
  await withServer(hrDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/audit-logs`);
    assert.equal(response.status, 200);
  }, 'hr');

  const assistantDatabase = createMockDatabase([]);
  await withServer(assistantDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/audit-logs`);
    assert.equal(response.status, 403);
    assert.equal(assistantDatabase.calls.length, 0);
  }, 'assistant');
});

test('chat write access follows the role matrix', async () => {
  for (const role of ['manager', 'hr']) {
    const database = createMockDatabase([]);
    await withServer(database, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/admin/workforce/employees/7/messages`, json);
      // The guard passes; the empty mock then fails on the employee lookup, proving access was granted.
      assert.notEqual(response.status, 403);
    }, role);
  }

  const assistantDatabase = createMockDatabase([]);
  await withServer(assistantDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/employees/7/messages`, json);
    assert.equal(response.status, 403);
    assert.equal(assistantDatabase.calls.length, 0);
  }, 'assistant');
});