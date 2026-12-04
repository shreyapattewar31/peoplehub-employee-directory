import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createRateLimiters } from '../src/middleware/rateLimiters.js';
import { permissionsForRole } from '../src/permissions.js';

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

function putPermissions(baseUrl, role, permissions) {
  return fetch(`${baseUrl}/api/admin/users/roles/${role}/permissions`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ permissions }),
  });
}

test('saving a custom permission set persists it and returns the customized entry', async () => {
  const database = createMockDatabase([
    [{}],
    [{}],
    [[{ role: 'hr', permissions: '["directory:read","chat:read"]' }]],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await putPermissions(baseUrl, 'hr', ['directory:read', 'chat:read']);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.data.permissions, ['directory:read', 'chat:read']);
    assert.equal(body.data.customized, true);
    assert.deepEqual(body.data.defaultPermissions, permissionsForRole('hr'));
    assert.match(database.calls[0].sql, /INSERT INTO role_permissions/);
    assert.deepEqual(JSON.parse(database.calls[0].params[1]), ['directory:read', 'chat:read']);
    assert.equal(database.calls[1].params[3], 'role.permissions_updated');
  });
});

test('a saved override changes what the API enforces for that role', async () => {
  const stripped = createMockDatabase([]);
  await withServer(stripped, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/messages/threads`);
    assert.equal(response.status, 403);
    assert.equal(stripped.calls.length, 0);
  }, { ...admin, id: 2, role: 'hr', permissions: ['directory:read'] });

  const granted = createMockDatabase([[[]]]);
  await withServer(granted, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/messages/threads`);
    assert.equal(response.status, 200);
  }, { ...admin, id: 2, role: 'hr', permissions: ['chat:read'] });
});

test('the administrator role cannot lose users:manage', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await putPermissions(baseUrl, 'admin', ['directory:read']);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /Manage team access/i);
    assert.equal(database.calls.length, 0);
  });
});

test('unknown permission keys are rejected before database work', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await putPermissions(baseUrl, 'hr', ['directory:read', 'not:a:permission']);
    assert.equal(response.status, 400);
    assert.ok((await response.json()).errors.permissions);
    assert.equal(database.calls.length, 0);
  });
});

test('the employee role is not editable through the staff permission API', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await putPermissions(baseUrl, 'user', ['directory:read']);
    assert.equal(response.status, 400);
    assert.equal(database.calls.length, 0);
  });
});

test('resetting a role removes the override and restores built-in defaults', async () => {
  const database = createMockDatabase([
    [{ affectedRows: 1 }],
    [{}],
    [[]],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/users/roles/hr/permissions`, { method: 'DELETE' });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.data.customized, false);
    assert.deepEqual(body.data.permissions, permissionsForRole('hr'));
    assert.match(database.calls[0].sql, /DELETE FROM role_permissions/);
    assert.equal(database.calls[1].params[3], 'role.permissions_reset');
  });
});

test('roles without users:manage cannot edit permissions', async () => {
  for (const role of ['director', 'hr', 'manager', 'assistant', 'user']) {
    const database = createMockDatabase([]);
    await withServer(database, async (baseUrl) => {
      const response = await putPermissions(baseUrl, 'hr', ['directory:read']);
      assert.equal(response.status, 403);
      assert.equal(database.calls.length, 0);
    }, { ...admin, id: 2, role });
  }
});