import { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  Briefcase,
  Check,
  Copy,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Key,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from './api';

function formatDate(dateStr) {
  if (!dateStr) return 'â€”';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'â€”';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Avatar({ name = '', tone = 'blue' }) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('') || '?';
  return <span className={`admin-avatar admin-avatar-${tone}`}>{initials}</span>;
}

function PasswordInput({ value, onChange, placeholder, required }) {
  const [show, setShow] = useState(false);
  return (
    <div className="input-with-icon password-wrap">
      <Lock size={15} className="input-leading-icon" />
      <input
        className="input"
        type={show ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
      />
      <button
        type="button"
        className="password-toggle"
        onClick={() => setShow((prev) => !prev)}
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function EmployeesView({ employees, loading = false, onRefresh, onOpenFolder, notify }) {
  const [search, setSearch] = useState('');
  const [driveStatus, setDriveStatus] = useState(null);
  const [driveStatusLoading, setDriveStatusLoading] = useState(true);
  const [driveActionLoading, setDriveActionLoading] = useState(false);
  const notifyRef = useRef(notify);
  const [createOpen, setCreateOpen] = useState(false);
  const [editEmp, setEditEmp] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  // Create / Edit form state
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [designation, setDesignation] = useState('');
  const [password, setPassword] = useState('');
  const [renameFolder, setRenameFolder] = useState(false);
  const [creating, setCreating] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [empStatus, setEmpStatus] = useState('active');

  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  useEffect(() => {
    let active = true;
    api.getGoogleStatus()
      .then((status) => {
        if (active) setDriveStatus(status);
      })
      .catch((err) => notifyRef.current('error', err.message))
      .finally(() => {
        if (active) setDriveStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleGoogleConnect() {
    setDriveActionLoading(true);
    try {
      const { url } = await api.getGoogleConnectUrl();
      window.location.assign(url);
    } catch (err) {
      notify('error', err.message);
      setDriveActionLoading(false);
    }
  }

  async function handleDriveMigration() {
    const confirmation = driveStatus?.migration_status === 'completed'
      ? 'The folder migration is already complete. Activate the newly authorized Google token for this same Drive account?'
      : 'Back up the database first. Then create the folder hierarchy in the configured Google Drive account and update its mappings? Old Google Drive files will not be changed. Their database records will be archived and removed from active listings.';
    const confirmed = window.confirm(confirmation);
    if (!confirmed) return;

    setDriveActionLoading(true);
    try {
      const result = await api.migrateGoogleDrive();
      const status = await api.getGoogleStatus();
      setDriveStatus(status);
      onRefresh();
      notify(
        'success',
        result.already_completed
          ? result.token_activated
            ? 'Authorized Google Drive token activated; folder migration was already complete.'
            : 'Google Drive folder migration is already complete.'
          : `Drive migration complete: ${result.folders_created} folders linked; ${result.files_archived} old file records archived.`
      );
    } catch (err) {
      notify('error', err.message);
      try {
        setDriveStatus(await api.getGoogleStatus());
      } catch (statusError) {
        notify('error', `Could not refresh Google Drive status: ${statusError.message}`);
      }
    } finally {
      setDriveActionLoading(false);
    }
  }

  function openEditModal(emp) {
    setEditEmp(emp);
    setName(emp.name);
    setUsername(emp.username);
    setDesignation(emp.designation || '');
    setPassword('');
    setRenameFolder(false);
    setEmpStatus(emp.status === 'inactive' ? 'inactive' : 'active');
  }

  async function handleUpdate(e) {
    e.preventDefault();
    if (!editEmp) return;
    setSavingEdit(true);
    try {
      await api.updateEmployee(editEmp.id, {
        name,
        username,
        designation,
        status: empStatus,
        password,
        rename_folder: renameFolder,
      });
      setEditEmp(null);
      onRefresh();
      notify('success', 'Employee updated.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setCreating(true);
    try {
      await api.createEmployee({ name, username, designation, password });
      setName('');
      setUsername('');
      setDesignation('');
      setPassword('');
      setCreateOpen(false);
      onRefresh();
      notify('success', 'Employee created with their personal Drive workspace.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) return;
    setDeletingId(confirmDelete.id);
    try {
      await api.deleteEmployee(confirmDelete.id);
      setConfirmDelete(null);
      onRefresh();
      notify('success', `Deleted employee "${confirmDelete.name}".`);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setDeletingId(null);
    }
  }

  const q = search.trim().toLowerCase();
  const filtered = employees.filter((e) =>
    q
      ? e.name.toLowerCase().includes(q) ||
        e.username.toLowerCase().includes(q) ||
        (e.designation || '').toLowerCase().includes(q)
      : true
  );

  const uniqueDesignations = new Set(
    employees.map((e) => (e.designation || '').trim()).filter(Boolean)
  ).size;

  return (
    <div className="admin-container">
      <div className="admin-header">
        <div>
          <h2 className="admin-title">Employees</h2>
          <p className="admin-subtitle">
            Manage team members and their dedicated Google Drive workspaces
          </p>
        </div>
        <div className="admin-header-actions">
          <div className="drive-search" style={{ maxWidth: 260 }}>
            <Search size={15} />
            <input
              type="text"
              placeholder="Search employees..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button className="drive-search-clear" onClick={() => setSearch('')}>
                <X size={14} />
              </button>
            )}
          </div>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            <UserPlus size={15} />
            Add Employee
          </button>
        </div>
      </div>

      <section className="drive-migration-panel">
        <div>
          <h3>Google Drive account</h3>
          <p>
            {driveStatusLoading
              ? 'Checking Google authorization...'
              : driveStatus?.account_email
                ? `Active: ${driveStatus.account_email}`
                : driveStatus?.pending_account_email
                  ? 'The current Drive account remains active until migration finishes.'
                  : 'No Google Drive account is authorized.'}
            {driveStatus?.pending_account_email &&
              ` Â· Authorized target: ${driveStatus.pending_account_email}`}
            {driveStatus?.expected_email && ` Â· Target: ${driveStatus.expected_email}`}
          </p>
          {driveStatus?.migration_status === 'completed' && (
            <p className="drive-migration-success">Folder migration completed.</p>
          )}
          {driveStatus?.migration_status === 'in_progress' && (
            <p className="drive-migration-warning">
              A migration is incomplete; retrying will resume it.
            </p>
          )}
          {!driveStatusLoading && !driveStatus?.expected_email && (
            <p className="drive-migration-warning">
              Set GOOGLE_ACCOUNT_EMAIL in backend/.env before authorizing the target account.
            </p>
          )}
        </div>
        <div className="drive-migration-actions">
          <button
            className="btn btn-secondary"
            onClick={handleGoogleConnect}
            disabled={driveActionLoading || driveStatusLoading || !driveStatus?.expected_email}
          >
            {driveActionLoading ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />}
            {driveStatus?.pending_account_matches ? 'Reauthorize target' : 'Authorize target account'}
          </button>
          <button
            className="btn btn-primary"
            onClick={handleDriveMigration}
            disabled={
              driveActionLoading ||
              driveStatusLoading ||
              !driveStatus?.pending_account_matches
            }
          >
            {driveActionLoading ? <Loader2 size={15} className="spin" /> : <FolderOpen size={15} />}
            {driveStatus?.migration_status === 'completed'
              ? 'Activate authorized account'
              : driveStatus?.migration_status === 'in_progress'
                ? 'Resume migration'
                : 'Create folders & migrate'}
          </button>
        </div>
      </section>

      {loading && employees.length === 0 ? (
        <div
          style={{
            padding: '64px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            color: 'var(--text-muted)',
            fontSize: 14,
          }}
        >
          <Loader2 size={20} className="spin" />
          <span>Loading employees...</span>
        </div>
      ) : (
      <>
      <div className="admin-stats-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon blue">
            <Users size={18} />
          </div>
          <div>
            <div className="admin-stat-value">{employees.length}</div>
            <div className="admin-stat-label">Total Employees</div>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon amber">
            <Folder size={18} />
          </div>
          <div>
            <div className="admin-stat-value">
              {employees.filter((e) => e.root_folder_id).length}
            </div>
            <div className="admin-stat-label">Active Workspaces</div>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon green">
            <ShieldCheck size={18} />
          </div>
          <div>
            <div className="admin-stat-value">{uniqueDesignations}</div>
            <div className="admin-stat-label">Designations</div>
          </div>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Designation</th>
              <th>Workspace Folder</th>
              <th>Storage Used</th>
              <th>Status</th>
              <th>Created</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((emp) => (
              <tr key={emp.id}>
                <td>
                  <div className="admin-user-cell">
                    <Avatar name={emp.name} tone="blue" />
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {emp.name}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        @{emp.username}
                      </div>
                    </div>
                  </div>
                </td>
                <td>
                  {emp.designation ? (
                    <span className="pill-blue">{emp.designation}</span>
                  ) : (
                    <span style={{ color: 'var(--text-muted)' }}>â€”</span>
                  )}
                </td>
                <td>
                  <span className="folder-chip">
                    <Folder size={13} color="#eab308" />
                    {emp.root_folder}
                  </span>
                </td>
                <td style={{ color: 'var(--text-secondary)', fontWeight: 500, whiteSpace: 'nowrap' }}>
                  {(() => {
                    const b = Number(emp.storage_used || 0);
                    if (!b) return '0 B';
                    const k = 1024;
                    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
                    const i = Math.floor(Math.log(b) / Math.log(k));
                    return `${parseFloat((b / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
                  })()}
                </td>
                <td>
                  <button
                    type="button"
                    onClick={async () => {
                      const nextStatus = emp.status === 'inactive' ? 'active' : 'inactive';
                      try {
                        await api.updateEmployee({
                          id: emp.id,
                          name: emp.name,
                          username: emp.username,
                          designation: emp.designation || '',
                          status: nextStatus,
                        });
                        notify('success', `${emp.name} is now ${nextStatus}.`);
                        onReload();
                      } catch (err) {
                        notify('error', err.message);
                      }
                    }}
                    title="Click to toggle Active / Inactive"
                    style={{
                      padding: '3px 10px',
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 600,
                      border: 'none',
                      cursor: 'pointer',
                      background: emp.status === 'inactive' ? '#fee2e2' : '#dcfce7',
                      color: emp.status === 'inactive' ? '#b91c1c' : '#15803d',
                    }}
                  >
                    {emp.status === 'inactive' ? 'Inactive' : 'Active'}
                  </button>
                </td>
                <td style={{ color: 'var(--text-muted)' }}>{formatDate(emp.created_at)}</td>
                <td style={{ textAlign: 'right' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {emp.root_folder_id && (
                      <button
                        className="btn btn-secondary"
                        style={{ padding: '5px 10px', fontSize: 12 }}
                        onClick={() => onOpenFolder(emp.root_folder_id)}
                        title="Open employee Drive folder"
                      >
                        <FolderOpen size={13} /> Open Drive
                      </button>
                    )}
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '5px 9px', fontSize: 12 }}
                      onClick={() => openEditModal(emp)}
                      title="Edit employee"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      className="btn btn-danger-ghost"
                      onClick={() => setConfirmDelete(emp)}
                      title="Delete employee"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-state">
                  {search ? 'No employees match your search.' : 'No employees created yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add Employee Modal Popup */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <form
            className="modal-card"
            style={{ maxWidth: 440 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreate}
          >
            <div className="modal-header">
              <div className="modal-title-row">
                <span className="modal-icon-badge blue">
                  <UserPlus size={17} />
                </span>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>Add New Employee</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Creates an account and dedicated Google Drive root folder
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="toast-close"
                onClick={() => setCreateOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 20 }}>
              <div className="form-group">
                <label>Full Name</label>
                <div className="input-with-icon">
                  <User size={15} className="input-leading-icon" />
                  <input
                    className="input"
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. John Doe"
                    required
                  />
                </div>
              </div>
              <div className="form-group">
                <label>Username</label>
                <div className="input-with-icon">
                  <AtSign size={15} className="input-leading-icon" />
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. FST01025"
                    required
                  />
                </div>
              </div>
              <div className="form-group">
                <label>Designation (Optional)</label>
                <div className="input-with-icon">
                  <Briefcase size={15} className="input-leading-icon" />
                  <input
                    className="input"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="e.g. 3D, UI/UX, Developer"
                  />
                </div>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Password</label>
                <PasswordInput
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Set login password"
                  required
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </button>
                <button className="btn btn-primary" type="submit" disabled={creating}>
                  {creating && <Loader2 size={15} className="spin" />}
                  {creating ? 'Creating...' : 'Create Employee'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Edit Employee Modal Popup */}
      {editEmp && (
        <div className="modal-backdrop" onClick={() => setEditEmp(null)}>
          <form
            className="modal-card"
            style={{ maxWidth: 440 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleUpdate}
          >
            <div className="modal-header">
              <div className="modal-title-row">
                <span className="modal-icon-badge blue">
                  <Pencil size={16} />
                </span>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>Edit Employee</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Update details for @{editEmp.username}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="toast-close"
                onClick={() => setEditEmp(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 20 }}>
              <div className="form-group">
                <label>Full Name</label>
                <div className="input-with-icon">
                  <User size={15} className="input-leading-icon" />
                  <input
                    className="input"
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="form-group">
                <label>Username</label>
                <div className="input-with-icon">
                  <AtSign size={15} className="input-leading-icon" />
                  <input
                    className="input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="form-group">
                <label>Designation (Optional)</label>
                <div className="input-with-icon">
                  <Briefcase size={15} className="input-leading-icon" />
                  <input
                    className="input"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    placeholder="e.g. 3D, UI/UX, Developer"
                  />
                </div>
              </div>
              <div className="form-group">
                <label>New Password (leave blank to keep current)</label>
                <PasswordInput
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter new password"
                />
              </div>
              <div className="field-group" style={{ marginBottom: 14 }}>
                <label className="field-label" style={{ display: 'block', marginBottom: 6, fontSize: 13, fontWeight: 500 }}>
                  Status
                </label>
                <select
                  value={empStatus}
                  onChange={(e) => setEmpStatus(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: 8,
                    border: '1px solid #cbd5e1',
                    fontSize: 14,
                    background: '#fff',
                    color: '#0f172a',
                    outline: 'none',
                  }}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  marginBottom: 4,
                }}
              >
                <input
                  type="checkbox"
                  checked={renameFolder}
                  onChange={(e) => setRenameFolder(e.target.checked)}
                  style={{ width: 15, height: 15, accentColor: 'var(--accent)' }}
                />
                Also rename workspace folder in Drive
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditEmp(null)}
                >
                  Cancel
                </button>
                <button className="btn btn-primary" type="submit" disabled={savingEdit}>
                  {savingEdit ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Popup */}
      {confirmDelete && (
        <div className="modal-backdrop" onClick={() => setConfirmDelete(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span style={{ fontWeight: 600, fontSize: 15 }}>Delete Employee</span>
              <button className="toast-close" onClick={() => setConfirmDelete(null)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 20 }}>
              <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
                Are you sure you want to delete <strong>{confirmDelete.name}</strong> (@
                {confirmDelete.username})? Their account and folder permissions will be removed.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConfirmDelete(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-revoke"
                  style={{ padding: '8px 14px', fontSize: 13 }}
                  disabled={deletingId === confirmDelete.id}
                  onClick={handleDelete}
                >
                  {deletingId === confirmDelete.id ? 'Deleting...' : 'Delete Employee'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}

export function PermissionsView({ employees, permissions, loading = false, onRefresh, notify }) {
  const [search, setSearch] = useState('');
  const [grantOpen, setGrantOpen] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(null);

  const [targetOwnerId, setTargetOwnerId] = useState('');
  const [grantedToUserId, setGrantedToUserId] = useState('');
  const [accessType, setAccessType] = useState('all');
  const [selectedFolderIds, setSelectedFolderIds] = useState([]);
  const [ownerFolders, setOwnerFolders] = useState([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [granting, setGranting] = useState(false);
  const [revokingId, setRevokingId] = useState(null);

  useEffect(() => {
    if (!targetOwnerId) {
      setOwnerFolders([]);
      setSelectedFolderIds([]);
      return;
    }
    setFoldersLoading(true);
    setSelectedFolderIds([]);
    api
      .getOwnerFolders(targetOwnerId)
      .then((res) => setOwnerFolders(res.folders || []))
      .catch(() => setOwnerFolders([]))
      .finally(() => setFoldersLoading(false));
  }, [targetOwnerId]);

  function toggleFolderId(id) {
    setSelectedFolderIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleGrant(e) {
    e.preventDefault();
    if (accessType === 'specific' && selectedFolderIds.length === 0) {
      notify('error', 'Please select at least one folder.');
      return;
    }
    setGranting(true);
    try {
      if (accessType === 'all') {
        await api.grantPermission({
          target_owner_id: Number(targetOwnerId),
          granted_to_user_id: Number(grantedToUserId),
          access_type: 'all',
          folder_id: null,
        });
      } else {
        await Promise.all(
          selectedFolderIds.map((fId) =>
            api.grantPermission({
              target_owner_id: Number(targetOwnerId),
              granted_to_user_id: Number(grantedToUserId),
              access_type: 'specific',
              folder_id: Number(fId),
            })
          )
        );
      }
      setGrantOpen(false);
      setTargetOwnerId('');
      setGrantedToUserId('');
      setSelectedFolderIds([]);
      onRefresh();
      notify('success', 'Folder access granted.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setGranting(false);
    }
  }

  async function handleRevoke() {
    if (!confirmRevoke) return;
    setRevokingId(confirmRevoke.id);
    try {
      await api.revokePermission(confirmRevoke.id);
      setConfirmRevoke(null);
      onRefresh();
      notify('success', 'Permission revoked.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setRevokingId(null);
    }
  }

  const q = search.trim().toLowerCase();
  const filtered = permissions.filter((p) =>
    q
      ? p.target_owner_name.toLowerCase().includes(q) ||
        p.granted_to_name.toLowerCase().includes(q) ||
        (p.folder_path || '').toLowerCase().includes(q)
      : true
  );

  const allCount = permissions.filter((p) => p.access_type === 'all').length;
  const specificCount = permissions.filter((p) => p.access_type === 'specific').length;

  return (
    <div className="admin-container">
      <div className="admin-header">
        <div>
          <h2 className="admin-title">Access Control</h2>
          <p className="admin-subtitle">
            Manage cross-employee folder sharing and workspace permissions
          </p>
        </div>
        <div className="admin-header-actions">
          <div className="drive-search" style={{ maxWidth: 260 }}>
            <Search size={15} />
            <input
              type="text"
              placeholder="Search permissions..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button className="drive-search-clear" onClick={() => setSearch('')}>
                <X size={14} />
              </button>
            )}
          </div>
          <button className="btn btn-primary" onClick={() => setGrantOpen(true)}>
            <Plus size={15} />
            Grant Access
          </button>
        </div>
      </div>

      {loading && permissions.length === 0 ? (
        <div
          style={{
            padding: '64px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            color: 'var(--text-muted)',
            fontSize: 14,
          }}
        >
          <Loader2 size={20} className="spin" />
          <span>Loading access control...</span>
        </div>
      ) : (
      <>
      <div className="admin-stats-grid">
        <div className="admin-stat-card">
          <div className="admin-stat-icon blue">
            <Shield size={18} />
          </div>
          <div>
            <div className="admin-stat-value">{permissions.length}</div>
            <div className="admin-stat-label">Total Access Rules</div>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon green">
            <ShieldCheck size={18} />
          </div>
          <div>
            <div className="admin-stat-value">{allCount}</div>
            <div className="admin-stat-label">Full Drive Grants</div>
          </div>
        </div>
        <div className="admin-stat-card">
          <div className="admin-stat-icon amber">
            <Folder size={18} />
          </div>
          <div>
            <div className="admin-stat-value">{specificCount}</div>
            <div className="admin-stat-label">Specific Folder Grants</div>
          </div>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Folder Owner</th>
              <th>Access Scope</th>
              <th>Granted To</th>
              <th>Granted On</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td>
                  <div className="admin-user-cell">
                    <Avatar name={p.target_owner_name} tone="blue" />
                    <div>
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {p.target_owner_name}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        @{p.target_owner_username}
                      </div>
                    </div>
                  </div>
                </td>
                <td>
                  {p.access_type === 'all' ? (
                    <span className="pill-blue">All Folders</span>
                  ) : (
                    <span className="folder-chip">
                      <Folder size={13} color="#eab308" />
                      {p.folder_path}
                    </span>
                  )}
                </td>
                <td>
                  <div className="admin-user-cell">
                    <Avatar name={p.granted_to_name} tone="green" />
                    <div>
                      <div style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                        {p.granted_to_name}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        @{p.granted_to_username}
                      </div>
                    </div>
                  </div>
                </td>
                <td style={{ color: 'var(--text-muted)' }}>{formatDate(p.created_at)}</td>
                <td style={{ textAlign: 'right' }}>
                  <button
                    className="btn-revoke"
                    onClick={() => setConfirmRevoke(p)}
                  >
                    Revoke
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-state">
                  {search
                    ? 'No permissions match your search.'
                    : 'No shared folder permissions configured yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Grant Access Modal Popup */}
      {grantOpen && (
        <div className="modal-backdrop" onClick={() => setGrantOpen(false)}>
          <form
            className="modal-card"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleGrant}
          >
            <div className="modal-header">
              <div>
                <div style={{ fontWeight: 600, fontSize: 15 }}>Grant Folder Access</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                  Share an employee&apos;s Drive or specific folder with another member
                </div>
              </div>
              <button
                type="button"
                className="toast-close"
                onClick={() => setGrantOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 20 }}>
              <div className="form-group">
                <label>Folder Owner</label>
                <select
                  className="input"
                  value={targetOwnerId}
                  onChange={(e) => setTargetOwnerId(e.target.value)}
                  required
                >
                  <option value="">Select owner...</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} (@{e.username})
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>Access Scope</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    type="button"
                    className={`btn ${accessType === 'all' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setAccessType('all')}
                  >
                    All Folders
                  </button>
                  <button
                    type="button"
                    className={`btn ${accessType === 'specific' ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setAccessType('specific')}
                  >
                    Select Folders
                  </button>
                </div>
              </div>

              {accessType === 'specific' && (
                <div className="form-group">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <label style={{ marginBottom: 0 }}>
                      Folders ({selectedFolderIds.length} selected)
                    </label>
                    {ownerFolders.length > 0 && (
                      <button
                        type="button"
                        className="upload-cancel-link"
                        style={{ fontSize: 12 }}
                        onClick={() =>
                          setSelectedFolderIds(
                            selectedFolderIds.length === ownerFolders.length
                              ? []
                              : ownerFolders.map((f) => f.id)
                          )
                        }
                      >
                        {selectedFolderIds.length === ownerFolders.length ? 'Clear all' : 'Select all'}
                      </button>
                    )}
                  </div>
                  <div
                    style={{
                      border: '1px solid #9c9c9c',
                      borderRadius: 8,
                      maxHeight: 190,
                      overflowY: 'auto',
                      background: '#fff',
                    }}
                  >
                    {!targetOwnerId ? (
                      <div style={{ padding: 16, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                        Select a folder owner first.
                      </div>
                    ) : foldersLoading ? (
                      <div style={{ padding: 16, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                        <Loader2 size={15} className="spin" /> Loading folders...
                      </div>
                    ) : ownerFolders.length === 0 ? (
                      <div style={{ padding: 16, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                        No folders found for this owner.
                      </div>
                    ) : (
                      ownerFolders.map((f) => {
                        const checked = selectedFolderIds.includes(f.id);
                        return (
                          <label
                            key={f.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              padding: '9px 12px',
                              borderBottom: '1px solid #f1f5f9',
                              cursor: 'pointer',
                              background: checked ? 'var(--accent-soft)' : 'transparent',
                              marginBottom: 0,
                              fontSize: 13,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFolderId(f.id)}
                              style={{ width: 15, height: 15, accentColor: 'var(--accent)' }}
                            />
                            <Folder size={15} color="#eab308" style={{ flexShrink: 0 }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {f.disk_path}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Grant To Employee</label>
                <select
                  className="input"
                  value={grantedToUserId}
                  onChange={(e) => setGrantedToUserId(e.target.value)}
                  required
                >
                  <option value="">Select recipient...</option>
                  {employees
                    .filter((e) => String(e.id) !== String(targetOwnerId))
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} (@{e.username})
                      </option>
                    ))}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setGrantOpen(false)}
                >
                  Cancel
                </button>
                <button className="btn btn-primary" type="submit" disabled={granting}>
                  {granting && <Loader2 size={15} className="spin" />}
                  {granting ? 'Granting...' : 'Grant Access'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Revoke Confirmation Popup */}
      {confirmRevoke && (
        <div className="modal-backdrop" onClick={() => setConfirmRevoke(null)}>
          <div
            className="modal-card"
            style={{ maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span style={{ fontWeight: 600, fontSize: 15 }}>Revoke Access</span>
              <button className="toast-close" onClick={() => setConfirmRevoke(null)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 20 }}>
              <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
                Remove <strong>{confirmRevoke.granted_to_name}</strong>&apos;s access to{' '}
                <strong>{confirmRevoke.target_owner_name}</strong>&apos;s{' '}
                {confirmRevoke.access_type === 'all'
                  ? 'folders'
                  : `folder (${confirmRevoke.folder_path})`}
                ?
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConfirmRevoke(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-revoke"
                  style={{ padding: '8px 14px', fontSize: 13 }}
                  disabled={revokingId === confirmRevoke.id}
                  onClick={handleRevoke}
                >
                  {revokingId === confirmRevoke.id ? 'Revoking...' : 'Revoke Access'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}

export function UploadEndpointsView({ notify }) {
  const [endpoints, setEndpoints] = useState([]);
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [folderId, setFolderId] = useState('');
  const [selectedFolderPath, setSelectedFolderPath] = useState('');
  const [browseParentId, setBrowseParentId] = useState(null);
  const [folderSearch, setFolderSearch] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await api.getUploadEndpoints();
      setEndpoints(res.endpoints || []);
      const allFolders = res.folders || [];
      setFolders(allFolders);
      if (!folderId && allFolders.length) {
        const firstRoot = allFolders.find((f) => f.parent_id === null) || allFolders[0];
        setFolderId(String(firstRoot.id));
        setSelectedFolderPath(firstRoot.name);
      }
    } catch (err) {
      notify('error', err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    if (!name.trim() || !folderId || !password) return;
    setCreating(true);
    try {
      await api.createUploadEndpoint({
        name: name.trim(),
        folder_id: Number(folderId),
        password,
      });
      setName('');
      setPassword('');
      notify('success', 'Upload endpoint created.');
      await load();
    } catch (err) {
      notify('error', err.message);
    } finally {
      setCreating(false);
    }
  }

  function copyText(text, label) {
    navigator.clipboard.writeText(text);
    notify('success', `${label} copied to clipboard.`);
  }

  return (
    <div style={{ padding: '28px 36px', maxWidth: 1100, margin: '0 auto', width: '100%' }}>
      <div style={{ marginBottom: 20 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>Upload API Endpoints</h2>
        <p style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>
          Create password-protected PHP upload links for external apps to upload files directly into a specific folder.
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        autoComplete="off"
        style={{
          background: '#fff',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: 20,
          marginBottom: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(200px, 1fr) minmax(200px, 1fr) auto',
            gap: 12,
            alignItems: 'end',
          }}
        >
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              Endpoint Name
            </label>
            <input
              className="input"
              name="endpoint_name"
              autoComplete="off"
              placeholder="e.g. Website Contact Form"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              style={{ width: '100%' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
              Upload Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                className="input"
                name="endpoint_password"
                autoComplete="new-password"
                type={showPass ? 'text' : 'password'}
                placeholder="Set endpoint password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                style={{ width: '100%', paddingRight: 34 }}
              />
              <button
                type="button"
                onClick={() => setShowPass((s) => !s)}
                style={{
                  position: 'absolute',
                  right: 8,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: '#64748b',
                  cursor: 'pointer',
                }}
              >
                {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>
          <button className="btn btn-primary" type="submit" disabled={creating} style={{ height: 38, padding: '0 18px' }}>
            <Plus size={15} /> {creating ? 'Creating...' : 'Create Endpoint'}
          </button>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>Target Folder</span>
              {selectedFolderPath && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: '#1d4ed8',
                    background: '#eff6ff',
                    border: '1px solid #bfdbfe',
                    padding: '2px 8px',
                    borderRadius: 999,
                  }}
                >
                  Selected: {selectedFolderPath}
                </span>
              )}
            </div>
            <input
              className="input"
              placeholder="Filter folders..."
              value={folderSearch}
              onChange={(e) => setFolderSearch(e.target.value)}
              style={{ width: 200, height: 30, fontSize: 12, padding: '0 10px' }}
            />
          </div>
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 8,
              background: '#f8fafc',
              padding: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 8, fontSize: 12 }}>
              <button
                type="button"
                className="crumb-btn"
                onClick={() => setBrowseParentId(null)}
              >
                All Roots
              </button>
              {(() => {
                const trail = [];
                let curr = folders.find((f) => f.id === browseParentId);
                while (curr) {
                  trail.unshift(curr);
                  curr = curr.parent_id ? folders.find((f) => f.id === curr.parent_id) : null;
                }
                return trail.map((b) => (
                  <span key={b.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>&rsaquo;</span>
                    <button
                      type="button"
                      className="crumb-btn"
                      onClick={() => {
                        setBrowseParentId(b.id);
                        setFolderId(String(b.id));
                        setSelectedFolderPath(b.name);
                      }}
                    >
                      {b.name}
                    </button>
                  </span>
                ));
              })()}
            </div>
            <div style={{ maxHeight: 190, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 6 }}>
              {folders
                .filter((f) => (browseParentId === null ? f.parent_id === null : Number(f.parent_id) === Number(browseParentId)))
                .filter((f) => !folderSearch.trim() || f.name.toLowerCase().includes(folderSearch.trim().toLowerCase()))
                .map((f) => {
                  const isSel = String(f.id) === String(folderId);
                  return (
                    <div
                      key={f.id}
                      onClick={() => {
                        setFolderId(String(f.id));
                        setSelectedFolderPath(f.name);
                      }}
                      onDoubleClick={() => {
                        setBrowseParentId(f.id);
                        setFolderId(String(f.id));
                        setSelectedFolderPath(f.name);
                        setFolderSearch('');
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 10px',
                        borderRadius: 6,
                        cursor: 'pointer',
                        fontSize: 12,
                        fontWeight: isSel ? 600 : 400,
                        background: isSel ? '#dbeafe' : '#fff',
                        border: isSel ? '1px solid #1a73e8' : '1px solid var(--border)',
                      }}
                      title="Click to select, double-click to open"
                    >
                      <Folder size={14} color="#f59e0b" />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      </form>

      {loading ? (
        <div style={{ padding: 32, textAlign: 'center', color: '#64748b', fontSize: 13 }}>
          <Loader2 size={18} className="spin" /> Loading endpoints...
        </div>
      ) : endpoints.length === 0 ? (
        <div className="empty-state">No upload endpoints created yet.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {endpoints.map((ep) => {
            const url = api.getPublicUploadUrl(ep.token);
            const snippet = `const fd = new FormData();\nfd.append('file', fileInput.files[0]);\nfd.append('password', 'YOUR_PASSWORD');\nawait fetch('${url}', { method: 'POST', body: fd });`;
            return (
              <div
                key={ep.id}
                style={{
                  background: '#fff',
                  border: '1px solid var(--border)',
                  borderRadius: 12,
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Key size={16} color="#1a73e8" />
                    <span style={{ fontWeight: 600, fontSize: 15 }}>{ep.name}</span>
                    <span style={{ fontSize: 12, color: '#64748b' }}>
                      &rarr; Folder: <strong>{ep.folder_name || `#${ep.folder_id}`}</strong>
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className={`btn ${Number(ep.is_active) ? 'btn-secondary' : 'btn-primary'}`}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={async () => {
                        await api.toggleUploadEndpoint(ep.id);
                        load();
                      }}
                    >
                      {Number(ep.is_active) ? 'Active (Pause)' : 'Paused (Enable)'}
                    </button>
                    <button
                      type="button"
                      className="btn-revoke"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={async () => {
                        await api.deleteUploadEndpoint(ep.id);
                        notify('success', 'Endpoint deleted.');
                        load();
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    background: '#f8fafc',
                    padding: '8px 10px',
                    borderRadius: 8,
                    fontSize: 12,
                    fontFamily: 'monospace',
                    overflowX: 'auto',
                  }}
                >
                  <span style={{ flex: 1, whiteSpace: 'nowrap' }}>POST {url}</span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => copyText(url, 'Endpoint URL')}
                  >
                    <Copy size={12} /> Copy URL
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => copyText(snippet, 'JS Snippet')}
                  >
                    <Copy size={12} /> Copy JS Snippet
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

