import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  Bell,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clipboard,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  File as FileIcon,
  FileArchive,
  FileImage,
  FileText,
  FolderInput,
  FolderPlus,
  Info,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  LogOut,
  Menu,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Share2,
  Shield,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from './api';
import FilePreviewModal from './FilePreviewModal';
import { EmployeesView, PermissionsView, UploadEndpointsView } from './AdminViews';

function DriveLogo({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 87.3 78" aria-hidden="true">
      <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z" fill="#1e3a8a" />
      <path d="M43.65 25L29.9 1.2C28.55 2 27.4 3.1 26.6 4.5L1.2 48.5C.4 49.9 0 51.45 0 53h27.5z" fill="#6366f1" />
      <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z" fill="#0891b2" />
      <path d="M43.65 25L57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#4338ca" />
      <path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2563eb" />
      <path d="M73.4 26.5l-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#06b6d4" />
    </svg>
  );
}

function YellowFolderIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="#f4c44e" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
    </svg>
  );
}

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
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(dateStr) {
  if (!dateStr) return '\u2014';
  const raw = String(dateStr).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? raw.replace(' ', 'T') + 'Z'
    : raw;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '\u2014';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getFileIcon(mimeType = '', name = '', size = 18) {
  const lower = name.toLowerCase();
  if (mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(lower)) {
    return <FileImage size={size} color="#4285F4" style={{ flexShrink: 0 }} />;
  }
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
    return <FileText size={size} color="#EA4335" style={{ flexShrink: 0 }} />;
  }
  if (mimeType.includes('zip') || /\.(zip|rar|7z|tar|gz)$/.test(lower)) {
    return <FileArchive size={size} color="#F59E0B" style={{ flexShrink: 0 }} />;
  }
  if (/\.(glb|gltf|obj|stl|fbx)$/.test(lower)) {
    return <Box size={size} color="#8b5cf6" style={{ flexShrink: 0 }} />;
  }
  return <FileIcon size={size} color="#64748b" style={{ flexShrink: 0 }} />;
}

const BASE_PATH = '/fisto_drive_manager';
const TAB_TO_PATH = {
  drive: `${BASE_PATH}/drive`,
  projects: `${BASE_PATH}/projects`,
  employees: `${BASE_PATH}/employees`,
  permissions: `${BASE_PATH}/access-control`,
  requests: `${BASE_PATH}/requests`,
  api: `${BASE_PATH}/api`,
};

function getFolderIdFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('folder');
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function getTabFromPath() {
  const rel = window.location.pathname
    .replace(new RegExp(`^${BASE_PATH}`), '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  if (rel === 'projects') return 'projects';
  if (rel === 'employees') return 'employees';
  if (rel === 'access-control' || rel === 'permissions') return 'permissions';
  if (rel === 'requests') return 'requests';
  if (rel === 'api') return 'api';
  return 'drive';
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [tab, setTabState] = useState(() => getTabFromPath()); // 'drive' | 'projects' | 'employees' | 'permissions' | 'requests'
  const setTab = (nextTab) => {
    setTabState(nextTab);
    const targetPath = TAB_TO_PATH[nextTab] || TAB_TO_PATH.drive;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  };

  const isPopStateRef = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      isPopStateRef.current = true;
      setTabState(getTabFromPath());
      setCurrentFolderId(getFolderIdFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const [toasts, setToasts] = useState([]);

  // Drive state
  const [myDrive, setMyDrive] = useState(null);
  const [projectsFolder, setProjectsFolder] = useState(null);
  const [sharedFolders, setSharedFolders] = useState([]);
  const [storageQuota, setStorageQuota] = useState(null);
  const [currentFolderId, setCurrentFolderId] = useState(() => getFolderIdFromUrl());
  const [currentFolderInfo, setCurrentFolderInfo] = useState(null);
  const [breadcrumbs, setBreadcrumbs] = useState([]);

  const activeFolderIdRef = useRef(null);

  useEffect(() => {
    if (tab !== 'drive' && tab !== 'projects') return;
    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      return;
    }
    const url = new URL(window.location.href);
    const currentParam = url.searchParams.get('folder');
    const nextParam = currentFolderId ? String(currentFolderId) : null;
    if (currentParam !== nextParam) {
      if (nextParam) {
        url.searchParams.set('folder', nextParam);
      } else {
        url.searchParams.delete('folder');
      }
      window.history.pushState({}, '', url.pathname + url.search);
    }
  }, [currentFolderId, tab]);

  const [projectsSidebarVersion, setProjectsSidebarVersion] = useState(0);
  const [projectsSidebarLoading, setProjectsSidebarLoading] = useState(false);

  useEffect(() => {
    if (tab === 'projects' && projectsFolder && !currentFolderId) {
      setCurrentFolderId(projectsFolder.id);
    }
    if (tab === 'projects' && projectsFolder?.id && !folderCacheRef.current[projectsFolder.id]) {
      setProjectsSidebarLoading(true);
      api.listFolder(projectsFolder.id).then((res) => {
        folderCacheRef.current[projectsFolder.id] = res;
        setProjectsSidebarVersion((v) => v + 1);
      }).catch(() => {}).finally(() => {
        setProjectsSidebarLoading(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, projectsFolder]);
  const [subfolders, setSubfolders] = useState([]);
  const [files, setFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [folderLoading, setFolderLoading] = useState(false);
  const [rootsLoading, setRootsLoading] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [uploadCollapsed, setUploadCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'
  const [searchQuery, setSearchQuery] = useState('');
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Panels / Modals
  const [previewFile, setPreviewFile] = useState(null);
  const [detailsItem, setDetailsItem] = useState(null); // { type: 'folder'|'file', ...item }
  const [manageAccessFolder, setManageAccessFolder] = useState(null);
  const [moveTarget, setMoveTarget] = useState(null);
  const [draggedItem, setDraggedItem] = useState(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const driveContentRef = useRef(null);
  const justMarqueeSelectedRef = useRef(false);
  const [selectedKey, setSelectedKey] = useState(null);
  const [clipboard, setClipboard] = useState(null); // { mode: 'copy' | 'cut', item: { type, id, name, oldParentGdriveId } }
  const [contextMenu, setContextMenu] = useState(null); // { x, y, type, item, isRoot? }
  const [dialog, setDialog] = useState(null);
  const [deleteRequests, setDeleteRequests] = useState([]);
  const [deleteRequestsLoading, setDeleteRequestsLoading] = useState(true);
  const [showRequestsModal, setShowRequestsModal] = useState(false);
  const [requestsSubTab, setRequestsSubTab] = useState('pending');
  const [requestsPage, setRequestsPage] = useState(1);
  const [selectedRequestIds, setSelectedRequestIds] = useState([]);
  const [selectedDriveItems, setSelectedDriveItems] = useState([]);
  const [deleteProgress, setDeleteProgress] = useState(null);
  const lastSelectedKeyRef = useRef(null);
  const folderCacheRef = useRef({});

  // Admin state
  const [employees, setEmployees] = useState([]);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [permissions, setPermissions] = useState([]);
  const [permissionsLoading, setPermissionsLoading] = useState(true);

  const fileInputRef = useRef(null);
  const folderInputRef = useRef(null);
  const uploadTargetFolderRef = useRef(null);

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

  function notify(type, message) {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }

  useEffect(() => {
    if (!user) return;
    if (tab === 'drive' || tab === 'projects' || (!projectsFolder && user.role === 'superadmin')) {
      loadRoots();
    }
    if (tab === 'employees' && user.role === 'superadmin') {
      loadEmployees();
    } else if (tab === 'permissions' && user.role === 'superadmin') {
      loadPermissions();
      if (employees.length === 0) {
        loadEmployees();
      }
    }
  }, [user, tab]);

  useEffect(() => {
    if (currentFolderId) {
      loadFolder(currentFolderId);
    }
  }, [currentFolderId]);

  useEffect(() => {
    const closeAll = () => {
      setContextMenu(null);
      setNewMenuOpen(false);
    };
    window.addEventListener('click', closeAll);
    return () => window.removeEventListener('click', closeAll);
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

  async function loadRoots() {
    setRootsLoading(true);
    try {
      const res = await api.getRoots();
      setMyDrive(res.my_drive);
      setProjectsFolder(res.projects_folder || null);
      setSharedFolders(res.shared_folders || []);
      if (res.storage_quota) {
        setStorageQuota(res.storage_quota);
      }
      if (tab === 'projects' && res.projects_folder) {
        setCurrentFolderId((prev) => prev || res.projects_folder.id);
      } else if (res.my_drive) {
        setCurrentFolderId((prev) => prev || res.my_drive.id);
      } else if (res.shared_folders?.length > 0) {
        setCurrentFolderId((prev) => prev || res.shared_folders[0].id);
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
    activeFolderIdRef.current = folderId;
    const cached = folderCacheRef.current[folderId];
    if (cached && !force) {
      setCurrentFolderInfo(cached.folder || null);
      setBreadcrumbs(cached.breadcrumbs || []);
      setSubfolders(cached.folders || []);
      setFiles(cached.files || []);
      setFolderLoading(false);
    } else {
      setCurrentFolderInfo(null);
      setBreadcrumbs([]);
      setSubfolders([]);
      setFiles([]);
      setFolderLoading(true);
    }
    try {
      const res = await api.listFolder(folderId);
      folderCacheRef.current[folderId] = res;
      if (activeFolderIdRef.current !== folderId) return;
      setCurrentFolderInfo(res.folder || null);
      setBreadcrumbs(res.breadcrumbs || []);
      setSubfolders(res.folders || []);
      setFiles(res.files || []);
    } catch (err) {
      if (activeFolderIdRef.current !== folderId) return;
      notify('error', err.message);
    } finally {
      if (activeFolderIdRef.current === folderId) {
        setFolderLoading(false);
      }
    }
  }

  async function loadEmployees() {
    setEmployeesLoading(true);
    try {
      const res = await api.getEmployees();
      setEmployees(res.employees || []);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setEmployeesLoading(false);
    }
  }

  async function loadPermissions() {
    setPermissionsLoading(true);
    try {
      const res = await api.getPermissions();
      setPermissions(res.permissions || []);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setPermissionsLoading(false);
    }
  }

  function handleLogout() {
    setDialog({
      mode: 'confirm',
      title: 'Sign Out',
      message: 'Are you sure you want to sign out of your Drive workspace?',
      confirmLabel: 'Sign out',
      danger: true,
      onConfirm: async () => {
        await api.logout();
        setUser(null);
        setCurrentFolderId(null);
        setDetailsItem(null);
        setTab('drive');
      },
    });
  }

  function handleCreateFolder(targetParentId = currentFolderId) {
    if (!targetParentId || creatingFolder) return;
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
          await api.createFolder(targetParentId, name.trim());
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

  function handleCreateTextFile(targetParentId = currentFolderId) {
    if (!targetParentId) return;
    setDialog({
      mode: 'prompt',
      title: 'New Text File',
      value: '',
      placeholder: 'Enter file name (e.g. notes.txt)',
      confirmLabel: 'Create',
      onConfirm: async (name) => {
        if (!name.trim()) return;
        try {
          const res = await api.createFile(targetParentId, name.trim(), '');
          loadFolder(currentFolderId, true);
          notify('success', 'Text file created.');
          if (res?.file) {
            setPreviewFile(res.file);
          }
        } catch (err) {
          notify('error', err.message);
        }
      },
    });
  }

  async function handleUpload(fileList, targetFolderId = currentFolderId) {
    const destId = targetFolderId || currentFolderId;
    if (!destId || !fileList || fileList.length === 0) return;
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
    let nextIdx = 0;
    const concurrency = Math.min(3, entries.length);
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (nextIdx < entries.length) {
          const entry = entries[nextIdx++];
        try {
          await api.uploadFiles(
            destId,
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
        }
      })
    );

    if (successCount > 0) {
      loadFolder(currentFolderId, true);
      loadRoots();
      notify('success', `Uploaded ${successCount} file(s).`);
    }
  }

  const [requestsFetchedAt, setRequestsFetchedAt] = useState(Date.now());
  const [requestTick, setRequestTick] = useState(Date.now());

  async function loadDeleteRequests() {
    if (!user) return;
    setDeleteRequestsLoading(true);
    try {
      const res = await api.getDeleteRequests();
      setDeleteRequests(res.requests || []);
      const now = Date.now();
      setRequestsFetchedAt(now);
      setRequestTick(now);
    } catch {
      // ignore
    } finally {
      setDeleteRequestsLoading(false);
    }
  }

  useEffect(() => {
    if (user) {
      loadDeleteRequests();
    }
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (tab !== 'requests' || user?.role === 'superadmin') return;
    const hasActiveCancelWindow = deleteRequests.some(
      (r) => r.status === 'pending' && Number(r.age_seconds ?? 999) + Math.floor((requestTick - requestsFetchedAt) / 1000) < 30
    );
    if (!hasActiveCancelWindow) return;
    const id = setInterval(() => setRequestTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [tab, user?.role, deleteRequests, requestTick, requestsFetchedAt]);

  function canDeleteWithin5Mins(item) {
    if (user?.role === 'superadmin') return true;
    if (!item || Number(item.owner_id) !== Number(user.id)) return false;
    const created = new Date(String(item.created_at || '').replace(' ', 'T')).getTime();
    return !Number.isNaN(created) && Date.now() - created <= 5 * 60 * 1000;
  }

  function handleRequestDelete(itemType, itemId, name) {
    setDialog({
      mode: 'prompt',
      title: 'Request Delete Access',
      message: `"${name}" is past the 5-minute delete window. Send a delete request to Superadmin?`,
      placeholder: 'Optional reason for deletion...',
      confirmLabel: 'Send Request',
      onConfirm: async (reason) => {
        try {
          const res = await api.requestDelete(itemType, itemId, reason || '', name);
          notify('success', res.message || 'Delete request sent to Superadmin.');
        } catch (err) {
          notify('error', err.message);
        }
      },
    });
  }

  function handleDriveItemClick(e, item, itemType) {
    const key = `${itemType}:${item.id}`;
    const ordered = [
      ...filteredFolders.map((f) => ({ key: `folder:${f.id}`, id: f.id, name: f.name, itemType: 'folder', item: f })),
      ...filteredFiles.map((f) => ({ key: `file:${f.id}`, id: f.id, name: f.name, itemType: 'file', item: f })),
    ];
    const currentEntry = ordered.find((x) => x.key === key) || { key, id: item.id, name: item.name, itemType, item };

    if (e.shiftKey && lastSelectedKeyRef.current) {
      const startIdx = ordered.findIndex((x) => x.key === lastSelectedKeyRef.current);
      const endIdx = ordered.findIndex((x) => x.key === key);
      if (startIdx !== -1 && endIdx !== -1) {
        const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        setSelectedDriveItems(ordered.slice(from, to + 1));
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      lastSelectedKeyRef.current = key;
      setSelectedDriveItems((prev) =>
        prev.some((x) => x.key === key) ? prev.filter((x) => x.key !== key) : [...prev, currentEntry]
      );
      return;
    }

    lastSelectedKeyRef.current = key;
    setSelectedDriveItems([currentEntry]);
  }

  function handleBulkDeleteSelected() {
    if (selectedDriveItems.length === 0) return;
    setDialog({
      mode: 'confirm',
      title: `Delete ${selectedDriveItems.length} Selected Item(s)`,
      message: `Are you sure you want to delete / request deletion for ${selectedDriveItems.length} selected item(s)?`,
      confirmLabel: 'Proceed',
      danger: true,
      onConfirm: async () => {
        let deleted = 0;
        let requested = 0;
        const total = selectedDriveItems.length;
        setDeleteProgress({ done: 0, total, current: '' });
        for (let i = 0; i < total; i++) {
          const entry = selectedDriveItems[i];
          setDeleteProgress({ done: i, total, current: entry.name });
          try {
            if (canDeleteWithin5Mins(entry.item)) {
              if (entry.itemType === 'folder') {
                await api.deleteFolder(entry.id);
              } else {
                await api.deleteFile(entry.id);
              }
              deleted++;
            } else {
              await api.requestDelete(entry.itemType, entry.id, 'Bulk delete request', entry.name);
              requested++;
            }
          } catch {
            // continue remaining items
          }
          setDeleteProgress({ done: i + 1, total, current: entry.name });
        }
        setDeleteProgress(null);
        setSelectedDriveItems([]);
        loadFolder(currentFolderId, true);
        loadRoots();
        if (deleted > 0 && requested > 0) {
          notify('success', `Deleted ${deleted} item(s) and sent ${requested} delete request(s).`);
        } else if (deleted > 0) {
          notify('success', `Deleted ${deleted} item(s).`);
        } else if (requested > 0) {
          notify('success', `Sent ${requested} delete request(s) to Superadmin.`);
        }
      },
    });
  }

  function handleDeleteFile(fileId, name, item = null) {
    if (item && !canDeleteWithin5Mins(item)) {
      handleRequestDelete('file', fileId, name);
      return;
    }
    setDialog({
      mode: 'confirm',
      title: 'Delete File',
      message: `Are you sure you want to delete "${name}"?`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteFile(fileId);
          if (detailsItem?.id === fileId) setDetailsItem(null);
          loadFolder(currentFolderId, true);
          loadRoots();
          notify('success', 'File deleted.');
        } catch (err) {
          if (err.message?.includes('Delete window') || err.message?.includes('request deletion')) {
            handleRequestDelete('file', fileId, name);
          } else {
            notify('error', err.message);
          }
        }
      },
    });
  }

  function handleDeleteFolder(folderId, name, item = null) {
    if (item && !canDeleteWithin5Mins(item)) {
      handleRequestDelete('folder', folderId, name);
      return;
    }
    setDialog({
      mode: 'confirm',
      title: 'Delete Folder',
      message: `Are you sure you want to delete "${name}" and its contents?`,
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteFolder(folderId);
          if (detailsItem?.id === folderId) setDetailsItem(null);
          if (currentFolderId === folderId) {
            loadRoots();
          } else {
            loadFolder(currentFolderId, true);
            loadRoots();
          }
          notify('success', 'Folder deleted.');
        } catch (err) {
          if (err.message?.includes('Delete window') || err.message?.includes('request deletion')) {
            handleRequestDelete('folder', folderId, name);
          } else {
            notify('error', err.message);
          }
        }
      },
    });
  }

  function handleCopyLink(item, type) {
    const url =
      type === 'folder'
        ? item.web_view_link || (item.gdrive_id ? `https://drive.google.com/drive/folders/${item.gdrive_id}` : window.location.href)
        : item.web_view_link || api.getDownloadUrl(item.id, item.name);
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
          loadRoots();
          notify('success', 'Renamed successfully.');
        } catch (err) {
          notify('error', err.message);
        }
      },
    });
  }

  async function handlePaste(targetFolderId = currentFolderId) {
    if (!clipboard || !targetFolderId) return;
    const { mode, item } = clipboard;
    setActionLoading(true);
    try {
      if (mode === 'cut') {
        await api.moveItem(item.type, item.id, targetFolderId, item.oldParentGdriveId || null);
        setClipboard(null);
        notify('success', `Moved "${item.name}".`);
      } else if (mode === 'copy' && item.type === 'file') {
        await api.copyItem(item.id, targetFolderId);
        notify('success', `Copied "${item.name}".`);
      }
      loadFolder(currentFolderId, true);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setActionLoading(false);
    }
  }

  const ctxMenuRef = useRef(null);

  useLayoutEffect(() => {
    const el = ctxMenuRef.current;
    if (!contextMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 12);
    const maxY = Math.max(8, window.innerHeight - rect.height - 12);
    if (contextMenu.x > maxX) el.style.left = `${maxX}px`;
    if (contextMenu.y > maxY) el.style.top = `${maxY}px`;
  }, [contextMenu]);

  const canDeleteItem = (item) => isSuperadmin || Number(item?.owner_id) === Number(user?.id);

  const filteredItemsRef = useRef([]);

  useEffect(() => {
    if (tab !== 'drive' && tab !== 'projects') return;
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      e.preventDefault();
      setSelectedDriveItems(filteredItemsRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab]);

  async function addFolderToZip(zipFolder, folderId) {
    const res = await api.listFolder(folderId);
    for (const file of res.files || []) {
      const r = await fetch(api.getDownloadUrl(file.id, file.name, file.mime_type), {
        credentials: 'include',
      });
      if (!r.ok) throw new Error(`Failed to fetch ${file.name}`);
      const blob = await r.blob();
      const zipName =
        file.mime_type === 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')
          ? `${file.name}.pdf`
          : file.name;
      zipFolder.file(zipName, blob);
    }
    for (const sub of res.folders || []) {
      const subZip = zipFolder.folder(sub.name);
      await addFolderToZip(subZip, sub.id);
    }
  }

  async function handleDownloadFolderZip(folder) {
    try {
      notify('info', `Preparing ZIP for "${folder.name}"...`);
      const zip = new JSZip();
      const rootZip = zip.folder(folder.name);
      await addFolderToZip(rootZip, folder.id);
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${folder.name}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify('success', `Downloaded "${folder.name}.zip".`);
    } catch (err) {
      notify('error', err.message || 'Failed to download folder.');
    }
  }

  function handleDropOnFolder(targetFolder) {
    if (!draggedItem || !targetFolder) return;
    if (draggedItem.type === 'folder' && draggedItem.id === targetFolder.id) return;
    const isDraggingSelected =
      selectedDriveItems.length > 1 &&
      selectedDriveItems.some((x) => x.itemType === draggedItem.type && x.id === draggedItem.id);
    const itemsToMove = isDraggingSelected
      ? selectedDriveItems
          .filter((x) => !(x.itemType === 'folder' && x.id === targetFolder.id))
          .map((x) => ({ type: x.itemType, id: x.id, name: x.name }))
      : [draggedItem];

    setDraggedItem(null);
    setDropTargetFolderId(null);
    if (itemsToMove.length === 0) return;

    setDialog({
      mode: 'confirm',
      title: itemsToMove.length > 1 ? 'Move Items' : 'Move Item',
      message:
        itemsToMove.length > 1
          ? `Move ${itemsToMove.length} selected items into "${targetFolder.name}"?`
          : `Move "${itemsToMove[0].name}" into "${targetFolder.name}"?`,
      confirmLabel: 'Move',
      onConfirm: async () => {
        try {
          for (const item of itemsToMove) {
            await api.moveItem(item.type, item.id, targetFolder.id);
          }
          setSelectedDriveItems([]);
          setSelectedKey(null);
          loadFolder(currentFolderId, true);
          notify(
            'success',
            itemsToMove.length > 1
              ? `Moved ${itemsToMove.length} items into "${targetFolder.name}".`
              : `Moved "${itemsToMove[0].name}" into "${targetFolder.name}".`
          );
        } catch (err) {
          notify('error', err.message);
        }
      },
    });
  }

  function openCtxMenu(e, payload) {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 220;
    const menuH = 340;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
    setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), ...payload });
  }

  if (authLoading) {
    return (
      <div className="drive-shell" aria-busy="true" aria-label="Loading application">
        <nav className="top-nav">
          <div className="top-nav-tabs">
            <div className="skeleton" style={{ width: 96, height: 16 }} />
          </div>
          <div className="top-nav-user">
            <div className="skeleton" style={{ width: 120, height: 26, borderRadius: 999 }} />
            <div className="skeleton" style={{ width: 76, height: 28, borderRadius: 7 }} />
          </div>
        </nav>
        <header className="drive-header">
          <div className="drive-brand">
            <DriveLogo size={22} />
            <span>Drive storage</span>
          </div>
          <div className="drive-header-actions">
            <div className="skeleton" style={{ width: 280, height: 36, borderRadius: 8 }} />
            <div className="skeleton" style={{ width: 68, height: 34, borderRadius: 8 }} />
            <div className="skeleton" style={{ width: 34, height: 34, borderRadius: 999 }} />
          </div>
        </header>
        <div className="drive-body">
          <aside className="drive-sidebar">
            <div className="sidebar-top-row">
              <span className="sidebar-label">FOLDERS</span>
            </div>
            <div className="sidebar-folder-list">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="skeleton-sidebar-row">
                  <div className="skeleton" style={{ width: 18, height: 18, borderRadius: 4, flexShrink: 0 }} />
                  <div className="skeleton" style={{ width: `${60 + (i % 3) * 12}%`, height: 14 }} />
                </div>
              ))}
            </div>
            <div className="sidebar-bottom">
              <div className="storage-box">
                <div className="storage-row">
                  <div className="skeleton" style={{ width: 80, height: 12 }} />
                  <div className="skeleton" style={{ width: 45, height: 11 }} />
                </div>
                <div className="skeleton" style={{ width: '100%', height: 5, borderRadius: 999 }} />
                <div className="skeleton" style={{ width: 110, height: 11 }} />
              </div>
              <div className="skeleton" style={{ width: '100%', height: 36, borderRadius: 8 }} />
            </div>
          </aside>
          <main className="drive-main">
            <div className="drive-subheader">
              <div className="skeleton" style={{ width: 140, height: 16 }} />
              <div className="skeleton" style={{ width: 55, height: 14 }} />
            </div>
            <div className="drive-content-scroll">
              <div className="drive-grid">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="skeleton-card">
                    <div className="skeleton skeleton-card-preview" />
                    <div className="skeleton-card-footer">
                      <div className="skeleton" style={{ width: 16, height: 16, borderRadius: 4, flexShrink: 0 }} />
                      <div className="skeleton" style={{ width: `${55 + (i % 4) * 10}%`, height: 13 }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onSuccess={(loggedUser) => {
          setUser(loggedUser);
        }}
      />
    );
  }

  const isInsideProjects = Boolean(
    projectsFolder && (currentFolderId === projectsFolder.id || breadcrumbs[0]?.id === projectsFolder.id)
  );
  const isProjectsView = tab === 'projects' || (tab === 'drive' && isInsideProjects);

  const projectRootItems = projectsFolder
    ? (folderCacheRef.current[projectsFolder.id]?.folders || []).map((f) => ({
        ...f,
        isMine: false,
      }))
    : [];

  const rootFolders = isProjectsView
    ? projectRootItems
    : [
        ...(myDrive ? [{ ...myDrive, isMine: true }] : []),
        ...sharedFolders.map((f) => ({ ...f, isMine: false })),
      ];

  const q = searchQuery.trim().toLowerCase();
  const filteredFolders = subfolders.filter((f) =>
    q ? f.name.toLowerCase().includes(q) : true
  );
  const filteredFiles = files.filter((f) =>
    q ? f.name.toLowerCase().includes(q) : true
  );
  filteredItemsRef.current = [
    ...filteredFolders.map((f) => ({ key: `folder:${f.id}`, id: f.id, name: f.name, itemType: 'folder', item: f })),
    ...filteredFiles.map((f) => ({ key: `file:${f.id}`, id: f.id, name: f.name, itemType: 'file', item: f })),
  ];
  const totalVisibleItems = filteredFolders.length + filteredFiles.length;
  const currentTotalBytes = files.reduce((acc, f) => acc + (Number(f.size) || 0), 0);

  const quotaUsed = Number(storageQuota?.usage || 0);
  const quotaLimit = Number(storageQuota?.limit || 0);
  const quotaPct = quotaLimit > 0 ? Math.min(100, Math.round((quotaUsed / quotaLimit) * 100)) : 0;

  const isSuperadmin = user.role === 'superadmin';
  const pendingDeleteCount = deleteRequests.filter((r) => r.status === 'pending').length;

  return (
    <div className="drive-shell">
      {/* Hidden file/folder inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          handleUpload(e.target.files, uploadTargetFolderRef.current || currentFolderId);
          uploadTargetFolderRef.current = null;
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
          handleUpload(e.target.files, uploadTargetFolderRef.current || currentFolderId);
          uploadTargetFolderRef.current = null;
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar */}
      <nav className="top-nav">
        <div className="top-nav-tabs">
          <button
            className={`top-nav-tab ${tab === 'drive' ? 'active' : ''}`}
            onClick={() => {
              setTab('drive');
              const firstRoot = myDrive?.id || sharedFolders[0]?.id || null;
              if (firstRoot) {
                setCurrentFolderId(firstRoot);
              }
            }}
          >
            Drive Manager
          </button>
          {isSuperadmin && projectsFolder && (
            <button
              className={`top-nav-tab ${tab === 'projects' ? 'active' : ''}`}
              onClick={() => {
                setTab('projects');
                setCurrentFolderId(projectsFolder.id);
              }}
            >
              <FolderPlus size={14} />
              Projects
            </button>
          )}
          {isSuperadmin && (
            <>
              <button
                className={`top-nav-tab ${tab === 'employees' ? 'active' : ''}`}
                onClick={() => setTab('employees')}
              >
                <Users size={14} />
                Employees
              </button>
              <button
                className={`top-nav-tab ${tab === 'permissions' ? 'active' : ''}`}
                onClick={() => setTab('permissions')}
              >
                <Shield size={14} />
                Access Control
              </button>
              <button
                className={`top-nav-tab ${tab === 'api' ? 'active' : ''}`}
                onClick={() => setTab('api')}
              >
                <Link2 size={14} />
                API
              </button>
            </>
          )}
          <button
            className={`top-nav-tab ${tab === 'requests' ? 'active' : ''}`}
            onClick={() => {
              loadDeleteRequests();
              setTab('requests');
            }}
            style={{ position: 'relative' }}
            title="Delete Requests"
          >
            <Bell size={14} />
            {isSuperadmin ? 'Requests' : 'My Requests'}
            {pendingDeleteCount > 0 && (
              <span
                style={{
                  marginLeft: 6,
                  background: '#ef4444',
                  color: '#fff',
                  borderRadius: 999,
                  padding: '1px 6px',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                {pendingDeleteCount}
              </span>
            )}
          </button>
        </div>

        <div className="top-nav-user">
          <span className="user-pill">
            {user.name} &middot; @{user.username}
          </span>
          <button className="signout-btn" onClick={handleLogout}>
            <LogOut size={13} />
            Sign out
          </button>
        </div>
      </nav>

      {/* Toast Container */}
      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.type}`}>
            {t.type === 'success' ? (
              <CheckCircle2 size={16} color="#16a34a" />
            ) : (
              <AlertCircle size={16} color="#dc2626" />
            )}
            <span>{t.message}</span>
            <button
              className="toast-close"
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>

      {(tab === 'drive' || tab === 'projects') && (
        <>
          {/* Drive Storage Header */}
          <header className="drive-header">
            <div className="drive-brand">
              <button
                type="button"
                className="mobile-menu-btn"
                onClick={() => setMobileSidebarOpen((v) => !v)}
                aria-label="Toggle folders sidebar"
              >
                <Menu size={19} />
              </button>
              <DriveLogo size={22} />
              <span>Drive storage</span>
            </div>

            <div className="drive-header-actions">
              <div className="drive-search">
                <Search size={15} />
                <input
                  type="text"
                  placeholder="Search in current folder..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    className="drive-search-clear"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="view-segmented" role="group" aria-label="View mode">
                <button
                  className={`view-seg-btn ${viewMode === 'grid' ? 'active' : ''}`}
                  onClick={() => setViewMode('grid')}
                  title="Grid view"
                >
                  <LayoutGrid size={16} />
                </button>
                <button
                  className={`view-seg-btn ${viewMode === 'list' ? 'active' : ''}`}
                  onClick={() => setViewMode('list')}
                  title="List view"
                >
                  <List size={16} />
                </button>
              </div>

              {currentFolderId && (
                <div className="new-btn-wrap" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="new-pill-btn"
                    onClick={() => setNewMenuOpen((prev) => !prev)}
                  >
                    <Plus size={15} />
                    New
                  </button>
                  {newMenuOpen && (
                    <div className="dropdown-menu">
                      <button
                        className="ctx-item"
                        onClick={() => {
                          setNewMenuOpen(false);
                          uploadTargetFolderRef.current = currentFolderId;
                          fileInputRef.current?.click();
                        }}
                      >
                        <Upload size={15} /> Upload file
                      </button>
                      <button
                        className="ctx-item"
                        onClick={() => {
                          setNewMenuOpen(false);
                          uploadTargetFolderRef.current = currentFolderId;
                          folderInputRef.current?.click();
                        }}
                      >
                        <FolderInput size={15} /> Upload folder
                      </button>
                      <div className="ctx-divider" />
                      <button
                        className="ctx-item"
                        onClick={() => {
                          setNewMenuOpen(false);
                          handleCreateFolder(currentFolderId);
                        }}
                      >
                        <FolderPlus size={15} /> New folder
                      </button>
                      <button
                        className="ctx-item"
                        onClick={() => {
                          setNewMenuOpen(false);
                          handleCreateTextFile(currentFolderId);
                        }}
                      >
                        <FileText size={15} /> New text file
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                className="icon-circle-btn"
                title="Refresh"
                onClick={() => {
                  loadRoots();
                  if (currentFolderId) loadFolder(currentFolderId, true);
                }}
              >
                <RefreshCw size={16} className={folderLoading || rootsLoading ? 'spin' : ''} />
              </button>
            </div>
          </header>

          {/* Drive Body */}
          <div className="drive-body">
            {mobileSidebarOpen && (
              <div
                className="mobile-sidebar-backdrop"
                onClick={() => setMobileSidebarOpen(false)}
              />
            )}
            {/* Left Sidebar */}
            <aside className={`drive-sidebar ${mobileSidebarOpen ? 'open' : ''}`}>
              <div className="sidebar-top-row">
                <span className="sidebar-label">{isProjectsView ? 'PROJECTS' : 'FOLDERS'}</span>
                {!isSuperadmin && (
                  <span className="sidebar-lock-legend" title="Restricted folders">
                    <Lock size={11} /> = No access
                  </span>
                )}
              </div>

              {isProjectsView && projectsFolder && (
                <div style={{ padding: '0 10px 6px', flexShrink: 0 }}>
                  <button
                    type="button"
                    className={`sidebar-folder-item ${currentFolderId === projectsFolder.id ? 'active' : ''}`}
                    style={{ width: '100%', border: 'none', background: currentFolderId === projectsFolder.id ? undefined : 'transparent', textAlign: 'left' }}
                    onClick={() => {
                      setCurrentFolderId(projectsFolder.id);
                      setSelectedKey(null);
                      setSelectedDriveItems([]);
                      setMobileSidebarOpen(false);
                    }}
                  >
                    <YellowFolderIcon size={16} />
                    <span className="sidebar-folder-name">All Folders</span>
                  </button>
                </div>
              )}

              <div
                className="sidebar-folder-list"
                onClick={(e) => {
                  if (isProjectsView && projectsFolder && !e.target.closest('.sidebar-folder-item')) {
                    setCurrentFolderId(projectsFolder.id);
                    setSelectedKey(null);
                    setSelectedDriveItems([]);
                    setMobileSidebarOpen(false);
                  }
                }}
              >
                {(rootsLoading || (isProjectsView && projectsSidebarLoading)) && rootFolders.length === 0 ? (
                  Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="skeleton-sidebar-row">
                      <div className="skeleton" style={{ width: 18, height: 18, borderRadius: 4, flexShrink: 0 }} />
                      <div className="skeleton" style={{ width: `${58 + (i % 3) * 14}%`, height: 14 }} />
                    </div>
                  ))
                ) : rootFolders.length === 0 ? (
                  <div style={{ padding: 16, fontSize: 12, color: '#64748b' }}>
                    No folders available.
                    </div>
                ) : (
                  rootFolders.map((rf) => {
                    const isActive =
                      currentFolderId === rf.id ||
                      breadcrumbs.some((b) => b.id === rf.id);
                    return (
                      <div
                        key={rf.id}
                        className={`sidebar-folder-item ${isActive ? 'active' : ''}`}
                        onDragOver={(e) => {
                          if (!draggedItem || (draggedItem.type === 'folder' && draggedItem.id === rf.id)) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (dropTargetFolderId !== rf.id) setDropTargetFolderId(rf.id);
                        }}
                        onDragLeave={() => {
                          if (dropTargetFolderId === rf.id) setDropTargetFolderId(null);
                        }}
                        onDrop={(e) => {
                          if (!draggedItem) return;
                          e.preventDefault();
                          e.stopPropagation();
                          handleDropOnFolder(rf);
                        }}
                        style={dropTargetFolderId === rf.id ? { outline: '2px dashed #1a73e8', background: '#eff6ff' } : undefined}
                        onClick={() => {
                          setSelectedKey(null);
                          setCurrentFolderId(rf.id);
                          setMobileSidebarOpen(false);
                        }}
                        onContextMenu={(e) =>
                          openCtxMenu(e, { type: 'folder', item: rf, isRoot: true })
                        }
                      >
                        <div className="sidebar-folder-left">
                          <YellowFolderIcon size={17} />
                          <span className="sidebar-folder-name">{rf.name}</span>
                        </div>
                        <div className="sidebar-folder-right">
                          <button
                            className="sidebar-dots-btn"
                            title="Folder options"
                            onClick={(e) =>
                              openCtxMenu(e, { type: 'folder', item: rf, isRoot: true })
                            }
                          >
                            <MoreVertical size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="sidebar-bottom">
                <div className="storage-box">
                  <div className="storage-row">
                    <span className="storage-title">Drive Storage</span>
                    <span className="storage-pct">
                      {quotaLimit > 0 ? `${quotaPct}% used` : 'Connected'}
                    </span>
                  </div>
                  <div className="storage-bar-track">
                    <div
                      className="storage-bar-fill"
                      style={{ width: `${quotaLimit > 0 ? quotaPct : 15}%` }}
                    />
                  </div>
                  <div className="storage-sub">
                    {quotaLimit > 0
                      ? `${formatBytes(quotaUsed)} of ${formatBytes(quotaLimit)} used`
                      : 'Google Drive linked via token'}
                  </div>
                </div>

                <div className="folder-stats-line">
                  Folder: {totalVisibleItems} items (
                  {currentTotalBytes > 0 ? formatBytes(currentTotalBytes) : '\u2014'})
                </div>

                {currentFolderId && (
                  <button
                    className="add-folder-btn"
                    onClick={() => handleCreateFolder(currentFolderId)}
                  >
                    <FolderPlus size={15} />
                    Add Folder
                  </button>
                )}
              </div>
            </aside>

            {/* Main Content */}
            <main className="drive-main">
              {(folderLoading || actionLoading || creatingFolder) && (
                <div className="top-progress-track" aria-label="Loading">
                  <div className="top-progress-bar" />
                </div>
              )}
              <div className="drive-subheader">
                <div className="breadcrumbs">
                  {breadcrumbs.map((b, idx) => (
                    <span key={b.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {idx > 0 && <ChevronRight size={14} color="#94a3b8" />}
                      <button
                        className={`crumb-btn ${idx === breadcrumbs.length - 1 ? 'current' : ''}`}
                        onDragOver={(e) => {
                          if (!draggedItem || (draggedItem.type === 'folder' && draggedItem.id === b.id)) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (dropTargetFolderId !== b.id) setDropTargetFolderId(b.id);
                        }}
                        onDragLeave={() => {
                          if (dropTargetFolderId === b.id) setDropTargetFolderId(null);
                        }}
                        onDrop={(e) => {
                          if (!draggedItem) return;
                          e.preventDefault();
                          e.stopPropagation();
                          handleDropOnFolder(b);
                        }}
                        style={dropTargetFolderId === b.id ? { outline: '2px dashed #1a73e8', background: '#eff6ff', borderRadius: 6 } : undefined}
                        onClick={() => setCurrentFolderId(b.id)}
                      >
                        {b.name}
                      </button>
                    </span>
                  ))}
                </div>

                <div className="subheader-right">
                  {(folderLoading || actionLoading || creatingFolder) && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--accent)', fontWeight: 500 }}>
                      <Loader2 size={13} className="spin" />
                      {creatingFolder ? 'Creating...' : actionLoading ? 'Working...' : 'Loading...'}
                    </span>
                  )}
                  {clipboard && (
                    <button
                      className="btn btn-secondary"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      disabled={actionLoading}
                      onClick={() => handlePaste(currentFolderId)}
                    >
                      <Clipboard size={13} /> Paste &ldquo;{clipboard.item.name}&rdquo;
                    </button>
                  )}
                  <span className="items-count">
                    {(() => {
                      const parts = [];
                      if (filteredFolders.length > 0) {
                        parts.push(`${filteredFolders.length} ${filteredFolders.length === 1 ? 'folder' : 'folders'}`);
                      }
                      if (filteredFiles.length > 0) {
                        parts.push(`${filteredFiles.length} ${filteredFiles.length === 1 ? 'file' : 'files'}`);
                      }
                      const label = parts.length > 0 ? parts.join(', ') : '0 items';
                      return `${label}${currentTotalBytes > 0 ? ` · ${formatBytes(currentTotalBytes)}` : ''}`;
                    })()}
                  </span>
                </div>
              </div>

              <div
                ref={driveContentRef}
                className={`drive-content-scroll ${dragging ? 'drag-over' : ''}`}
                style={marquee ? { userSelect: 'none', WebkitUserSelect: 'none' } : undefined}
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  if (e.target.closest('.drive-card, button, input, a, tr')) return;
                  e.preventDefault();
                  const startX = e.clientX;
                  const startY = e.clientY;
                  let moved = false;

                  const onMove = (ev) => {
                    const dx = ev.clientX - startX;
                    const dy = ev.clientY - startY;
                    if (!moved && Math.hypot(dx, dy) < 5) return;
                    moved = true;
                    const rect = {
                      left: Math.min(startX, ev.clientX),
                      top: Math.min(startY, ev.clientY),
                      right: Math.max(startX, ev.clientX),
                      bottom: Math.max(startY, ev.clientY),
                    };
                    setMarquee({ startX, startY, currentX: ev.clientX, currentY: ev.clientY });

                    if (driveContentRef.current) {
                      const els = driveContentRef.current.querySelectorAll('[data-select-key]');
                      const hitKeys = new Set();
                      els.forEach((el) => {
                        const r = el.getBoundingClientRect();
                        if (r.right >= rect.left && r.left <= rect.right && r.bottom >= rect.top && r.top <= rect.bottom) {
                          hitKeys.add(el.getAttribute('data-select-key'));
                        }
                      });
                      const allItems = [
                        ...filteredFolders.map((f) => ({ key: `folder:${f.id}`, id: f.id, name: f.name, itemType: 'folder', item: f })),
                        ...filteredFiles.map((f) => ({ key: `file:${f.id}`, id: f.id, name: f.name, itemType: 'file', item: f })),
                      ];
                      setSelectedDriveItems(allItems.filter((item) => hitKeys.has(item.key)));
                    }
                  };

                  const onUp = () => {
                    window.removeEventListener('mousemove', onMove);
                    window.removeEventListener('mouseup', onUp);
                    setMarquee(null);
                    if (moved) {
                      justMarqueeSelectedRef.current = true;
                    }
                  };

                  window.addEventListener('mousemove', onMove);
                  window.addEventListener('mouseup', onUp);
                }}
                onDragOver={(e) => {
                  if (currentFolderInfo?._partial_parent || draggedItem || !e.dataTransfer?.types?.includes('Files')) return;
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={async (e) => {
                  if (currentFolderInfo?._partial_parent || draggedItem || !e.dataTransfer?.types?.includes('Files')) return;
                  e.preventDefault();
                  setDragging(false);
                  const dropped = await extractDroppedFiles(e.dataTransfer);
                  handleUpload(dropped, currentFolderId);
                }}
                onContextMenu={(e) => {
                  if (currentFolderId) {
                    openCtxMenu(e, { type: 'background' });
                  }
                }}
                onClick={() => {
                  if (justMarqueeSelectedRef.current) {
                    justMarqueeSelectedRef.current = false;
                    return;
                  }
                  setSelectedKey(null);
                  setSelectedDriveItems([]);
                }}
              >
                {dragging && (
                  <div className="drop-pill-overlay" aria-hidden="true">
                    <div className="drop-pill-cloud">
                      <Upload size={20} />
                    </div>
                    <div className="drop-pill-badge">
                      <span>Drop files to upload them to</span>
                      <span className="drop-pill-folder">
                        {breadcrumbs[breadcrumbs.length - 1]?.name || 'Drive'}
                      </span>
                    </div>
                  </div>
                )}
                {folderLoading && subfolders.length === 0 && files.length === 0 ? (
                  viewMode === 'grid' ? (
                    <div className="drive-grid">
                      {Array.from({ length: 10 }).map((_, i) => (
                        <div key={i} className="skeleton-card">
                          <div className="skeleton skeleton-card-preview" />
                          <div className="skeleton-card-footer">
                            <div className="skeleton" style={{ width: 16, height: 16, borderRadius: 4, flexShrink: 0 }} />
                            <div className="skeleton" style={{ width: `${55 + (i % 4) * 10}%`, height: 13 }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <table className="drive-list-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Modified</th>
                          <th>Size</th>
                          <th style={{ width: 44 }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from({ length: 8 }).map((_, i) => (
                          <tr key={i}>
                            <td>
                              <div className="drive-list-name">
                                <div className="skeleton" style={{ width: 18, height: 18, borderRadius: 4 }} />
                                <div className="skeleton" style={{ width: `${120 + (i % 4) * 35}px`, height: 14 }} />
                              </div>
                            </td>
                            <td>
                              <div className="skeleton" style={{ width: 85, height: 13 }} />
                            </td>
                            <td>
                              <div className="skeleton" style={{ width: 45, height: 13 }} />
                            </td>
                            <td></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
                ) : totalVisibleItems === 0 ? (
                  <div className="empty-state">
                    {searchQuery ? 'No matching items in this folder.' : 'This folder is empty.'}
                  </div>
                ) : viewMode === 'grid' ? (
                  <>
                    {(selectedDriveItems.length > 1 || deleteProgress) && (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          background: '#eff6ff',
                          border: '1px solid #bfdbfe',
                          borderRadius: 10,
                          padding: '10px 14px',
                          marginBottom: 12,
                          fontSize: 13,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontWeight: 600, color: '#1e40af' }}>
                            {deleteProgress
                              ? `Deleting ${deleteProgress.done} / ${deleteProgress.total}${deleteProgress.current ? ` — ${deleteProgress.current}` : ''}`
                              : `${selectedDriveItems.length} items selected (Shift+Click range / Ctrl+Click toggle)`}
                          </span>
                          {!deleteProgress && (
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                className="btn btn-secondary"
                                style={{ padding: '5px 12px', fontSize: 12 }}
                                onClick={() => {
                                  const first = selectedDriveItems[0];
                                  if (first) {
                                    setMoveTarget({
                                      type: first.itemType,
                                      id: first.id,
                                      name: `${selectedDriveItems.length} selected items`,
                                    });
                                  }
                                }}
                              >
                                Move to...
                              </button>
                              {selectedDriveItems.some((x) => x.itemType === 'file') && (
                                <button
                                  className="btn btn-secondary"
                                  style={{ padding: '5px 12px', fontSize: 12 }}
                                  onClick={() => {
                                    const selectedFiles = selectedDriveItems.filter((x) => x.itemType === 'file');
                                    setDialog({
                                      mode: 'confirm',
                                      title: `Download ${selectedFiles.length} Files`,
                                      message: 'How would you like to download the selected files?',
                                      secondaryLabel: 'Download Separately',
                                      onSecondary: () => {
                                        selectedFiles.forEach((f, idx) => {
                                          setTimeout(() => {
                                            const a = document.createElement('a');
                                            a.href = api.getDownloadUrl(f.id, f.name, f.item?.mime_type);
                                            a.download =
                                              f.item?.mime_type === 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')
                                                ? `${f.name}.pdf`
                                                : f.name;
                                            document.body.appendChild(a);
                                            a.click();
                                            a.remove();
                                          }, idx * 250);
                                        });
                                      },
                                      confirmLabel: 'Download as ZIP',
                                      onConfirm: async () => {
                                        try {
                                          notify('info', `Preparing ZIP for ${selectedFiles.length} files...`);
                                          const zip = new JSZip();
                                          for (const f of selectedFiles) {
                                            const res = await fetch(api.getDownloadUrl(f.id, f.name, f.item?.mime_type), {
                                              credentials: 'include',
                                            });
                                            if (!res.ok) throw new Error(`Failed to fetch ${f.name}`);
                                            const blob = await res.blob();
                                            const zipName =
                                              f.item?.mime_type === 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')
                                                ? `${f.name}.pdf`
                                                : f.name;
                                            zip.file(zipName, blob);
                                          }
                                          const zipBlob = await zip.generateAsync({ type: 'blob' });
                                          const url = URL.createObjectURL(zipBlob);
                                          const a = document.createElement('a');
                                          a.href = url;
                                          a.download = 'selected-files.zip';
                                          document.body.appendChild(a);
                                          a.click();
                                          a.remove();
                                          URL.revokeObjectURL(url);
                                          notify('success', 'ZIP download started.');
                                        } catch (err) {
                                          notify('error', err.message || 'Failed to create ZIP.');
                                        }
                                      },
                                    });
                                  }}
                                >
                                  Download ({selectedDriveItems.filter((x) => x.itemType === 'file').length})
                                </button>
                              )}
                              {selectedDriveItems.every((x) => canDeleteItem(x.item)) && (
                                <button
                                  className="btn btn-primary"
                                  style={{ background: '#dc2626', borderColor: '#dc2626', padding: '5px 12px', fontSize: 12 }}
                                  onClick={handleBulkDeleteSelected}
                                >
                                  Delete Selected ({selectedDriveItems.length})
                                </button>
                              )}
                              <button
                                className="btn btn-secondary"
                                style={{ padding: '5px 10px', fontSize: 12 }}
                                onClick={() => setSelectedDriveItems([])}
                              >
                                Clear
                              </button>
                            </div>
                          )}
                        </div>
                        {deleteProgress && (
                          <div style={{ width: '100%', height: 6, background: '#dbeafe', borderRadius: 999, overflow: 'hidden' }}>
                            <div
                              style={{
                                width: `${Math.round((deleteProgress.done / Math.max(1, deleteProgress.total)) * 100)}%`,
                                height: '100%',
                                background: '#dc2626',
                                transition: 'width 0.2s ease',
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                    <div className="drive-grid">
                    {filteredFolders.map((folder) => {
                      const key = `d-${folder.id}`;
                      const isMultiSelected = selectedDriveItems.some((x) => x.key === `folder:${folder.id}`);
                      return (
                        <div
                          key={key}
                          data-select-key={`folder:${folder.id}`}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', key);
                            setDraggedItem({ type: 'folder', id: folder.id, name: folder.name });
                          }}
                          onDragEnd={() => {
                            setDraggedItem(null);
                            setDropTargetFolderId(null);
                          }}
                          onDragOver={(e) => {
                            if (!draggedItem || (draggedItem.type === 'folder' && draggedItem.id === folder.id)) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (dropTargetFolderId !== folder.id) setDropTargetFolderId(folder.id);
                          }}
                          onDragLeave={() => {
                            if (dropTargetFolderId === folder.id) setDropTargetFolderId(null);
                          }}
                          onDrop={(e) => {
                            if (!draggedItem) return;
                            e.preventDefault();
                            e.stopPropagation();
                            handleDropOnFolder(folder);
                          }}
                          style={dropTargetFolderId === folder.id ? { outline: '2px dashed #1a73e8', background: '#eff6ff' } : undefined}
                          className={`drive-card ${selectedKey === key || isMultiSelected ? 'selected' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!e.ctrlKey && !e.metaKey && !e.shiftKey) setSelectedKey(key);
                            else setSelectedKey(null);
                            handleDriveItemClick(e, folder, 'folder');
                          }}
                          onDoubleClick={() => setCurrentFolderId(folder.id)}
                          onContextMenu={(e) =>
                            openCtxMenu(e, { type: 'folder', item: folder })
                          }
                        >
                          <div className="drive-card-preview">
                            {(() => {
                              const cached = folderCacheRef.current[folder.id];
                              const previewFile = cached?.files?.find((f) => f.thumbnail_link);
                              if (!previewFile) return <YellowFolderIcon size={54} />;
                              return (
                                <div style={{ position: 'relative', width: 64, height: 52, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <div
                                    style={{
                                      position: 'absolute',
                                      top: 2,
                                      left: 6,
                                      width: 24,
                                      height: 10,
                                      background: '#eab308',
                                      borderRadius: '4px 4px 0 0',
                                    }}
                                  />
                                  <div
                                    style={{
                                      position: 'absolute',
                                      top: 8,
                                      left: 4,
                                      right: 4,
                                      bottom: 4,
                                      background: '#fef08a',
                                      border: '1px solid #eab308',
                                      borderRadius: 6,
                                      overflow: 'hidden',
                                    }}
                                  >
                                    <img
                                      src={previewFile.thumbnail_link}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.9 }}
                                    />
                                  </div>
                                  <div
                                    style={{
                                      position: 'absolute',
                                      top: 20,
                                      left: 2,
                                      right: 2,
                                      bottom: 2,
                                      background: 'linear-gradient(180deg, #fde047 0%, #facc15 100%)',
                                      border: '1px solid #eab308',
                                      borderRadius: '3px 6px 6px 6px',
                                      boxShadow: '0 2px 4px rgba(0,0,0,0.08)',
                                    }}
                                  />
                                </div>
                              );
                            })()}
                          </div>
                          <div className="drive-card-footer">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="drive-card-title">
                                <YellowFolderIcon size={16} />
                                <span className="drive-card-name" title={folder.name}>
                                  {folder.name}
                                </span>
                              </div>
                              {(folder.modified_at || folder.created_at || folderCacheRef.current[folder.id]) && (
                                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2, paddingLeft: 22, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {folder.modified_at || folder.created_at ? formatDate(folder.modified_at || folder.created_at) : ''}
                                  {folderCacheRef.current[folder.id] && (
                                    <span>
                                      {folder.modified_at || folder.created_at ? ' · ' : ''}
                                      {(folderCacheRef.current[folder.id].folders?.length || 0) + (folderCacheRef.current[folder.id].files?.length || 0)} items
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            <button
                              className="drive-card-dots"
                              onClick={(e) => {
                                e.stopPropagation();
                                openCtxMenu(e, { type: 'folder', item: folder });
                              }}
                              title="More actions"
                            >
                              <MoreVertical size={15} />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    {filteredFiles.map((file) => {
                      const key = `f-${file.id}`;
                      const isMultiSelected = selectedDriveItems.some((x) => x.key === `file:${file.id}`);
                      const isImage =
                        (file.mime_type || '').startsWith('image/') ||
                        /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name);
                      return (
                        <div
                          key={key}
                          data-select-key={`file:${file.id}`}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', key);
                            setDraggedItem({ type: 'file', id: file.id, name: file.name });
                          }}
                          onDragEnd={() => {
                            setDraggedItem(null);
                            setDropTargetFolderId(null);
                          }}
                          className={`drive-card ${selectedKey === key || isMultiSelected ? 'selected' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!e.ctrlKey && !e.metaKey && !e.shiftKey) setSelectedKey(key);
                            else setSelectedKey(null);
                            handleDriveItemClick(e, file, 'file');
                          }}
                          onDoubleClick={() => setPreviewFile(file)}
                          onContextMenu={(e) =>
                            openCtxMenu(e, { type: 'file', item: file })
                          }
                        >
                          <div className="drive-card-preview">
                            <FileCardThumbnail file={file} isImage={isImage} />
                          </div>
                          <div className="drive-card-footer">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="drive-card-title">
                                {getFileIcon(file.mime_type, file.name, 16)}
                                <span className="drive-card-name" title={file.name}>
                                  {file.name}
                                </span>
                              </div>
                              {(file.modified_at || file.created_at) && (
                                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2, paddingLeft: 22, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {formatDate(file.modified_at || file.created_at)}
                                </div>
                              )}
                            </div>
                            <button
                              className="drive-card-dots"
                              onClick={(e) => {
                                e.stopPropagation();
                                openCtxMenu(e, { type: 'file', item: file });
                              }}
                              title="More actions"
                            >
                              <MoreVertical size={15} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    </div>
                  </>
                ) : (
                  <table className="drive-list-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Modified</th>
                        <th>Type</th>
                        <th>Size</th>
                        <th style={{ width: 44 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredFolders.map((folder) => {
                        const key = `d-${folder.id}`;
                        return (
                          <tr
                            key={key}
                            className={`drive-list-row ${selectedKey === key ? 'selected' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!e.ctrlKey && !e.metaKey && !e.shiftKey) setSelectedKey(key);
                            else setSelectedKey(null);
                            }}
                            onDoubleClick={() => setCurrentFolderId(folder.id)}
                            onContextMenu={(e) =>
                              openCtxMenu(e, { type: 'folder', item: folder })
                            }
                          >
                            <td>
                              <div className="drive-list-name">
                                <YellowFolderIcon size={18} />
                                <span>{folder.name}</span>
                              </div>
                            </td>
                            <td>{formatDate(folder.modified_at || folder.created_at)}</td>
                            <td>Folder</td>
                            <td>&mdash;</td>
                            <td style={{ textAlign: 'right' }}>
                              <button
                                className="drive-card-dots"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCtxMenu(e, { type: 'folder', item: folder });
                                }}
                              >
                                <MoreVertical size={15} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}

                      {filteredFiles.map((file) => {
                        const key = `f-${file.id}`;
                        return (
                          <tr
                            key={key}
                            className={`drive-list-row ${selectedKey === key ? 'selected' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!e.ctrlKey && !e.metaKey && !e.shiftKey) setSelectedKey(key);
                            else setSelectedKey(null);
                            }}
                            onDoubleClick={() => setPreviewFile(file)}
                            onContextMenu={(e) =>
                              openCtxMenu(e, { type: 'file', item: file })
                            }
                          >
                            <td>
                              <div className="drive-list-name">
                                {getFileIcon(file.mime_type, file.name, 18)}
                                <span>{file.name}</span>
                              </div>
                            </td>
                            <td>{formatDate(file.modified_at || file.created_at)}</td>
                            <td>{getFileTypeLabel(file)}</td>
                            <td>{formatBytes(file.size)}</td>
                            <td style={{ textAlign: 'right' }}>
                              <button
                                className="drive-card-dots"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCtxMenu(e, { type: 'file', item: file });
                                }}
                              >
                                <MoreVertical size={15} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </main>

            {/* Right-Side Details Drawer (Images 4 & 5) */}
            {detailsItem && (
              <aside className="details-drawer">
                <div className="details-drawer-header">
                  <span className="details-drawer-title" title={detailsItem.name}>
                    {detailsItem.name}
                  </span>
                  <button
                    className="toast-close"
                    onClick={() => setDetailsItem(null)}
                    aria-label="Close details"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="details-preview-box">
                  {detailsItem.itemType === 'folder' ? (
                    <YellowFolderIcon size={64} />
                  ) : (detailsItem.mime_type || '').startsWith('image/') ||
                    /\.(png|jpe?g|webp|gif|svg)$/i.test(detailsItem.name) ? (
                    <img
                      src={api.getPreviewUrl(detailsItem.id, detailsItem.name, detailsItem.mime_type)}
                      alt={detailsItem.name}
                      onClick={() => setPreviewFile(detailsItem)}
                      style={{ cursor: 'pointer' }}
                    />
                  ) : (
                    getFileIcon(detailsItem.mime_type, detailsItem.name, 52)
                  )}
                </div>

                <div className="details-actions">
                  {detailsItem.itemType === 'file' && (
                    <button
                      className="details-action-btn"
                      onClick={() => setPreviewFile(detailsItem)}
                    >
                      <Eye size={14} /> Preview
                    </button>
                  )}
                  {(detailsItem.web_view_link || detailsItem.gdrive_id) && (
                    <a
                      className="details-action-btn"
                      href={
                        detailsItem.web_view_link ||
                        (detailsItem.itemType === 'folder'
                          ? `https://drive.google.com/drive/folders/${detailsItem.gdrive_id}`
                          : `https://drive.google.com/file/d/${detailsItem.gdrive_id}/view`)
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink size={14} /> Open in Drive
                    </a>
                  )}
                  <button
                    className="details-action-btn"
                    onClick={() => handleCopyLink(detailsItem, detailsItem.itemType)}
                  >
                    <Share2 size={14} /> Share
                  </button>
                </div>

                <div className="details-meta">
                  <div className="details-section-label">DETAILS</div>
                  <div className="details-row">
                    <span className="details-row-label">Type</span>
                    <span className="details-row-value">
                      {detailsItem.itemType === 'folder'
                        ? 'Folder'
                        : detailsItem.mime_type || 'File'}
                    </span>
                  </div>
                  {detailsItem.itemType === 'file' && (
                    <div className="details-row">
                      <span className="details-row-label">Size</span>
                      <span className="details-row-value">{formatBytes(detailsItem.size)}</span>
                    </div>
                  )}
                  <div className="details-row">
                    <span className="details-row-label">Modified</span>
                    <span className="details-row-value">
                      {formatDate(detailsItem.modified_at || detailsItem.created_at)}
                    </span>
                  </div>
                  <div className="details-row">
                    <span className="details-row-label">Created</span>
                    <span className="details-row-value">
                      {formatDate(detailsItem.created_at)}
                    </span>
                  </div>
                  {(detailsItem.web_view_link || detailsItem.gdrive_id) && (
                    <div className="details-row">
                      <span className="details-row-label">Link</span>
                      <a
                        className="details-open-link"
                        href={
                          detailsItem.web_view_link ||
                          (detailsItem.itemType === 'folder'
                            ? `https://drive.google.com/drive/folders/${detailsItem.gdrive_id}`
                            : `https://drive.google.com/file/d/${detailsItem.gdrive_id}/view`)
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open {'\u2197'}
                      </a>
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </>
      )}

      {tab === 'employees' && isSuperadmin && (
        <div className="admin-page">
          <EmployeesView
            employees={employees}
            loading={employeesLoading}
            onRefresh={() => {
              loadEmployees();
              loadRoots();
            }}
            onOpenFolder={(folderId) => {
              setTab('drive');
              setCurrentFolderId(folderId);
            }}
            notify={notify}
          />
        </div>
      )}

      {tab === 'permissions' && isSuperadmin && (
        <div className="admin-page">
          <PermissionsView
            employees={employees}
            permissions={permissions}
            loading={permissionsLoading}
            onRefresh={loadPermissions}
            notify={notify}
          />
        </div>
      )}

      {tab === 'api' && isSuperadmin && (
        <div className="admin-page">
          <UploadEndpointsView notify={notify} />
        </div>
      )}

      {/* Context Menu (Images 2 & 3) */}
      {marquee && (
        <div
          style={{
            position: 'fixed',
            left: Math.min(marquee.startX, marquee.currentX),
            top: Math.min(marquee.startY, marquee.currentY),
            width: Math.abs(marquee.currentX - marquee.startX),
            height: Math.abs(marquee.currentY - marquee.startY),
            background: 'rgba(26, 115, 232, 0.12)',
            border: '1px solid #1a73e8',
            borderRadius: 4,
            pointerEvents: 'none',
            zIndex: 60,
          }}
        />
      )}

      {contextMenu && (
        <div
          ref={ctxMenuRef}
          className="ctx-menu"
          style={{
            left: contextMenu.x,
            top: contextMenu.y,
            maxHeight: 'calc(100vh - 16px)',
            overflowY: 'auto',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.type === 'background' ? (
            <>
              <button
                className="ctx-item"
                onClick={() => {
                  setContextMenu(null);
                  handleCreateFolder(currentFolderId);
                }}
              >
                <FolderPlus size={15} /> New folder
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  setContextMenu(null);
                  handleCreateTextFile(currentFolderId);
                }}
              >
                <FileText size={15} /> New text file
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  setContextMenu(null);
                  uploadTargetFolderRef.current = currentFolderId;
                  fileInputRef.current?.click();
                }}
              >
                <Upload size={15} /> Upload file
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  setContextMenu(null);
                  uploadTargetFolderRef.current = currentFolderId;
                  folderInputRef.current?.click();
                }}
              >
                <FolderInput size={15} /> Upload folder
              </button>
              {clipboard && (
                <>
                  <div className="ctx-divider" />
                  <button
                    className="ctx-item primary"
                    onClick={() => {
                      setContextMenu(null);
                      handlePaste(currentFolderId);
                    }}
                  >
                    <Clipboard size={15} /> Paste &ldquo;{clipboard.item.name}&rdquo;
                  </button>
                </>
              )}
              <div className="ctx-divider" />
              <button
                className="ctx-item"
                onClick={() => {
                  setContextMenu(null);
                  if (currentFolderId) loadFolder(currentFolderId, true);
                }}
              >
                <RefreshCw size={15} /> Refresh
              </button>
            </>
          ) : contextMenu.type === 'folder' ? (
            <>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  setCurrentFolderId(f.id);
                }}
              >
                <YellowFolderIcon size={16} /> Open folder
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  handleDownloadFolderZip(f);
                }}
              >
                <Download size={15} /> Download
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  uploadTargetFolderRef.current = f.id;
                  fileInputRef.current?.click();
                }}
              >
                <Upload size={15} /> Upload file here
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  uploadTargetFolderRef.current = f.id;
                  folderInputRef.current?.click();
                }}
              >
                <FolderInput size={15} /> Upload folder here
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  handleCreateFolder(f.id);
                }}
              >
                <FolderPlus size={15} /> Create folder here
              </button>
              <div className="ctx-divider" />
              {(!contextMenu.isRoot || user?.role === 'superadmin') && canDeleteItem(contextMenu.item) && (
                <>
                  <button
                    className="ctx-item"
                    onClick={() => {
                      const f = contextMenu.item;
                      setContextMenu(null);
                      setMoveTarget({ type: 'folder', id: f.id, name: f.name });
                    }}
                  >
                    <FolderInput size={15} /> Move to...
                  </button>
                  <button
                    className="ctx-item"
                    onClick={() => {
                      const f = contextMenu.item;
                      setContextMenu(null);
                      setClipboard({ mode: 'cut', item: { type: 'folder', id: f.id, name: f.name } });
                      notify('success', `Cut "${f.name}" â€” open target folder to paste.`);
                    }}
                  >
                    <Scissors size={15} /> Cut
                  </button>
                  <button
                    className="ctx-item"
                    onClick={() => {
                      const f = contextMenu.item;
                      setContextMenu(null);
                      handleRename('folder', f.id, f.name);
                    }}
                  >
                    <Pencil size={15} /> Rename
                  </button>
                </>
              )}
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  handleCopyLink(f, 'folder');
                }}
              >
                <Share2 size={15} /> Share / Get link
              </button>
              {isSuperadmin && (
                <button
                  className="ctx-item primary"
                  onClick={() => {
                    const f = contextMenu.item;
                    setContextMenu(null);
                    setManageAccessFolder({ ...f, itemType: 'folder' });
                  }}
                >
                  <Shield size={15} /> Manage Access
                </button>
              )}
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  setDetailsItem({ ...f, itemType: 'folder' });
                }}
              >
                <Info size={15} /> Details
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  handleCopyLink(f, 'folder');
                }}
              >
                <Link2 size={15} /> Copy link
              </button>
              {(!contextMenu.isRoot || user?.role === 'superadmin') && canDeleteItem(contextMenu.item) && (
                <>
                  <div className="ctx-divider" />
                  <button
                    className="ctx-item danger"
                    onClick={() => {
                      const f = contextMenu.item;
                      setContextMenu(null);
                      handleDeleteFolder(f.id, f.name, f);
                    }}
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  setPreviewFile(f);
                }}
              >
                <Eye size={15} /> Preview
              </button>
              <a
                className="ctx-item"
                style={{ textDecoration: 'none' }}
                href={api.getDownloadUrl(contextMenu.item.id, contextMenu.item.name, contextMenu.item.mime_type)}
                onClick={() => setContextMenu(null)}
              >
                <Download size={15} /> Download
              </a>
              <div className="ctx-divider" />
              {canDeleteItem(contextMenu.item) && (
                <button
                  className="ctx-item"
                  onClick={() => {
                    const f = contextMenu.item;
                    setContextMenu(null);
                    setMoveTarget({ type: 'file', id: f.id, name: f.name });
                  }}
                >
                  <FolderInput size={15} /> Move to...
                </button>
              )}
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  setClipboard({ mode: 'copy', item: { type: 'file', id: f.id, name: f.name } });
                  notify('success', `Copied "${f.name}" â€” open target folder to paste.`);
                }}
              >
                <Copy size={15} /> Make a copy
              </button>
              {canDeleteItem(contextMenu.item) && (
                <button
                  className="ctx-item"
                  onClick={() => {
                    const f = contextMenu.item;
                    setContextMenu(null);
                    setClipboard({ mode: 'cut', item: { type: 'file', id: f.id, name: f.name } });
                    notify('success', `Cut "${f.name}" â€” open target folder to paste.`);
                  }}
                >
                  <Scissors size={15} /> Cut
                </button>
              )}
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  handleRename('file', f.id, f.name);
                }}
              >
                <Pencil size={15} /> Rename
              </button>
              {isSuperadmin && (
                <button
                  className="ctx-item primary"
                  onClick={() => {
                    const f = contextMenu.item;
                    setContextMenu(null);
                    setManageAccessFolder({ ...f, itemType: 'file' });
                  }}
                >
                  <Shield size={15} /> Manage Access
                </button>
              )}
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  setDetailsItem({ ...f, itemType: 'file' });
                }}
              >
                <Info size={15} /> Details
              </button>
              <button
                className="ctx-item"
                onClick={() => {
                  const f = contextMenu.item;
                  setContextMenu(null);
                  handleCopyLink(f, 'file');
                }}
              >
                <Link2 size={15} /> Copy link
              </button>
              {canDeleteItem(contextMenu.item) && (
                <>
                  <div className="ctx-divider" />
                  <button
                    className="ctx-item danger"
                    onClick={() => {
                      const f = contextMenu.item;
                      setContextMenu(null);
                      handleDeleteFile(f.id, f.name, f);
                    }}
                  >
                    <Trash2 size={15} /> Delete
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* Upload Queue (Google Drive style) */}
      {uploads.length > 0 && (() => {
        const activeUploads = uploads.filter((u) => u.status === 'uploading');
        const activeCount = activeUploads.length;
        const doneCount = uploads.filter((u) => u.status === 'done').length;
        const allStarting = activeCount > 0 && activeUploads.every((u) => u.progress === 0);

        return (
          <div className="upload-panel">
            <div className="upload-panel-header">
              <span>
                {activeCount > 0
                  ? `Uploading ${activeCount} ${activeCount === 1 ? 'item' : 'items'}`
                  : `${doneCount} ${doneCount === 1 ? 'upload' : 'uploads'} complete`}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="toast-close"
                  onClick={() => setUploadCollapsed((v) => !v)}
                  aria-label={uploadCollapsed ? 'Expand uploads' : 'Collapse uploads'}
                >
                  {uploadCollapsed ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
                <button
                  type="button"
                  className="toast-close"
                  onClick={() => {
                    activeUploads.forEach((u) => u.xhr?.abort?.());
                    setUploads([]);
                  }}
                  aria-label="Close uploads"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            {!uploadCollapsed && (
              <>
                {activeCount > 0 && (
                  <div className="upload-subbar">
                    <span>{allStarting ? 'Starting upload...' : 'Uploading...'}</span>
                    <button
                      type="button"
                      className="upload-cancel-link"
                      onClick={() => {
                        activeUploads.forEach((u) => u.xhr?.abort?.());
                        setUploads([]);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                )}

                <div className="upload-panel-body">
                  {uploads.map((u) => {
                    const r = 9;
                    const circ = 2 * Math.PI * r;
                    const offset = circ - (u.progress / 100) * circ;
                    return (
                      <div key={u.id} className="upload-row-drive">
                        <div className="upload-row-left">
                          {getFileIcon('', u.name, 16)}
                          <span className="upload-row-name" title={u.name}>
                            {u.name}
                          </span>
                        </div>
                        <div className="upload-row-status">
                          {u.status === 'done' ? (
                            <CheckCircle2 size={18} color="#16a34a" />
                          ) : u.status === 'error' ? (
                            <AlertCircle size={18} color="#dc2626" />
                          ) : (
                            <button
                              type="button"
                              className="upload-ring-btn"
                              title="Cancel upload"
                              aria-label={`Cancel ${u.name}`}
                              onClick={() => {
                                u.xhr?.abort?.();
                                setUploads((prev) => prev.filter((item) => item.id !== u.id));
                              }}
                            >
                              <svg width="22" height="22" viewBox="0 0 22 22">
                                <circle
                                  cx="11"
                                  cy="11"
                                  r={r}
                                  fill="none"
                                  stroke="#e2e8f0"
                                  strokeWidth="2.5"
                                />
                                <circle
                                  cx="11"
                                  cy="11"
                                  r={r}
                                  fill="none"
                                  stroke="#1a73e8"
                                  strokeWidth="2.5"
                                  strokeDasharray={circ}
                                  strokeDashoffset={offset}
                                  strokeLinecap="round"
                                  transform="rotate(-90 11 11)"
                                  style={{ transition: 'stroke-dashoffset 0.2s ease' }}
                                />
                              </svg>
                              <span className="upload-ring-cancel">
                                <X size={11} strokeWidth={2.5} />
                              </span>
                            </button>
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
      })()}

      {/* Manage Download Access Modal (Image 6) */}
      {manageAccessFolder && (
        <ManageAccessModal
          folder={manageAccessFolder}
          employees={employees}
          onClose={() => setManageAccessFolder(null)}
          onUpdated={() => {
            loadPermissions();
            loadRoots();
          }}
          notify={notify}
        />
      )}

      {/* Move Modal */}
      {moveTarget && (
        <MoveModal
          target={moveTarget}
          roots={rootFolders}
          initialFolderId={currentFolderId}
          onClose={() => setMoveTarget(null)}
          onMove={async (targetFolderId) => {
            try {
              const isMovingSelected =
                selectedDriveItems.length > 1 &&
                selectedDriveItems.some((x) => x.itemType === moveTarget.type && x.id === moveTarget.id);
              const itemsToMove = isMovingSelected
                ? selectedDriveItems
                    .filter((x) => !(x.itemType === 'folder' && x.id === targetFolderId))
                    .map((x) => ({ type: x.itemType, id: x.id, name: x.name }))
                : [moveTarget];

              for (const item of itemsToMove) {
                await api.moveItem(item.type, item.id, targetFolderId);
              }
              setMoveTarget(null);
              setSelectedDriveItems([]);
              setSelectedKey(null);
              loadFolder(currentFolderId, true);
              notify(
                'success',
                itemsToMove.length > 1
                  ? `Moved ${itemsToMove.length} items successfully.`
                  : `Moved "${itemsToMove[0].name}" successfully.`
              );
            } catch (err) {
              notify('error', err.message);
            }
          }}
        />
      )}

      {/* Preview Modal */}
      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          onClose={() => setPreviewFile(null)}
          onSaved={() => loadFolder(currentFolderId, true)}
        />
      )}

      {/* Prompt / Confirm Dialog */}
      {tab === 'requests' && (
        <div style={{ padding: '28px 36px', maxWidth: 1200, margin: '0 auto', width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: '#0f172a' }}>
                {isSuperadmin ? 'Delete Requests' : 'My Delete Requests'}
              </h2>
              <p style={{ margin: '4px 0 0', fontSize: 13, color: '#64748b' }}>
                {isSuperadmin
                  ? 'Review employee requests to delete files or folders past the 5-minute window'
                  : 'Track your delete request history and cancel pending requests within 30 seconds'}
              </p>
            </div>
            <button className="btn btn-secondary" onClick={loadDeleteRequests}>Refresh</button>
          </div>

          {deleteRequestsLoading && deleteRequests.length === 0 ? (
            <div
              style={{
                padding: '64px 20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
                color: '#64748b',
                fontSize: 14,
              }}
            >
              <Loader2 size={20} className="spin" />
              <span>Loading requests...</span>
            </div>
          ) : (
            <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 16, marginBottom: 20 }}>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 20px' }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#0f172a' }}>{deleteRequests.length}</div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Total Requests</div>
            </div>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 20px' }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#b45309' }}>{pendingDeleteCount}</div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Pending Review</div>
            </div>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 20px' }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#15803d' }}>
                {deleteRequests.filter((r) => r.status === 'approved').length}
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Approved</div>
            </div>
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '16px 20px' }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#b91c1c' }}>
                {deleteRequests.filter((r) => r.status === 'rejected').length}
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Rejected</div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className={`btn ${requestsSubTab === 'pending' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setRequestsSubTab('pending');
                  setRequestsPage(1);
                  setSelectedRequestIds([]);
                }}
              >
                Pending ({pendingDeleteCount})
              </button>
              <button
                className={`btn ${requestsSubTab === 'closed' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setRequestsSubTab('closed');
                  setRequestsPage(1);
                  setSelectedRequestIds([]);
                }}
              >
                Closed ({deleteRequests.length - pendingDeleteCount})
              </button>
            </div>
            {isSuperadmin && selectedRequestIds.length > 0 && (
              <button
                className="btn btn-primary"
                style={{ background: '#dc2626', borderColor: '#dc2626' }}
                onClick={() => {
                  setDialog({
                    mode: 'confirm',
                    title: 'Remove Selected Requests',
                    message: `Remove ${selectedRequestIds.length} selected request(s) without approving or rejecting them?`,
                    confirmLabel: 'Remove',
                    danger: true,
                    onConfirm: async () => {
                      try {
                        await api.deleteDeleteRequests(selectedRequestIds);
                        setSelectedRequestIds([]);
                        notify('success', 'Selected requests removed.');
                        loadDeleteRequests();
                      } catch (err) {
                        notify('error', err.message);
                      }
                    },
                  });
                }}
              >
                Delete Selected ({selectedRequestIds.length})
              </button>
            )}
          </div>

          {(() => {
            const pageSize = 10;
            const filtered = deleteRequests.filter((r) =>
              requestsSubTab === 'pending' ? r.status === 'pending' : r.status !== 'pending'
            );
            const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
            const safePage = Math.min(requestsPage, totalPages);
            const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
            const allPageSelected = paged.length > 0 && paged.every((r) => selectedRequestIds.includes(r.id));

            return (
              <>
                <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#64748b', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        {isSuperadmin && (
                          <th style={{ padding: '12px 12px 12px 16px', width: 36 }}>
                            <input
                              type="checkbox"
                              checked={allPageSelected}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRequestIds((prev) => Array.from(new Set([...prev, ...paged.map((r) => r.id)])));
                                } else {
                                  const pageIds = new Set(paged.map((r) => r.id));
                                  setSelectedRequestIds((prev) => prev.filter((id) => !pageIds.has(id)));
                                }
                              }}
                            />
                          </th>
                        )}
                        <th style={{ padding: '12px 16px' }}>Item</th>
                        <th style={{ padding: '12px 16px' }}>Requested By</th>
                        <th style={{ padding: '12px 16px' }}>Reason</th>
                        <th style={{ padding: '12px 16px' }}>Status</th>
                        <th style={{ padding: '12px 16px' }}>Requested On</th>
                        <th style={{ padding: '12px 16px', textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paged.length === 0 ? (
                        <tr>
                          <td colSpan={isSuperadmin ? 7 : 6} style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>
                            No {requestsSubTab} delete requests.
                          </td>
                        </tr>
                      ) : (
                        paged.map((req) => (
                    <tr key={req.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      {isSuperadmin && (
                        <td style={{ padding: '12px 12px 12px 16px' }}>
                          <input
                            type="checkbox"
                            checked={selectedRequestIds.includes(req.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedRequestIds((prev) => [...prev, req.id]);
                              } else {
                                setSelectedRequestIds((prev) => prev.filter((id) => id !== req.id));
                              }
                            }}
                          />
                        </td>
                      )}
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: '#0f172a' }}>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            textTransform: 'uppercase',
                            padding: '2px 6px',
                            borderRadius: 5,
                            background: '#e2e8f0',
                            color: '#334155',
                            marginRight: 8,
                          }}
                        >
                          {req.item_type}
                        </span>
                        {req.item_name}
                      </td>
                      <td style={{ padding: '12px 16px', color: '#334155' }}>
                        {req.requester_name || req.requester_email || `User #${req.requested_by}`}
                      </td>
                      <td style={{ padding: '12px 16px', color: '#64748b' }}>
                        {req.reason || '—'}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            textTransform: 'capitalize',
                            padding: '3px 9px',
                            borderRadius: 999,
                            background:
                              req.status === 'approved'
                                ? '#dcfce7'
                                : req.status === 'rejected'
                                  ? '#fee2e2'
                                  : '#fef3c7',
                            color:
                              req.status === 'approved'
                                ? '#15803d'
                                : req.status === 'rejected'
                                  ? '#b91c1c'
                                  : '#b45309',
                          }}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px', color: '#64748b', whiteSpace: 'nowrap' }}>
                        {formatDate(req.created_at)}
                      </td>
                      <td style={{ padding: '12px 16px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {isSuperadmin ? (
                          <div style={{ display: 'inline-flex', gap: 8 }}>
                            {req.status === 'pending' && (
                            <>
                              <button
                                className="btn btn-primary"
                                style={{ background: '#dc2626', borderColor: '#dc2626', padding: '5px 10px', fontSize: 12 }}
                                onClick={() => {
                                  setDialog({
                                    mode: 'confirm',
                                    title: 'Approve & Delete',
                                    message: `Are you sure you want to permanently delete "${req.item_name}"?`,
                                    confirmLabel: 'Approve & Delete',
                                    danger: true,
                                    onConfirm: async () => {
                                      try {
                                        await api.reviewDeleteRequest(req.id, 'approve');
                                        notify('success', 'Request approved and item deleted.');
                                        loadDeleteRequests();
                                        loadFolder(currentFolderId, true);
                                        loadRoots();
                                      } catch (err) {
                                        notify('error', err.message);
                                      }
                                    },
                                  });
                                }}
                              >
                                Approve & Delete
                              </button>
                              <button
                                className="btn btn-secondary"
                                style={{ padding: '5px 10px', fontSize: 12 }}
                                onClick={async () => {
                                  try {
                                    await api.reviewDeleteRequest(req.id, 'reject');
                                    notify('success', 'Request rejected.');
                                    loadDeleteRequests();
                                  } catch (err) {
                                    notify('error', err.message);
                                  }
                                }}
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            className="btn btn-secondary"
                            style={{ padding: '5px 10px', fontSize: 12, color: '#dc2626' }}
                            onClick={() => {
                              setDialog({
                                mode: 'confirm',
                                title: 'Remove Request',
                                message: `Remove this request for "${req.item_name}" without approving or rejecting?`,
                                confirmLabel: 'Remove',
                                danger: true,
                                onConfirm: async () => {
                                  try {
                                    await api.deleteDeleteRequests([req.id]);
                                    setSelectedRequestIds((prev) => prev.filter((id) => id !== req.id));
                                    notify('success', 'Request removed.');
                                    loadDeleteRequests();
                                  } catch (err) {
                                    notify('error', err.message);
                                  }
                                },
                              });
                            }}
                          >
                            Remove
                          </button>
                        </div>
                        ) : (() => {
                          const remaining =
                            req.status === 'pending'
                              ? Math.max(0, 30 - (Number(req.age_seconds ?? 999) + Math.floor((requestTick - requestsFetchedAt) / 1000)))
                              : 0;
                          if (remaining <= 0) {
                            return <span style={{ color: '#94a3b8', fontSize: 12 }}>—</span>;
                          }
                          return (
                            <button
                              className="btn btn-secondary"
                              style={{ padding: '5px 10px', fontSize: 12, color: '#dc2626', borderColor: '#fecaca' }}
                              onClick={async () => {
                                try {
                                  await api.cancelDeleteRequest(req.id);
                                  notify('success', 'Request cancelled.');
                                  loadDeleteRequests();
                                } catch (err) {
                                  notify('error', err.message);
                                  loadDeleteRequests();
                                }
                              }}
                            >
                              Cancel ({remaining}s)
                            </button>
                          );
                        })()}
                      </td>
                    </tr>
                  ))
                )}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14, fontSize: 13, color: '#64748b' }}>
                    <span>
                      Page {safePage} of {totalPages} ({filtered.length} {requestsSubTab})
                    </span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        className="btn btn-secondary"
                        disabled={safePage <= 1}
                        onClick={() => setRequestsPage((p) => Math.max(1, p - 1))}
                      >
                        Previous
                      </button>
                      <button
                        className="btn btn-secondary"
                        disabled={safePage >= totalPages}
                        onClick={() => setRequestsPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
            </>
          )}
        </div>
      )}
      {dialog && (
        <div className="modal-backdrop" onClick={() => setDialog(null)}>
          <form
            className="modal-card"
            style={{ maxWidth: dialog.secondaryLabel ? 460 : 400 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              const d = dialog;
              setDialog(null);
              setActionLoading(true);
              try {
                await d.onConfirm(d.value);
              } finally {
                setActionLoading(false);
              }
            }}
          >
            <div className="modal-header">
              <div className="modal-title-row">
                <span className={`modal-icon-badge ${dialog.danger ? 'red' : 'blue'}`}>
                  {dialog.title === 'Sign Out' ? (
                    <LogOut size={16} />
                  ) : dialog.danger ? (
                    <Trash2 size={16} />
                  ) : (
                    <Pencil size={16} />
                  )}
                </span>
                <span style={{ fontWeight: 600, fontSize: 15 }}>{dialog.title}</span>
              </div>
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
                  onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
                />
              ) : (
                <p style={{ fontSize: 14, color: '#475569' }}>{dialog.message}</p>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 18 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>
                  Cancel
                </button>
                {dialog.secondaryLabel && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={async () => {
                      const d = dialog;
                      setDialog(null);
                      if (d.onSecondary) await d.onSecondary();
                    }}
                  >
                    {dialog.secondaryLabel}
                  </button>
                )}
                <button
                  type="submit"
                  className={`btn ${dialog.danger ? 'btn-revoke' : 'btn-primary'}`}
                >
                  {dialog.confirmLabel}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function ManageAccessModal({ folder, employees: initialEmployees, onClose, onUpdated, notify }) {
  const [loading, setLoading] = useState(true);
  const [visibleToAll, setVisibleToAll] = useState(false);
  const [publicLink, setPublicLink] = useState(false);
  const [folderPerms, setFolderPerms] = useState([]);
  const [emailShares, setEmailShares] = useState([]);
  const [emailInput, setEmailInput] = useState('');
  const [sharingEmail, setSharingEmail] = useState(false);
  const [employeesList, setEmployeesList] = useState(initialEmployees || []);
  const [busyId, setBusyId] = useState(null);

  const isFile = folder.itemType === 'file';
  const fileKey = folder.gdrive_id || String(folder.id);
  const gdriveId = folder.gdrive_id || (isFile ? String(folder.id) : '');

  useEffect(() => {
    load();
  }, [folder.id, folder.itemType]);

  async function load() {
    setLoading(true);
    try {
      const [res, empRes] = await Promise.all([
        isFile ? api.getFileAccess(fileKey) : api.getFolderAccess(folder.id),
        employeesList.length === 0 ? api.getEmployees() : Promise.resolve(null),
      ]);
      setVisibleToAll(Boolean(res.visible_to_all));
      setPublicLink(Boolean(res.public_link));
      setFolderPerms(res.permissions || []);
      setEmailShares(res.email_shares || []);
      if (empRes?.employees) {
        setEmployeesList(empRes.employees);
      }
    } catch (err) {
      notify('error', err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleTogglePublicLink() {
    const next = !publicLink;
    setPublicLink(next);
    try {
      await api.togglePublicLink({
        item_type: isFile ? 'file' : 'folder',
        folder_id: isFile ? 0 : folder.id,
        gdrive_id: gdriveId,
        public_link: next,
      });
      notify('success', next ? 'Public link enabled (no Gmail required).' : 'Public link disabled.');
    } catch (err) {
      setPublicLink(!next);
      notify('error', err.message);
    }
  }

  async function handleShareEmail(e) {
    e.preventDefault();
    if (!emailInput.trim() || !gdriveId) return;
    setSharingEmail(true);
    try {
      await api.grantEmailAccess(gdriveId, emailInput.trim());
      setEmailInput('');
      await load();
      notify('success', 'Gmail access granted on Google Drive.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setSharingEmail(false);
    }
  }

  async function handleRevokeEmail(id) {
    setBusyId(`e-${id}`);
    try {
      await api.revokeEmailAccess(id);
      await load();
      notify('success', 'Gmail access revoked.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleVisible() {
    const next = !visibleToAll;
    setVisibleToAll(next);
    try {
      if (isFile) {
        await api.toggleFileVisibility(fileKey, next);
      } else {
        await api.toggleFolderVisibility(folder.id, next);
      }
      onUpdated();
      notify('success', next ? `${isFile ? 'File' : 'Folder'} is now visible to all.` : 'Restricted visibility.');
    } catch (err) {
      setVisibleToAll(!next);
      notify('error', err.message);
    }
  }

  async function handleGrant(emp) {
    setBusyId(emp.id);
    try {
      if (isFile) {
        await api.grantFilePermission({
          gdrive_file_id: fileKey,
          owner_id: folder.owner_id || 0,
          granted_to_user_id: emp.id,
        });
      } else {
        await api.grantPermission({
          target_owner_id: folder.owner_id,
          granted_to_user_id: emp.id,
          access_type: 'specific',
          folder_id: folder.id,
        });
      }
      await load();
      onUpdated();
      notify('success', `Granted access to ${emp.name}.`);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(permId) {
    setBusyId(permId);
    try {
      if (isFile) {
        await api.revokeFilePermission(permId);
      } else {
        await api.revokePermission(permId);
      }
      await load();
      onUpdated();
      notify('success', 'Access revoked.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleGrantAll() {
    setBusyId('all');
    try {
      const toGrant = eligibleEmployees.filter((emp) => !permByUserId[emp.id]);
      for (const emp of toGrant) {
        try {
          if (isFile) {
            await api.grantFilePermission({
              gdrive_file_id: fileKey,
              owner_id: folder.owner_id || 0,
              granted_to_user_id: emp.id,
            });
          } else {
            await api.grantPermission({
              target_owner_id: folder.owner_id,
              granted_to_user_id: emp.id,
              access_type: 'specific',
              folder_id: folder.id,
            });
          }
        } catch (err) {
          if (!/already exists/i.test(err.message)) {
            throw err;
          }
        }
      }
      await load();
      onUpdated();
      notify('success', 'Granted access to all employees. You can now revoke individual employees.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevokeAll() {
    setBusyId('all');
    try {
      const toRevoke = eligibleEmployees
        .map((emp) => permByUserId[emp.id])
        .filter(Boolean);
      for (const perm of toRevoke) {
        if (isFile) {
          await api.revokeFilePermission(perm.id);
        } else {
          await api.revokePermission(perm.id);
        }
      }
      await load();
      onUpdated();
      notify('success', 'Revoked access for all employees.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevokeFromAll(excludedEmp) {
    setBusyId(excludedEmp.id);
    try {
      if (isFile) {
        await api.toggleFileVisibility(fileKey, false);
      } else {
        await api.toggleFolderVisibility(folder.id, false);
      }
      setVisibleToAll(false);

      const toGrant = eligibleEmployees.filter(
        (emp) => emp.id !== excludedEmp.id && !permByUserId[emp.id]
      );
      for (const emp of toGrant) {
        try {
          if (isFile) {
            await api.grantFilePermission({
              gdrive_file_id: fileKey,
              owner_id: folder.owner_id || 0,
              granted_to_user_id: emp.id,
            });
          } else {
            await api.grantPermission({
              target_owner_id: folder.owner_id,
              granted_to_user_id: emp.id,
              access_type: 'specific',
              folder_id: folder.id,
            });
          }
        } catch (err) {
          if (!/already exists/i.test(err.message)) {
            throw err;
          }
        }
      }
      await load();
      onUpdated();
      notify('success', `Revoked access for ${excludedEmp.name}.`);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  }

  const permByUserId = {};
  for (const p of folderPerms) {
    permByUserId[p.granted_to_user_id] = p;
  }

  const eligibleEmployees = employeesList.filter((e) => Number(e.id) !== Number(folder.owner_id));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 460, maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <span className="modal-icon-badge blue">
              <Shield size={16} />
            </span>
            <div>
              <div style={{ fontWeight: 600, fontSize: 15 }}>Manage Download &amp; View Access</div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                {isFile ? 'File' : 'Folder'} : {folder.name}
              </div>
            </div>
          </div>
          <button className="toast-close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="access-modal-body" style={{ overflowY: 'auto', flex: 1 }}>
          {loading ? (
            <div style={{ padding: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#64748b', fontSize: 13 }}>
              <Loader2 size={18} className="spin" /> Loading access settings...
            </div>
          ) : (
            <>
              <div>
                <div className="access-section-title">FOLDER VISIBILITY</div>
                <div className="access-visibility-row">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Eye size={16} color="#475569" />
                    Visible to All
                  </span>
                  <button
                    type="button"
                    className={`toggle-switch ${visibleToAll ? 'on' : ''}`}
                    onClick={handleToggleVisible}
                    aria-pressed={visibleToAll}
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>

              <div>
                <div className="access-section-title">PUBLIC LINK (NO GMAIL REQUIRED)</div>
                <div className="access-visibility-row">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Link2 size={16} color="#475569" />
                    Anyone with link can view
                  </span>
                  <button
                    type="button"
                    className={`toggle-switch ${publicLink ? 'on' : ''}`}
                    onClick={handleTogglePublicLink}
                    aria-pressed={publicLink}
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>

              {gdriveId && (
                <div>
                  <div className="access-section-title">GMAIL ACCESS (GOOGLE DRIVE)</div>
                  <form onSubmit={handleShareEmail} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                    <input
                      className="input"
                      type="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="Enter Gmail address..."
                      required
                      style={{ height: 36, fontSize: 13 }}
                    />
                    <button className="btn btn-primary" type="submit" disabled={sharingEmail}>
                      {sharingEmail ? 'Sharing...' : 'Share'}
                    </button>
                  </form>
                  {emailShares.length > 0 && (
                    <div className="access-list" style={{ maxHeight: 110 }}>
                      {emailShares.map((es) => (
                        <div key={es.id} className="access-item-row granted">
                          <span style={{ fontSize: 12 }}>{es.email}</span>
                          <button
                            type="button"
                            className="btn-revoke"
                            disabled={busyId === `e-${es.id}`}
                            onClick={() => handleRevokeEmail(es.id)}
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="access-section-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span>EMPLOYEE ACCESS (IN-APP)</span>
                  {eligibleEmployees.length > 0 && (
                    <span style={{ display: 'inline-flex', gap: 6 }}>
                      <button
                        type="button"
                        className="btn-grant"
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        disabled={busyId === 'all' || eligibleEmployees.every((e) => permByUserId[e.id])}
                        onClick={handleGrantAll}
                      >
                        Grant All
                      </button>
                      <button
                        type="button"
                        className="btn-revoke"
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        disabled={busyId === 'all' || eligibleEmployees.every((e) => !permByUserId[e.id])}
                        onClick={handleRevokeAll}
                      >
                        Revoke All
                      </button>
                    </span>
                  )}
                </div>
                <div className="access-list">
                  {eligibleEmployees.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#64748b', padding: 8 }}>
                      No other employees found.
                    </div>
                  ) : (
                    eligibleEmployees.map((emp) => {
                      const existing = permByUserId[emp.id];
                      const isGranted = Boolean(existing);
                      return (
                        <div
                          key={emp.id}
                          className={`access-item-row ${isGranted || visibleToAll ? 'granted' : ''}`}
                        >
                          <span>{emp.name}</span>
                          {visibleToAll ? (
                            <button
                              type="button"
                              className="btn-revoke"
                              disabled={busyId === emp.id || busyId === 'all'}
                              onClick={() => handleRevokeFromAll(emp)}
                            >
                              Revoke
                            </button>
                          ) : isGranted ? (
                            <button
                              type="button"
                              className="btn-revoke"
                              disabled={busyId === existing.id}
                              onClick={() => handleRevoke(existing.id)}
                            >
                              Revoke
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-grant"
                              disabled={busyId === emp.id}
                              onClick={() => handleGrant(emp)}
                            >
                              Grant
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <div className="access-section-title">CURRENTLY GRANTED</div>
                <div className="granted-pills">
                  {visibleToAll && <span className="pill-blue">All Employees</span>}
                  {folderPerms.map((p) => (
                    <span key={p.id} className="pill-green">
                      {p.granted_to_name}
                    </span>
                  ))}
                  {!visibleToAll && folderPerms.length === 0 && (
                    <span style={{ fontSize: 12, color: '#64748b' }}>None</span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary" onClick={onClose}>
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </div>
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
        onClick={() => setShow((prev) => !prev)}
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function getFileTypeLabel(file) {
  const name = file?.name || '';
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < name.length - 1) {
    return name.slice(dotIdx + 1).toUpperCase();
  }
  if (file?.mime_type) {
    const parts = file.mime_type.split('/');
    return (parts[1] || parts[0]).toUpperCase();
  }
  return 'File';
}

function FileCardThumbnail({ file, isImage }) {
  const [imgFailed, setImgFailed] = useState(false);
  const isVideo =
    (file.mime_type || '').startsWith('video/') ||
    /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(file.name);
  const src =
    file.thumbnail_link ||
    (isImage ? api.getPreviewUrl(file.id, file.name, file.mime_type) : '');

  if (!src || imgFailed) {
    return getFileIcon(file.mime_type, file.name, 42);
  }

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <img
        src={src}
        alt={file.name}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
      />
      {isVideo && (
        <div
          style={{
            position: 'absolute',
            width: 34,
            height: 34,
            borderRadius: '50%',
            background: 'rgba(15, 23, 42, 0.65)',
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 13,
            pointerEvents: 'none',
          }}
        >
          ▶
        </div>
      )}
    </div>
  );
}

function MoveModal({ target, roots, initialFolderId, onClose, onMove }) {
  const [browseFolderId, setBrowseFolderId] = useState(initialFolderId || roots[0]?.id || null);
  const [subfolders, setSubfolders] = useState([]);
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    if (!browseFolderId) return;
    setLoading(true);
    api
      .listFolder(browseFolderId)
      .then((res) => {
        setSubfolders(res.folders || []);
        setBreadcrumbs(res.breadcrumbs || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [browseFolderId]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ fontWeight: 600, fontSize: 15 }}>Move &ldquo;{target.name}&rdquo;</span>
          <button className="toast-close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div style={{ padding: 18 }}>
          <div style={{ marginBottom: 12 }}>
            <select
              className="input"
              style={{ width: '100%', padding: '7px 10px', fontSize: 13 }}
              value={roots.find((r) => breadcrumbs.some((b) => b.id === r.id))?.id || ''}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                if (nextId) {
                  const picked = roots.find((r) => r.id === nextId);
                  if (picked) setBreadcrumbs([{ id: picked.id, name: picked.name }]);
                  setBrowseFolderId(nextId);
                }
              }}
            >
              <option value="" disabled>
                Select folder...
              </option>
              {roots.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="breadcrumbs" style={{ marginBottom: 10 }}>
            {breadcrumbs.map((b, i) => (
              <span key={b.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {i > 0 && <ChevronRight size={13} />}
                <button
                  type="button"
                  className="crumb-btn"
                  onClick={() => {
                    setBreadcrumbs((prev) => prev.slice(0, i + 1));
                    setBrowseFolderId(b.id);
                  }}
                >
                  {b.name}
                </button>
              </span>
            ))}
          </div>

          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 8,
              maxHeight: 200,
              overflowY: 'auto',
              marginBottom: 16,
            }}
          >
            {loading ? (
              <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: '#64748b' }}>
                Loading folders...
              </div>
            ) : subfolders.length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', fontSize: 13, color: '#64748b' }}>
                No subfolders here.
              </div>
            ) : (
              subfolders
                .filter((sf) => !(target.type === 'folder' && sf.id === target.id))
                .map((sf) => (
                  <button
                    key={sf.id}
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                    setBreadcrumbs((prev) => [...prev, { id: sf.id, name: sf.name }]);
                    setBrowseFolderId(sf.id);
                  }}
                  >
                    <YellowFolderIcon size={16} />
                    <span>{sf.name}</span>
                  </button>
                ))
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!browseFolderId || moving}
              onClick={async () => {
                setMoving(true);
                await onMove(browseFolderId);
                setMoving(false);
              }}
            >
              {moving ? 'Moving...' : 'Move Here'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LoginView({ onSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(username, password);
      onSuccess(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-split">
        <div className="login-hero">
          <div className="login-hero-badge">
            <DriveLogo size={20} />
            <span>FistoDrive Storage</span>
          </div>

          <div style={{ marginTop: 24 }}>
            <h1 className="login-hero-title">
              Centralized Team Drive &amp; Asset Workspace
            </h1>
            <p className="login-hero-sub">
              Access your team folders, preview 3D models and ZIP archives in-browser,
              and collaborate securely with Google Drive sync.
            </p>

            <div className="login-feature-list">
              <div className="login-feature-item">
                <span className="login-feature-icon">
                  <Box size={16} />
                </span>
                <span>Interactive 3D &amp; ZIP archive previews</span>
              </div>
              <div className="login-feature-item">
                <span className="login-feature-icon">
                  <Shield size={16} />
                </span>
                <span>Role-based folder &amp; download access control</span>
              </div>
              <div className="login-feature-item">
                <span className="login-feature-icon">
                  <Upload size={16} />
                </span>
                <span>Direct drag-and-drop uploads to Google Drive</span>
              </div>
            </div>
          </div>

          <div className="login-hero-footer" style={{ fontSize: 12, color: '#94a3b8' }}>
            FistoDrive Manager · Internal Workspace
          </div>
        </div>

        <form className="login-form-panel" onSubmit={handleSubmit}>
          <div className="login-form-header">
            <h2>Welcome back</h2>
            <p>Sign in with your employee credentials to continue</p>
          </div>

          <div className="form-group">
            <label>Username</label>
            <div className="input-with-icon">
              <Users size={16} className="input-leading-icon" />
              <input
                className="input"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. FST01223"
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label>Password</label>
            <div className="input-with-icon password-wrap">
              <Lock size={16} className="input-leading-icon" />
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                required
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {error && (
            <div className="login-error-box">
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          <button
            className="btn btn-primary"
            style={{ width: '100%', height: 42, fontSize: 14, marginTop: 4 }}
            disabled={loading}
          >
            {loading && <Loader2 size={16} className="spin" />}
            {loading ? 'Signing in...' : 'Sign in to Drive'}
          </button>
        </form>
      </div>
    </div>
  );
}
