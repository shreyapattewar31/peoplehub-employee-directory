import { toUtcIso } from './time.js';

export const MAX_MESSAGE_LENGTH = 2000;

export function serializeMessage(row, viewerUserId) {
  return {
    id: row.id,
    senderRole: row.sender_role,
    body: row.body,
    createdAt: toUtcIso(row.created_at),
    mine: row.sender_user_id === viewerUserId,
  };
}

export function validateMessageBody(input) {
  const body = typeof input?.body === 'string' ? input.body.trim() : '';
  if (body.length < 1 || body.length > MAX_MESSAGE_LENGTH) {
    return { errors: { body: `Message must be between 1 and ${MAX_MESSAGE_LENGTH} characters.` }, value: {} };
  }
  return { errors: {}, value: { body } };
}