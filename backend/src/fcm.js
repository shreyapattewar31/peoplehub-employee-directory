import { createSign } from 'node:crypto';
import { config } from './config.js';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const MESSAGING_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

let cachedAccessToken = null;

function readServiceAccount() {
  if (!config.fcm.serviceAccountJson) {
    return null;
  }
  try {
    const account = JSON.parse(config.fcm.serviceAccountJson);
    if (!account.client_email || !account.private_key || !account.project_id) {
      return null;
    }
    return account;
  } catch {
    return null;
  }
}

export function isFcmConfigured() {
  return readServiceAccount() !== null;
}

function base64url(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

async function getAccessToken(account, fetchImpl) {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.accessToken;
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const unsigned = `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url({
    iss: account.client_email,
    scope: MESSAGING_SCOPE,
    aud: OAUTH_TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + 3600,
  })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const assertion = `${unsigned}.${signer.sign(account.private_key).toString('base64url')}`;

  const response = await fetchImpl(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    throw new Error(`FCM OAuth token request failed (${response.status}).`);
  }
  const payload = await response.json();
  cachedAccessToken = {
    accessToken: payload.access_token,
    expiresAt: Date.now() + (Number(payload.expires_in) || 3600) * 1000,
  };
  return cachedAccessToken.accessToken;
}

export async function sendPushToTokens(tokens, { title, body, data = {} }, { fetchImpl = globalThis.fetch } = {}) {
  const account = readServiceAccount();
  if (!account || tokens.length === 0) {
    return { sent: 0, invalid: [], skipped: true };
  }

  const accessToken = await getAccessToken(account, fetchImpl);
  const invalid = [];
  let sent = 0;

  for (const token of tokens) {
    const response = await fetchImpl(
      `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title, body },
            data: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value)])),
            android: { priority: 'high' },
          },
        }),
      },
    );
    if (response.ok) {
      sent += 1;
    } else if (response.status === 404 || response.status === 400) {
      invalid.push(token);
    } else {
      throw new Error(`FCM send failed (${response.status}).`);
    }
  }

  return { sent, invalid, skipped: false };
}

export async function notifyUser(database, userId, payload, { fetchImpl = globalThis.fetch } = {}) {
  if (!isFcmConfigured()) {
    return { sent: 0, invalid: [], skipped: true };
  }

  const [rows] = await database.query('SELECT token FROM device_tokens WHERE user_id = ?', [userId]);
  const result = await sendPushToTokens(rows.map((row) => row.token), payload, { fetchImpl });

  if (result.invalid.length > 0) {
    await database.query(
      `DELETE FROM device_tokens WHERE user_id = ? AND token IN (${result.invalid.map(() => '?').join(', ')})`,
      [userId, ...result.invalid],
    );
  }
  return result;
}