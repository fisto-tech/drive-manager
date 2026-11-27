import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Copy,
  Download,
  Eye,
  EyeOff,
  File as FileIcon,
  FileArchive,
  FileImage,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Info,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  LogOut,
  MoreVertical,
  Pencil,
  RefreshCw,
  Scissors,
  Search,
  Shield,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from './api';

async function extractDroppedFiles(dataTransfer) {
  const items = Array.from(dataTransfer.items || []);
  const entries = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length === 0) {
    return Array.from(dataTransfer.files || []);
  }

  const collected = [];
  async function walk(entry, prefix = '') {
    if (entry.isFile) {
      await new Promise((resolve) => {
        entry.file((file) => {
          file._relativePath = prefix ? `${prefix}/${file.name}` : file.name;
          collected.push(file);
          resolve();
        }, resolve);
      });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const dirPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      const readBatch = () =>
        new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
      let batch = await readBatch();
      while (batch.length > 0) {
        for (const child of batch) {
          await walk(child, dirPath);
        }
        batch = await readBatch();
      }
    }
  }

  for (const entry of entries) {
    await walk(entry, '');
  }
  return collected;
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function getFileIcon(mimeType = '', name = '') {
  const lower = name.toLowerCase();
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(lower)) {
    return <FileImage size={18} color="#4285F4" />;
  }
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
    return <FileText size={18} color="#EA4335" />;
  }
  if (mimeType.includes('zip') || /\.(zip|rar|7z|tar|gz)$/.test(lower)) {
    return <FileArchive size={18} color="#F59E0B" />;
  }
  return <FileIcon size={18} color="#5F6368" />;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [tab, setTab] = useState('drive'); // 'drive' | 'employees' | 'permissions'
  const [toasts, setToasts] = useState([]);

  // Drive state
  const [myDrive, setMyDrive] = useState(null);
  const [sharedFolders, setSharedFolders] = useState([]);
  const [currentFolderId, setCurrentFolderId] = useState(null);
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [subfolders, setSubfolders] = useState([]);
  const [files, setFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [folderLoading, setFolderLoading] = useState(false);
  const [rootsLoading, setRootsLoading] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [deletingKey, setDeletingKey] = useState(null);
  const [gdriveLoading, setGdriveLoading] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [viewMode, setViewMode] = useState('grid'); // 'list' | 'grid'
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all'); // 'all' | 'folders' | 'images' | 'pdfs' | 'archives' | 'other'
  const [sortBy, setSortBy] = useState('name'); // 'name' | 'size'
  const [previewFile, setPreviewFile] = useState(null);
  const [detailsFile, setDetailsFile] = useState(null);
  const [moveTarget, setMoveTarget] = useState(null);
  const [selectedKey, setSelectedKey] = useState(null);
  const [selectedItems, setSelectedItems] = useState([]); // [{ type, id, name }]
  const [clipboard, setClipboard] = useState(null); // { mode: 'copy' | 'cut', items: [...] }
  const [contextMenu, setContextMenu] = useState(null); // { x, y, bg?: true, type?, item? }
  const [openMenuKey, setOpenMenuKey] = useState(null);
  const [dialog, setDialog] = useState(null);
  const folderCacheRef = useRef({});

  // Admin state
  const [employees, setEmployees] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [gdriveConnected, setGdriveConnected] = useState(false);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);

  useEffect(() => {
    api
      .me()
      .then((res) => {
        if (res.user) {
          setUser(res.user);
        }
      })
      .catch(() => {})
      .finally(() => setAuthLoading(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    loadRoots();
    if (user.role === 'superadmin') {
      loadEmployees();
      loadPermissions();
      api
        .getGoogleStatus()
        .then((res) => setGdriveConnected(Boolean(res.connected)))
        .catch(() => {});
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('gdrive') === 'connected') {
      notify('success', 'Google Drive linked successfully.');
      window.history.replaceState({}, '', '/');
    } else if (params.get('gdrive') === 'error') {
      const msg = params.get('msg');
      notify('error', msg ? `Failed to link Google Drive: ${msg}` : 'Failed to link Google Drive.');
      window.history.replaceState({}, '', '/');
    }
  }, [user]);

  useEffect(() => {
    if (currentFolderId) {
      loadFolder(currentFolderId);
    }
  }, [currentFolderId]);

  useEffect(() => {
    const closeMenu = () => {
      setOpenMenuKey(null);
      setContextMenu(null);
    };
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, []);

  useEffect(() => {
    const hasActive = uploads.some((u) => u.status === 'uploading');
    if (!hasActive) return;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [uploads]);

  function notify(type, text) {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }

  function dismissToast(id) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  async function loadRoots() {
    setRootsLoading(true);
    try {
      const res = await api.getRoots();
      setMyDrive(res.my_drive);
      setSharedFolders(res.shared_folders || []);
      if (res.my_drive) {
        setCurrentFolderId(res.my_drive.id);
      } else if (res.shared_folders?.length > 0) {
        setCurrentFolderId(res.shared_folders[0].id);
      } else {
        setCurrentFolderId(null);
      }
    } catch (err) {
      notify('error', err.message);
    } finally {
      setRootsLoading(false);
    }
  }

  async function loadFolder(folderId, force = false) {
    const cached = folderCacheRef.current[folderId];
    if (cached && !force) {
      setBreadcrumbs(cached.breadcrumbs || []);
      setSubfolders(cached.folders || []);
      setFiles(cached.files || []);
    } else {
      setFolderLoading(true);
    }
    try {
      const res = await api.listFolder(folderId);
      folderCacheRef.current[folderId] = res;
      setBreadcrumbs(res.breadcrumbs || []);
      setSubfolders(res.folders || []);
      setFiles(res.files || []);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setFolderLoading(false);
    }
  }

  async function loadEmployees() {
    try {
      const res = await api.getEmployees();
      setEmployees(res.employees || []);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function loadPermissions() {
    try {
      const res = await api.getPermissions();
      setPermissions(res.permissions || []);
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleLogout() {
    await api.logout();
    setUser(null);
    setCurrentFolderId(null);
    setTab('drive');
  }

  function handleCreateFolder() {
    if (!currentFolderId || creatingFolder) return;
    setDialog({
      mode: 'prompt',
      title: 'New Folder',
      value: '',
      placeholder: 'Enter folder name',
      confirmLabel: 'Create',
      onConfirm: async (name) => {
        if (!name.trim()) return;
        setCreatingFolder(true);
        try {
          await api.createFolder(currentFolderId, name.trim());
          loadFolder(currentFolderId, true);
          notify('success', 'Folder created.');
        } catch (err) {
          notify('error', err.message);
        } finally {
          setCreatingFolder(false);
        }
      },
    });
  }

  async function handleUpload(fileList) {
    if (!currentFolderId || !fileList || fileList.length === 0) return;
    const items = Array.from(fileList);

    const entries = items.map((file, idx) => ({
      id: Date.now() + idx + Math.random(),
      file,
      name: file.webkitRelativePath || file.name,
      progress: 0,
      status: 'uploading',
      xhr: null,
    }));

    setUploads((prev) => [
      ...prev,
      ...entries.map(({ file: _f, ...rest }) => rest),
    ]);

    let successCount = 0;
    await Promise.all(
      entries.map(async (entry) => {
        try {
          await api.uploadFiles(
            currentFolderId,
            [entry.file],
            (pct) => {
              setUploads((prev) =>
                prev.map((u) => (u.id === entry.id ? { ...u, progress: pct } : u))
              );
            },
            (xhr) => {
              setUploads((prev) =>
                prev.map((u) => (u.id === entry.id ? { ...u, xhr } : u))
              );
            }
          );
          successCount += 1;
          setUploads((prev) =>
            prev.map((u) =>
              u.id === entry.id ? { ...u, progress: 100, status: 'done' } : u
            )
          );
        } catch (err) {
          setUploads((prev) =>
            prev.map((u) =>
              u.id === entry.id ? { ...u, status: 'error', error: err.message } : u
            )
          );
          notify('error', `${entry.name}: ${err.message}`);
        }
      })
    );

    if (successCount > 0) {
      loadFolder(currentFolderId);
      notify('success', `Uploaded ${successCount} file(s).`);
    }
  }

  function handleDeleteFile(fileId, name) {
    setDialog({
      mode: 'confirm',
      title: 'Delete File',
      message: `Are you sure you want to delete "${name}"?`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        setDeletingKey(`f-${fileId}`);
        try {
          await api.deleteFile(fileId);
          loadFolder(currentFolderId, true);
          notify('success', 'File deleted.');
        } catch (err) {
          notify('error', err.message);
        } finally {
          setDeletingKey(null);
        }
      },
    });
  }

  function handleDeleteFolder(folderId, name) {
    setDialog({
      mode: 'confirm',
      title: 'Delete Folder',
      message: `Are you sure you want to delete "${name}" and its contents?`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        setDeletingKey(`d-${folderId}`);
        try {
          await api.deleteFolder(folderId);
          loadFolder(currentFolderId, true);
          notify('success', 'Folder deleted.');
        } catch (err) {
          notify('error', err.message);
        } finally {
          setDeletingKey(null);
        }
      },
    });
  }

  function handleCopyLink(file) {
    const url = api.getDownloadUrl(file.id, file.name);
    navigator.clipboard
      .writeText(url)
      .then(() => notify('success', 'Link copied to clipboard.'))
      .catch(() => notify('error', 'Failed to copy link.'));
  }

  function handleRename(type, id, currentName) {
    setDialog({
      mode: 'prompt',
      title: `Rename ${type === 'folder' ? 'Folder' : 'File'}`,
      value: currentName,
      placeholder: 'Enter new name',
      confirmLabel: 'Rename',
      onConfirm: async (newName) => {
        if (!newName.trim() || newName.trim() === currentName) return;
        try {
          await api.renameItem(type, id, newName.trim());
          loadFolder(currentFolderId, true);
          notify('success', 'Renamed successfully.');
        } catch (err) {
          notify('error', err.message);
        }
      },
    });
  }

  if (authLoading) {
    return <div className="login-page">Loading...</div>;
  }

  if (!user) {
    return <LoginView onSuccess={(u) => setUser(u)} />;
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <HardDrive size={20} color="#2563eb" />
          <span>FistoDrive</span>
        </div>

        <div className="nav-section-label">Storage</div>
        {myDrive && (
          <button
            className={`nav-item ${tab === 'drive' && currentFolderId === myDrive.id ? 'active' : ''}`}
            onClick={() => {
              setTab('drive');
              setCurrentFolderId(myDrive.id);
            }}
          >
            <Folder size={16} />
            <span>My Drive</span>
          </button>
        )}

        {sharedFolders.length > 0 && (
          <>
            <div className="nav-section-label">
              {user.role === 'superadmin' ? 'Employee Drives' : 'Shared with Me'}
            </div>
            {sharedFolders.map((f) => (
              <button
                key={f.id}
                className={`nav-item ${tab === 'drive' && currentFolderId === f.id ? 'active' : ''}`}
                onClick={() => {
                  setTab('drive');
                  setCurrentFolderId(f.id);
                }}
                title={`${f.owner_name || f.name} (${f.name})`}
              >
                <Folder size={16} color="#F9A825" fill="#FFC107" />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {f.owner_name || f.name}
                </span>
              </button>
            ))}
          </>
        )}

        {user.role === 'superadmin' && (
          <>
            <div className="nav-section-label">Administration</div>
            <button
              className={`nav-item ${tab === 'employees' ? 'active' : ''}`}
              onClick={() => setTab('employees')}
            >
              <Users size={16} />
              <span>Employees</span>
            </button>
            <button
              className={`nav-item ${tab === 'permissions' ? 'active' : ''}`}
              onClick={() => setTab('permissions')}
            >
              <Shield size={16} />
              <span>Access Control</span>
            </button>
            <div className="nav-section-label">Google Drive</div>
            {gdriveConnected ? (
              <button
                className="nav-item"
                disabled={gdriveLoading}
                onClick={async () => {
                  setGdriveLoading(true);
                  try {
                    await api.disconnectGoogle();
                    setGdriveConnected(false);
                    notify('success', 'Google Drive disconnected.');
                  } catch (err) {
                    notify('error', err.message);
                  } finally {
                    setGdriveLoading(false);
                  }
                }}
              >
                {gdriveLoading ? <Loader2 size={16} className="spin" /> : <HardDrive size={16} color="#16a34a" />}
                <span>{gdriveLoading ? 'Disconnecting...' : 'Linked (Disconnect)'}</span>
              </button>
            ) : (
              <button
                className="nav-item"
                disabled={gdriveLoading}
                onClick={async () => {
                  setGdriveLoading(true);
                  try {
                    const res = await api.getGoogleConnectUrl();
                    window.location.href = res.url;
                  } catch (err) {
                    notify('error', err.message);
                    setGdriveLoading(false);
                  }
                }}
              >
                {gdriveLoading ? <Loader2 size={16} className="spin" /> : <HardDrive size={16} />}
                <span>{gdriveLoading ? 'Redirecting...' : 'Link Google Drive'}</span>
              </button>
            )}
          </>
        )}

        <div className="sidebar-footer">
          <div className="user-badge">
            <div className="user-badge-name">{user.name}</div>
            <div className="user-badge-role">
              @{user.username} · {user.role}
            </div>
          </div>
          <button className="nav-item" onClick={handleLogout}>
            <LogOut size={16} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="main-content">
        <div className="toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.type === 'error' ? 'toast-error' : 'toast-success'}`}>
              <span>{t.text}</span>
              <button
                type="button"
                className="toast-close"
                onClick={() => dismissToast(t.id)}
                aria-label="Close notification"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>

        {tab === 'drive' && (
          <div>
            <div className="page-header">
              <h2 className="page-title">Drive Explorer</h2>
              {currentFolderId && (
                <div className="toolbar">
                  <button
                    className="btn btn-secondary"
                    onClick={() => loadFolder(currentFolderId, true)}
                    disabled={folderLoading}
                    title="Refresh"
                  >
                    <RefreshCw size={15} className={folderLoading ? 'spin' : ''} />
                    Refresh
                  </button>
                  <button className="btn btn-secondary" onClick={handleCreateFolder} disabled={creatingFolder}>
                    {creatingFolder ? <Loader2 size={15} className="spin" /> : <FolderPlus size={15} />}
                    {creatingFolder ? 'Creating...' : 'New Folder'}
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => folderInputRef.current?.click()}
                  >
                    <Upload size={15} /> Upload Folder
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={15} /> Upload Files
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    hidden
                    onChange={(e) => {
                      handleUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    webkitdirectory=""
                    directory=""
                    multiple
                    hidden
                    onChange={(e) => {
                      handleUpload(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </div>
              )}
            </div>

            {breadcrumbs.length > 0 && (
              <div className="breadcrumbs">
                {breadcrumbs.map((b, idx) => (
                  <span key={b.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {idx > 0 && <ChevronRight size={14} />}
                    <button
                      className={`crumb-btn ${idx === breadcrumbs.length - 1 ? 'current' : ''}`}
                      onClick={() => setCurrentFolderId(b.id)}
                    >
                      {b.name}
                    </button>
                  </span>
                ))}
              </div>
            )}

            {currentFolderId ? (
              <>
                <div
                  className={`dropzone ${dragging ? 'dragging' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setDragging(false);
                    const dropped = await extractDroppedFiles(e.dataTransfer);
                    handleUpload(dropped);
                  }}
                >
                  Drag and drop files here (documents, images, .zip, or any file)
                </div>

                <div className="filter-bar">
                  <div className="filter-left">
                    <div className="search-wrap">
                      <Search size={15} className="search-icon" />
                      <input
                        className="input"
                        placeholder="Search files and folders..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>
                    <select
                      className="input"
                      style={{ width: 'auto', minWidth: 130 }}
                      value={typeFilter}
                      onChange={(e) => setTypeFilter(e.target.value)}
                    >
                      <option value="all">All Types</option>
                      <option value="folders">Folders</option>
                      <option value="images">Images</option>
                      <option value="pdfs">PDFs</option>
                      <option value="archives">Archives (.zip)</option>
                      <option value="other">Other Files</option>
                    </select>
                    <select
                      className="input"
                      style={{ width: 'auto', minWidth: 120 }}
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                    >
                      <option value="name">Sort: Name</option>
                      <option value="size">Sort: Size</option>
                    </select>
                  </div>
                  <div className="view-toggle">
                    <button
                      type="button"
                      className={`view-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
                      onClick={() => setViewMode('list')}
                      title="List view"
                    >
                      <List size={16} />
                    </button>
                    <button
                      type="button"
                      className={`view-toggle-btn ${viewMode === 'grid' ? 'active' : ''}`}
                      onClick={() => setViewMode('grid')}
                      title="Grid view"
                    >
                      <LayoutGrid size={16} />
                    </button>
                  </div>
                </div>

                {(() => {
                  const q = searchQuery.trim().toLowerCase();
                  const filteredFolders = (
                    typeFilter === 'all' || typeFilter === 'folders'
                      ? subfolders.filter((f) => f.name.toLowerCase().includes(q))
                      : []
                  ).sort((a, b) => a.name.localeCompare(b.name));
                  const filteredFiles = (
                    typeFilter === 'folders'
                      ? []
                      : files.filter((file) => {
                          if (!file.name.toLowerCase().includes(q)) return false;
                          if (typeFilter === 'all') return true;
                          const mime = file.mime_type || '';
                          const lower = file.name.toLowerCase();
                          const isImg = mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(lower);
                          const isPdf = mime === 'application/pdf' || lower.endsWith('.pdf');
                          const isZip = mime.includes('zip') || /\.(zip|rar|7z|tar|gz)$/.test(lower);
                          if (typeFilter === 'images') return isImg;
                          if (typeFilter === 'pdfs') return isPdf;
                          if (typeFilter === 'archives') return isZip;
                          return !isImg && !isPdf && !isZip;
                        })
                  ).sort((a, b) =>
                    sortBy === 'size' ? (b.size || 0) - (a.size || 0) : a.name.localeCompare(b.name)
                  );

                  if (folderLoading) {
                    return (
                      <div className="card">
                        <div className="loading-row">
                          <Loader2 size={18} className="spin" />
                          <span>Loading folder...</span>
                        </div>
                      </div>
                    );
                  }

                  if (viewMode === 'grid') {
                    if (filteredFolders.length === 0 && filteredFiles.length === 0) {
                      return (
                        <div className="card empty-state">
                          No matching files or folders.
                        </div>
                      );
                    }
                    return (
                      <div>
                        {filteredFolders.length > 0 && (
                          <>
                            <div className="gdrive-section-label">Folders</div>
                            <div className="gdrive-folders-grid">
                              {filteredFolders.map((folder) => {
                                const key = `d-${folder.id}`;
                                return (
                                  <div
                                    key={key}
                                    className={`gdrive-folder-pill ${selectedKey === key ? 'selected' : ''}`}
                                    onClick={() => setSelectedKey(key)}
                                    onDoubleClick={() => setCurrentFolderId(folder.id)}
                                  >
                                    <div className="gdrive-folder-btn" title={`${folder.name} (double-click to open)`}>
                                      <Folder size={18} color="#5F6368" fill="#5F6368" />
                                      <span>{folder.name}</span>
                                    </div>
                                    <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
                                      <button
                                        type="button"
                                        className="menu-btn"
                                        onClick={() => setOpenMenuKey(openMenuKey === key ? null : key)}
                                        title="More actions"
                                      >
                                        <MoreVertical size={15} />
                                      </button>
                                      {openMenuKey === key && (
                                        <div className="dropdown-menu">
                                          <button
                                            className="dropdown-item"
                                            onClick={() => {
                                              setOpenMenuKey(null);
                                              setCurrentFolderId(folder.id);
                                            }}
                                          >
                                            <Folder size={14} /> Open
                                          </button>
                                          <button
                                            className="dropdown-item"
                                            onClick={() => {
                                              setOpenMenuKey(null);
                                              handleRename('folder', folder.id, folder.name);
                                            }}
                                          >
                                            <Pencil size={14} /> Rename
                                          </button>
                                          <button
                                            className="dropdown-item danger"
                                            onClick={() => {
                                              setOpenMenuKey(null);
                                              handleDeleteFolder(folder.id, folder.name);
                                            }}
                                          >
                                            <Trash2 size={14} /> Delete
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </>
                        )}

                        {filteredFiles.length > 0 && (
                          <>
                            <div className="gdrive-section-label">Files</div>
                            <div className="gdrive-files-grid">
                              {filteredFiles.map((file) => {
                                const key = `f-${file.id}`;
                                const isImg = (file.mime_type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name);
                                return (
                                  <div
                                    key={key}
                                    className={`gdrive-file-card ${selectedKey === key ? 'selected' : ''}`}
                                    onClick={() => setSelectedKey(key)}
                                    onDoubleClick={() => setPreviewFile(file)}
                                  >
                                    <div className="gdrive-file-header">
                                      <div className="gdrive-file-title" title={file.name}>
                                        {getFileIcon(file.mime_type, file.name)}
                                        <span>{file.name}</span>
                                      </div>
                                      <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          type="button"
                                          className="menu-btn"
                                          onClick={() => setOpenMenuKey(openMenuKey === key ? null : key)}
                                          title="More actions"
                                        >
                                          <MoreVertical size={15} />
                                        </button>
                                        {openMenuKey === key && (
                                          <div className="dropdown-menu">
                                            <button
                                              className="dropdown-item"
                                              onClick={() => {
                                                setOpenMenuKey(null);
                                                setPreviewFile(file);
                                              }}
                                            >
                                              <Eye size={14} /> Preview
                                            </button>
                                            <a
                                              className="dropdown-item"
                                              href={api.getDownloadUrl(file.id, file.name)}
                                              onClick={() => setOpenMenuKey(null)}
                                            >
                                              <Download size={14} /> Download
                                            </a>
                                            <button
                                              className="dropdown-item"
                                              onClick={() => {
                                                setOpenMenuKey(null);
                                                handleRename('file', file.id, file.name);
                                              }}
                                            >
                                              <Pencil size={14} /> Rename
                                            </button>
                                            <button
                                              className="dropdown-item"
                                              onClick={() => {
                                                setOpenMenuKey(null);
                                                setDetailsFile(file);
                                              }}
                                            >
                                              <Info size={14} /> File details
                                            </button>
                                            <button
                                              className="dropdown-item danger"
                                              onClick={() => {
                                                setOpenMenuKey(null);
                                                handleDeleteFile(file.id, file.name);
                                              }}
                                            >
                                              <Trash2 size={14} /> Delete
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <div className="gdrive-thumb" title="Double-click to preview">
                                      {isImg ? (
                                        <img
                                          src={api.getPreviewUrl(file.id, file.name, file.mime_type)}
                                          alt={file.name}
                                          loading="lazy"
                                        />
                                      ) : (
                                        <div style={{ textAlign: 'center', color: '#6b7280' }}>
                                          {getFileIcon(file.mime_type, file.name)}
                                          <div style={{ fontSize: 11, marginTop: 4 }}>{formatBytes(file.size)}</div>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Name</th>
                            <th>Type</th>
                            <th>Size</th>
                            <th style={{ textAlign: 'right' }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredFolders.map((folder) => (
                            <tr key={`d-${folder.id}`}>
                              <td>
                                <button
                                  className="row-link"
                                  onClick={() => setCurrentFolderId(folder.id)}
                                >
                                  <Folder size={18} color="#F9A825" fill="#FFC107" />
                                  <span>{folder.name}</span>
                                </button>
                              </td>
                              <td>Folder</td>
                              <td>—</td>
                              <td style={{ textAlign: 'right' }}>
                                <button
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 8px', marginRight: 6 }}
                                  title="Rename folder"
                                  onClick={() => handleRename('folder', folder.id, folder.name)}
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  className="btn btn-danger-ghost"
                                  title="Delete folder"
                                  disabled={deletingKey === `d-${folder.id}`}
                                  onClick={() => handleDeleteFolder(folder.id, folder.name)}
                                >
                                  {deletingKey === `d-${folder.id}` ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                                </button>
                              </td>
                            </tr>
                          ))}
                          {filteredFiles.map((file) => (
                            <tr key={`f-${file.id}`}>
                              <td>
                                <span className="row-link" style={{ cursor: 'default' }}>
                                  {getFileIcon(file.mime_type, file.name)}
                                  <span>{file.name}</span>
                                </span>
                              </td>
                              <td>{file.mime_type || 'File'}</td>
                              <td>{formatBytes(file.size)}</td>
                              <td style={{ textAlign: 'right' }}>
                                <a
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 8px', marginRight: 6, textDecoration: 'none' }}
                                  href={api.getDownloadUrl(file.id, file.name)}
                                  title="Download"
                                >
                                  <Download size={14} />
                                </a>
                                <button
                                  className="btn btn-secondary"
                                  style={{ padding: '4px 8px', marginRight: 6 }}
                                  title="Rename file"
                                  onClick={() => handleRename('file', file.id, file.name)}
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  className="btn btn-danger-ghost"
                                  title="Delete file"
                                  disabled={deletingKey === `f-${file.id}`}
                                  onClick={() => handleDeleteFile(file.id, file.name)}
                                >
                                  {deletingKey === `f-${file.id}` ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                                </button>
                              </td>
                            </tr>
                          ))}
                          {filteredFolders.length === 0 && filteredFiles.length === 0 && (
                            <tr>
                              <td colSpan={4} className="empty-state">
                                No matching files or folders.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </>
            ) : rootsLoading ? (
              <div className="card">
                <div className="loading-row">
                  <Loader2 size={18} className="spin" />
                  <span>Loading drives...</span>
                </div>
              </div>
            ) : (
              <div className="card empty-state">
                No drives available yet. {user.role === 'superadmin' ? 'Create an employee to initialize their drive.' : ''}
              </div>
            )}
          </div>
        )}

        {tab === 'employees' && user.role === 'superadmin' && (
          <EmployeesView
            employees={employees}
            onRefresh={() => {
              loadEmployees();
              loadRoots();
            }}
            notify={notify}
          />
        )}

        {tab === 'permissions' && user.role === 'superadmin' && (
          <PermissionsView
            employees={employees}
            permissions={permissions}
            onRefresh={loadPermissions}
            notify={notify}
          />
        )}

        {detailsFile && (
          <div className="sidepanel-backdrop" onClick={() => setDetailsFile(null)}>
            <aside className="sidepanel" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, minWidth: 0 }}>
                  {getFileIcon(detailsFile.mime_type, detailsFile.name)}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {detailsFile.name}
                  </span>
                </div>
                <button className="toast-close" onClick={() => setDetailsFile(null)}>
                  <X size={18} />
                </button>
              </div>
              <div className="sidepanel-body">
                {((detailsFile.mime_type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(detailsFile.name)) && (
                  <div className="gdrive-thumb" style={{ height: 160 }} onClick={() => setPreviewFile(detailsFile)}>
                    <img
                      src={api.getPreviewUrl(detailsFile.id, detailsFile.name, detailsFile.mime_type)}
                      alt={detailsFile.name}
                    />
                  </div>
                )}
                <div className="sidepanel-row">
                  <span className="sidepanel-label">Type</span>
                  <span>{detailsFile.mime_type || 'Unknown'}</span>
                </div>
                <div className="sidepanel-row">
                  <span className="sidepanel-label">Size</span>
                  <span>{formatBytes(detailsFile.size)}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <a
                    className="btn btn-primary"
                    style={{ textDecoration: 'none', flex: 1 }}
                    href={api.getDownloadUrl(detailsFile.id, detailsFile.name)}
                  >
                    <Download size={14} /> Download
                  </a>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() => handleCopyLink(detailsFile)}
                  >
                    <Link2 size={14} /> Copy link
                  </button>
                </div>
              </div>
            </aside>
          </div>
        )}

        {moveTarget && (
          <MoveModal
            target={moveTarget}
            roots={[...(myDrive ? [myDrive] : []), ...sharedFolders]}
            onClose={() => setMoveTarget(null)}
            onMove={async (targetFolderId) => {
              try {
                await api.moveItem(
                  moveTarget.type,
                  moveTarget.id,
                  targetFolderId,
                  moveTarget.oldParentGdriveId || null
                );
                setMoveTarget(null);
                loadFolder(currentFolderId, true);
                notify('success', `Moved "${moveTarget.name}" successfully.`);
              } catch (err) {
                notify('error', err.message);
              }
            }}
          />
        )}

        {dialog && (
          <div className="modal-backdrop" onClick={() => setDialog(null)}>
            <form
              className="modal-card"
              style={{ maxWidth: 400 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const d = dialog;
                setDialog(null);
                d.onConfirm(d.value);
              }}
            >
              <div className="modal-header">
                <span style={{ fontWeight: 600, fontSize: 15 }}>{dialog.title}</span>
                <button type="button" className="toast-close" onClick={() => setDialog(null)}>
                  <X size={18} />
                </button>
              </div>
              <div style={{ padding: 18 }}>
                {dialog.mode === 'prompt' ? (
                  <input
                    className="input"
                    autoFocus
                    value={dialog.value}
                    placeholder={dialog.placeholder}
                    onChange={(e) => setDialog((prev) => ({ ...prev, value: e.target.value }))}
                    required
                  />
                ) : (
                  <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{dialog.message}</p>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '0 18px 16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={dialog.danger ? { backgroundColor: 'var(--danger)' } : undefined}
                >
                  {dialog.confirmLabel || 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        )}

        {previewFile && (
          <div className="modal-backdrop" onClick={() => setPreviewFile(null)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 }}>
                  {getFileIcon(previewFile.mime_type, previewFile.name)}
                  <span>{previewFile.name}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <a
                    className="btn btn-secondary"
                    style={{ textDecoration: 'none' }}
                    href={api.getDownloadUrl(previewFile.id, previewFile.name)}
                  >
                    <Download size={14} /> Download
                  </a>
                  <button className="toast-close" onClick={() => setPreviewFile(null)}>
                    <X size={18} />
                  </button>
                </div>
              </div>
              <div className="modal-body">
                {((previewFile.mime_type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(previewFile.name)) ? (
                  <img
                    src={api.getPreviewUrl(previewFile.id, previewFile.name, previewFile.mime_type)}
                    alt={previewFile.name}
                  />
                ) : ((previewFile.mime_type === 'application/pdf') || /\.pdf$/i.test(previewFile.name)) ? (
                  <iframe
                    src={api.getPreviewUrl(previewFile.id, previewFile.name, 'application/pdf')}
                    title={previewFile.name}
                  />
                ) : (
                  <div className="empty-state">
                    Preview is not available for this file type ({formatBytes(previewFile.size)}). Click Download to open it.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {detailsFile && (
          <div className="sidepanel-backdrop" onClick={() => setDetailsFile(null)}>
            <aside className="sidepanel" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, minWidth: 0 }}>
                  {getFileIcon(detailsFile.mime_type, detailsFile.name)}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {detailsFile.name}
                  </span>
                </div>
                <button className="toast-close" onClick={() => setDetailsFile(null)}>
                  <X size={18} />
                </button>
              </div>
              <div className="sidepanel-body">
                {((detailsFile.mime_type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(detailsFile.name)) && (
                  <div className="gdrive-thumb" style={{ height: 160 }} onClick={() => setPreviewFile(detailsFile)}>
                    <img
                      src={api.getPreviewUrl(detailsFile.id, detailsFile.name, detailsFile.mime_type)}
                      alt={detailsFile.name}
                    />
                  </div>
                )}
                <div className="sidepanel-row">
                  <span className="sidepanel-label">Type</span>
                  <span>{detailsFile.mime_type || 'Unknown'}</span>
                </div>
                <div className="sidepanel-row">
                  <span className="sidepanel-label">Size</span>
                  <span>{formatBytes(detailsFile.size)}</span>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <a
                    className="btn btn-primary"
                    style={{ textDecoration: 'none', flex: 1 }}
                    href={api.getDownloadUrl(detailsFile.id, detailsFile.name)}
                  >
                    <Download size={14} /> Download
                  </a>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() => handleCopyLink(detailsFile)}
                  >
                    <Link2 size={14} /> Copy link
                  </button>
                </div>
              </div>
            </aside>
          </div>
        )}

        {moveTarget && (
          <MoveModal
            target={moveTarget}
            roots={[...(myDrive ? [myDrive] : []), ...sharedFolders]}
            onClose={() => setMoveTarget(null)}
            onMove={async (targetFolderId) => {
              try {
                await api.moveItem(
                  moveTarget.type,
                  moveTarget.id,
                  targetFolderId,
                  moveTarget.oldParentGdriveId || null
                );
                setMoveTarget(null);
                loadFolder(currentFolderId, true);
                notify('success', `Moved "${moveTarget.name}" successfully.`);
              } catch (err) {
                notify('error', err.message);
              }
            }}
          />
        )}

        {dialog && (
          <div className="modal-backdrop" onClick={() => setDialog(null)}>
            <form
              className="modal-card"
              style={{ maxWidth: 400 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                const d = dialog;
                setDialog(null);
                d.onConfirm(d.value);
              }}
            >
              <div className="modal-header">
                <span style={{ fontWeight: 600, fontSize: 15 }}>{dialog.title}</span>
                <button type="button" className="toast-close" onClick={() => setDialog(null)}>
                  <X size={18} />
                </button>
              </div>
              <div style={{ padding: 18 }}>
                {dialog.mode === 'prompt' ? (
                  <input
                    className="input"
                    autoFocus
                    value={dialog.value}
                    placeholder={dialog.placeholder}
                    onChange={(e) => setDialog((prev) => ({ ...prev, value: e.target.value }))}
                    required
                  />
                ) : (
                  <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{dialog.message}</p>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '0 18px 16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={dialog.danger ? { backgroundColor: 'var(--danger)' } : undefined}
                >
                  {dialog.confirmLabel || 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        )}

        {uploads.length > 0 && (
          <div className="upload-tray">
            <div className="upload-tray-header">
              <span>Uploads ({uploads.length})</span>
              <button
                type="button"
                className="toast-close"
                onClick={() => setUploads([])}
                aria-label="Close upload tray"
              >
                <X size={14} />
              </button>
            </div>
            <div className="upload-tray-body">
              {uploads.map((u) => (
                <div key={u.id} className="upload-tray-item">
                  <div className="upload-tray-meta">
                    <span className="upload-tray-name">{u.name}</span>
                    {u.status === 'uploading' && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#2563eb' }}>
                        <Loader2 size={13} className="spin" /> {u.progress}%
                        <button
                          type="button"
                          className="toast-close"
                          title="Cancel upload"
                          onClick={() => u.xhr?.abort()}
                        >
                          <X size={13} />
                        </button>
                      </span>
                    )}
                    {u.status === 'done' && (
                      <CheckCircle2 size={15} color="#16a34a" />
                    )}
                    {u.status === 'error' && (
                      <AlertCircle size={15} color="#dc2626" />
                    )}
                  </div>
                  <div className="progress-bar">
                    <div
                      className={`progress-fill ${u.status === 'done' ? 'done' : u.status === 'error' ? 'error' : ''}`}
                      style={{ width: `${u.status === 'error' ? 100 : u.progress}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function PasswordInput({ value, onChange, placeholder, required }) {
  const [show, setShow] = useState(false);
  return (
    <div className="password-wrap">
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
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function MoveModal({ target, roots, onClose, onMove }) {
  const [navHistory, setNavHistory] = useState([]);
  const [currentNav, setCurrentNav] = useState(null);
  const [folders, setFolders] = useState(roots || []);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!currentNav) {
      setFolders(roots || []);
      return;
    }
    setLoading(true);
    api
      .listFolder(currentNav.id)
      .then((res) => setFolders(res.folders || []))
      .catch(() => setFolders([]))
      .finally(() => setLoading(false));
  }, [currentNav, roots]);

  const destId = selectedId || currentNav?.id;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ fontWeight: 600, fontSize: 15 }}>Move "{target.name}"</span>
          <button type="button" className="toast-close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          {currentNav && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '4px 8px' }}
              onClick={() => {
                const next = navHistory.slice(0, -1);
                setNavHistory(next);
                setCurrentNav(next[next.length - 1] || null);
                setSelectedId(null);
              }}
            >
              <ChevronLeft size={14} /> Back
            </button>
          )}
          <span style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>
            {currentNav ? currentNav.name : 'Select Drive / Folder'}
          </span>
        </div>
        <div style={{ maxHeight: 280, overflowY: 'auto', padding: 10 }}>
          {loading ? (
            <div className="loading-row">
              <Loader2 size={16} className="spin" /> Loading...
            </div>
          ) : folders.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>No subfolders here.</div>
          ) : (
            folders
              .filter((f) => !(target.type === 'folder' && f.id === target.id))
              .map((f) => (
                <div
                  key={f.id}
                  className={`gdrive-folder-pill ${selectedId === f.id ? 'selected' : ''}`}
                  style={{ marginBottom: 6, cursor: 'pointer' }}
                  onClick={() => setSelectedId(f.id)}
                  onDoubleClick={() => {
                    setNavHistory((prev) => [...prev, f]);
                    setCurrentNav(f);
                    setSelectedId(null);
                  }}
                >
                  <div className="gdrive-folder-btn">
                    <Folder size={17} color="#F9A825" fill="#FFC107" />
                    <span>{f.owner_name || f.name}</span>
                  </div>
                  <ChevronRight size={14} color="#6b7280" />
                </div>
              ))
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 16px', borderTop: '1px solid var(--border)' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!destId}
            onClick={() => destId && onMove(destId)}
          >
            Move Here
          </button>
        </div>
      </div>
    </div>
  );
}

function LoginView({ onSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(username, password);
      if (!res?.user) {
        throw new Error('Unexpected response from server.');
      }
      onSuccess(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-brand">
          <HardDrive size={24} color="#2563eb" />
          <h1>FistoDriveManager</h1>
        </div>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="form-group">
          <label>Username</label>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Enter username"
            required
          />
        </div>
        <div className="form-group">
          <label>Password</label>
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password"
            required
          />
        </div>
        <button className="btn btn-primary btn-full" type="submit" disabled={loading}>
          {loading ? 'Signing in...' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}

function EmployeesView({ employees, onRefresh, notify }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  async function handleCreate(e) {
    e.preventDefault();
    setCreating(true);
    try {
      await api.createEmployee({ name, username, password });
      setName('');
      setUsername('');
      setPassword('');
      onRefresh();
      notify('success', 'Employee created with their personal folder.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(id, empName) {
    if (!window.confirm(`Delete employee "${empName}"?`)) return;
    setDeletingId(id);
    try {
      await api.deleteEmployee(id);
      onRefresh();
      notify('success', 'Employee deleted.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <h2 className="page-title">Employees</h2>
      </div>

      <form className="card" onSubmit={handleCreate}>
        <h3 style={{ fontSize: 15, marginBottom: 14 }}>Create New Employee</h3>
        <div className="form-grid">
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Full Name</label>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. John Doe"
              required
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Username</label>
            <input
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. johndoe"
              required
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Password</label>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Set password"
              required
            />
          </div>
          <button className="btn btn-primary" type="submit" disabled={creating}>
            {creating && <Loader2 size={15} className="spin" />}
            {creating ? 'Creating...' : 'Create Employee'}
          </button>
        </div>
      </form>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Username</th>
              <th>Root Folder</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {employees.map((emp) => (
              <tr key={emp.id}>
                <td style={{ fontWeight: 500 }}>{emp.name}</td>
                <td>@{emp.username}</td>
                <td>
                  <span className="badge">{emp.root_folder}</span>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <button
                    className="btn btn-danger-ghost"
                    disabled={deletingId === emp.id}
                    onClick={() => handleDelete(emp.id, emp.name)}
                    title="Delete employee"
                  >
                    {deletingId === emp.id ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                  </button>
                </td>
              </tr>
            ))}
            {employees.length === 0 && (
              <tr>
                <td colSpan={4} className="empty-state">
                  No employees created yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PermissionsView({ employees, permissions, onRefresh, notify }) {
  const [targetOwnerId, setTargetOwnerId] = useState('');
  const [grantedToUserId, setGrantedToUserId] = useState('');
  const [accessType, setAccessType] = useState('all');
  const [folderId, setFolderId] = useState('');
  const [ownerFolders, setOwnerFolders] = useState([]);
  const [granting, setGranting] = useState(false);
  const [revokingId, setRevokingId] = useState(null);

  useEffect(() => {
    if (!targetOwnerId) {
      setOwnerFolders([]);
      setFolderId('');
      return;
    }
    api
      .getOwnerFolders(targetOwnerId)
      .then((res) => setOwnerFolders(res.folders || []))
      .catch(() => setOwnerFolders([]));
  }, [targetOwnerId]);

  async function handleGrant(e) {
    e.preventDefault();
    setGranting(true);
    try {
      await api.grantPermission({
        target_owner_id: Number(targetOwnerId),
        granted_to_user_id: Number(grantedToUserId),
        access_type: accessType,
        folder_id: accessType === 'specific' ? Number(folderId) : null,
      });
      onRefresh();
      notify('success', 'Access granted.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setGranting(false);
    }
  }

  async function handleRevoke(id) {
    setRevokingId(id);
    try {
      await api.revokePermission(id);
      onRefresh();
      notify('success', 'Permission revoked.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <h2 className="page-title">Access Control</h2>
      </div>

      <form className="card" onSubmit={handleGrant}>
        <h3 style={{ fontSize: 15, marginBottom: 14 }}>Grant Folder Access</h3>
        <div className="form-grid">
          <div className="form-group" style={{ marginBottom: 0 }}>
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

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Access Scope</label>
            <select
              className="input"
              value={accessType}
              onChange={(e) => setAccessType(e.target.value)}
            >
              <option value="all">All Folders</option>
              <option value="specific">Specific Folder</option>
            </select>
          </div>

          {accessType === 'specific' && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Specific Folder</label>
              <select
                className="input"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                required
              >
                <option value="">Select folder...</option>
                {ownerFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.disk_path}
                  </option>
                ))}
              </select>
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
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} (@{e.username})
                </option>
              ))}
            </select>
          </div>

          <button className="btn btn-primary" type="submit" disabled={granting}>
            {granting && <Loader2 size={15} className="spin" />}
            {granting ? 'Granting...' : 'Grant Access'}
          </button>
        </div>
      </form>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Owner</th>
              <th>Scope</th>
              <th>Granted To</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {permissions.map((p) => (
              <tr key={p.id}>
                <td>
                  {p.target_owner_name} (@{p.target_owner_username})
                </td>
                <td>
                  {p.access_type === 'all' ? (
                    <span className="badge">All Folders</span>
                  ) : (
                    <span className="badge">{p.folder_path}</span>
                  )}
                </td>
                <td>
                  {p.granted_to_name} (@{p.granted_to_username})
                </td>
                <td style={{ textAlign: 'right' }}>
                  <button
                    className="btn btn-danger-ghost"
                    disabled={revokingId === p.id}
                    onClick={() => handleRevoke(p.id)}
                    title="Revoke access"
                  >
                    {revokingId === p.id ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                  </button>
                </td>
              </tr>
            ))}
            {permissions.length === 0 && (
              <tr>
                <td colSpan={4} className="empty-state">
                  No shared folder permissions configured.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
