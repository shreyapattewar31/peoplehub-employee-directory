import { useCallback, useState } from 'react';
import { listEmployeeMessages, sendEmployeeMessage } from '../api.js';
import { formatDateTime, getInitials } from '../utils/format.js';
import ChatPanel from './ChatPanel.jsx';
import Icon from './Icon.jsx';

export default function MessagesInbox({ threads, canWrite, onRefreshThreads }) {
  const [selectedId, setSelectedId] = useState(null);
  const selected = threads.find((thread) => thread.employeeId === selectedId) || null;

  const loadMessages = useCallback(() => listEmployeeMessages(selectedId), [selectedId]);
  const sendMessage = useCallback((body) => sendEmployeeMessage(selectedId, body), [selectedId]);
  const handleRead = useCallback(() => onRefreshThreads(), [onRefreshThreads]);

  return (
    <section className="messages-inbox" aria-label="Employee messages">
      <div className={`inbox-list${selected ? ' inbox-list-suppressed' : ''}`}>
        <div className="portal-card-heading">
          <div>
            <p className="eyebrow">Communication</p>
            <h2>Messages</h2>
          </div>
          <span className="record-count">{threads.length}</span>
        </div>
        {threads.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon"><Icon name="chat" size={30} /></span>
            <h3>No conversations yet</h3>
            <p>Employee messages will appear here once someone reaches out.</p>
          </div>
        ) : (
          <ul className="inbox-items">
            {threads.map((thread) => (
              <li key={thread.employeeId}>
                <button
                  type="button"
                  className={`inbox-item${selectedId === thread.employeeId ? ' inbox-item-active' : ''}`}
                  onClick={() => setSelectedId(thread.employeeId)}
                >
                  <span className="inbox-avatar">{getInitials(thread.employeeName)}</span>
                  <span className="inbox-item-main">
                    <span className="inbox-item-top">
                      <strong>{thread.employeeName}</strong>
                      <small>{formatDateTime(thread.lastMessageAt)}</small>
                    </span>
                    <span className="inbox-preview">
                      {thread.lastSenderRole === 'admin' ? 'You: ' : ''}{thread.lastMessage}
                    </span>
                  </span>
                  {thread.unreadCount > 0 && (
                    <span className="inbox-unread" aria-label={`${thread.unreadCount} unread messages`}>{thread.unreadCount}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={`inbox-thread${selected ? '' : ' inbox-thread-idle'}`}>
        {selected ? (
          <>
            <button type="button" className="inbox-back" onClick={() => setSelectedId(null)}>
              <Icon name="chevronLeft" size={16} /> All conversations
            </button>
            <ChatPanel
              title={`Chat with ${selected.employeeName}`}
              emptyHint="No messages yet. Start the conversation."
              loadMessages={loadMessages}
              sendMessage={sendMessage}
              canSend={canWrite}
              onRead={handleRead}
              maxHeight={420}
            />
          </>
        ) : (
          <div className="empty-state inbox-placeholder">
            <span className="empty-icon"><Icon name="chat" size={30} /></span>
            <h3>Select a conversation</h3>
            <p>Choose an employee to read their messages and reply.</p>
          </div>
        )}
      </div>
    </section>
  );
}