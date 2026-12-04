const schemaRef = (name) => ({ $ref: `#/components/schemas/${name}` });
const parameterRef = (name) => ({ $ref: `#/components/parameters/${name}` });
const responseRef = (name) => ({ $ref: `#/components/responses/${name}` });

const dataSchema = (name) => ({
  type: 'object',
  required: ['data'],
  properties: { data: schemaRef(name) },
});

const jsonResponse = (description, responseSchema, headers) => ({
  description,
  ...(headers ? { headers } : {}),
  content: { 'application/json': { schema: responseSchema } },
});

const jsonBody = (requestSchema, description = 'Request body') => ({
  required: true,
  description,
  content: { 'application/json': { schema: requestSchema } },
});

const createdJsonResponse = (...args) => ({ 201: jsonResponse(...args) });

const errorStatusNames = {
  400: 'BadRequest',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'NotFound',
  409: 'Conflict',
  410: 'Gone',
  413: 'PayloadTooLarge',
  429: 'TooManyRequests',
  502: 'BadGateway',
  503: 'ServiceUnavailable',
};

const withErrors = (success, ...statuses) => ({
  ...(success.description ? { 200: success } : success),
  ...Object.fromEntries(statuses.map((status) => [status, responseRef(errorStatusNames[status])])),
});

const operation = (summary, tag, options = {}) => ({
  summary,
  description: options.description || summary,
  tags: [tag],
  ...(options.security ? { security: options.security } : {}),
  ...(options.parameters ? { parameters: options.parameters } : {}),
  ...(options.requestBody ? { requestBody: options.requestBody } : {}),
  responses: options.responses,
});

const sessionSecurity = [{ sessionCookie: [] }];
const draftSecurity = [{ onboardingCookie: [] }];
const webhookSecurity = [{ webhookBearer: [] }];

const turnstileSchema = {
  type: 'object',
  required: ['cf-turnstile-response'],
  properties: {
    'cf-turnstile-response': {
      type: 'string',
      minLength: 1,
      maxLength: 2048,
      description: 'A fresh Cloudflare Turnstile token from the browser widget.',
    },
  },
};

const withTurnstile = (name) => ({
  allOf: [schemaRef(name), turnstileSchema],
});

const employeeProperties = {
  name: { type: 'string', minLength: 1, maxLength: 100 },
  email: { type: 'string', format: 'email', maxLength: 255 },
  phone: {
    type: 'string',
    maxLength: 20,
    description: 'Phone number containing 7–15 digits; +, parentheses, spaces, dots, and hyphens are allowed.',
  },
  department: { type: 'string', minLength: 1, maxLength: 100 },
  designation: { type: 'string', minLength: 1, maxLength: 100 },
  salary: {
    description: 'Salary from 0 to 9,999,999,999.99 with at most two decimal places.',
    oneOf: [
      { type: 'number', minimum: 0, maximum: 9999999999.99 },
      { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$' },
    ],
  },
  joining_date: { type: 'string', format: 'date', description: 'Calendar date in YYYY-MM-DD format.' },
};

const dateRangeParameters = [
  parameterRef('DateFrom'),
  parameterRef('DateTo'),
  parameterRef('SingleDate'),
];

export const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'PeopleHub API',
    version: '1.0.0',
    description: [
      'REST API for PeopleHub employee onboarding, directory administration, attendance, and leave management.',
      '',
      'Protected endpoints use HttpOnly cookies. Sign in or create an onboarding draft through Swagger UI in this browser so requests reuse `peoplehub_session` or `peoplehub_onboarding` automatically; do not paste cookie values into the Authorize dialog.',
      '',
      'Endpoints marked with Cloudflare Turnstile require `cf-turnstile-response`. Onboarding documents are uploaded directly to Cloudinary using the signed parameters returned by the sign endpoint; they are not uploaded through PeopleHub.',
      '',
      'Business dates and attendance ranges use the server `APP_TIMEZONE`. Database timestamps are returned as UTC ISO-8601 strings.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'Current PeopleHub origin' }],
  tags: [
    { name: 'Health', description: 'Service and database health.' },
    { name: 'Authentication', description: 'Administrator and employee sessions.' },
    { name: 'Onboarding', description: 'Public employee drafts, private document uploads, activation, and the legacy Google Forms webhook.' },
    { name: 'My Workspace', description: 'The signed-in employee’s own profile, attendance, and leave.' },
    { name: 'Employees', description: 'Administrator-only employee directory management.' },
    { name: 'Audit Logs', description: 'Administrator-only activity history.' },
    { name: 'Administration', description: 'Administrator settings, email, logs, and backups.' },
    { name: 'Onboarding Review', description: 'Administrator document verification and employee approval.' },
    { name: 'Workforce Administration', description: 'Administrator attendance and leave oversight.' },
    { name: 'Team Access', description: 'Staff accounts, roles, and the permission catalog. Requires the users:manage permission.' },
  ],
  paths: {
    '/api/health': {
      get: operation('Check API and database health', 'Health', {
        responses: withErrors(
          jsonResponse('The API can reach its database.', { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ['ok'] } } }),
          503,
        ),
      }),
    },

    '/api/auth/register': {
      post: operation('Create the first administrator', 'Authentication', {
        description: 'Creates the first administrator and a session. Once any account exists, standard registration is disabled and employees must use approved onboarding. Rate limit: 20 requests per 15 minutes.',
        requestBody: jsonBody(withTurnstile('RegistrationInput')),
        responses: withErrors(
          createdJsonResponse('Administrator created; the response also sets the session cookie.', dataSchema('User'), {
            'Set-Cookie': { description: 'HttpOnly PeopleHub session cookie.', schema: { type: 'string' } },
          }),
          400, 403, 409, 410, 429, 502,
        ),
      }),
    },
    '/api/auth/login': {
      post: operation('Sign in to a portal', 'Authentication', {
        description: 'Signs in an active administrator or approved employee. Use `portal: admin` or `portal: employee` to prevent cross-portal access. Rate limit: 20 requests per 15 minutes.',
        requestBody: jsonBody(withTurnstile('LoginInput')),
        responses: withErrors(
          jsonResponse('Signed in; the response also sets the session cookie.', dataSchema('User'), {
            'Set-Cookie': { description: 'HttpOnly PeopleHub session cookie.', schema: { type: 'string' } },
          }),
          400, 401, 403, 429, 502,
        ),
      }),
    },
    '/api/auth/me': {
      get: operation('Get the current session user', 'Authentication', {
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Current user.', dataSchema('User')), 401, 403),
      }),
    },
    '/api/auth/logout': {
      post: operation('Sign out', 'Authentication', {
        description: 'Deletes the current session when present and always clears the session cookie.',
        responses: {
          204: {
            description: 'Signed out.',
            headers: { 'Set-Cookie': { description: 'Expired session cookie.', schema: { type: 'string' } } },
          },
        },
      }),
    },

    '/api/onboarding/applications': {
      post: operation('Create an onboarding draft', 'Onboarding', {
        description: 'Creates a cookie-protected employee draft. An administrator must already exist. No employee account or session is created. Rate limit: 120 requests per 15 minutes.',
        requestBody: jsonBody({ type: 'object', required: ['profile'], properties: { profile: schemaRef('OnboardingProfileInput') } }),
        responses: withErrors(
          createdJsonResponse('Draft created; the response also sets the onboarding cookie.', dataSchema('DraftApplication'), {
            'Set-Cookie': { description: 'HttpOnly onboarding draft cookie scoped to /api/onboarding.', schema: { type: 'string' } },
          }),
          400, 409, 429,
        ),
      }),
    },
    '/api/onboarding/applications/{id}': {
      parameters: [parameterRef('ApplicationId')],
      get: operation('Get an onboarding draft', 'Onboarding', {
        security: draftSecurity,
        responses: withErrors(jsonResponse('Draft profile and document status.', dataSchema('DraftApplication')), 404),
      }),
      patch: operation('Update an onboarding draft profile', 'Onboarding', {
        security: draftSecurity,
        requestBody: jsonBody({ type: 'object', required: ['profile'], properties: { profile: schemaRef('OnboardingProfilePatch') } }),
        responses: withErrors(
          jsonResponse('Updated profile.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['applicationId', 'profile'], properties: { applicationId: { type: 'string' }, profile: schemaRef('OnboardingProfileInput') } } } }),
          400, 404, 429,
        ),
      }),
    },
    '/api/onboarding/applications/{id}/documents/{type}/sign': {
      parameters: [parameterRef('ApplicationId'), parameterRef('DocumentType')],
      post: operation('Sign a private document upload', 'Onboarding', {
        description: 'Returns short-lived Cloudinary direct-upload parameters. Upload the file to Cloudinary, then call the matching complete endpoint. Supported formats: PDF, DOC, DOCX, JPG, JPEG, PNG, WebP. Rate limit: 30 requests per 15 minutes.',
        security: draftSecurity,
        requestBody: jsonBody({ type: 'object', required: ['filename'], properties: { filename: { type: 'string', minLength: 1, maxLength: 255, example: 'aadhaar.pdf' } } }),
        responses: withErrors(jsonResponse('Signed upload parameters.', dataSchema('DocumentUploadSignature')), 400, 404, 429, 502, 503),
      }),
    },
    '/api/onboarding/applications/{id}/documents/{type}/complete': {
      parameters: [parameterRef('ApplicationId'), parameterRef('DocumentType')],
      post: operation('Complete and verify a document upload', 'Onboarding', {
        description: 'Verifies the previously signed Cloudinary asset and records its metadata. Rate limit: 30 requests per 15 minutes.',
        security: draftSecurity,
        responses: withErrors(jsonResponse('Uploaded document metadata.', dataSchema('OnboardingDocument')), 400, 404, 429, 502, 503),
      }),
    },
    '/api/onboarding/applications/{id}/submit': {
      parameters: [parameterRef('ApplicationId')],
      post: operation('Submit onboarding for administrator review', 'Onboarding', {
        description: 'Requires all three documents to be uploaded. Creates a pending employee record but no user account or session, then clears the draft cookie. Rate limit: 120 requests per 15 minutes.',
        security: draftSecurity,
        requestBody: jsonBody(turnstileSchema),
        responses: withErrors(
          createdJsonResponse('Application submitted; the draft cookie is cleared.', dataSchema('SubmissionResult'), {
            'Set-Cookie': { description: 'Expired onboarding draft cookie.', schema: { type: 'string' } },
          }),
          400, 404, 409, 429, 502,
        ),
      }),
    },
    '/api/onboarding/activation': {
      get: operation('Inspect an employee activation token', 'Onboarding', {
        description: 'Returns the approved employee’s name and email for a valid, unused, unexpired activation token. Rate limit: 120 requests per 15 minutes.',
        parameters: [{ name: 'token', in: 'query', required: true, description: 'Token from the employee activation URL fragment.', schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{32,128}$' } }],
        responses: withErrors(
          jsonResponse('Activation details.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['name', 'email'], properties: { name: { type: 'string' }, email: { type: 'string', format: 'email' } } } } }),
          404, 429,
        ),
      }),
    },
    '/api/onboarding/activate': {
      post: operation('Create an approved employee account', 'Onboarding', {
        description: 'Creates an active employee account and invalidates the activation token. It does not create a session; the employee must sign in afterward. Rate limit: 120 requests per 15 minutes.',
        requestBody: jsonBody({
          allOf: [
            {
              type: 'object',
              required: ['token', 'password', 'confirmPassword'],
              properties: {
                token: { type: 'string', pattern: '^[A-Za-z0-9_-]{32,128}$' },
                password: { type: 'string', minLength: 8, maxLength: 72, description: 'At least 8 characters with a letter and a number; at most 72 UTF-8 bytes.' },
                confirmPassword: { type: 'string', minLength: 8, maxLength: 72 },
              },
            },
            turnstileSchema,
          ],
        }),
        responses: withErrors(createdJsonResponse('Employee account created; no session was created.', dataSchema('User')), 400, 404, 409, 429, 502),
      }),
    },

    '/api/onboarding/config': {
      get: operation('Get Google Forms onboarding configuration', 'Onboarding', {
        description: 'Administrator-only legacy Google Forms webhook configuration. The webhook token is private.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Onboarding integration configuration.', dataSchema('OnboardingConfig')), 401, 403),
      }),
    },
    '/api/onboarding/form-link': {
      post: operation('Save the Google Form link', 'Onboarding', {
        description: 'Administrator-only. Accepts public HTTPS Google Forms links. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(withTurnstile('FormLinkInput')),
        responses: withErrors(jsonResponse('Normalized form link.', { type: 'object', required: ['data'], properties: { data: { type: 'object', properties: { formUrl: { type: 'string', format: 'uri' } } } } }), 400, 401, 403, 429, 502),
      }),
    },
    '/api/onboarding/submissions': {
      post: operation('Receive a legacy Google Forms submission', 'Onboarding', {
        description: 'Administrator-only webhook, authorized by the private bearer token. Repeated response IDs are idempotent. Rate limit: 120 requests per 15 minutes.',
        security: webhookSecurity,
        requestBody: jsonBody({ type: 'object', required: ['responseId', 'employee'], properties: { responseId: { type: 'string', minLength: 1, maxLength: 190 }, employee: schemaRef('EmployeeInput') } }),
        responses: withErrors(
          { 200: responseRef('SubmissionSuccess'), 201: responseRef('SubmissionSuccess') },
          400, 401, 409, 429,
        ),
      }),
    },

    '/api/me': {
      get: operation('Get my employee workspace', 'My Workspace', {
        description: 'Requires a session linked to an employee. Returns only the signed-in employee’s profile and today’s attendance.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Employee workspace.', dataSchema('MeWorkspace')), 401, 403, 404),
      }),
    },
    '/api/me/attendance': {
      get: operation('Get my attendance history', 'My Workspace', {
        description: 'Requires a session linked to an employee. Use `date` for one day or `from`/`to` for an inclusive range of at most 31 days.',
        security: sessionSecurity,
        parameters: dateRangeParameters,
        responses: withErrors(jsonResponse('Attendance punches and requested range.', { type: 'object', required: ['data', 'range'], properties: { data: { type: 'array', items: schemaRef('Punch') }, range: schemaRef('DateRange') } }), 400, 401, 403),
      }),
    },
    '/api/me/attendance/punch': {
      post: operation('Punch in or punch out', 'My Workspace', {
        description: 'Requires a session linked to an employee. Geolocation accuracy must be 100 metres or better and the client timestamp must be within five minutes of server time. One punch-in and one punch-out are allowed per business day. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(schemaRef('PunchInput')),
        responses: withErrors(
          createdJsonResponse('Recorded punch and server business date.', {
            type: 'object',
            required: ['data', 'businessDate'],
            properties: {
              data: schemaRef('Punch'),
              businessDate: { type: 'string', format: 'date' },
            },
          }),
          400, 401, 403, 409, 429,
        ),
      }),
    },
    '/api/me/device-token': {
      post: operation('Register a push device token', 'My Workspace', {
        description: 'Stores the Firebase Cloud Messaging registration token of the signed-in account so leave decisions can send push notifications. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody({
          type: 'object',
          required: ['token'],
          properties: {
            token: { type: 'string', minLength: 1, maxLength: 512 },
            platform: { type: 'string', enum: ['android', 'ios', 'web'] },
          },
        }),
        responses: withErrors(
          createdJsonResponse('Device token registered.', {
            type: 'object',
            required: ['data'],
            properties: { data: { type: 'object', properties: { registered: { type: 'boolean' } } } },
          }),
          400, 401, 429,
        ),
      }),
      delete: operation('Remove a push device token', 'My Workspace', {
        description: 'Called on sign-out so the device stops receiving pushes for this account.',
        security: sessionSecurity,
        requestBody: jsonBody({
          type: 'object',
          required: ['token'],
          properties: { token: { type: 'string', minLength: 1, maxLength: 512 } },
        }),
        responses: withErrors({ 204: { description: 'Device token removed.' } }, 400, 401, 429),
      }),
    },
    '/api/me/messages': {
      get: operation('Read my chat with administrators', 'My Workspace', {
        description: 'Requires a session linked to an employee. Returns the text-only message thread between this employee and administrators, oldest first.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Chat thread.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { type: 'object', required: ['id', 'senderRole', 'body', 'createdAt', 'mine'], properties: { id: { type: 'integer' }, senderRole: { type: 'string', enum: ['employee', 'admin'] }, body: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, mine: { type: 'boolean' } } } } } }), 401, 403, 404),
      }),
      post: operation('Send a chat message to administrators', 'My Workspace', {
        description: 'Text-only message (1-2000 characters) appended to the employee-administrator thread. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody({ type: 'object', required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 2000 } } }),
        responses: withErrors(createdJsonResponse('Message sent.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['id', 'senderRole', 'body', 'createdAt', 'mine'], properties: { id: { type: 'integer' }, senderRole: { type: 'string', enum: ['employee', 'admin'] }, body: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, mine: { type: 'boolean' } } } } }), 400, 401, 403, 404, 429),
      }),
    },
    '/api/me/leave': {
      get: operation('Get my leave requests', 'My Workspace', {
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Up to 100 latest leave requests.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: schemaRef('LeaveRequest') } } }), 401, 403, 404),
      }),
      post: operation('Apply for leave', 'My Workspace', {
        description: 'Uses inclusive calendar days, with a maximum span of 365 days. Overlapping pending or approved requests are rejected. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(schemaRef('LeaveInput')),
        responses: withErrors(createdJsonResponse('Pending leave request created.', dataSchema('LeaveRequest')), 400, 401, 403, 409, 429),
      }),
    },
    '/api/me/leave/{id}/cancel': {
      parameters: [parameterRef('LeaveId')],
      post: operation('Cancel my pending leave request', 'My Workspace', {
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Cancelled leave request.', dataSchema('LeaveRequest')), 400, 401, 403, 404, 409, 429),
      }),
    },

    '/api/employees/departments': {
      get: operation('List departments', 'Employees', {
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Department names.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { type: 'string' } } } }), 401, 403),
      }),
    },
    '/api/employees': {
      get: operation('List employees', 'Employees', {
        description: 'Administrator-only, paginated employee directory with search, department filtering, and sorting.',
        security: sessionSecurity,
        parameters: [
          parameterRef('Page'),
          parameterRef('Limit'),
          { name: 'search', in: 'query', schema: { type: 'string', maxLength: 200 }, description: 'Search employee name, email, phone, department, or designation.' },
          { name: 'department', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'sortBy', in: 'query', schema: { type: 'string', enum: ['name', 'email', 'department', 'designation', 'salary', 'joining_date'], default: 'name' } },
          { name: 'sortOrder', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'], default: 'asc' } },
        ],
        responses: withErrors(jsonResponse('Employee page.', { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: schemaRef('Employee') }, pagination: schemaRef('Pagination') } }), 400, 401, 403),
      }),
      post: operation('Create an employee', 'Employees', {
        description: 'Administrator-only. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(withTurnstile('EmployeeInput')),
        responses: withErrors(
          createdJsonResponse('Employee created.', dataSchema('Employee'), { Location: { description: 'Relative URL of the new employee.', schema: { type: 'string' } } }),
          400, 401, 403, 409, 429, 502,
        ),
      }),
    },
    '/api/employees/{id}': {
      parameters: [parameterRef('EmployeeId')],
      get: operation('Get an employee', 'Employees', {
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Employee details.', dataSchema('Employee')), 400, 401, 403, 404),
      }),
      put: operation('Replace an employee', 'Employees', {
        description: 'Administrator-only full update. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(withTurnstile('EmployeeInput')),
        responses: withErrors(jsonResponse('Updated employee.', dataSchema('Employee')), 400, 401, 403, 404, 409, 429, 502),
      }),
      patch: operation('Partially update an employee', 'Employees', {
        description: 'Administrator-only partial update; only supplied employee fields are validated. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(withTurnstile('EmployeePatch')),
        responses: withErrors(jsonResponse('Updated employee.', dataSchema('Employee')), 400, 401, 403, 404, 409, 429, 502),
      }),
      delete: operation('Retire an employee', 'Employees', {
        description: 'Administrator-only soft delete that retains workforce history. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(turnstileSchema),
        responses: withErrors({ 204: { description: 'Employee retired.' } }, 400, 401, 403, 404, 429, 502),
      }),
    },
    '/api/employees/{id}/photo': {
      parameters: [parameterRef('EmployeeId')],
      get: operation('Get an employee photo', 'Employees', {
        description: 'Administrator-only. Redirects to a private image URL for cloud-backed photos or returns WebP bytes for local photos. Rate limit: 120 requests per 15 minutes.',
        security: sessionSecurity,
        responses: withErrors({
          200: { description: 'Local WebP photo.', content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
          302: { description: 'Redirect to a private cloud photo URL.', headers: { Location: { schema: { type: 'string', format: 'uri' } } } },
        }, 400, 401, 403, 404, 429),
      }),
      post: operation('Upload an employee photo', 'Employees', {
        description: 'Administrator-only. JPEG, PNG, or WebP; maximum 2 MiB; each dimension must be 128–4096 pixels. Rate limit: 30 uploads per 15 minutes.',
        security: sessionSecurity,
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['photo', 'cf-turnstile-response'],
                properties: {
                  photo: { type: 'string', format: 'binary', description: 'Employee image file.' },
                  'cf-turnstile-response': { type: 'string', minLength: 1, maxLength: 2048 },
                },
              },
            },
          },
        },
        responses: withErrors(jsonResponse('Employee with updated photo.', dataSchema('Employee')), 400, 401, 403, 404, 413, 429, 502),
      }),
      delete: operation('Delete an employee photo', 'Employees', {
        description: 'Administrator-only. Succeeds even when the employee has no photo. Rate limit: 30 uploads per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(turnstileSchema),
        responses: withErrors({ 204: { description: 'Photo removed or already absent.' } }, 400, 401, 403, 404, 429, 502),
      }),
    },

    '/api/audit-logs': {
      get: operation('List audit logs', 'Audit Logs', {
        description: 'Administrator-only paginated activity history.',
        security: sessionSecurity,
        parameters: [
          parameterRef('Page'),
          parameterRef('Limit'),
          { name: 'action', in: 'query', schema: { $ref: '#/components/schemas/AuditAction' } },
          { name: 'entityType', in: 'query', schema: { type: 'string', enum: ['account', 'employee', 'onboarding', 'attendance', 'leave', 'system'] } },
          { name: 'search', in: 'query', schema: { type: 'string', maxLength: 200 } },
        ],
        responses: withErrors(jsonResponse('Audit log page.', { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: schemaRef('AuditLog') }, pagination: schemaRef('Pagination') } }), 400, 401, 403),
      }),
    },

    '/api/admin/settings': {
      get: operation('Get administrator settings', 'Administration', {
        description: 'Returns display preferences and non-secret integration status.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Administrator settings.', dataSchema('AdminSettings')), 401, 403),
      }),
      put: operation('Update display settings', 'Administration', {
        description: 'Administrator-only. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(withTurnstile('SettingsInput')),
        responses: withErrors(jsonResponse('Saved settings.', dataSchema('AdminSettings')), 400, 401, 403, 429, 502),
      }),
    },
    '/api/admin/email/test': {
      post: operation('Send a test email', 'Administration', {
        description: 'Administrator-only. Sends through the configured server-side SMTP account. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody({
          allOf: [
            { type: 'object', required: ['to'], properties: { to: { type: 'string', format: 'email', maxLength: 255 } } },
            turnstileSchema,
          ],
        }),
        responses: withErrors(jsonResponse('Test email sent.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['sent', 'to'], properties: { sent: { type: 'boolean', enum: [true] }, to: { type: 'string', format: 'email' } } } } }), 400, 401, 403, 429, 502, 503),
      }),
    },
    '/api/admin/logs': {
      get: operation('List system logs', 'Administration', {
        description: 'Administrator-only. Rate limit: 20 requests per 15 minutes.',
        security: sessionSecurity,
        parameters: [
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 100 } },
          { name: 'level', in: 'query', schema: { type: 'string', enum: ['error', 'warn', 'info'] } },
        ],
        responses: withErrors(jsonResponse('System logs.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: schemaRef('SystemLog') } } }), 401, 403, 429),
      }),
    },
    '/api/admin/backup': {
      get: operation('Export a data backup', 'Administration', {
        description: 'Administrator-only. The `all` dataset requires JSON. Rate limit: 20 requests per 15 minutes.',
        security: sessionSecurity,
        parameters: [
          { name: 'dataset', in: 'query', schema: { type: 'string', enum: ['employees', 'audit', 'logs', 'all'], default: 'all' } },
          { name: 'format', in: 'query', schema: { type: 'string', enum: ['json', 'csv'], default: 'json' } },
        ],
        responses: withErrors({
          200: {
            description: 'Backup file.',
            headers: { 'Content-Disposition': { description: 'Attachment filename.', schema: { type: 'string' } } },
            content: {
              'application/json': { schema: { type: 'object' } },
              'text/csv': { schema: { type: 'string' } },
            },
          },
        }, 400, 401, 403, 429),
      }),
    },

    '/api/admin/onboarding/applications': {
      get: operation('List onboarding applications', 'Onboarding Review', {
        description: 'Administrator-only review queue.',
        security: sessionSecurity,
        parameters: [
          parameterRef('Page'),
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['submitted', 'draft', 'expired'], default: 'submitted' } },
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'Search email or employee name.' },
        ],
        responses: withErrors(jsonResponse('Onboarding application page.', { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: schemaRef('AdminApplicationSummary') }, pagination: schemaRef('Pagination') } }), 401, 403),
      }),
    },
    '/api/admin/onboarding/applications/{id}': {
      parameters: [parameterRef('ApplicationId')],
      get: operation('Get an onboarding application', 'Onboarding Review', {
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Application, profile, account state, and documents.', dataSchema('AdminApplication')), 401, 403, 404),
      }),
    },
    '/api/admin/onboarding/applications/{id}/documents/{type}/download': {
      parameters: [parameterRef('ApplicationId'), parameterRef('DocumentType')],
      get: operation('Download a private onboarding document', 'Onboarding Review', {
        description: 'Administrator-only. Returns a short-lived private download URL.',
        security: sessionSecurity,
        responses: withErrors({
          302: { description: 'Redirect to the private document URL.', headers: { Location: { schema: { type: 'string', format: 'uri' } } } },
        }, 400, 401, 403, 404, 503),
      }),
    },
    '/api/admin/onboarding/applications/{id}/documents/{type}/verify': {
      parameters: [parameterRef('ApplicationId'), parameterRef('DocumentType')],
      post: operation('Verify or reject a document', 'Onboarding Review', {
        description: 'Administrator-only. A rejection reason is required when `decision` is `rejected`.',
        security: sessionSecurity,
        requestBody: jsonBody({
          type: 'object',
          required: ['decision'],
          properties: {
            decision: { type: 'string', enum: ['verified', 'rejected'] },
            reason: { type: 'string', minLength: 1, maxLength: 500, description: 'Required for rejection.' },
          },
        }),
        responses: withErrors(jsonResponse('Updated application.', dataSchema('AdminApplication')), 400, 401, 403, 404),
      }),
    },
    '/api/admin/onboarding/applications/{id}/decision': {
      parameters: [parameterRef('ApplicationId')],
      post: operation('Approve or reject onboarding', 'Onboarding Review', {
        description: 'Administrator-only. Approval requires all three documents to be uploaded and verified. A successful new-employee approval returns a secure seven-day activation URL; optional SMTP failure does not undo approval.',
        security: sessionSecurity,
        requestBody: jsonBody({
          type: 'object',
          required: ['decision'],
          properties: {
            decision: { type: 'string', enum: ['approved', 'rejected'] },
            comment: { type: 'string', maxLength: 500 },
          },
        }),
        responses: withErrors(
          jsonResponse('Saved onboarding decision.', { type: 'object', required: ['data'], properties: { data: schemaRef('AdminApplication'), emailSent: { type: 'boolean' }, message: { type: 'string' } } }),
          400, 401, 403, 404, 409,
        ),
      }),
    },
    '/api/admin/onboarding/applications/{id}/activation-link': {
      parameters: [parameterRef('ApplicationId')],
      post: operation('Regenerate an employee activation link', 'Onboarding Review', {
        description: 'Administrator-only. Creates a new seven-day activation URL for an approved employee who has not created an account.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('New activation link.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['activationUrl'], properties: { activationUrl: { type: 'string', format: 'uri' } } } } }), 401, 403, 404, 409),
      }),
    },

    '/api/admin/workforce/attendance': {
      get: operation('List employee attendance and working hours', 'Workforce Administration', {
        description: 'Administrator-only. Returns raw punches plus grouped per-employee, per-business-day summaries with calculated working hours. Use `date` or an inclusive `from`/`to` range of at most 31 days.',
        security: sessionSecurity,
        parameters: [
          ...dateRangeParameters,
          { name: 'employeeId', in: 'query', schema: { type: 'integer', minimum: 1 } },
        ],
        responses: withErrors(jsonResponse('Attendance punches, grouped summary, and range.', { type: 'object', required: ['data', 'summary', 'range'], properties: { data: { type: 'array', items: schemaRef('Punch') }, summary: { type: 'array', items: schemaRef('AttendanceSummary') }, range: schemaRef('DateRange') } }), 400, 401, 403),
      }),
    },
    '/api/admin/workforce/leave': {
      get: operation('List employee leave requests', 'Workforce Administration', {
        security: sessionSecurity,
        parameters: [
          parameterRef('Page'),
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'approved', 'rejected', 'cancelled'] } },
          { name: 'employeeId', in: 'query', schema: { type: 'integer', minimum: 1 } },
        ],
        responses: withErrors(jsonResponse('Leave request page.', { type: 'object', required: ['data', 'pagination'], properties: { data: { type: 'array', items: schemaRef('LeaveRequest') }, pagination: schemaRef('Pagination') } }), 400, 401, 403),
      }),
    },
    '/api/admin/workforce/leave/{id}/decision': {
      parameters: [parameterRef('LeaveId')],
      post: operation('Approve or reject a leave request', 'Workforce Administration', {
        description: 'Administrator-only. A comment is required for rejection. Only pending requests can be decided. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(schemaRef('LeaveDecisionInput')),
        responses: withErrors(jsonResponse('Updated leave request.', dataSchema('LeaveRequest')), 400, 401, 403, 404, 409, 429),
      }),
    },
    '/api/admin/workforce/leave/{id}': {
      parameters: [parameterRef('LeaveId')],
      delete: operation('Delete a leave request', 'Workforce Administration', {
        description: 'Requires the leave:delete permission. Permanently removes a leave request in any status and records the deletion in the audit log. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        responses: withErrors({ 204: { description: 'Leave request deleted.' } }, 400, 401, 403, 404, 429),
      }),
    },
    '/api/admin/workforce/attendance/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
      delete: operation('Delete an attendance punch', 'Workforce Administration', {
        description: 'Requires the attendance:manage permission. Permanently removes a punch-in or punch-out record and records the deletion in the audit log. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        responses: withErrors({ 204: { description: 'Attendance punch deleted.' } }, 400, 401, 403, 404, 429),
      }),
    },
    '/api/admin/workforce/employees/{employeeId}/messages': {
      parameters: [{ name: 'employeeId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
      get: operation('Read an employee chat thread', 'Workforce Administration', {
        description: 'Administrator-only. Returns the text-only thread between the given employee and administrators, oldest first.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Chat thread.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: { type: 'object', required: ['id', 'senderRole', 'body', 'createdAt', 'mine'], properties: { id: { type: 'integer' }, senderRole: { type: 'string', enum: ['employee', 'admin'] }, body: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, mine: { type: 'boolean' } } } } } }), 400, 401, 403, 404),
      }),
      post: operation('Send a chat message to an employee', 'Workforce Administration', {
        description: 'Administrator-only. Text-only message (1-2000 characters) appended to the employee thread. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody({ type: 'object', required: ['body'], properties: { body: { type: 'string', minLength: 1, maxLength: 2000 } } }),
        responses: withErrors(createdJsonResponse('Message sent.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['id', 'senderRole', 'body', 'createdAt', 'mine'], properties: { id: { type: 'integer' }, senderRole: { type: 'string', enum: ['employee', 'admin'] }, body: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' }, mine: { type: 'boolean' } } } } }), 400, 401, 403, 404, 429),
      }),
    },

    '/api/admin/workforce/messages/threads': {
      get: operation('List employee conversation threads', 'Workforce Administration', {
        description: 'Requires the chat:read permission. Returns every employee conversation with its latest message and unread count, newest first, plus an unreadTotal across all threads. Opening a thread marks the employee messages as read.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Conversation threads.', { type: 'object', required: ['data', 'unreadTotal'], properties: { data: { type: 'array', items: { type: 'object', required: ['employeeId', 'employeeName', 'lastMessage', 'lastMessageAt', 'lastSenderRole', 'unreadCount'], properties: { employeeId: { type: 'integer' }, employeeName: { type: 'string' }, employeeEmail: { type: 'string' }, lastMessage: { type: 'string' }, lastMessageAt: { type: 'string', format: 'date-time' }, lastSenderRole: { type: 'string', enum: ['employee', 'admin'] }, unreadCount: { type: 'integer' } } } }, unreadTotal: { type: 'integer' } } }), 401, 403),
      }),
    },

    '/api/admin/users/roles': {
      get: operation('Get the role and permission catalog', 'Team Access', {
        description: 'Requires the users:manage permission. Returns every staff role with its granted permissions and the full permission catalog.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Role catalog and permission definitions.', { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['roles', 'permissions'], properties: { roles: { type: 'array', items: schemaRef('RoleCatalogEntry') }, permissions: { type: 'array', items: schemaRef('PermissionDefinition') } } } } }), 401, 403),
      }),
    },
    '/api/admin/users': {
      get: operation('List staff accounts', 'Team Access', {
        description: 'Requires the users:manage permission. Lists administrator and staff accounts (accounts not linked to an employee).',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Staff accounts.', { type: 'object', required: ['data'], properties: { data: { type: 'array', items: schemaRef('StaffUser') } } }), 401, 403),
      }),
      post: operation('Create a staff account', 'Team Access', {
        description: 'Requires the users:manage permission. Creates an active staff account with the chosen role. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(withTurnstile('StaffUserInput')),
        responses: withErrors(createdJsonResponse('Staff account created.', dataSchema('StaffUser')), 400, 401, 403, 409, 429, 502),
      }),
    },
    '/api/admin/users/{id}/role': {
      parameters: [parameterRef('AccountId')],
      patch: operation('Change a staff account role', 'Team Access', {
        description: 'Requires the users:manage permission. You cannot change your own role or remove the last administrator. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody(schemaRef('StaffRoleInput')),
        responses: withErrors(jsonResponse('Updated staff account.', dataSchema('StaffUser')), 400, 401, 403, 404, 409, 429),
      }),
    },
    '/api/admin/users/roles/{role}/permissions': {
      parameters: [{
        name: 'role',
        in: 'path',
        required: true,
        description: 'Staff role whose permission set is edited.',
        schema: { type: 'string', enum: ['admin', 'director', 'manager', 'hr', 'assistant'] },
      }],
      put: operation('Save a custom permission set for a role', 'Team Access', {
        description: 'Requires the users:manage permission. Replaces the role\'s granted permissions with the submitted list of known permission keys. The administrator role must keep users:manage so access can always be restored. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        requestBody: jsonBody({
          type: 'object',
          required: ['permissions'],
          properties: {
            permissions: { type: 'array', items: { type: 'string' }, description: 'Permission keys to grant this role.' },
          },
        }),
        responses: withErrors(jsonResponse('Updated role catalog entry.', dataSchema('RoleCatalogEntry')), 400, 401, 403, 409, 429),
      }),
      delete: operation('Reset a role to its built-in permissions', 'Team Access', {
        description: 'Requires the users:manage permission. Removes any custom override so the role falls back to its built-in default permissions. Rate limit: 120 mutations per 15 minutes.',
        security: sessionSecurity,
        responses: withErrors(jsonResponse('Reset role catalog entry.', dataSchema('RoleCatalogEntry')), 400, 401, 403, 429),
      }),
    },
  },
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'peoplehub_session',
        description: 'HttpOnly session cookie created by login or first-administrator registration.',
      },
      onboardingCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'peoplehub_onboarding',
        description: 'HttpOnly draft cookie created when an onboarding application is started.',
      },
      webhookBearer: {
        type: 'http',
        scheme: 'bearer',
        description: 'Private administrator Google Forms webhook token.',
      },
    },
    parameters: {
      ApplicationId: {
        name: 'id', in: 'path', required: true, description: 'Onboarding application UUID.', schema: { type: 'string', pattern: '^[a-f0-9-]{36}$' },
      },
      DocumentType: {
        name: 'type', in: 'path', required: true, description: 'Required onboarding document type.', schema: { type: 'string', enum: ['aadhaar', 'pan', 'bank_book'] },
      },
      EmployeeId: {
        name: 'id', in: 'path', required: true, description: 'Positive employee ID.', schema: { type: 'integer', minimum: 1 },
      },
      LeaveId: {
        name: 'id', in: 'path', required: true, description: 'Positive leave request ID.', schema: { type: 'integer', minimum: 1 },
      },
      AccountId: {
        name: 'id', in: 'path', required: true, description: 'Positive staff account ID.', schema: { type: 'integer', minimum: 1 },
      },
      Page: {
        name: 'page', in: 'query', description: 'Page number.', schema: { type: 'integer', minimum: 1, default: 1 },
      },
      Limit: {
        name: 'limit', in: 'query', description: 'Records per page.', schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
      },
      DateFrom: {
        name: 'from', in: 'query', description: 'Inclusive range start in YYYY-MM-DD format.', schema: { type: 'string', format: 'date' },
      },
      DateTo: {
        name: 'to', in: 'query', description: 'Inclusive range end in YYYY-MM-DD format.', schema: { type: 'string', format: 'date' },
      },
      SingleDate: {
        name: 'date', in: 'query', description: 'Single business date; sets both range bounds.', schema: { type: 'string', format: 'date' },
      },
    },
    responses: {
      SubmissionSuccess: jsonResponse('Employee imported, or an existing duplicate response returned.', { type: 'object', required: ['data'], properties: { data: schemaRef('Employee'), duplicate: { type: 'boolean' } } }),
      BadRequest: jsonResponse('Validation failed, malformed JSON, invalid Turnstile token, or another invalid request.', schemaRef('Error')),
      Unauthorized: jsonResponse('A valid session or webhook credential is required.', schemaRef('Error')),
      Forbidden: jsonResponse('The account is not allowed to use this portal or resource.', schemaRef('Error')),
      NotFound: jsonResponse('The resource was not found, is unavailable, or the activation/draft token is invalid.', schemaRef('Error')),
      Conflict: jsonResponse('The request conflicts with existing data or workflow state.', schemaRef('Error')),
      Gone: jsonResponse('This registration path is no longer available; use employee onboarding.', schemaRef('Error')),
      PayloadTooLarge: jsonResponse('The uploaded file or request body is too large.', schemaRef('Error')),
      TooManyRequests: jsonResponse('Rate limit exceeded.', schemaRef('Error')),
      BadGateway: jsonResponse('Cloudflare Turnstile, Cloudinary, or SMTP is temporarily unavailable.', schemaRef('Error')),
      ServiceUnavailable: jsonResponse('A required integration or the database is unavailable.', schemaRef('Error')),
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: { type: 'string' },
          code: { type: 'string' },
          errors: { type: 'object', additionalProperties: true, description: 'Field-level validation errors.' },
        },
      },
      User: {
        type: 'object',
        required: ['id', 'name', 'email', 'role', 'status'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['admin', 'director', 'manager', 'hr', 'assistant', 'user'] },
          roleLabel: { type: 'string', description: 'Human-readable role name.' },
          permissions: { type: 'array', items: { type: 'string' }, description: 'Permission keys granted to this role.' },
          employeeId: { type: 'integer', nullable: true },
          status: { type: 'string', enum: ['pending', 'active', 'blocked'] },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
      Employee: {
        type: 'object',
        required: ['id', 'name', 'email', 'phone', 'salary'],
        properties: {
          id: { type: 'integer' },
          ...employeeProperties,
          department: { ...employeeProperties.department, nullable: true, description: 'Null until an administrator completes the employment details.' },
          designation: { ...employeeProperties.designation, nullable: true, description: 'Null until an administrator completes the employment details.' },
          joining_date: { ...employeeProperties.joining_date, nullable: true, description: 'Null until an administrator completes the employment details.' },
          photo_public_id: { type: 'string', nullable: true },
          photo_url: { type: 'string', nullable: true, description: 'API-relative photo URL.' },
          onboarding_status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
          deleted_at: { type: 'string', format: 'date-time', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
      EmployeeInput: {
        type: 'object',
        required: ['name', 'email', 'phone', 'department', 'designation', 'salary', 'joining_date'],
        properties: employeeProperties,
        example: {
          name: 'Avery Morgan',
          email: 'avery@example.com',
          phone: '+1 415 555 0100',
          department: 'Engineering',
          designation: 'Software Engineer',
          salary: 85000,
          joining_date: '2026-11-30',
        },
      },
      EmployeePatch: {
        type: 'object', description: 'Any subset of employee fields.', properties: employeeProperties,
      },
      OnboardingProfileInput: {
        type: 'object',
        description: 'Identity details collected during onboarding. Employment details (department, designation, salary, joining date) are completed by an administrator after approval.',
        required: ['name', 'email', 'phone'],
        properties: {
          name: employeeProperties.name,
          email: employeeProperties.email,
          phone: employeeProperties.phone,
        },
      },
      OnboardingProfilePatch: {
        type: 'object',
        description: 'Any subset of onboarding identity fields; merged with the stored profile.',
        properties: {
          name: employeeProperties.name,
          email: employeeProperties.email,
          phone: employeeProperties.phone,
        },
      },
      RegistrationInput: {
        type: 'object',
        required: ['name', 'email', 'password'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          email: { type: 'string', format: 'email', maxLength: 255 },
          password: { type: 'string', minLength: 8, maxLength: 72, description: 'At least one letter and one digit; at most 72 UTF-8 bytes.' },
          registrationSource: { type: 'string', description: 'Legacy compatibility field. The value "onboarding" is rejected.' },
        },
      },
      LoginInput: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 255 },
          password: { type: 'string', minLength: 1, maxLength: 128 },
          portal: { type: 'string', enum: ['admin', 'employee'], description: 'Optional portal restriction.' },
        },
        example: { email: 'administrator@example.com', password: 'ExamplePassword123', portal: 'admin' },
      },
      DraftApplication: {
        type: 'object',
        required: ['applicationId', 'email', 'profile', 'status', 'documents'],
        properties: {
          applicationId: { type: 'string' },
          email: { type: 'string', format: 'email' },
          profile: schemaRef('OnboardingProfileInput'),
          status: { type: 'string', enum: ['draft', 'submitted', 'expired'] },
          documents: { type: 'array', items: schemaRef('OnboardingDocument') },
        },
      },
      SubmissionResult: {
        type: 'object',
        required: ['applicationId', 'status', 'message'],
        properties: {
          applicationId: { type: 'string' },
          status: { type: 'string', enum: ['submitted'] },
          message: { type: 'string' },
        },
      },
      DocumentUploadSignature: {
        type: 'object',
        required: ['cloudName', 'apiKey', 'timestamp', 'signature', 'publicId', 'resourceType', 'format'],
        properties: {
          cloudName: { type: 'string' },
          apiKey: { type: 'string' },
          timestamp: { type: 'integer' },
          signature: { type: 'string' },
          publicId: { type: 'string' },
          resourceType: { type: 'string', enum: ['image', 'raw'] },
          format: { type: 'string', enum: ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'webp'] },
          uploadPreset: { type: 'string', nullable: true },
        },
      },
      OnboardingDocument: {
        type: 'object',
        required: ['documentType', 'format', 'bytes', 'uploaded', 'verificationStatus', 'rejectionReason'],
        properties: {
          documentType: { type: 'string', enum: ['aadhaar', 'pan', 'bank_book'] },
          format: { type: 'string' },
          bytes: { type: 'integer', minimum: 0 },
          uploaded: { type: 'boolean' },
          verificationStatus: { type: 'string', enum: ['pending', 'verified', 'rejected'] },
          rejectionReason: { type: 'string' },
        },
      },
      AdminOnboardingDocument: {
        allOf: [
          schemaRef('OnboardingDocument'),
          {
            type: 'object',
            properties: {
              versionId: { type: 'string', nullable: true },
              verifiedAt: { type: 'string', format: 'date-time', nullable: true },
              downloadPath: { type: 'string', nullable: true, description: 'API-relative administrator download path.' },
            },
          },
        ],
      },
      AdminApplicationSummary: {
        type: 'object',
        required: ['applicationId', 'email', 'name', 'status', 'documentCount', 'verifiedCount'],
        properties: {
          applicationId: { type: 'string' },
          email: { type: 'string', format: 'email' },
          name: { type: 'string' },
          status: { type: 'string', enum: ['draft', 'submitted', 'expired'] },
          accountStatus: { type: 'string', enum: ['pending', 'active', 'blocked'], nullable: true },
          onboardingStatus: { type: 'string', enum: ['pending', 'approved', 'rejected'], nullable: true },
          submittedAt: { type: 'string', format: 'date-time', nullable: true },
          documentCount: { type: 'integer', minimum: 0 },
          verifiedCount: { type: 'integer', minimum: 0 },
        },
      },
      AdminApplication: {
        type: 'object',
        required: ['applicationId', 'email', 'profile', 'status', 'canActivate', 'documents'],
        properties: {
          applicationId: { type: 'string' },
          email: { type: 'string', format: 'email' },
          profile: schemaRef('OnboardingProfileInput'),
          status: { type: 'string', enum: ['draft', 'submitted', 'expired'] },
          accountStatus: { type: 'string', enum: ['pending', 'active', 'blocked'], nullable: true },
          onboardingStatus: { type: 'string', enum: ['pending', 'approved', 'rejected'], nullable: true },
          canActivate: { type: 'boolean' },
          activationUrl: { type: 'string', format: 'uri', nullable: true },
          employeeName: { type: 'string', nullable: true },
          submittedAt: { type: 'string', format: 'date-time', nullable: true },
          documents: { type: 'array', items: schemaRef('AdminOnboardingDocument') },
        },
      },
      OnboardingConfig: {
        type: 'object',
        properties: {
          token: { type: 'string', description: 'Private webhook token; do not share with employees.' },
          formUrl: { type: 'string', format: 'uri', nullable: true },
          webhookPath: { type: 'string', example: '/onboarding/submissions' },
          fields: { type: 'object', additionalProperties: true },
        },
      },
      FormLinkInput: {
        type: 'object',
        required: ['url'],
        properties: { url: { type: 'string', format: 'uri', description: 'Public HTTPS docs.google.com/forms or forms.gle URL.' } },
      },
      Punch: {
        type: 'object',
        required: ['id', 'punchType', 'occurredAt', 'workDate'],
        properties: {
          id: { type: 'integer' },
          employeeId: { type: 'integer' },
          employeeName: { type: 'string' },
          employeeEmail: { type: 'string', format: 'email' },
          punchType: { type: 'string', enum: ['in', 'out'] },
          occurredAt: { type: 'string', format: 'date-time' },
          workDate: { type: 'string', format: 'date' },
          latitude: { type: 'number', minimum: -90, maximum: 90, nullable: true },
          longitude: { type: 'number', minimum: -180, maximum: 180, nullable: true },
          accuracyM: { type: 'number', minimum: 0, maximum: 100, nullable: true },
          clientCapturedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      PunchInput: {
        type: 'object',
        required: ['type', 'geolocation'],
        properties: {
          type: { type: 'string', enum: ['in', 'out'] },
          geolocation: {
            type: 'object',
            required: ['latitude', 'longitude', 'accuracy', 'capturedAt'],
            properties: {
              latitude: { type: 'number', minimum: -90, maximum: 90 },
              longitude: { type: 'number', minimum: -180, maximum: 180 },
              accuracy: { type: 'number', minimum: 0, maximum: 100, description: 'Accuracy in metres; values above 100 are rejected.' },
              capturedAt: { type: 'string', format: 'date-time', description: 'Browser capture time within five minutes of server time.' },
            },
          },
        },
      },
      DateRange: {
        type: 'object',
        required: ['from', 'to'],
        properties: {
          from: { type: 'string', format: 'date' },
          to: { type: 'string', format: 'date' },
        },
      },
      AttendanceSummary: {
        type: 'object',
        required: ['employeeId', 'employeeName', 'workDate', 'workedSeconds', 'workedHours', 'status'],
        properties: {
          employeeId: { type: 'integer' },
          employeeName: { type: 'string' },
          employeeEmail: { type: 'string', format: 'email' },
          workDate: { type: 'string', format: 'date' },
          punchIn: { allOf: [schemaRef('Punch')], nullable: true },
          punchOut: { allOf: [schemaRef('Punch')], nullable: true },
          workedSeconds: { type: 'integer', minimum: 0 },
          workedHours: { type: 'number', minimum: 0 },
          status: { type: 'string', enum: ['complete', 'in_progress', 'incomplete'] },
        },
      },
      MeWorkspace: {
        type: 'object',
        required: ['employee', 'businessDate', 'timeZone', 'punches', 'workedSeconds', 'workedHours', 'attendanceStatus'],
        properties: {
          employee: schemaRef('Employee'),
          businessDate: { type: 'string', format: 'date' },
          timeZone: { type: 'string', example: 'UTC' },
          punches: { type: 'array', items: schemaRef('Punch') },
          workedSeconds: { type: 'integer', minimum: 0 },
          workedHours: { type: 'number', minimum: 0 },
          attendanceStatus: { type: 'string', enum: ['not_started', 'in_progress', 'complete'] },
        },
      },
      LeaveRequest: {
        type: 'object',
        required: ['id', 'employeeId', 'leaveType', 'startDate', 'endDate', 'dayCount', 'reason', 'status'],
        properties: {
          id: { type: 'integer' },
          employeeId: { type: 'integer' },
          employeeName: { type: 'string', nullable: true },
          employeeEmail: { type: 'string', format: 'email' },
          leaveType: { type: 'string', enum: ['casual', 'sick', 'earned', 'unpaid', 'other'] },
          startDate: { type: 'string', format: 'date' },
          endDate: { type: 'string', format: 'date' },
          dayCount: { type: 'integer', minimum: 1 },
          reason: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'cancelled'] },
          decisionComment: { type: 'string' },
          decidedBy: { type: 'integer', nullable: true },
          decidedAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      LeaveInput: {
        type: 'object',
        required: ['leaveType', 'startDate', 'endDate', 'reason'],
        properties: {
          leaveType: { type: 'string', enum: ['casual', 'sick', 'earned', 'unpaid', 'other'] },
          startDate: { type: 'string', format: 'date' },
          endDate: { type: 'string', format: 'date' },
          reason: { type: 'string', minLength: 3, maxLength: 1000 },
        },
      },
      LeaveDecisionInput: {
        type: 'object',
        required: ['decision'],
        properties: {
          decision: { type: 'string', enum: ['approved', 'rejected'] },
          comment: { type: 'string', maxLength: 500, description: 'Required when rejecting.' },
        },
      },
      Pagination: {
        type: 'object',
        required: ['page', 'total', 'totalPages'],
        properties: {
          page: { type: 'integer', minimum: 1 },
          limit: { type: 'integer', minimum: 1, description: 'Used by employee and audit-log pages.' },
          pageSize: { type: 'integer', minimum: 1, description: 'Used by onboarding and workforce pages.' },
          total: { type: 'integer', minimum: 0 },
          totalPages: { type: 'integer', minimum: 0 },
        },
      },
      AuditAction: {
        type: 'string',
        enum: [
          'account.registered', 'account.created', 'account.role_updated', 'auth.login', 'auth.logout', 'employee.created', 'employee.updated', 'employee.deleted',
          'settings.updated', 'onboarding.form_link_saved', 'onboarding.submitted', 'onboarding.document_verified',
          'onboarding.document_rejected', 'onboarding.approved', 'onboarding.rejected', 'onboarding.activation_link_created',
          'attendance.punched_in', 'attendance.punched_out', 'leave.requested', 'leave.cancelled', 'leave.approved',
          'leave.rejected', 'email.sent', 'data.exported',
        ],
      },
      AuditLog: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          user_id: { type: 'integer', nullable: true },
          user_name: { type: 'string' },
          user_email: { type: 'string', format: 'email' },
          action: schemaRef('AuditAction'),
          entity_type: { type: 'string', enum: ['account', 'employee', 'onboarding', 'attendance', 'leave', 'system'] },
          entity_id: { type: 'integer', nullable: true },
          summary: { type: 'string' },
          details: { type: 'object', additionalProperties: true, nullable: true },
          ip_address: { type: 'string', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
        },
      },
      AdminSettings: {
        type: 'object',
        required: ['timezone', 'dateFormat', 'timeFormat'],
        properties: {
          timezone: { type: 'string', example: 'UTC' },
          dateFormat: { type: 'string', enum: ['short', 'numeric', 'dayFirst', 'iso'] },
          timeFormat: { type: 'string', enum: ['12h', '24h'] },
          smtpConfigured: { type: 'boolean', description: 'Included by GET settings.' },
          turnstileEnabled: { type: 'boolean', description: 'Included by GET settings.' },
          imagePolicy: { type: 'object', additionalProperties: true, description: 'Included by GET settings.' },
          publicAppUrl: { type: 'string', format: 'uri', description: 'Included by GET settings.' },
          environmentTimeZone: { type: 'string', description: 'Included by GET settings.' },
        },
      },
      SettingsInput: {
        type: 'object',
        required: ['timezone', 'dateFormat', 'timeFormat'],
        properties: {
          timezone: { type: 'string', description: 'Valid IANA time zone, such as UTC or Asia/Kolkata.' },
          dateFormat: { type: 'string', enum: ['short', 'numeric', 'dayFirst', 'iso'] },
          timeFormat: { type: 'string', enum: ['12h', '24h'] },
        },
      },
      SystemLog: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          level: { type: 'string', enum: ['error', 'warn', 'info'] },
          event: { type: 'string' },
          message: { type: 'string' },
          context: { type: 'object', additionalProperties: true, nullable: true },
          user_id: { type: 'integer', nullable: true },
          ip_address: { type: 'string', nullable: true },
          created_at: { type: 'string', format: 'date-time' },
        },
      },
      StaffUser: {
        type: 'object',
        required: ['id', 'name', 'email', 'role', 'status'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          role: { type: 'string', enum: ['admin', 'director', 'manager', 'hr', 'assistant'] },
          roleLabel: { type: 'string' },
          permissions: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', enum: ['pending', 'active', 'blocked'] },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
      StaffUserInput: {
        type: 'object',
        required: ['name', 'email', 'password', 'role'],
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 100 },
          email: { type: 'string', format: 'email', maxLength: 255 },
          password: { type: 'string', minLength: 8, maxLength: 72, description: 'At least one letter and one digit; at most 72 UTF-8 bytes.' },
          role: { type: 'string', enum: ['admin', 'director', 'manager', 'hr', 'assistant'] },
        },
      },
      StaffRoleInput: {
        type: 'object',
        required: ['role'],
        properties: {
          role: { type: 'string', enum: ['admin', 'director', 'manager', 'hr', 'assistant'] },
        },
      },
      RoleCatalogEntry: {
        type: 'object',
        required: ['role', 'label', 'permissions'],
        properties: {
          role: { type: 'string', enum: ['admin', 'director', 'manager', 'hr', 'assistant'] },
          label: { type: 'string' },
          description: { type: 'string' },
          permissions: { type: 'array', items: { type: 'string' }, description: 'Currently granted permission keys (custom override or built-in default).' },
          defaultPermissions: { type: 'array', items: { type: 'string' }, description: 'Built-in default permission keys for this role.' },
          customized: { type: 'boolean', description: 'True when an administrator has saved a custom permission set for this role.' },
        },
      },
      PermissionDefinition: {
        type: 'object',
        required: ['id', 'label', 'group'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
          group: { type: 'string' },
          description: { type: 'string' },
        },
      },
    },
  },
};
