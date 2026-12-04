import { useCallback, useEffect, useState } from 'react';
import { decideLeaveRequest, deleteAttendancePunch, deleteLeaveRequest, listAdminAttendance, listAdminLeave } from '../api.js';
import { formatDate, formatDateTime, formatDuration } from '../utils/format.js';
import Icon from './Icon.jsx';
import Pagination from './Pagination.jsx';

const LEAVE_LABELS = {
  casual: 'Casual',
  sick: 'Sick',
  earned: 'Earned',
  unpaid: 'Unpaid',
  other: 'Other',
};

function GeoTag({ punch, label }) {
  if (!punch || punch.latitude === null || punch.longitude === null) {
    return <span>{label}: no GPS</span>;
  }
  return (
    <a
      href={`https://www.google.com/maps?q=${punch.latitude},${punch.longitude}`}
      target="_blank"
      rel="noreferrer"
      style={{ display: 'block' }}
      title={`Open ${label.toLowerCase()} location in Google Maps`}
    >
      {label}: {punch.latitude.toFixed(5)}, {punch.longitude.toFixed(5)}
    </a>
  );
}

export default function AdminWorkforce({
  initialTab = 'attendance',
  canReadAttendance = true,
  canReadLeave = true,
  canApprove = true,
  canDeleteLeave = false,
  canManageAttendance = false,
}) {
  const [tab, setTab] = useState(initialTab);
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [attendance, setAttendance] = useState([]);
  const [leaves, setLeaves] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      if (tab === 'attendance') {
        const response = await listAdminAttendance({ date });
        setAttendance(response.summary || response.data);
      } else {
        const response = await listAdminLeave({ status, page, pageSize: 25 });
        setLeaves(response.data);
        setPagination(response.pagination);
      }
    } catch (requestError) {
      setError(requestError.message || 'Workforce records could not be loaded.');
    } finally {
      setIsLoading(false);
    }
  }, [date, page, status, tab]);

  useEffect(() => {
    loadData();
  }, [loadData, reloadKey]);

  const decideLeave = async (leave, decision) => {
    const comment = decision === 'rejected' ? window.prompt('Reason for rejecting this leave request:') : '';
    if (decision === 'rejected' && !comment?.trim()) return;
    setAction(`${leave.id}:${decision}`);
    setError('');
    try {
      await decideLeaveRequest(leave.id, { decision, comment: comment?.trim() || '' });
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message || 'The leave decision could not be saved.');
    } finally {
      setAction('');
    }
  };

  const deleteLeave = async (leave) => {
    const label = LEAVE_LABELS[leave.leaveType] || leave.leaveType;
    if (!window.confirm(`Delete the ${label} leave request for ${leave.employeeName} (${formatDate(leave.startDate)} – ${formatDate(leave.endDate)})? This cannot be undone.`)) return;
    setAction(`${leave.id}:delete`);
    setError('');
    try {
      await deleteLeaveRequest(leave.id);
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message || 'The leave request could not be deleted.');
    } finally {
      setAction('');
    }
  };

  const deletePunch = async (punch, type, employeeName) => {
    if (!window.confirm(`Delete the punch-${type} record for ${employeeName}? This cannot be undone.`)) return;
    setAction(`punch:${punch.id}`);
    setError('');
    try {
      await deleteAttendancePunch(punch.id);
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message || 'The punch record could not be deleted.');
    } finally {
      setAction('');
    }
  };

  return (
    <section className="workforce-workspace" aria-labelledby="workforce-title">
      <div className="workforce-tabs" role="tablist" aria-label="Workforce views">
        {canReadAttendance && <button type="button" role="tab" aria-selected={tab === 'attendance'} className={tab === 'attendance' ? 'is-active' : ''} onClick={() => setTab('attendance')}><Icon name="clock" size={18} />Attendance</button>}
        {canReadLeave && <button type="button" role="tab" aria-selected={tab === 'leave'} className={tab === 'leave' ? 'is-active' : ''} onClick={() => setTab('leave')}><Icon name="calendar" size={18} />Leave requests</button>}
      </div>

      <div className="review-toolbar">
        {tab === 'attendance' ? (
          <div className="auth-field toolbar-date"><label htmlFor="attendance-date">Business date</label><input id="attendance-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></div>
        ) : (
          <div className="auth-field"><label htmlFor="leave-status-filter">Status</label><select id="leave-status-filter" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="cancelled">Cancelled</option><option value="">All requests</option></select></div>
        )}
        <button type="button" className="button button-secondary button-small" onClick={() => setReloadKey((value) => value + 1)} disabled={isLoading}><Icon name="refresh" size={15} />Refresh</button>
      </div>

      {error && <div className="alert alert-error" role="alert"><Icon name="alert" size={18} /><span>{error}</span></div>}

      <div className="directory-card workforce-card">
        <div className="directory-header"><div className="directory-heading"><div><h2 id="workforce-title">{tab === 'attendance' ? 'Employee attendance' : 'Employee leave requests'}</h2><p>{tab === 'attendance' ? 'Punch times and captured location accuracy.' : 'Review and decide employee time-off requests.'}</p></div></div></div>
        {isLoading ? <div className="loading-progress" aria-label="Loading workforce records" /> : null}

        {tab === 'attendance' ? (
          attendance.length === 0 ? (
            <div className="empty-state"><Icon name="clock" size={30} /><h3>No attendance recorded</h3><p>Employee punches for this business date will appear here.</p></div>
          ) : (
            <div className="table-scroll"><table className="portal-table"><thead><tr><th>Employee</th><th>Punch in</th><th>Punch out</th><th>Working hours</th><th>Status</th><th>Location</th>{canManageAttendance && <th>Actions</th>}</tr></thead><tbody>{attendance.map((record) => <tr key={`${record.employeeId}:${record.workDate}`}><td><strong>{record.employeeName}</strong><small>{record.employeeEmail}</small></td><td>{record.punchIn ? formatDateTime(record.punchIn.occurredAt) : '—'}</td><td>{record.punchOut ? formatDateTime(record.punchOut.occurredAt) : '—'}</td><td><strong>{record.punchOut ? formatDuration(record.workedSeconds) : record.punchIn ? 'In progress' : '—'}</strong></td><td><span className={`status-badge status-${record.status === 'complete' ? 'approved' : 'pending'}`}>{record.status === 'complete' ? 'Complete' : record.status === 'in_progress' ? 'In progress' : 'Incomplete'}</span></td><td><GeoTag punch={record.punchIn} label="In" /><GeoTag punch={record.punchOut} label="Out" /><small>{record.punchIn ? `${record.punchIn.accuracyM?.toFixed(1)} m accuracy` : 'No location'}</small></td>{canManageAttendance && <td><div className="table-actions">{record.punchIn && <button type="button" className="button button-secondary button-small" disabled={Boolean(action)} onClick={() => deletePunch(record.punchIn, 'in', record.employeeName)} title="Delete this punch-in record"><Icon name="trash" size={14} />Delete in</button>}{record.punchOut && <button type="button" className="button button-secondary button-small" disabled={Boolean(action)} onClick={() => deletePunch(record.punchOut, 'out', record.employeeName)} title="Delete this punch-out record"><Icon name="trash" size={14} />Delete out</button>}</div></td>}</tr>)}</tbody></table></div>
          )
        ) : leaves.length === 0 ? (
          <div className="empty-state"><Icon name="calendar" size={30} /><h3>No leave requests found</h3><p>Try another status filter.</p></div>
        ) : (
          <div className="table-scroll"><table className="portal-table"><thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th>Days</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead><tbody>{leaves.map((leave) => <tr key={leave.id}><td><strong>{leave.employeeName}</strong><small>{leave.employeeEmail}</small></td><td>{LEAVE_LABELS[leave.leaveType] || leave.leaveType}</td><td>{formatDate(leave.startDate)} – {formatDate(leave.endDate)}</td><td>{leave.dayCount}</td><td className="reason-cell">{leave.reason}{leave.decisionComment && <small>{leave.decisionComment}</small>}</td><td><span className={`status-badge status-${leave.status}`}>{leave.status}</span></td><td>{(leave.status === 'pending' && canApprove) || canDeleteLeave ? <div className="table-actions">{leave.status === 'pending' && canApprove && <><button type="button" className="button button-primary button-small" disabled={Boolean(action)} onClick={() => decideLeave(leave, 'approved')}>Approve</button><button type="button" className="button button-secondary button-small" disabled={Boolean(action)} onClick={() => decideLeave(leave, 'rejected')}>Reject</button></>}{canDeleteLeave && <button type="button" className="button button-secondary button-small" disabled={Boolean(action)} onClick={() => deleteLeave(leave)} title="Delete this leave request"><Icon name="trash" size={14} />Delete</button>}</div> : <span className="read-only-note"><Icon name="lock" size={14} />Read-only</span>}</td></tr>)}</tbody></table></div>
        )}

        {tab === 'leave' && <footer className="directory-footer"><p>{pagination.total} leave requests</p><Pagination pagination={pagination} page={page} limit={25} onPageChange={setPage} disabled={isLoading} label="Leave request pages" /></footer>}
      </div>
    </section>
  );
}
