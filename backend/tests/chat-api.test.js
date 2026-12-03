import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

const { createMeRouter } = await import('../src/routes/me.js');
const { createAdminWorkforceRouter } = await import('../src/routes/adminWorkforce.js');
const { createErrorHandler } = await import('../src/middleware/errorHandler.js');

const employeeUser = { id: 7, employee_id: 7, name: 'Jordan Lee', role: 'user' };
const adminUser = { id: 1, employee_id: null, name: 'Admin', role: 'admin' };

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

async function withServer(database, run, { user = employeeUser, admin = false } = {}) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use((req, res, next) => {
    req.user = user;
    next();
  });
  if (admin) {
    app.use('/api/admin/workforce', createAdminWorkforceRouter(database));
  } else {
    app.use('/api/me', createMeRouter(database));
  }
  app.use(createErrorHandler(database));
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const thread = [
  { id: 1, sender_role: 'admin', sender_user_id: 1, body: 'Welcome aboard.', created_at: new Date('2026-12-01T09:00:00Z') },
  { id: 2, sender_role: 'employee', sender_user_id: 7, body: 'Thank you!', created_at: new Date('2026-12-01T09:05:00Z') },
];

test('employee chat thread is scoped to the linked employee and flags own messages', async () => {
  const database = createMockDatabase([[thread]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/me/messages`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(database.calls[0].params, [7]);
    assert.equal(body.data.length, 2);
    assert.equal(body.data[0].mine, false);
    assert.equal(body.data[1].mine, true);
    assert.equal(body.data[1].senderRole, 'employee');
  });
});

test('employee message is stored with the employee sender role', async () => {
  const database = createMockDatabase([
    [{ affectedRows: 1, insertId: 5 }],
    [[{ id: 5, sender_role: 'employee', sender_user_id: 7, body: 'Hello', created_at: new Date() }]],
  ]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/me/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: '  Hello  ' }),
    });
    assert.equal(response.status, 201);
    assert.match(database.calls[0].sql, /INSERT INTO chat_messages/);
    assert.match(database.calls[0].sql, /'employee'/);
    assert.deepEqual(database.calls[0].params, [7, 7, 'Hello']);
    const body = await response.json();
    assert.equal(body.data.mine, true);
  });
});

test('employee message rejects an empty body before touching the database', async () => {
  const database = createMockDatabase();
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/me/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: '   ' }),
    });
    assert.equal(response.status, 400);
    assert.equal(database.calls.length, 0);
  });
});

test('administrator reads a specific employee thread', async () => {
  const database = createMockDatabase([[[{ id: 7 }]], [thread], [{ affectedRows: 1 }]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/admin/workforce/employees/7/messages`);
    assert.equal(response.status, 200);
    assert.deepEqual(database.calls[1].params, [7]);
    const body = await response.json();
    assert.equal(body.data[0].mine, true);
    assert.equal(body.data[1].mine, false);
    assert.match(database.calls[2].sql, /UPDATE chat_messages SET read_at/);
    assert.deepEqual(database.calls[2].params, [7]);
  }, { user: adminUser, admin: true });
});

test('administrator message is stored with the admin sender role', async () => {
  const database = createMockDatabase([
    [[{ id: 7 }]],
    [{ affectedRows: 1, insertId: 9 }],
    [[{ id: 9, sender_role: 'admin', sender_user_id: 1, body: 'Noted.', created_at: new Date() }]],
  ]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/admin/workforce/employees/7/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Noted.' }),
    });
    assert.equal(response.status, 201);
    assert.match(database.calls[1].sql, /'admin'/);
    assert.deepEqual(database.calls[1].params, [7, 1, 'Noted.']);
  }, { user: adminUser, admin: true });
});

test('administrator chat returns 404 for an unknown employee', async () => {
  const database = createMockDatabase([[[]]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/admin/workforce/employees/999/messages`);
    assert.equal(response.status, 404);
  }, { user: adminUser, admin: true });
});

test('administrator inbox lists threads with unread counts and total', async () => {
  const rows = [
    { employee_id: 7, employee_name: 'Jordan Lee', employee_email: 'jordan@example.com', last_body: 'Thank you!', last_created_at: new Date('2026-12-01T09:05:00Z'), last_sender_role: 'employee', unread_count: 2 },
    { employee_id: 8, employee_name: 'Sam Ray', employee_email: 'sam@example.com', last_body: 'Noted.', last_created_at: new Date('2026-12-01T08:00:00Z'), last_sender_role: 'admin', unread_count: 0 },
  ];
  const database = createMockDatabase([[rows]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/admin/workforce/messages/threads`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.length, 2);
    assert.equal(body.data[0].employeeId, 7);
    assert.equal(body.data[0].unreadCount, 2);
    assert.equal(body.data[0].lastSenderRole, 'employee');
    assert.equal(body.data[1].unreadCount, 0);
    assert.equal(body.unreadTotal, 2);
    assert.match(database.calls[0].sql, /unread_count/);
    assert.match(database.calls[0].sql, /read_at IS NULL/);
  }, { user: adminUser, admin: true });
});

test('inbox threads reject a role without chat:read before querying', async () => {
  const database = createMockDatabase();
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/admin/workforce/messages/threads`);
    assert.equal(response.status, 403);
    assert.equal(database.calls.length, 0);
  }, { user: { id: 9, employee_id: 9, name: 'Pat', role: 'user' }, admin: true });
});

test('assistant with chat:read can list threads but the query is read-only', async () => {
  const database = createMockDatabase([[[]]]);
  await withServer(database, async (base) => {
    const response = await fetch(`${base}/api/admin/workforce/messages/threads`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.data, []);
    assert.equal(body.unreadTotal, 0);
  }, { user: { id: 5, employee_id: null, name: 'Ava Assistant', role: 'assistant' }, admin: true });
});