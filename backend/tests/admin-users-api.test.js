import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createRateLimiters } from '../src/middleware/rateLimiters.js';

const admin = { id: 1, name: 'Test Admin', email: 'admin@example.com', role: 'admin' };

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

async function withServer(database, run, user = admin) {
  const server = createApp(database, {
    authMiddleware: (req, res, next) => {
      req.user = user;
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

const staffRow = {
  id: 5,
  name: 'Morgan HR',
  email: 'morgan@example.com',
  role: 'hr',
  status: 'active',
  created_at: '2026-12-03 10:00:00',
  updated_at: '2026-12-03 10:00:00',
};

test('the role catalog returns built-in defaults when no overrides exist', async () => {
  const database = createMockDatabase([[[]]]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/roles`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.roles.length, 5);
    assert.equal(body.data.permissions.length, 19);
    assert.equal(body.data.roles[0].customized, false);
    assert.deepEqual(body.data.roles[0].permissions, body.data.roles[0].defaultPermissions);
    assert.match(database.calls[0].sql, /FROM role_permissions/);
  });
});

test('staff listing returns serialized accounts with permissions', async () => {
  const database = createMockDatabase([
    [[staffRow, { ...staffRow, id: 6, role: 'assistant', name: 'Avery Assistant' }]],
    [[]],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.length, 2);
    assert.equal(body.data[0].roleLabel, 'HR');
    assert.ok(body.data[0].permissions.includes('directory:create'));
    assert.match(database.calls[0].sql, /employee_id IS NULL/);
  });
});

test('creating a staff account validates the role and audits the creation', async () => {
  const database = createMockDatabase([
    [[]],
    [{ insertId: 5 }],
    [[staffRow]],
    [{}],
    [[]],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Morgan HR', email: 'morgan@example.com', password: 'Directory123', role: 'hr' }),
    });
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.data.role, 'hr');
    assert.equal(body.data.roleLabel, 'HR');
    assert.equal(database.calls[3].params[3], 'account.created');
  });
});

test('creating a staff account rejects an unknown role before database work', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Morgan HR', email: 'morgan@example.com', password: 'Directory123', role: 'superuser' }),
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.ok(body.errors.role);
    assert.equal(database.calls.length, 0);
  });
});

test('creating a staff account rejects a duplicate email', async () => {
  const database = createMockDatabase([[[{ id: 1 }]]]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Morgan HR', email: 'morgan@example.com', password: 'Directory123', role: 'hr' }),
    });

    assert.equal(response.status, 409);
    assert.equal(database.calls.length, 1);
  });
});

test('changing a staff role updates the account and records the previous role', async () => {
  const database = createMockDatabase([
    [[{ ...staffRow, role: 'manager', employee_id: null }]],
    [{}],
    [[staffRow]],
    [{}],
    [[]],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/5/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'hr' }),
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.role, 'hr');
    assert.equal(database.calls[3].params[3], 'account.role_updated');
    assert.equal(JSON.parse(database.calls[3].params[7]).previousRole, 'manager');
  });
});

test('the last administrator cannot be demoted', async () => {
  const database = createMockDatabase([
    [[{ ...staffRow, id: 2, role: 'admin', employee_id: null }]],
    [[{ total: 1 }]],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/2/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'manager' }),
    });

    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /administrator must remain/i);
    assert.equal(database.calls.length, 2);
  });
});

test('an administrator cannot change their own role', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/1/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'manager' }),
    });

    assert.equal(response.status, 409);
    assert.equal(database.calls.length, 0);
  });
});

test('team access is denied to roles without users:manage', async () => {
  for (const role of ['director', 'hr', 'manager', 'assistant', 'user']) {
    const database = createMockDatabase([]);
    await withServer(database, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/admin/users`);
      assert.equal(response.status, 403);
      assert.equal(database.calls.length, 0);
    }, { ...admin, id: 2, role });
  }
});