import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { openapiSpec } from '../src/swagger.js';
import { createRateLimiters } from '../src/middleware/rateLimiters.js';

const methods = ['get', 'post', 'put', 'patch', 'delete'];

function createDocumentationDatabase() {
  return {
    calls: 0,
    async query() {
      this.calls += 1;
      throw new Error('Documentation endpoints must not query the database.');
    },
  };
}

async function withServer(run) {
  const database = createDocumentationDatabase();
  const server = createApp(database, {
    turnstileMiddleware: (req, res, next) => next(),
    rateLimiters: createRateLimiters({ enabled: false }),
  }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    await run(`http://127.0.0.1:${server.address().port}`, database);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

test('OpenAPI specification covers all 62 PeopleHub API operations', () => {
  const operations = Object.values(openapiSpec.paths).flatMap((path) => (
    methods.filter((method) => path[method])
  ));

  assert.equal(openapiSpec.openapi, '3.0.3');
  assert.equal(operations.length, 62);
  assert.ok(openapiSpec.paths['/api/auth/login']);
  assert.ok(openapiSpec.paths['/api/onboarding/activate']);
  assert.ok(openapiSpec.paths['/api/me/attendance/punch']);
  assert.ok(openapiSpec.paths['/api/me/device-token']);
  assert.ok(openapiSpec.paths['/api/me/messages']);
  assert.ok(openapiSpec.paths['/api/admin/workforce/employees/{employeeId}/messages']);
  assert.ok(openapiSpec.paths['/api/admin/workforce/messages/threads']);
  assert.ok(openapiSpec.paths['/api/admin/workforce/leave/{id}/decision']);
  assert.ok(openapiSpec.paths['/api/admin/workforce/leave/{id}'].delete);
  assert.ok(openapiSpec.paths['/api/admin/workforce/attendance/{id}'].delete);
  assert.ok(openapiSpec.paths['/api/admin/users']);
  assert.ok(openapiSpec.paths['/api/admin/users/roles']);
  assert.ok(openapiSpec.paths['/api/admin/users/{id}/role']);
  assert.ok(openapiSpec.paths['/api/admin/users/roles/{role}/permissions'].put);
  assert.ok(openapiSpec.paths['/api/admin/users/roles/{role}/permissions'].delete);
  assert.deepEqual(openapiSpec.paths['/api/employees'].get.security, [{ sessionCookie: [] }]);
  assert.equal(openapiSpec.components.securitySchemes.sessionCookie.name, 'peoplehub_session');
});

test('OpenAPI responses use valid status codes and creation endpoints return 201', () => {
  for (const [path, pathItem] of Object.entries(openapiSpec.paths)) {
    for (const method of methods) {
      const apiOperation = pathItem[method];
      if (!apiOperation) {
        continue;
      }

      const statuses = Object.keys(apiOperation.responses);
      assert.ok(statuses.every((status) => /^[1-5]\d{2}$/.test(status)), `${method.toUpperCase()} ${path} has an invalid response key`);
      assert.ok(statuses.some((status) => Number(status) >= 200 && Number(status) < 400), `${method.toUpperCase()} ${path} has no success response`);
    }
  }

  const createdOperations = [
    ['/api/auth/register', 'post'],
    ['/api/onboarding/applications', 'post'],
    ['/api/onboarding/applications/{id}/submit', 'post'],
    ['/api/onboarding/activate', 'post'],
    ['/api/me/attendance/punch', 'post'],
    ['/api/me/leave', 'post'],
    ['/api/employees', 'post'],
  ];

  for (const [path, method] of createdOperations) {
    assert.ok(openapiSpec.paths[path][method].responses['201'], `${method.toUpperCase()} ${path} must document 201`);
  }

  const webhookResponses = openapiSpec.paths['/api/onboarding/submissions'].post.responses;
  assert.ok(webhookResponses['200']);
  assert.ok(webhookResponses['201']);
});

test('All OpenAPI component references resolve', () => {
  const references = new Set();

  function collectReferences(value) {
    if (!value || typeof value !== 'object') {
      return;
    }
    if (typeof value.$ref === 'string') {
      references.add(value.$ref);
    }
    for (const nested of Object.values(value)) {
      collectReferences(nested);
    }
  }

  collectReferences(openapiSpec);

  for (const reference of references) {
    assert.ok(reference.startsWith('#/'), `Unexpected external reference: ${reference}`);
    const resolved = reference.slice(2).split('/').reduce((value, key) => (
      value?.[key.replace(/~1/g, '/').replace(/~0/g, '~')]
    ), openapiSpec);
    assert.ok(resolved, `Unresolved OpenAPI reference: ${reference}`);
  }
});

test('Vercel sends documentation routes to the API before the SPA fallback', async () => {
  const vercelConfig = JSON.parse(await readFile(new URL('../../vercel.json', import.meta.url), 'utf8'));
  const sources = vercelConfig.rewrites.map((rewrite) => rewrite.source);
  const documentationIndex = sources.indexOf('/api-docs/');
  const apiIndex = sources.indexOf('/api/:path*');

  assert.ok(sources.includes('/api-docs.json'));
  assert.ok(sources.includes('/api-docs'));
  assert.ok(sources.includes('/api-docs/'));
  assert.ok(documentationIndex >= 0);
  assert.ok(apiIndex > documentationIndex);
  assert.equal(vercelConfig.rewrites[documentationIndex].destination, '/api/index');
});

test('OpenAPI JSON is publicly readable and does not query the database', async () => {
  await withServer(async (baseUrl, database) => {
    const response = await fetch(`${baseUrl}/api-docs.json`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(body.info.title, 'PeopleHub API');
    assert.equal(body.paths['/api/health'].get.summary, 'Check API and database health');
    assert.equal(database.calls, 0);
  });
});

test('Swagger UI and its static assets are served without authentication', async () => {
  await withServer(async (baseUrl, database) => {
    for (const path of ['/api-docs', '/api-docs/']) {
      const response = await fetch(`${baseUrl}${path}`);
      const html = await response.text();

      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/html/);
      assert.match(html, /id="swagger-ui"/);
      assert.match(html, /\/api\/swagger-ui\/swagger-ui-init\.js/);
      assert.match(html, /\/api\/swagger-ui\/swagger-ui\.css/);
      assert.match(html, /PeopleHub API Docs/);
    }

    const stylesheet = await fetch(`${baseUrl}/api/swagger-ui/swagger-ui.css`);
    assert.equal(stylesheet.status, 200);
    assert.match(stylesheet.headers.get('content-type'), /text\/css/);

    const bundle = await fetch(`${baseUrl}/api/swagger-ui/swagger-ui-bundle.js`);
    assert.equal(bundle.status, 200);
    assert.match(bundle.headers.get('content-type'), /javascript/);
    assert.ok((await bundle.text()).length > 1000);

    const init = await fetch(`${baseUrl}/api/swagger-ui/swagger-ui-init.js`);
    assert.equal(init.status, 200);
    assert.match(init.headers.get('content-type'), /javascript/);
    assert.match(await init.text(), /PeopleHub API/);
    assert.equal(database.calls, 0);
  });
});
