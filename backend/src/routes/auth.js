import { Router } from 'express';
import { pool } from '../db.js';
import { auditedTransaction } from '../audit.js';
import { validateLogin, validateRegistration } from '../authValidation.js';
import { isStaff } from '../permissions.js';
import { effectivePermissions } from '../rolePermissions.js';
import {
  createSession,
  destroySession,
  getSessionUser,
  hashPassword,
  serializeUser,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
  sessionCookieOptions,
  verifyPassword,
} from '../auth.js';

const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

export function createAuthRouter(database = pool, authMiddleware, {
  authLimiter = (req, res, next) => next(),
  turnstileMiddleware = (req, res, next) => next(),
} = {}) {
  const router = Router();

  router.post('/register', authLimiter, turnstileMiddleware, asyncHandler(async (req, res) => {
    const { errors, value } = validateRegistration(req.body);

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Validation failed.', errors });
    }

    if (value.registrationSource === 'onboarding') {
      return res.status(410).json({ error: 'Use the direct onboarding form to create an employee account.' });
    }

    const [accountRows] = await database.query('SELECT COUNT(*) AS total FROM users');
    if (Number(accountRows[0].total) > 0) {
      return res.status(403).json({
        error: 'Employee accounts are created through the onboarding form and require administrator approval.',
        code: 'ONBOARDING_REQUIRED',
      });
    }

    const [existingUsers] = await database.query(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [value.email],
    );

    if (existingUsers.length > 0) {
      return res.status(409).json({
        error: 'An account with this email already exists.',
        errors: { email: 'An account with this email already exists.' },
      });
    }

    const passwordHash = await hashPassword(value.password);
    let account;

    try {
      const session = await auditedTransaction(
        database,
        (result) => result.user,
        (result) => ({
          action: 'account.registered',
          entityType: 'account',
          entityId: result.user.id,
          summary: `${result.user.name} registered as ${result.user.role === 'admin' ? 'administrator' : 'employee'}.`,
          details: { role: result.user.role },
          ipAddress: req.ip,
        }),
        async (connection) => {
          const [countRows] = await connection.query(
            'SELECT COUNT(*) AS total FROM users FOR UPDATE',
          );
          const role = Number(countRows[0].total) === 0 ? 'admin' : 'user';
          const [result] = await connection.query(
            'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
            [value.name, value.email, passwordHash, role],
          );
          const user = {
            id: result.insertId,
            name: value.name,
            email: value.email,
            role,
            created_at: new Date(),
            updated_at: new Date(),
          };
          const token = value.registrationSource === 'onboarding'
            ? null
            : await createSession(connection, user.id);

          return { user, token };
        },
      );

      account = session.user;
      if (session.token) {
        res.cookie(SESSION_COOKIE_NAME, session.token, {
          ...sessionCookieOptions,
          maxAge: SESSION_MAX_AGE_MS,
        });
      }
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          error: 'An account with this email already exists.',
          errors: { email: 'An account with this email already exists.' },
        });
      }
      throw error;
    }

    return res.status(201).json({
      data: serializeUser(account, await effectivePermissions(database, account.role)),
    });
  }));

  router.post('/login', authLimiter, turnstileMiddleware, asyncHandler(async (req, res) => {
    const { errors, value } = validateLogin(req.body);
    const portal = req.body?.portal;

    if (portal !== undefined && !['admin', 'employee'].includes(portal)) {
      errors.portal = 'Choose a valid sign-in portal.';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Validation failed.', errors });
    }

    const [users] = await database.query(
      'SELECT id, name, email, password_hash, role, status, created_at, updated_at FROM users WHERE email = ? LIMIT 1',
      [value.email],
    );
    const user = users[0];

    if (!user || !(await verifyPassword(value.password, user.password_hash))) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }

    if ((portal === 'admin' && !isStaff(user.role)) || (portal === 'employee' && isStaff(user.role))) {
      return res.status(403).json({
        error: portal === 'admin'
          ? 'Use the employee sign-in page for this account.'
          : 'Use the staff sign-in page for this account.',
        code: 'WRONG_PORTAL',
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        error: user.status === 'pending'
          ? 'Your account is awaiting administrator approval.'
          : 'Your account has been blocked. Contact an administrator.',
        code: user.status === 'pending' ? 'ACCOUNT_PENDING' : 'ACCOUNT_BLOCKED',
      });
    }

    const token = await auditedTransaction(
      database,
      user,
      {
        action: 'auth.login',
        entityType: 'account',
        entityId: user.id,
        summary: `${user.name} signed in.`,
        ipAddress: req.ip,
      },
      (connection) => createSession(connection, user.id),
    );

    res.cookie(SESSION_COOKIE_NAME, token, {
      ...sessionCookieOptions,
      maxAge: SESSION_MAX_AGE_MS,
    });

    return res.json({
      data: serializeUser(user, await effectivePermissions(database, user.role)),
    });
  }));

  router.get('/me', authMiddleware, asyncHandler(async (req, res) => {
    res.json({ data: serializeUser(req.user) });
  }));

  router.post('/logout', asyncHandler(async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    const user = await getSessionUser(database, token);

    if (user) {
      await auditedTransaction(
        database,
        user,
        {
          action: 'auth.logout',
          entityType: 'account',
          entityId: user.id,
          summary: `${user.name} signed out.`,
          ipAddress: req.ip,
        },
        (connection) => destroySession(connection, token),
      );
    } else {
      await destroySession(database, token);
    }

    res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions);
    return res.status(204).end();
  }));

  return router;
}
