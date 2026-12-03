import { createRequire } from 'node:module';
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db.js';
import { createAuthMiddleware, requirePermission } from './middleware/auth.js';
import { createAuditLogsRouter } from './routes/auditLogs.js';
import { createAuthRouter } from './routes/auth.js';
import { createEmployeesRouter } from './routes/employees.js';
import { createOnboardingRouter } from './routes/onboarding.js';
import { createOnboardingApplicationsRouter } from './routes/onboardingApplications.js';
import { createOnboardingReviewRouter } from './routes/onboardingReview.js';
import { createAdminRouter } from './routes/admin.js';
import { createAdminUsersRouter } from './routes/adminUsers.js';
import { createMeRouter } from './routes/me.js';
import { createAdminWorkforceRouter } from './routes/adminWorkforce.js';
import { verifyTurnstile } from './turnstile.js';
import { createRateLimiters } from './middleware/rateLimiters.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { sendMail } from './services/mail.js';
import { openapiSpec } from './swagger.js';

const require = createRequire(import.meta.url);
const clientDirectory = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
const swaggerAssets = new Map([
  ['swagger-ui.css', require.resolve('swagger-ui-dist/swagger-ui.css')],
  ['swagger-ui-bundle.js', require.resolve('swagger-ui-dist/swagger-ui-bundle.js')],
  ['swagger-ui-standalone-preset.js', require.resolve('swagger-ui-dist/swagger-ui-standalone-preset.js')],
  ['favicon-16x16.png', require.resolve('swagger-ui-dist/favicon-16x16.png')],
  ['favicon-32x32.png', require.resolve('swagger-ui-dist/favicon-32x32.png')],
]);

export function createApp(database = pool, {
  authMiddleware,
  turnstileMiddleware = verifyTurnstile,
  rateLimiters = createRateLimiters(),
  emailSender = sendMail,
} = {}) {
  const app = express();
  const authenticate = authMiddleware || createAuthMiddleware(database);

  app.disable('x-powered-by');
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));

  const swaggerHtml = swaggerUi.generateHTML(openapiSpec, {
    customSiteTitle: 'PeopleHub API Docs',
    swaggerOptions: {
      docExpansion: 'none',
      persistAuthorization: false,
      tryItOutEnabled: true,
    },
  })
    .replaceAll('./swagger-ui', '/api/swagger-ui/swagger-ui')
    .replaceAll('./favicon', '/api/swagger-ui/favicon');

  app.get('/api-docs.json', (req, res) => {
    res.set('Cache-Control', 'no-store').json(openapiSpec);
  });
  app.get(['/api-docs', '/api-docs/'], (req, res) => {
    res.set('Cache-Control', 'no-store').type('html').send(swaggerHtml);
  });
  app.use('/api/swagger-ui', swaggerUi.serve[0]);
  app.get('/api/swagger-ui/:asset', (req, res, next) => {
    const assetPath = swaggerAssets.get(req.params.asset);
    if (!assetPath) {
      next();
      return;
    }
    res.sendFile(assetPath);
  });

  app.get('/api/health', async (req, res, next) => {
    try {
      await database.query('SELECT 1');
      res.json({ status: 'ok' });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api/auth', createAuthRouter(database, authenticate, {
    authLimiter: rateLimiters.auth,
    turnstileMiddleware,
  }));
  app.use('/api/onboarding', createOnboardingApplicationsRouter(database, {
    submissionLimiter: rateLimiters.submission,
    uploadLimiter: rateLimiters.upload,
    turnstileMiddleware,
  }));
  app.use('/api/onboarding', createOnboardingRouter(database, authenticate, {
    submissionLimiter: rateLimiters.submission,
    mutationLimiter: rateLimiters.mutation,
    turnstileMiddleware,
  }));
  app.use('/api/me', authenticate, createMeRouter(database, {
    mutationLimiter: rateLimiters.mutation,
  }));
  app.use('/api/employees', authenticate, requirePermission('directory:read'), createEmployeesRouter(database, {
    mutationLimiter: rateLimiters.mutation,
    uploadLimiter: rateLimiters.upload,
    turnstileMiddleware,
  }));
  app.use('/api/audit-logs', authenticate, requirePermission('audit:read'), createAuditLogsRouter(database));
  app.use('/api/admin', authenticate, createAdminRouter(database, {
    mutationLimiter: rateLimiters.mutation,
    exportLimiter: rateLimiters.export,
    turnstileMiddleware,
    emailSender,
  }));
  app.use('/api/admin/users', authenticate, requirePermission('users:manage'), createAdminUsersRouter(database, {
    mutationLimiter: rateLimiters.mutation,
    turnstileMiddleware,
  }));
  app.use('/api/admin/onboarding', authenticate, requirePermission('onboarding:read'), createOnboardingReviewRouter(database, { emailSender }));
  app.use('/api/admin/workforce', authenticate, createAdminWorkforceRouter(database, {
    mutationLimiter: rateLimiters.mutation,
  }));
  app.use('/api', notFoundHandler);

  if (existsSync(clientDirectory)) {
    app.use(express.static(clientDirectory));
    app.get('*', (req, res) => res.sendFile(`${clientDirectory}index.html`));
  }

  app.use(notFoundHandler);
  app.use(createErrorHandler(database));

  return app;
}
