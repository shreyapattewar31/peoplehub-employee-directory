import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createStaffUser,
  getRoleCatalog,
  listStaffUsers,
  resetRolePermissions,
  saveRolePermissions,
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
  const [selectedRole, setSelectedRole] = useState('admin');
  const [drafts, setDrafts] = useState({});
  const [permissionSearch, setPermissionSearch] = useState('');
  const [isSavingPermissions, setIsSavingPermissions] = useState(false);
  const [isResettingPermissions, setIsResettingPermissions] = useState(false);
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
        setDrafts((current) => {
          const next = { ...current };
          for (const role of catalogResponse.data.roles) {
            if (!next[role.role]) next[role.role] = [...role.permissions];
          }
          return next;
        });
        setSelectedRole((current) => (
          catalogResponse.data.roles.some((role) => role.role === current)
            ? current
            : catalogResponse.data.roles[0]?.role || 'admin'
        ));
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

  const roleEntry = catalog.roles.find((role) => role.role === selectedRole) || null;
  const draft = drafts[selectedRole] || [];
  const sameSet = (a, b) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
  const isDirty = roleEntry ? !sameSet(draft, roleEntry.permissions) : false;

  const search = permissionSearch.trim().toLowerCase();
  const visibleGroups = [...permissionGroups.entries()]
    .map(([group, permissions]) => [
      group,
      permissions.filter((permission) => !search || `${group} ${permission.label} ${permission.description}`.toLowerCase().includes(search)),
    ])
    .filter(([, permissions]) => permissions.length > 0);

  const setDraft = (updater) => setDrafts((current) => ({
    ...current,
    [selectedRole]: updater(current[selectedRole] || []),
  }));

  const togglePermission = (id) => setDraft((list) => (
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
  ));

  const toggleGroup = (permissions) => setDraft((list) => {
    const ids = permissions.map((permission) => permission.id);
    const allOn = ids.every((id) => list.includes(id));
    return allOn ? list.filter((id) => !ids.includes(id)) : [...new Set([...list, ...ids])];
  });

  const selectAllPermissions = () => setDraft(() => catalog.permissions.map((permission) => permission.id));
  const clearAllPermissions = () => setDraft(() => []);

  const applyRoleEntry = (entry) => {
    setCatalog((current) => ({
      ...current,
      roles: current.roles.map((role) => (role.role === entry.role ? entry : role)),
    }));
    setDrafts((current) => ({ ...current, [entry.role]: [...entry.permissions] }));
  };

  const handleSavePermissions = async () => {
    setIsSavingPermissions(true);
    try {
      const response = await saveRolePermissions(selectedRole, draft);
      applyRoleEntry(response.data);
      notify('success', `${response.data.label} permissions saved.`);
    } catch (requestError) {
      notify('error', requestError.message || 'The permissions could not be saved.');
    } finally {
      setIsSavingPermissions(false);
    }
  };

  const handleResetPermissions = async () => {
    setIsResettingPermissions(true);
    try {
      const response = await resetRolePermissions(selectedRole);
      applyRoleEntry(response.data);
      notify('success', `${response.data.label} permissions reset to the built-in defaults.`);
    } catch (requestError) {
      notify('error', requestError.message || 'The permissions could not be reset.');
    } finally {
      setIsResettingPermissions(false);
    }
  };

  return (
    <section className="settings-panel team-access" aria-labelledby="team-access-title">
      <div className="page-header">
        <div className="page-heading">
          <p className="eyebrow">Administration</p>
          <h1 id="team-access-title">Team Access</h1>
          <p className="page-description">
            Create staff accounts, assign roles, and tailor each role's permissions with the checklist below.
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
            <div><h2>Roles</h2><p>What each role is for. Edit its permissions in the checklist below.</p></div>
          </div>
          <ul className="role-overview">
            {catalog.roles.map((role) => (
              <li key={role.role}>
                <div className="role-overview-top">
                  <strong>{role.label}{role.customized && <span className="staff-you-badge">Custom</span>}</strong>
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
          <div className="settings-card-heading settings-card-heading-actions">
            <span className="settings-icon"><Icon name="shield" size={20} /></span>
            <div><h2>Role permissions</h2><p>Tick the actions each role may perform, then save. The API enforces the saved set immediately.</p></div>
            {isDirty && <span className="permission-dirty-badge">Unsaved changes</span>}
          </div>

          <div className="permission-editor-toolbar">
            <div className="select-field permission-role-select">
              <select value={selectedRole} onChange={(event) => setSelectedRole(event.target.value)} aria-label="Role to edit">
                {catalog.roles.map((role) => (
                  <option key={role.role} value={role.role}>{role.label}{role.customized ? ' (custom)' : ''}</option>
                ))}
              </select>
              <Icon name="arrowDown" size={14} className="select-chevron" />
            </div>
            <input
              className="permission-search"
              type="search"
              value={permissionSearch}
              onChange={(event) => setPermissionSearch(event.target.value)}
              placeholder="Find a module or action…"
              aria-label="Search permissions"
            />
            <button type="button" className="button button-secondary button-small" onClick={selectAllPermissions} disabled={!roleEntry}>Select all</button>
            <button type="button" className="button button-secondary button-small" onClick={clearAllPermissions} disabled={!roleEntry}>Clear all</button>
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={handleResetPermissions}
              disabled={!roleEntry || !roleEntry.customized || isResettingPermissions || isSavingPermissions}
            >
              {isResettingPermissions ? <span className="spinner" /> : <Icon name="refresh" size={15} />}
              Reset to default
            </button>
            <button
              type="button"
              className="button button-primary button-small"
              onClick={handleSavePermissions}
              disabled={!roleEntry || !isDirty || isSavingPermissions || isResettingPermissions}
            >
              {isSavingPermissions ? <span className="spinner" /> : <Icon name="check" size={15} />}
              Save permissions
            </button>
          </div>

          {!roleEntry ? (
            <div className="logs-empty">Permission matrix is unavailable.</div>
          ) : (
            <div className="table-scroll permission-matrix-scroll">
              <table className="permission-matrix permission-matrix-editable">
                <thead>
                  <tr>
                    <th scope="col" className="permission-name-col">Module / action</th>
                    <th scope="col" className="permission-allow-col">Allowed</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleGroups.map(([group, permissions]) => (
                    <EditablePermissionGroup
                      key={group}
                      group={group}
                      permissions={permissions}
                      draft={draft}
                      onToggle={togglePermission}
                      onToggleGroup={toggleGroup}
                      lockUsersManage={selectedRole === 'admin'}
                    />
                  ))}
                  {visibleGroups.length === 0 && (
                    <tr><td colSpan={2} className="permission-no-results">No permissions match your search.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div className="onboarding-notice">
            <Icon name="lock" size={17} />
            <p>The administrator role always keeps "Manage team access" so someone can restore permissions. Saved changes apply to every account with that role.</p>
          </div>
        </article>
      </div>
    </section>
  );
}

function EditablePermissionGroup({ group, permissions, draft, onToggle, onToggleGroup, lockUsersManage }) {
  const ids = permissions.map((permission) => permission.id);
  const selected = ids.filter((id) => draft.includes(id)).length;
  const allOn = selected === ids.length;
  const someOn = selected > 0 && !allOn;

  return (
    <>
      <tr className="permission-group-row">
        <th scope="colgroup" colSpan={2}>
          <label className="permission-group-toggle">
            <TriCheckbox checked={allOn} indeterminate={someOn} onChange={() => onToggleGroup(permissions)} />
            <span>{group}</span>
            <span className="permission-group-count">{selected} of {ids.length}</span>
          </label>
        </th>
      </tr>
      {permissions.map((permission) => {
        const locked = lockUsersManage && permission.id === 'users:manage';
        return (
          <tr key={permission.id}>
            <th scope="row" className="permission-name-col">
              <strong>{permission.label}</strong>
              <span>{permission.description}</span>
            </th>
            <td className="permission-allow-col">
              <input
                type="checkbox"
                checked={draft.includes(permission.id)}
                disabled={locked}
                onChange={() => onToggle(permission.id)}
                aria-label={`${permission.label} allowed`}
                title={locked ? 'The administrator role must keep this permission.' : undefined}
              />
            </td>
          </tr>
        );
      })}
    </>
  );
}

function TriCheckbox({ checked, indeterminate, onChange }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={onChange} aria-label="Toggle whole group" />;
}