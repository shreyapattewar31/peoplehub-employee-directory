import { Router } from 'express';
import { pool } from '../db.js';
import { config } from '../config.js';
import { auditedTransaction } from '../audit.js';
import { isFcmConfigured, notifyUser } from '../fcm.js';
import { getBusinessDate, inclusiveDayCount, isValidDateString } from '../utils/businessDate.js';
import { toUtcIso, workedSecondsBetween } from '../utils/time.js';
import { validateId } from '../validation.js';
import { serializeMessage, validateMessageBody } from '../utils/messages.js';
import { requirePermission } from '../middleware/auth.js';

const LEAVE_STATUSES = new Set(['pending', 'approved', 'rejected', 'cancelled']);

const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function serializeAttendance(row) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    employeeEmail: row.employee_email,
    punchType: row.punch_type,
    occurredAt: toUtcIso(row.occurred_at),
    workDate: row.work_date,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    accuracyM: row.accuracy_m === null ? null : Number(row.accuracy_m),
    clientCapturedAt: toUtcIso(row.client_captured_at),
  };
}

function summarizeAttendance(punches) {
  const groups = new Map();
  for (const punch of punches) {
    const key = `${punch.employeeId}:${punch.workDate}`;
    if (!groups.has(key)) {
      groups.set(key, {
        employeeId: punch.employeeId,
        employeeName: punch.employeeName,
        employeeEmail: punch.employeeEmail,
        workDate: punch.workDate,
        punchIn: null,
        punchOut: null,
      });
    }
    const group = groups.get(key);
    if (punch.punchType === 'in') group.punchIn = punch;
    if (punch.punchType === 'out') group.punchOut = punch;
  }

  return [...groups.values()].map((group) => {
    const workedSeconds = group.punchIn && group.punchOut
      ? workedSecondsBetween(group.punchIn.occurredAt, group.punchOut.occurredAt)
      : 0;
    return {
      ...group,
      workedSeconds,
      workedHours: Number((workedSeconds / 3600).toFixed(2)),
      status: group.punchOut ? 'complete' : group.punchIn ? 'in_progress' : 'incomplete',
    };
  }).sort((a, b) => a.employeeName.localeCompare(b.employeeName) || a.workDate.localeCompare(b.workDate));
}

function serializeLeave(row) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    employeeEmail: row.employee_email,
    leaveType: row.leave_type,
    startDate: row.start_date,
    endDate: row.end_date,
    dayCount: Number(row.day_count),
    reason: row.reason,
    status: row.status,
    decisionComment: row.decision_comment || '',
    decidedBy: row.decided_by || null,
    decidedAt: toUtcIso(row.decided_at),
    createdAt: toUtcIso(row.created_at),
  };
}

function attendanceRange(query) {
  const today = getBusinessDate(new Date(), config.appTimeZone);
  const from = query.from || query.date || today;
  const to = query.to || query.date || today;

  if (!isValidDateString(from) || !isValidDateString(to) || from > to || inclusiveDayCount(from, to) > 31) {
    return null;
  }
  return { from, to };
}

export function createAdminWorkforceRouter(database = pool, {
  mutationLimiter = (req, res, next) => next(),
} = {}) {
  const router = Router();

  router.get('/attendance', requirePermission('attendance:read'), asyncHandler(async (req, res) => {
    const range = attendanceRange(req.query);
    if (!range) {
      return res.status(400).json({ error: 'Provide a valid attendance date range of no more than 31 days.' });
    }

    const employeeId = req.query.employeeId ? validateId(req.query.employeeId) : null;
    if (req.query.employeeId && !employeeId) {
      return res.status(400).json({ error: 'Employee ID must be a positive integer.' });
    }

    const conditions = ['p.work_date BETWEEN ? AND ?'];
    const params = [range.from, range.to];
    if (employeeId) {
      conditions.push('p.employee_id = ?');
      params.push(employeeId);
    }

    const [rows] = await database.query(
      `SELECT p.id, p.employee_id, p.punch_type, p.occurred_at, p.work_date,
              p.latitude, p.longitude, p.accuracy_m, p.client_captured_at,
              e.name AS employee_name, e.email AS employee_email
       FROM attendance_punches p
       INNER JOIN employees e ON e.id = p.employee_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY p.occurred_at DESC, e.name ASC`,
      params,
    );

    const punches = rows.map(serializeAttendance);
    res.json({ data: punches, summary: summarizeAttendance(punches), range });
  }));

  router.get('/leave', requirePermission('leave:read'), asyncHandler(async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 25));
    const status = LEAVE_STATUSES.has(req.query.status) ? req.query.status : '';
    const employeeId = req.query.employeeId ? validateId(req.query.employeeId) : null;
    if (req.query.employeeId && !employeeId) {
      return res.status(400).json({ error: 'Employee ID must be a positive integer.' });
    }

    const conditions = [];
    const params = [];
    if (status) {
      conditions.push('l.status = ?');
      params.push(status);
    }
    if (employeeId) {
      conditions.push('l.employee_id = ?');
      params.push(employeeId);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * pageSize;

    const [countRows] = await database.query(
      `SELECT COUNT(*) AS total FROM leave_requests l ${whereClause}`,
      params,
    );
    const [rows] = await database.query(
      `SELECT l.id, l.employee_id, l.leave_type, l.start_date, l.end_date, l.day_count,
              l.reason, l.status, l.decision_comment, l.decided_by, l.decided_at, l.created_at,
              e.name AS employee_name, e.email AS employee_email
       FROM leave_requests l
       INNER JOIN employees e ON e.id = l.employee_id
       ${whereClause}
       ORDER BY l.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset],
    );

    const total = Number(countRows[0].total);
    res.json({
      data: rows.map(serializeLeave),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  }));

  router.post('/leave/:id/decision', mutationLimiter, requirePermission('leave:approve'), asyncHandler(async (req, res) => {
    const id = validateId(req.params.id);
    const decision = req.body?.decision;
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';

    if (!id) {
      return res.status(400).json({ error: 'Invalid leave request ID.' });
    }
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or rejected.' });
    }
    if (comment.length > 500) {
      return res.status(400).json({ error: 'Decision comment cannot exceed 500 characters.' });
    }
    if (decision === 'rejected' && !comment) {
      return res.status(400).json({ error: 'A comment is required when rejecting leave.' });
    }

    const leave = await auditedTransaction(
      database,
      req.user,
      (result) => ({
        action: decision === 'approved' ? 'leave.approved' : 'leave.rejected',
        entityType: 'leave',
        entityId: result.employee_id,
        summary: `${decision === 'approved' ? 'Approved' : 'Rejected'} leave request ${id} for ${result.employee_name}.`,
        details: { leaveRequestId: id, decision, comment: comment || null },
        ipAddress: req.ip,
      }),
      async (connection) => {
        const [rows] = await connection.query(
          `SELECT l.id, l.employee_id, l.leave_type, l.start_date, l.end_date, l.day_count,
                  l.reason, l.status, l.decision_comment, l.decided_by, l.decided_at, l.created_at,
                  e.name AS employee_name, e.email AS employee_email
           FROM leave_requests l
           INNER JOIN employees e ON e.id = l.employee_id
           WHERE l.id = ?
           FOR UPDATE`,
          [id],
        );

        if (!rows[0]) {
          const error = new Error('Leave request not found.');
          error.status = 404;
          throw error;
        }
        if (rows[0].status !== 'pending') {
          const error = new Error('Only pending leave requests can be decided.');
          error.status = 409;
          throw error;
        }

        await connection.query(
          `UPDATE leave_requests
           SET status = ?, decided_by = ?, decision_comment = ?, decided_at = UTC_TIMESTAMP(6)
           WHERE id = ?`,
          [decision, req.user.id, comment || null, id],
        );

        const [updatedRows] = await connection.query(
          `SELECT l.id, l.employee_id, l.leave_type, l.start_date, l.end_date, l.day_count,
                  l.reason, l.status, l.decision_comment, l.decided_by, l.decided_at, l.created_at,
                  e.name AS employee_name, e.email AS employee_email
           FROM leave_requests l
           INNER JOIN employees e ON e.id = l.employee_id
           WHERE l.id = ?`,
          [id],
        );
        return updatedRows[0];
      },
    );

    // Awaited because serverless runtimes freeze once the response is sent.
    try {
      if (isFcmConfigured()) {
        const [userRows] = await database.query('SELECT id FROM users WHERE employee_id = ? LIMIT 1', [leave.employee_id]);
        if (userRows[0]) {
          await notifyUser(database, userRows[0].id, {
            title: decision === 'approved' ? 'Leave approved' : 'Leave rejected',
            body: `${leave.leave_type} leave (${leave.start_date} to ${leave.end_date}) was ${decision}.`,
            data: { type: 'leave_decision', leaveId: String(id), decision },
          });
        }
      }
    } catch {
      // A push delivery failure must not undo an already committed decision.
    }

    res.json({ data: serializeLeave(leave) });
  }));

  router.delete('/leave/:id', mutationLimiter, requirePermission('leave:delete'), asyncHandler(async (req, res) => {
    const id = validateId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid leave request ID.' });
    }

    await auditedTransaction(
      database,
      req.user,
      (result) => ({
        action: 'leave.deleted',
        entityType: 'leave',
        entityId: result.employee_id,
        summary: `Deleted leave request ${id} (${result.leave_type}, ${result.start_date} to ${result.end_date}) for ${result.employee_name}.`,
        details: {
          leaveRequestId: id,
          leaveType: result.leave_type,
          startDate: result.start_date,
          endDate: result.end_date,
          status: result.status,
        },
        ipAddress: req.ip,
      }),
      async (connection) => {
        const [rows] = await connection.query(
          `SELECT l.id, l.employee_id, l.leave_type, l.start_date, l.end_date, l.status,
                  e.name AS employee_name
           FROM leave_requests l
           INNER JOIN employees e ON e.id = l.employee_id
           WHERE l.id = ?
           FOR UPDATE`,
          [id],
        );
        if (!rows[0]) {
          const error = new Error('Leave request not found.');
          error.status = 404;
          throw error;
        }
        await connection.query('DELETE FROM leave_requests WHERE id = ?', [id]);
        return rows[0];
      },
    );

    return res.status(204).end();
  }));

  router.delete('/attendance/:id', mutationLimiter, requirePermission('attendance:manage'), asyncHandler(async (req, res) => {
    const id = validateId(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid attendance punch ID.' });
    }

    await auditedTransaction(
      database,
      req.user,
      (result) => ({
        action: 'attendance.punch_deleted',
        entityType: 'attendance',
        entityId: result.employee_id,
        summary: `Deleted punch-${result.punch_type} record ${id} for ${result.employee_name} on ${result.work_date}.`,
        details: {
          punchId: id,
          punchType: result.punch_type,
          workDate: result.work_date,
          occurredAt: toUtcIso(result.occurred_at),
        },
        ipAddress: req.ip,
      }),
      async (connection) => {
        const [rows] = await connection.query(
          `SELECT p.id, p.employee_id, p.punch_type, p.occurred_at, p.work_date,
                  e.name AS employee_name
           FROM attendance_punches p
           INNER JOIN employees e ON e.id = p.employee_id
           WHERE p.id = ?
           FOR UPDATE`,
          [id],
        );
        if (!rows[0]) {
          const error = new Error('Attendance punch not found.');
          error.status = 404;
          throw error;
        }
        await connection.query('DELETE FROM attendance_punches WHERE id = ?', [id]);
        return rows[0];
      },
    );

    return res.status(204).end();
  }));

  router.get('/messages/threads', requirePermission('chat:read'), asyncHandler(async (req, res) => {
    const [rows] = await database.query(
      `SELECT e.id AS employee_id, e.name AS employee_name, e.email AS employee_email,
              lm.body AS last_body, lm.created_at AS last_created_at, lm.sender_role AS last_sender_role,
              (SELECT COUNT(*) FROM chat_messages um
                WHERE um.employee_id = e.id AND um.sender_role = 'employee' AND um.read_at IS NULL) AS unread_count
       FROM employees e
       INNER JOIN chat_messages lm ON lm.id = (SELECT MAX(id) FROM chat_messages WHERE employee_id = e.id)
       WHERE e.deleted_at IS NULL
       ORDER BY lm.created_at DESC, e.name ASC
       LIMIT 200`,
    );

    const data = rows.map((row) => ({
      employeeId: row.employee_id,
      employeeName: row.employee_name,
      employeeEmail: row.employee_email,
      lastMessage: row.last_body,
      lastMessageAt: toUtcIso(row.last_created_at),
      lastSenderRole: row.last_sender_role,
      unreadCount: Number(row.unread_count),
    }));

    res.json({ data, unreadTotal: data.reduce((sum, thread) => sum + thread.unreadCount, 0) });
  }));

  router.get('/employees/:employeeId/messages', requirePermission('chat:read'), asyncHandler(async (req, res) => {
    const employeeId = validateId(req.params.employeeId);
    if (!employeeId) {
      return res.status(400).json({ error: 'Employee ID must be a positive integer.' });
    }
    const [employeeRows] = await database.query(
      'SELECT id FROM employees WHERE id = ? AND deleted_at IS NULL',
      [employeeId],
    );
    if (!employeeRows[0]) {
      return res.status(404).json({ error: 'Employee not found.' });
    }

    const [rows] = await database.query(
      `SELECT id, sender_role, sender_user_id, body, created_at
       FROM chat_messages WHERE employee_id = ? ORDER BY id ASC LIMIT 200`,
      [employeeId],
    );

    // Opening a thread marks the employee's messages as read for the inbox unread count.
    await database.query(
      `UPDATE chat_messages SET read_at = UTC_TIMESTAMP(6)
       WHERE employee_id = ? AND sender_role = 'employee' AND read_at IS NULL`,
      [employeeId],
    );

    res.json({ data: rows.map((row) => serializeMessage(row, req.user.id)) });
  }));

  router.post('/employees/:employeeId/messages', mutationLimiter, requirePermission('chat:write'), asyncHandler(async (req, res) => {
    const employeeId = validateId(req.params.employeeId);
    if (!employeeId) {
      return res.status(400).json({ error: 'Employee ID must be a positive integer.' });
    }
    const { errors, value } = validateMessageBody(req.body);
    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Validation failed.', errors });
    }
    const [employeeRows] = await database.query(
      'SELECT id FROM employees WHERE id = ? AND deleted_at IS NULL',
      [employeeId],
    );
    if (!employeeRows[0]) {
      return res.status(404).json({ error: 'Employee not found.' });
    }

    const [result] = await database.query(
      `INSERT INTO chat_messages (employee_id, sender_role, sender_user_id, body)
       VALUES (?, 'admin', ?, ?)`,
      [employeeId, req.user.id, value.body],
    );
    const [rows] = await database.query(
      `SELECT id, sender_role, sender_user_id, body, created_at FROM chat_messages WHERE id = ?`,
      [result.insertId],
    );
    return res.status(201).json({ data: serializeMessage(rows[0], req.user.id) });
  }));

  return router;
}
