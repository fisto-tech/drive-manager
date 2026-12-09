const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000/api';

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...options,
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Invalid server response (${res.status}). Check backend/database.`);
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  // Auth
  me: () => request('/auth.php?action=me'),
  login: (username, password) =>
    request('/auth.php?action=login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request('/auth.php?action=logout', { method: 'POST' }),

  // Employees (Superadmin)
  getEmployees: () => request('/employees.php'),
  createEmployee: (payload) =>
    request('/employees.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateEmployee: (id, payload) =>
    request(`/employees.php?id=${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteEmployee: (id) =>
    request(`/employees.php?id=${id}`, { method: 'DELETE' }),

  // Permissions (Superadmin)
  getPermissions: () => request('/permissions.php'),
  getFolderAccess: (folderId) =>
    request(`/permissions.php?folder_access_id=${folderId}`),
  toggleFolderVisibility: (folderId, visibleToAll) =>
    request('/permissions.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'toggle_visible',
        folder_id: folderId,
        visible_to_all: visibleToAll,
      }),
    }),
  getFileAccess: (gdriveFileId) =>
    request(`/permissions.php?file_access_id=${encodeURIComponent(gdriveFileId)}`),
  toggleFileVisibility: (gdriveFileId, visibleToAll) =>
    request('/permissions.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'toggle_file_visible',
        gdrive_file_id: gdriveFileId,
        visible_to_all: visibleToAll,
      }),
    }),
  grantFilePermission: (payload) =>
    request('/permissions.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'grant_file', ...payload }),
    }),
  revokeFilePermission: (id) =>
    request(`/permissions.php?file_perm_id=${id}`, { method: 'DELETE' }),
  togglePublicLink: (payload) =>
    request('/permissions.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_public_link', ...payload }),
    }),
  grantEmailAccess: (gdriveId, email) =>
    request('/permissions.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'grant_email', gdrive_id: gdriveId, email }),
    }),
  revokeEmailAccess: (id) =>
    request(`/permissions.php?email_share_id=${id}`, { method: 'DELETE' }),
  getOwnerFolders: (ownerId) =>
    request(`/permissions.php?owner_id=${ownerId}`),
  grantPermission: (payload) =>
    request('/permissions.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  revokePermission: (id) =>
    request(`/permissions.php?id=${id}`, { method: 'DELETE' }),

  // Files & Folders
  getRoots: () => request('/files.php?action=roots'),
  listFolder: (folderId) =>
    request(`/files.php?action=list&folder_id=${folderId}`),
  createFolder: (parentId, name) =>
    request('/files.php?action=create_folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: parentId, name }),
    }),
  uploadFiles: async (folderId, fileList, onProgress, onInit) => {
    const file = Array.from(fileList)[0];
    const { uploadUrl } = await request('/files.php?action=init_upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folder_id: folderId,
        name: file.name,
        mime_type: file.type || 'application/octet-stream',
        relative_path: file._relativePath || file.webkitRelativePath || '',
      }),
    });

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (typeof onInit === 'function') {
        onInit(xhr);
      }
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && typeof onProgress === 'function') {
          onProgress(Math.round((e.loaded / e.total) * 100));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ count: 1 });
        } else {
          reject(new Error(`Google Drive upload failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during upload.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(file);
    });
  },
  getDownloadUrl: (fileId, name = '', mime = '') => {
    const finalName =
      mime === 'application/pdf' && name && !name.toLowerCase().endsWith('.pdf')
        ? `${name}.pdf`
        : name;
    return `${API_BASE}/files.php?action=download&file_id=${encodeURIComponent(fileId)}&name=${encodeURIComponent(finalName)}&mime=${encodeURIComponent(mime)}`;
  },
  getPreviewUrl: (fileId, name = '', mime = '') =>
    `${API_BASE}/files.php?action=download&file_id=${encodeURIComponent(fileId)}&name=${encodeURIComponent(name)}&mime=${encodeURIComponent(mime)}&inline=1`,
  deleteFile: (fileId) =>
    request(`/files.php?action=delete_file&file_id=${fileId}`, {
      method: 'DELETE',
    }),
  deleteFolder: (folderId) =>
    request(`/files.php?action=delete_folder&folder_id=${folderId}`, {
      method: 'DELETE',
    }),
  renameItem: (type, id, name) =>
    request('/files.php?action=rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, id, name }),
    }),
  createFile: (folderId, name, content = '') =>
    request('/files.php?action=create_file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder_id: folderId, name, content }),
    }),
  updateFileContent: (fileId, content) =>
    request('/files.php?action=update_content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_id: fileId, content }),
    }),
  moveItem: (type, id, targetFolderId, oldParentGdriveId = null) =>
    request('/files.php?action=move', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type,
        id,
        target_folder_id: targetFolderId,
        old_parent_gdrive_id: oldParentGdriveId,
      }),
    }),
  copyItem: (id, targetFolderId) =>
    request('/files.php?action=copy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, target_folder_id: targetFolderId }),
    }),

  // Google Drive OAuth (Superadmin)
  getGoogleStatus: () => request('/google_auth.php?action=status'),
  getGoogleConnectUrl: () => request('/google_auth.php?action=connect'),
  migrateGoogleDrive: () =>
    request('/google_auth.php?action=migrate', { method: 'POST' }),
  disconnectGoogle: () =>
    request('/google_auth.php?action=disconnect', { method: 'POST' }),
  requestDelete: (itemType, itemId, reason = '', itemName = '') =>
    request('/files.php?action=request_delete', {
      method: 'POST',
      body: JSON.stringify({ item_type: itemType, item_id: itemId, reason, item_name: itemName }),
    }),
  getDeleteRequests: () => request('/files.php?action=delete_requests'),
  reviewDeleteRequest: (requestId, decision) =>
    request('/files.php?action=review_delete_request', {
      method: 'POST',
      body: JSON.stringify({ request_id: requestId, decision }),
    }),
  cancelDeleteRequest: (requestId) =>
    request('/files.php?action=cancel_delete_request', {
      method: 'POST',
      body: JSON.stringify({ request_id: requestId }),
    }),
  deleteDeleteRequests: (ids) =>
    request('/files.php?action=delete_delete_requests', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  getUploadEndpoints: () => request('/upload_endpoint.php'),
  createUploadEndpoint: (payload) =>
    request('/upload_endpoint.php?action=create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  toggleUploadEndpoint: (id) =>
    request('/upload_endpoint.php?action=toggle', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  deleteUploadEndpoint: (id) =>
    request(`/upload_endpoint.php?id=${id}`, {
      method: 'DELETE',
    }),
  getPublicUploadUrl: (token) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const base = API_BASE.startsWith('http') ? API_BASE : `${origin}${API_BASE}`;
    return `${base}/upload_endpoint.php?token=${encodeURIComponent(token)}`;
  },
};

