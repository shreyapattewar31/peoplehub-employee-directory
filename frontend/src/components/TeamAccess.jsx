import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createStaffUser,
  getRoleCatalog,
  listStaffUsers,
  updateStaffUserRole,
} from '../api.js';
import { getInitials } from '../utils/format.js';
import TurnstileField from './TurnstileField.jsx';
import Icon from './Icon.jsx';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMPTY_FORM = { name: '', email: '', password: '', role: 'assistant' };

export default function TeamAccess({ currentUserId, onNotify }) {
  const [catalog, setCatalog] = useState({ roles: [], permissions: [] });
  const [staff, setStaff] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const createTurnstile = useRef(null);

  const notify = useCallback((type, text) => {
    if (onNotify) onNotify(type, text);
  }, [onNotify]);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const [catalogResponse, staffResponse] = await Promise.all([
          getRoleCatalog({ signal: controller.signal }),
          listStaffUsers({ signal: controller.signal }),
        ]);
        setCatalog(catalogResponse.data);
        setStaff(staffResponse.data);
      } catch (requestError) {
        if (requestError.name !== 'AbortError') {
          setError(requestError.message || 'Team access could not be loaded.');
        }
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    load();
    return () => controller.abort();
  }, [reloadKey]);

  const updateForm = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFormErrors((current) => ({ ...current, [field]: '' }));
    setFormError('');
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    setFormError('');

    const nextErrors = {};
    if (form.name.trim().length < 2) {
      nextErrors.name = 'Name must be at least 2 characters.';
    }
    if (!EMAIL_PATTERN.test(form.email.trim())) {
      nextErrors.email = 'Enter a valid email address.';
    }
    if (form.password.length < 8) {
      nextErrors.password = 'Password must be at least 8 characters.';
    } else if (!/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) {
      nextErrors.password = 'Use at least one letter and one number.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setFormErrors(nextErrors);
      return;
    }

    setFormErrors({});
    setIsCreating(true);
    try {
      const response = await createStaffUser({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        ...(createTurnstile.current?.getValue() || {}),
      });
      setStaff((current) => [...current, response.data].sort((a, b) => a.id - b.id));
      setForm(EMPTY_FORM);
      createTurnstile.current?.refresh();
      notify('success', `${response.data.name} was added as ${response.data.roleLabel}.`);
    } catch (requestError) {
      if (requestError instanceof ApiError) {
        setFormErrors(requestError.errors);
      }
      createTurnstile.current?.refresh();
      setFormError(requestError.message || 'The staff account could not be created.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleRoleChange = async (member, role) => {
    if (role === member.role || member.id === currentUserId) {
      return;
    }
    setSavingId(member.id);
    try {
      const response = await updateStaffUserRole(member.id, role);
      setStaff((current) => current.map((item) => (item.id === member.id ? response.data : item)));
      notify('success', `${member.name} is now ${response.data.roleLabel}.`);
    } catch (requestError) {
      notify('error', requestError.message || 'The role could not be updated.');
    } finally {
      setSavingId(null);
    }
  };

  const permissionGroups = catalog.permissions.reduce((groups, permission) => {
    const list = groups.get(permission.group) || [];
    list.push(permission);
    groups.set(permission.group, list);
    return groups;
  }, new Map());

  return (
    <section className="settings-panel team-access" aria-labelledby="team-access-title">
      <div className="page-header">
        <div className="page-heading">
          <p className="eyebrow">Administration</p>
          <h1 id="team-access-title">Team Access</h1>
          <p className="page-description">
            Create staff accounts and assign roles. Each role unlocks a fixed set of permissions across PeopleHub.
          </p>
        </div>
        <span className="role-badge"><Icon name="shield" size={15} />Admin only</span>
      </div>

      {error && (
        <div className="alert alert-error list-alert" role="alert">
          <Icon name="alert" size={19} />
          <div>
            <strong>Unable to load team access</strong>
            <span>{error}</span>
          </div>
          <button type="button" className="button button-secondary button-small" onClick={() => setReloadKey((value) => value + 1)}>
            <Icon name="refresh" size={16} />
            Retry
          </button>
        </div>
      )}

      <div className="settings-grid">
        <article className="settings-card">
          <div className="settings-card-heading">
            <span className="settings-icon"><Icon name="plus" size={20} /></span>
            <div><h2>Add a staff member</h2><p>New staff sign in through the staff portal with the role you assign.</p></div>
          </div>
          <form onSubmit={handleCreate} noValidate>
            {formError && <div className="alert alert-error settings-alert" role="alert"><Icon name="alert" size={17} /><span>{formError}</span></div>}
            <div className="form-field">
              <label htmlFor="staff-name">Full name</label>
              <input id="staff-name" value={form.name} onChange={(event) => updateForm('name', event.target.value)} maxLength={100} placeholder="Morgan HR" disabled={isCreating} aria-invalid={Boolean(formErrors.name)} />
              {formErrors.name && <p className="field-error">{formErrors.name}</p>}
            </div>
            <div className="form-field">
              <label htmlFor="staff-email">Email address</label>
              <input id="staff-email" type="email" value={form.email} onChange={(event) => updateForm('email', event.target.value)} maxLength={255} placeholder="morgan@company.com" disabled={isCreating} aria-invalid={Boolean(formErrors.email)} />
              {formErrors.email && <p className="field-error">{formErrors.email}</p>}
            </div>
            <div className="form-field">
              <label htmlFor="staff-password">Temporary password</label>
              <input id="staff-password" type="text" value={form.password} onChange={(event) => updateForm('password', event.target.value)} maxLength={128} placeholder="At least 8 characters" disabled={isCreating} aria-invalid={Boolean(formErrors.password)} />
              {formErrors.password
                ? <p className="field-error">{formErrors.password}</p>
                : <p className="field-help">Share this with the staff member. Use 8 or more characters with a letter and a number.</p>}
            </div>
            <div className="form-field">
              <label htmlFor="staff-role">Role</label>
              <select id="staff-role" value={form.role} onChange={(event) => updateForm('role', event.target.value)} disabled={isCreating}>
                {catalog.roles.map((role) => <option key={role.role} value={role.role}>{role.label}</option>)}
              </select>
            </div>
            <TurnstileField
              ref={createTurnstile}
              error={formErrors.captcha}
              disabled={isCreating}
              onErrorClear={() => setFormErrors((current) => ({ ...current, captcha: '' }))}
            />
            <div className="settings-actions">
              <button type="submit" className="button button-primary" disabled={isCreating || isLoading}>
                {isCreating ? <span className="spinner" /> : <Icon name="check" size={17} />}
                {isCreating ? 'Creating…' : 'Create staff account'}
              </button>
            </div>
          </form>
        </article>

        <article className="settings-card">
          <div className="settings-card-heading">
            <span className="settings-icon"><Icon name="layers" size={20} /></span>
            <div><h2>Roles</h2><p>What each role is for. Permissions are listed in the matrix below.</p></div>
          </div>
          <ul className="role-overview">
            {catalog.roles.map((role) => (
              <li key={role.role}>
                <div className="role-overview-top">
                  <strong>{role.label}</strong>
                  <span className="role-permission-count">{role.permissions.length} permissions</span>
                </div>
                <p>{role.description}</p>
              </li>
            ))}
            {catalog.roles.length === 0 && !isLoading && <li><p>Role definitions are unavailable.</p></li>}
          </ul>
        </article>

        <article className="settings-card settings-card-wide">
          <div className="settings-card-heading settings-card-heading-actions">
            <span className="settings-icon"><Icon name="users" size={20} /></span>
            <div><h2>Staff accounts</h2><p>{staff.length} {staff.length === 1 ? 'member' : 'members'} with workspace access. Employee accounts are managed through onboarding.</p></div>
            <button type="button" className="button button-secondary button-small" onClick={() => setReloadKey((value) => value + 1)} disabled={isLoading}>
              <Icon name="refresh" size={15} />Refresh
            </button>
          </div>

          {isLoading && staff.length === 0 ? (
            <div className="logs-empty">Loading staff accounts…</div>
          ) : staff.length === 0 ? (
            <div className="logs-empty"><Icon name="users" size={20} />No staff accounts yet. Add one above.</div>
          ) : (
            <div className="table-scroll staff-table-scroll">
              <table className="staff-table">
                <thead>
                  <tr>
                    <th scope="col">Member</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.map((member, index) => {
                    const isSelf = member.id === currentUserId;
                    return (
                      <tr key={member.id}>
                        <td>
                          <div className="activity-actor">
                            <span className={`avatar avatar-${index % 5}`} aria-hidden="true">{getInitials(member.name)}</span>
                            <div>
                              <strong>{member.name}{isSelf && <span className="staff-you-badge">You</span>}</strong>
                              <span>{member.email}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="select-field staff-role-select">
                            <select
                              value={member.role}
                              onChange={(event) => handleRoleChange(member, event.target.value)}
                              disabled={isSelf || savingId === member.id}
                              aria-label={`Role for ${member.name}`}
                              title={isSelf ? 'You cannot change your own role.' : 'Change role'}
                            >
                              {catalog.roles.map((role) => <option key={role.role} value={role.role}>{role.label}</option>)}
                            </select>
                            <Icon name="arrowDown" size={14} className="select-chevron" />
                          </div>
                          {isSelf && <p className="field-help staff-self-note">Your own role is locked.</p>}
                        </td>
                        <td>
                          <span className={`staff-status staff-status-${member.status}`}>
                            <span className="status-dot" />{member.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="onboarding-notice">
            <Icon name="lock" size={17} />
            <p>At least one administrator must remain. You cannot change your own role, and demoting the last administrator is blocked.</p>
          </div>
        </article>

        <article className="settings-card settings-card-wide">
          <div className="settings-card-heading">
            <span className="settings-icon"><Icon name="shield" size={20} /></span>
            <div><h2>Role permissions</h2><p>A check means the role can perform that action. This matrix is fixed and enforced by the API.</p></div>
          </div>
          {catalog.roles.length === 0 ? (
            <div className="logs-empty">Permission matrix is unavailable.</div>
          ) : (
            <div className="table-scroll permission-matrix-scroll">
              <table className="permission-matrix">
                <thead>
                  <tr>
                    <th scope="col" className="permission-name-col">Permission</th>
                    {catalog.roles.map((role) => <th scope="col" key={role.role}>{role.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[...permissionGroups.entries()].map(([group, permissions]) => (
                    <PermissionGroup key={group} group={group} permissions={permissions} roles={catalog.roles} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

function PermissionGroup({ group, permissions, roles }) {
  return (
    <>
      <tr className="permission-group-row">
        <th scope="colgroup" colSpan={roles.length + 1}>{group}</th>
      </tr>
      {permissions.map((permission) => (
        <tr key={permission.id}>
          <th scope="row" className="permission-name-col">
            <strong>{permission.label}</strong>
            <span>{permission.description}</span>
          </th>
          {roles.map((role) => {
            const allowed = role.permissions.includes(permission.id);
            return (
              <td key={role.role} className={allowed ? 'permission-yes' : 'permission-no'}>
                {allowed
                  ? <Icon name="check" size={16} className="permission-check" />
                  : <span className="permission-dash" aria-hidden="true">—</span>}
                <span className="sr-only">{allowed ? `${role.label} can ${permission.label}` : `${role.label} cannot ${permission.label}`}</span>
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
}