import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createRateLimiters } from '../src/middleware/rateLimiters.js';
import { runMigrations as runGranularPermissionsMigrations } from '../migrations/008_granularPermissions.js';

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

async function withServer(database, run, user) {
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
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

const admin = { id: 1, name: 'Test Admin', email: 'admin@example.com', role: 'admin' };

const leaveRow = {
  id: 3,
  employee_id: 7,
  employee_name: 'Jordan Lee',
  leave_type: 'casual',
  start_date: '2026-12-01',
  end_date: '2026-12-03',
  status: 'approved',
};

const punchRow = {
  id: 11,
  employee_id: 7,
  employee_name: 'Jordan Lee',
  punch_type: 'in',
  occurred_at: new Date('2026-12-03T02:00:00Z'),
  work_date: '2026-12-03',
};

test('deleting a leave request removes it and records the deletion', async () => {
  const database = createMockDatabase([
    [[leaveRow]],
    [{ affectedRows: 1 }],
    [{}],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave/3`, { method: 'DELETE' });

    assert.equal(response.status, 204);
    assert.match(database.calls[1].sql, /DELETE FROM leave_requests/);
    assert.deepEqual(database.calls[1].params, [3]);
    assert.match(database.calls[2].sql, /INSERT INTO audit_logs/);
    assert.equal(database.calls[2].params[3], 'leave.deleted');
    assert.equal(JSON.parse(database.calls[2].params[7]).leaveRequestId, 3);
  }, admin);
});

test('deleting a missing leave request returns 404', async () => {
  const database = createMockDatabase([[[]]]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave/999`, { method: 'DELETE' });

    assert.equal(response.status, 404);
    assert.equal(database.calls.length, 1);
  }, admin);
});

test('deleting a leave request validates the ID before database work', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave/abc`, { method: 'DELETE' });

    assert.equal(response.status, 400);
    assert.equal(database.calls.length, 0);
  }, admin);
});

test('HR cannot delete leave requests by default', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave/3`, { method: 'DELETE' });

    assert.equal(response.status, 403);
    assert.equal(database.calls.length, 0);
  }, { ...admin, id: 2, role: 'hr' });
});

test('deleting an attendance punch removes it and records the deletion', async () => {
  const database = createMockDatabase([
    [[punchRow]],
    [{ affectedRows: 1 }],
    [{}],
  ]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/attendance/11`, { method: 'DELETE' });

    assert.equal(response.status, 204);
    assert.match(database.calls[1].sql, /DELETE FROM attendance_punches/);
    assert.deepEqual(database.calls[1].params, [11]);
    assert.equal(database.calls[2].params[3], 'attendance.punch_deleted');
    assert.equal(JSON.parse(database.calls[2].params[7]).punchType, 'in');
  }, admin);
});

test('deleting a missing attendance punch returns 404', async () => {
  const database = createMockDatabase([[[]]]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/attendance/999`, { method: 'DELETE' });

    assert.equal(response.status, 404);
    assert.equal(database.calls.length, 1);
  }, admin);
});

test('managers cannot delete attendance punches', async () => {
  const database = createMockDatabase([]);

  await withServer(database, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/attendance/11`, { method: 'DELETE' });

    assert.equal(response.status, 403);
    assert.equal(database.calls.length, 0);
  }, { ...admin, id: 2, role: 'manager' });
});

test('directory actions are enforced per granular permission', async () => {
  const user = { ...admin, id: 2, role: 'hr', permissions: ['directory:read', 'directory:create'] };

  const createDatabase = createMockDatabase([]);
  await withServer(createDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/employees`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    // Validation fails (400), proving the create guard passed without directory:update/delete.
    assert.equal(response.status, 400);
    assert.equal(createDatabase.calls.length, 0);
  }, user);

  for (const [method, path] of [['PUT', '/api/employees/1'], ['DELETE', '/api/employees/1']]) {
    const database = createMockDatabase([]);
    await withServer(database, async (baseUrl) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(response.status, 403);
      assert.equal(database.calls.length, 0);
    }, user);
  }
});

test('saved permission overrides replace the role defaults for enforcement', async () => {
  const user = { ...admin, id: 2, role: 'hr', permissions: ['leave:read'] };

  const readDatabase = createMockDatabase([[[{ total: 0 }]], [[]]]);
  await withServer(readDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave`);
    assert.equal(response.status, 200);
  }, user);

  const decideDatabase = createMockDatabase([]);
  await withServer(decideDatabase, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/admin/workforce/leave/3/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approved' }),
    });
    assert.equal(response.status, 403);
    assert.equal(decideDatabase.calls.length, 0);
  }, user);
});

test('migration 008 expands legacy permission keys in saved overrides', async () => {
  const updates = [];
  const connection = {
    async query(sql, params) {
      if (sql.startsWith('SELECT role, permissions')) {
        return [[
          { role: 'hr', permissions: ['directory:write', 'workforce:read', 'chat:read'] },
          { role: 'manager', permissions: JSON.stringify(['workforce:approve', 'onboarding:review']) },
          { role: 'assistant', permissions: ['directory:read'] },
          { role: 'director', permissions: ['legacy:gone', 'settings:read'] },
        ]];
      }
      if (sql.startsWith('UPDATE role_permissions')) {
        updates.push(params);
        return [{}];
      }
      if (sql.startsWith('INSERT INTO schema_migrations')) {
        return [{}];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  await runGranularPermissionsMigrations(connection);

  assert.equal(updates.length, 3);
  assert.deepEqual(JSON.parse(updates[0][0]), ['directory:create', 'directory:update', 'directory:delete', 'attendance:read', 'leave:read', 'chat:read']);
  assert.equal(updates[0][1], 'hr');
  assert.deepEqual(JSON.parse(updates[1][0]), ['leave:approve', 'onboarding:verify', 'onboarding:approve']);
  assert.deepEqual(JSON.parse(updates[2][0]), ['settings:read']);
});