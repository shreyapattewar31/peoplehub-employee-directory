import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDateTime } from '../utils/format.js';
import { roleLabel } from '../roles.js';
import Icon from './Icon.jsx';

export default function ChatPanel({ title, emptyHint, loadMessages, sendMessage, canSend = true, onRead, maxHeight = 260 }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const threadRef = useRef(null);

  const refresh = useCallback(async () => {
    try {
      const response = await loadMessages();
      setMessages(response.data);
      onRead?.();
    } catch {
      // Polling failures are transient; keep the last known thread.
    }
  }, [loadMessages, onRead]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [messages]);

  const submit = async (event) => {
    event.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      await sendMessage(body);
      setText('');
      await refresh();
    } catch (requestError) {
      setError(requestError.message || 'The message could not be sent.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="chat-panel">
      <div className="portal-card-heading">
        <div><p className="eyebrow">Messages</p><h2>{title}</h2></div>
        <span className="record-count">{messages.length}</span>
      </div>
      <div ref={threadRef} className="chat-thread" style={{ maxHeight, overflowY: 'auto', display: 'grid', gap: 10, padding: '8px 0' }}>
        {messages.length === 0 ? (
          <p className="portal-timezone">{emptyHint}</p>
        ) : messages.map((message) => (
          <div
            key={message.id}
            style={{
              justifySelf: message.mine ? 'end' : 'start',
              maxWidth: '85%',
              background: message.mine ? '#EEF2FF' : '#F3F4F6',
              borderRadius: 12,
              padding: '8px 12px',
            }}
          >
            <strong style={{ display: 'block', fontSize: 12 }}>
              {message.mine ? 'You' : message.senderRole === 'user' ? 'Employee' : roleLabel(message.senderRole)}
            </strong>
            <span style={{ whiteSpace: 'pre-wrap' }}>{message.body}</span>
            <small style={{ display: 'block', color: '#6B7280' }}>{formatDateTime(message.createdAt)}</small>
          </div>
        ))}
      </div>
      {canSend ? (
        <form onSubmit={submit} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div className="auth-field" style={{ flex: 1, marginBottom: 0 }}>
            <label htmlFor="chat-message-input" className="sr-only">Message</label>
            <input
              id="chat-message-input"
              value={text}
              maxLength={2000}
              onChange={(event) => setText(event.target.value)}
              placeholder="Type a message…"
            />
          </div>
          <button type="submit" className="button button-primary button-small" disabled={sending || !text.trim()}>
            {sending ? 'Sending…' : 'Send'}
          </button>
        </form>
      ) : (
        <p className="read-only-note"><Icon name="lock" size={15} />Your role can read this conversation but cannot send messages.</p>
      )}
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}