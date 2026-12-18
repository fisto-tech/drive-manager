<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';
require_once dirname(__DIR__) . '/config/google_drive.php';

sendCorsHeaders();
$user = requireAuth();
$pdo = getDb();
$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';

if ($method === 'GET' && $action === 'roots') {
    $token = getValidGoogleAccessToken($pdo);
    $quota = $token ? gdriveGetStorageQuota($token) : null;

    if ($user['role'] === 'superadmin') {
        $projStmt = $pdo->prepare("SELECT id, name, owner_id, disk_path, gdrive_id, created_at FROM folders WHERE owner_id = ? AND parent_id IS NULL AND name = 'projects' LIMIT 1");
        $projStmt->execute([$user['id']]);
        $projectsFolder = $projStmt->fetch();
        if (!$projectsFolder) {
            $projGdriveId = $token ? gdriveGetOrCreateProjectsFolder($token) : null;
            $insProj = $pdo->prepare("INSERT INTO folders (name, parent_id, owner_id, disk_path, gdrive_id, visible_to_all) VALUES ('projects', NULL, ?, 'projects', ?, 0)");
            $insProj->execute([$user['id'], $projGdriveId]);
            $projectsFolder = [
                'id' => (int)$pdo->lastInsertId(),
                'name' => 'projects',
                'owner_id' => (int)$user['id'],
                'disk_path' => 'projects',
                'gdrive_id' => $projGdriveId,
            ];
        }

        $stmt = $pdo->query(
            "SELECT f.id, f.name, f.owner_id, f.disk_path, f.gdrive_id, f.created_at, u.name AS owner_name, u.username AS owner_username
             FROM folders f
             JOIN users u ON u.id = f.owner_id
             WHERE f.parent_id IS NULL AND u.role = 'employee'
             ORDER BY u.name ASC"
        );
        jsonResponse([
            'my_drive' => null,
            'projects_folder' => $projectsFolder,
            'shared_folders' => $stmt->fetchAll(),
            'storage_quota' => $quota,
        ]);
    }

    // Employee's own root folder
    $ownStmt = $pdo->prepare(
        'SELECT id, name, owner_id, disk_path, gdrive_id, created_at FROM folders WHERE owner_id = ? AND parent_id IS NULL LIMIT 1'
    );
    $ownStmt->execute([$user['id']]);
    $myDrive = $ownStmt->fetch() ?: null;

    // Folders shared with this employee
    $shared = [];
    $seenIds = [];

    // 1. 'all' access grants -> show target owner's root folder
    $allStmt = $pdo->prepare(
        "SELECT f.id, f.name, f.owner_id, f.disk_path, f.gdrive_id, f.created_at, u.name AS owner_name, u.username AS owner_username
         FROM folder_permissions fp
         JOIN folders f ON f.owner_id = fp.target_owner_id AND f.parent_id IS NULL
         JOIN users u ON u.id = f.owner_id
         WHERE fp.granted_to_user_id = ? AND fp.access_type = 'all'"
    );
    $allStmt->execute([$user['id']]);
    foreach ($allStmt->fetchAll() as $row) {
        $seenIds[(int)$row['id']] = true;
        $shared[] = $row;
    }

    // 2. 'specific' access grants -> show the specific folder
    $specStmt = $pdo->prepare(
        "SELECT COALESCE(CASE WHEN pf.parent_id IS NOT NULL THEN pf.id END, f.id) AS id,
                COALESCE(CASE WHEN pf.parent_id IS NOT NULL THEN pf.name END, f.name) AS name,
                COALESCE(CASE WHEN pf.parent_id IS NOT NULL THEN pf.owner_id END, f.owner_id) AS owner_id,
                COALESCE(CASE WHEN pf.parent_id IS NOT NULL THEN pf.disk_path END, f.disk_path) AS disk_path,
                COALESCE(CASE WHEN pf.parent_id IS NOT NULL THEN pf.gdrive_id END, f.gdrive_id) AS gdrive_id,
                COALESCE(CASE WHEN pf.parent_id IS NOT NULL THEN pf.created_at END, f.created_at) AS created_at,
                u.name AS owner_name, u.username AS owner_username
         FROM folder_permissions fp
         JOIN folders f ON f.id = fp.folder_id
         JOIN users u ON u.id = f.owner_id
         LEFT JOIN folders pf ON pf.id = f.parent_id
         WHERE fp.granted_to_user_id = ? AND fp.access_type = 'specific'"
    );
    $specStmt->execute([$user['id']]);
    foreach ($specStmt->fetchAll() as $row) {
        if (!isset($seenIds[(int)$row['id']])) {
            $seenIds[(int)$row['id']] = true;
            $shared[] = $row;
        }
    }

    // 3. 'visible_to_all = 1' folders (including nested ones) -> expose their top-level project/root folder
    $visStmt = $pdo->query(
        "SELECT f.id, f.name, f.parent_id, f.owner_id, f.disk_path, f.gdrive_id, f.created_at,
                u.name AS owner_name, u.username AS owner_username
         FROM folders f
         JOIN users u ON u.id = f.owner_id
         WHERE f.visible_to_all = 1"
    );
    $parentLookup = $pdo->prepare(
        "SELECT f.id, f.name, f.parent_id, f.owner_id, f.disk_path, f.gdrive_id, f.created_at,
                u.name AS owner_name, u.username AS owner_username
         FROM folders f
         JOIN users u ON u.id = f.owner_id
         WHERE f.id = ? LIMIT 1"
    );
    foreach ($visStmt->fetchAll() as $vRow) {
        if ((int)$vRow['owner_id'] === (int)$user['id']) {
            continue;
        }
        $top = $vRow;
        while ($top['parent_id'] !== null) {
            $parentLookup->execute([(int)$top['parent_id']]);
            $p = $parentLookup->fetch();
            if (!$p) {
                break;
            }
            if ($p['parent_id'] === null && strtolower($p['name']) === 'projects') {
                break;
            }
            $top = $p;
        }
        if (!isset($seenIds[(int)$top['id']])) {
            $seenIds[(int)$top['id']] = true;
            $shared[] = $top;
        }
    }

    jsonResponse([
        'my_drive' => $myDrive,
        'shared_folders' => $shared,
        'storage_quota' => $quota,
    ]);
}

if ($method === 'GET' && $action === 'list') {
    $folderId = (int)($_GET['folder_id'] ?? 0);
    if ($folderId <= 0) {
        jsonResponse(['error' => 'folder_id is required.'], 400);
    }

    $folder = userCanAccessFolder($pdo, $user, $folderId);
    if (!$folder) {
        jsonResponse(['error' => 'Access denied or folder not found.'], 403);
    }

    if (!empty($folder['_partial_parent'])) {
        $subStmt = $pdo->prepare('SELECT * FROM folders WHERE parent_id = ? ORDER BY name ASC');
        $subStmt->execute([$folderId]);
        $visibleChildren = [];
        foreach ($subStmt->fetchAll() as $child) {
            if (userCanAccessFolder($pdo, $user, (int)$child['id']) !== null) {
                $visibleChildren[] = $child;
            }
        }
        jsonResponse([
            'folder' => $folder,
            'folders' => $visibleChildren,
            'files' => [],
            'breadcrumbs' => [['id' => (int)$folder['id'], 'name' => $folder['name']]],
        ]);
    }

    $token = getValidGoogleAccessToken($pdo);
    $subfolders = [];
    $filesList = [];

    if ($token && !empty($folder['gdrive_id'])) {
        $driveItems = gdriveListChildren($token, $folder['gdrive_id']);

        $folderGdriveIds = [];
        foreach ($driveItems as $item) {
            if (($item['mimeType'] ?? '') === 'application/vnd.google-apps.folder') {
                $folderGdriveIds[] = $item['id'];
            }
        }

        $existingByGdriveId = [];
        if (!empty($folderGdriveIds)) {
            $placeholders = implode(',', array_fill(0, count($folderGdriveIds), '?'));
            $find = $pdo->prepare("SELECT id, name, parent_id, owner_id, disk_path, gdrive_id, created_at FROM folders WHERE gdrive_id IN ($placeholders)");
            $find->execute($folderGdriveIds);
            foreach ($find->fetchAll() as $existingRow) {
                $existingByGdriveId[$existingRow['gdrive_id']] = $existingRow;
            }
        }

        $insStmt = null;
        foreach ($driveItems as $item) {
            if (($item['mimeType'] ?? '') === 'application/vnd.google-apps.folder') {
                $row = $existingByGdriveId[$item['id']] ?? null;
                if (!$row) {
                    $safeSub = sanitizeSegment($item['name']);
                    $subPath = $folder['disk_path'] . '/' . $safeSub;
                    if (!$insStmt) {
                        $insStmt = $pdo->prepare('INSERT INTO folders (name, parent_id, owner_id, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?)');
                    }
                    $insStmt->execute([$item['name'], $folderId, $folder['owner_id'], $subPath, $item['id']]);
                    $row = [
                        'id' => (int)$pdo->lastInsertId(),
                        'name' => $item['name'],
                        'parent_id' => $folderId,
                        'owner_id' => (int)$folder['owner_id'],
                        'disk_path' => $subPath,
                        'gdrive_id' => $item['id'],
                        'created_at' => $item['createdTime'] ?? null,
                    ];
                }
                $row['modified_at'] = $item['modifiedTime'] ?? ($row['created_at'] ?? null);
                $row['created_at'] = $item['createdTime'] ?? ($row['created_at'] ?? null);
                $row['web_view_link'] = $item['webViewLink'] ?? ("https://drive.google.com/drive/folders/" . $item['id']);
                $subfolders[] = $row;
            } else {
                $filesList[] = [
                    'id' => $item['id'],
                    'gdrive_id' => $item['id'],
                    'name' => $item['name'],
                    'folder_id' => $folderId,
                    'owner_id' => (int)$folder['owner_id'],
                    'size' => (int)($item['size'] ?? 0),
                    'mime_type' => $item['mimeType'] ?? 'application/octet-stream',
                    'created_at' => $item['createdTime'] ?? null,
                    'modified_at' => $item['modifiedTime'] ?? ($item['createdTime'] ?? null),
                    'web_view_link' => $item['webViewLink'] ?? ("https://drive.google.com/file/d/" . $item['id'] . "/view"),
                    'thumbnail_link' => $item['thumbnailLink'] ?? null,
                ];
            }
        }
    } else {
        $subStmt = $pdo->prepare(
            'SELECT id, name, parent_id, owner_id, disk_path, gdrive_id, created_at FROM folders WHERE parent_id = ? ORDER BY name ASC'
        );
        $subStmt->execute([$folderId]);
        $subfolders = $subStmt->fetchAll();

        $fileStmt = $pdo->prepare(
            'SELECT id, name, folder_id, owner_id, size, mime_type, gdrive_id, created_at FROM files WHERE folder_id = ? ORDER BY name ASC'
        );
        $fileStmt->execute([$folderId]);
        $filesList = $fileStmt->fetchAll();
    }

    // Build breadcrumbs up to the accessible root
    $breadcrumbs = [];
    $curr = $folder;
    while ($curr) {
        array_unshift($breadcrumbs, ['id' => (int)$curr['id'], 'name' => $curr['name']]);
        if ($curr['parent_id'] === null) {
            break;
        }
        $parent = userCanAccessFolder($pdo, $user, (int)$curr['parent_id']);
        $curr = $parent ?: null;
    }

    jsonResponse([
        'folder' => $folder,
        'breadcrumbs' => $breadcrumbs,
        'folders' => $subfolders,
        'files' => $filesList,
    ]);
}

if ($method === 'POST' && $action === 'create_folder') {
    $input = getJsonInput();
    $parentId = (int)($input['parent_id'] ?? 0);
    $name = trim((string)($input['name'] ?? ''));

    if ($parentId <= 0 || $name === '') {
        jsonResponse(['error' => 'parent_id and folder name are required.'], 400);
    }

    $parent = userCanAccessFolder($pdo, $user, $parentId);
    if (!$parent) {
        jsonResponse(['error' => 'Access denied.'], 403);
    }

    $safeName = sanitizeSegment($name);
    $diskPath = $parent['disk_path'] . '/' . $safeName;

    $gdriveId = null;
    $token = getValidGoogleAccessToken($pdo);
    if ($token) {
        $parentGdriveId = $parent['gdrive_id'] ?? null;
        if (empty($parentGdriveId) && $parent['parent_id'] === null && $parent['name'] === 'projects') {
            $parentGdriveId = gdriveGetOrCreateProjectsFolder($token);
            if ($parentGdriveId) {
                $pdo->prepare('UPDATE folders SET gdrive_id = ? WHERE id = ?')
                    ->execute([$parentGdriveId, (int)$parent['id']]);
            }
        }
        $gdriveId = gdriveCreateFolder($token, $name, $parentGdriveId);
    }

    $stmt = $pdo->prepare(
        'INSERT INTO folders (name, parent_id, owner_id, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?)'
    );
    $stmt->execute([$name, $parentId, (int)$user['id'], $diskPath, $gdriveId]);

    jsonResponse([
        'folder' => [
            'id' => (int)$pdo->lastInsertId(),
            'name' => $name,
            'parent_id' => $parentId,
            'owner_id' => (int)$user['id'],
            'disk_path' => $diskPath,
        ],
    ], 201);
}

if ($method === 'POST' && $action === 'init_upload') {
    $input = getJsonInput();
    $folderId = (int)($input['folder_id'] ?? 0);
    $name = trim((string)($input['name'] ?? ''));
    $mimeType = trim((string)($input['mime_type'] ?? 'application/octet-stream'));
    $relPath = (string)($input['relative_path'] ?? '');

    if ($folderId <= 0 || $name === '') {
        jsonResponse(['error' => 'folder_id and file name are required.'], 400);
    }

    $baseFolder = userCanAccessFolder($pdo, $user, $folderId);
    if (!$baseFolder) {
        jsonResponse(['error' => 'Access denied.'], 403);
    }

    $token = getValidGoogleAccessToken($pdo);
    if (!$token) {
        jsonResponse(['error' => 'Google Drive is not linked.'], 400);
    }

    $targetFolder = $baseFolder;
    if ($relPath !== '' && strpos($relPath, '/') !== false) {
        $parts = explode('/', $relPath);
        array_pop($parts);
        foreach ($parts as $dirName) {
            $dirName = trim($dirName);
            if ($dirName === '' || $dirName === '.' || $dirName === '..') {
                continue;
            }
            $findStmt = $pdo->prepare('SELECT * FROM folders WHERE parent_id = ? AND name = ? LIMIT 1');
            $findStmt->execute([$targetFolder['id'], $dirName]);
            $existing = $findStmt->fetch();
            if ($existing) {
                $targetFolder = $existing;
            } else {
                $safeDir = sanitizeSegment($dirName);
                $newDiskPath = $targetFolder['disk_path'] . '/' . $safeDir;
                $subGdriveId = gdriveCreateFolder($token, $dirName, $targetFolder['gdrive_id'] ?? null);
                $ins = $pdo->prepare('INSERT INTO folders (name, parent_id, owner_id, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?)');
                $ins->execute([$dirName, $targetFolder['id'], $baseFolder['owner_id'], $newDiskPath, $subGdriveId]);
                $targetFolder = [
                    'id' => (int)$pdo->lastInsertId(),
                    'name' => $dirName,
                    'parent_id' => $targetFolder['id'],
                    'owner_id' => $baseFolder['owner_id'],
                    'disk_path' => $newDiskPath,
                    'gdrive_id' => $subGdriveId,
                ];
            }
        }
    }

    $origin = $_SERVER['HTTP_ORIGIN'] ?? 'http://localhost:5005';
    $uploadUrl = gdriveInitResumableUpload($token, $name, $mimeType, $targetFolder['gdrive_id'] ?? null, $origin);
    if (!$uploadUrl) {
        jsonResponse(['error' => 'Failed to initialize Google Drive resumable upload.'], 500);
    }

    jsonResponse(['uploadUrl' => $uploadUrl]);
}

if ($method === 'POST' && $action === 'upload') {
    $folderId = (int)($_POST['folder_id'] ?? 0);
    if ($folderId <= 0) {
        jsonResponse(['error' => 'folder_id is required.'], 400);
    }

    $baseFolder = userCanAccessFolder($pdo, $user, $folderId);
    if (!$baseFolder) {
        jsonResponse(['error' => 'Access denied.'], 403);
    }

    if (empty($_FILES['files'])) {
        jsonResponse(['error' => 'No files received. Check file size limits (post_max_size / upload_max_filesize).'], 400);
    }

    $token = getValidGoogleAccessToken($pdo);
    $relativePaths = $_POST['relative_paths'] ?? [];
    $uploaded = [];
    $errors = [];
    $files = $_FILES['files'];
    $count = is_array($files['name']) ? count($files['name']) : 1;

    for ($i = 0; $i < $count; $i++) {
        $err = is_array($files['error']) ? $files['error'][$i] : $files['error'];
        if ($err !== UPLOAD_ERR_OK) {
            $errors[] = "Upload error code {$err} for " . (is_array($files['name']) ? $files['name'][$i] : $files['name']);
            continue;
        }

        $origName = is_array($files['name']) ? $files['name'][$i] : $files['name'];
        $tmpName = is_array($files['tmp_name']) ? $files['tmp_name'][$i] : $files['tmp_name'];
        $size = (int)(is_array($files['size']) ? $files['size'][$i] : $files['size']);
        $mime = is_array($files['type']) ? $files['type'][$i] : $files['type'];
        $relPath = is_array($relativePaths) && isset($relativePaths[$i]) ? (string)$relativePaths[$i] : '';

        // If a folder was uploaded, create intermediate subfolders from relativePath
        $targetFolder = $baseFolder;
        if ($relPath !== '' && strpos($relPath, '/') !== false) {
            $parts = explode('/', $relPath);
            array_pop($parts); // remove filename
            foreach ($parts as $dirName) {
                $dirName = trim($dirName);
                if ($dirName === '' || $dirName === '.' || $dirName === '..') {
                    continue;
                }
                $findStmt = $pdo->prepare('SELECT * FROM folders WHERE parent_id = ? AND name = ? LIMIT 1');
                $findStmt->execute([$targetFolder['id'], $dirName]);
                $existing = $findStmt->fetch();
                if ($existing) {
                    $targetFolder = $existing;
                } else {
                    $safeDir = sanitizeSegment($dirName);
                    $newDiskPath = $targetFolder['disk_path'] . '/' . $safeDir;
                    $subGdriveId = $token ? gdriveCreateFolder($token, $dirName, $targetFolder['gdrive_id'] ?? null) : null;
                    $ins = $pdo->prepare('INSERT INTO folders (name, parent_id, owner_id, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?)');
                    $ins->execute([$dirName, $targetFolder['id'], $baseFolder['owner_id'], $newDiskPath, $subGdriveId]);
                    $targetFolder = [
                        'id' => (int)$pdo->lastInsertId(),
                        'name' => $dirName,
                        'parent_id' => $targetFolder['id'],
                        'owner_id' => $baseFolder['owner_id'],
                        'disk_path' => $newDiskPath,
                        'gdrive_id' => $subGdriveId,
                    ];
                }
            }
        }

        $safeFileName = uniqid('', true) . '_' . sanitizeSegment($origName);
        $diskPath = $targetFolder['disk_path'] . '/' . $safeFileName;

        if (!$token) {
            $errors[] = 'Google Drive is not linked.';
            continue;
        }

        $fileGdriveId = gdriveUploadFile($token, $tmpName, $origName, $mime ?: 'application/octet-stream', $targetFolder['gdrive_id'] ?? null);
        if ($fileGdriveId) {
            $stmt = $pdo->prepare(
                'INSERT INTO files (name, folder_id, owner_id, size, mime_type, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([$origName, $targetFolder['id'], $baseFolder['owner_id'], $size, $mime ?: 'application/octet-stream', $diskPath, $fileGdriveId]);
            $uploaded[] = [
                'id' => (int)$pdo->lastInsertId(),
                'name' => $origName,
                'size' => $size,
            ];
        } else {
            $errors[] = "Failed to upload {$origName} to Google Drive.";
        }
    }

    if (count($uploaded) === 0 && !empty($errors)) {
        jsonResponse(['error' => implode('; ', $errors)], 400);
    }

    jsonResponse(['uploaded' => $uploaded, 'count' => count($uploaded)], 201);
}

if ($method === 'POST' && $action === 'create_file') {
    $input = getJsonInput();
    $folderId = trim((string)($input['folder_id'] ?? ''));
    $name = trim((string)($input['name'] ?? ''));
    $content = (string)($input['content'] ?? '');

    if ($folderId === '' || $name === '') {
        jsonResponse(['error' => 'folder_id and name are required.'], 400);
    }

    if (!preg_match('/\.[a-zA-Z0-9]+$/', $name)) {
        $name .= '.txt';
    }

    $targetFolder = userCanAccessFolder($pdo, $user, (int)$folderId);
    if (!$targetFolder) {
        jsonResponse(['error' => 'You do not have write permission for this folder.'], 403);
    }

    $token = getValidGoogleAccessToken($pdo);
    if (!$token) {
        jsonResponse(['error' => 'Google Drive is not linked.'], 400);
    }

    $tmpPath = tempnam(sys_get_temp_dir(), 'fisto_txt_');
    file_put_contents($tmpPath, $content);
    $mime = 'text/plain';
    $fileGdriveId = gdriveUploadFile($token, $tmpPath, $name, $mime, $targetFolder['gdrive_id'] ?? null);
    @unlink($tmpPath);

    if (!$fileGdriveId) {
        jsonResponse(['error' => 'Failed to create file in Google Drive.'], 500);
    }

    $size = strlen($content);
    $safeFileName = uniqid('', true) . '_' . sanitizeSegment($name);
    $diskPath = $targetFolder['disk_path'] . '/' . $safeFileName;

    $stmt = $pdo->prepare(
        'INSERT INTO files (name, folder_id, owner_id, size, mime_type, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    $stmt->execute([$name, $targetFolder['id'], $targetFolder['owner_id'], $size, $mime, $diskPath, $fileGdriveId]);

    jsonResponse([
        'file' => [
            'id' => (int)$pdo->lastInsertId(),
            'name' => $name,
            'size' => $size,
            'mime_type' => $mime,
            'gdrive_id' => $fileGdriveId,
        ],
    ], 201);
}

if ($method === 'POST' && $action === 'update_content') {
    $input = getJsonInput();
    $fileId = trim((string)($input['file_id'] ?? ''));
    $content = (string)($input['content'] ?? '');

    if ($fileId === '') {
        jsonResponse(['error' => 'file_id is required.'], 400);
    }

    $stmt = $pdo->prepare('SELECT * FROM files WHERE id = ? OR gdrive_id = ? LIMIT 1');
    $stmt->execute([$fileId, $fileId]);
    $file = $stmt->fetch();
    if (!$file) {
        jsonResponse(['error' => 'File not found.'], 404);
    }

    $parentFolder = userCanAccessFolder($pdo, $user, (int)$file['folder_id']);
    if (!$parentFolder) {
        jsonResponse(['error' => 'You do not have write permission for this file.'], 403);
    }

    if (empty($file['gdrive_id'])) {
        jsonResponse(['error' => 'File is not linked to Google Drive.'], 400);
    }

    $token = getValidGoogleAccessToken($pdo);
    if (!$token) {
        jsonResponse(['error' => 'Google Drive is not linked.'], 400);
    }

    $mime = $file['mime_type'] ?: 'text/plain';
    $updated = gdriveUpdateFileContent($token, $file['gdrive_id'], $content, $mime);
    if (!$updated) {
        $freshToken = getValidGoogleAccessToken($pdo, true);
        if ($freshToken) {
            $updated = gdriveUpdateFileContent($freshToken, $file['gdrive_id'], $content, $mime);
        }
    }
    if (!$updated) {
        jsonResponse(['error' => 'Failed to update file in Google Drive.'], 500);
    }

    $newSize = strlen($content);
    $upd = $pdo->prepare('UPDATE files SET size = ? WHERE id = ?');
    $upd->execute([$newSize, $file['id']]);

    jsonResponse(['message' => 'File updated.', 'size' => $newSize]);
}

if ($method === 'GET' && $action === 'download') {
    $fileId = trim((string)($_GET['file_id'] ?? ''));
    if ($fileId === '') {
        jsonResponse(['error' => 'file_id is required.'], 400);
    }

    $disposition = !empty($_GET['inline']) ? 'inline' : 'attachment';
    $token = getValidGoogleAccessToken($pdo);
    if (!ctype_digit($fileId) && $token) {
        if ($disposition === 'attachment') {
            gdriveSetPublicAccess($token, $fileId, true);
            header('Location: https://drive.google.com/uc?export=download&id=' . urlencode($fileId));
            exit;
        }
        $name = basename((string)($_GET['name'] ?? 'download'));
        $mime = !empty($_GET['mime']) ? $_GET['mime'] : 'application/octet-stream';
        if ($mime === 'application/pdf' && !preg_match('/\.pdf$/i', $name)) {
            $name .= '.pdf';
        }
        header('Content-Description: File Transfer');
        header('Accept-Ranges: bytes');
        header('Content-Type: ' . $mime);
        header("Content-Disposition: {$disposition}; filename=\"{$name}\"");
        gdriveDownloadStream($token, $fileId);
        exit;
    }

    $stmt = $pdo->prepare('SELECT * FROM files WHERE id = ? LIMIT 1');
    $stmt->execute([(int)$fileId]);
    $file = $stmt->fetch();
    if (!$file) {
        jsonResponse(['error' => 'File not found.'], 404);
    }

    if (!userCanAccessFolder($pdo, $user, (int)$file['folder_id'])) {
        jsonResponse(['error' => 'Access denied.'], 403);
    }

    if (!empty($file['gdrive_id'])) {
        $token = getValidGoogleAccessToken($pdo);
        if ($token) {
            gdriveDeleteItem($token, $file['gdrive_id']);
        }
    }
    $fullPath = STORAGE_ROOT . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $file['disk_path']);
    if (!empty($file['gdrive_id'])) {
        $token = getValidGoogleAccessToken($pdo);
        if ($token) {
            if ($disposition === 'attachment') {
                gdriveSetPublicAccess($token, $file['gdrive_id'], true);
                header('Location: https://drive.google.com/uc?export=download&id=' . urlencode($file['gdrive_id']));
                exit;
            }
            header('Content-Description: File Transfer');
            header('Content-Type: ' . ($file['mime_type'] ?: 'application/octet-stream'));
            header('Content-Disposition: attachment; filename="' . basename($file['name']) . '"');
            gdriveDownloadStream($token, $file['gdrive_id']);
            exit;
        }
    }
    if (!is_file($fullPath)) {
        jsonResponse(['error' => 'File missing on disk.'], 404);
    }

    header('Content-Description: File Transfer');
    header('Content-Type: ' . ($file['mime_type'] ?: 'application/octet-stream'));
    header('Content-Disposition: attachment; filename="' . basename($file['name']) . '"');
    header('Content-Length: ' . filesize($fullPath));
    readfile($fullPath);
    exit;
}

if ($method === 'POST' && $action === 'rename') {
    $input = getJsonInput();
    $itemType = ($input['type'] ?? '') === 'folder' ? 'folder' : 'file';
    $itemId = trim((string)($input['id'] ?? ''));
    $newName = trim((string)($input['name'] ?? ''));

    if ($itemId === '' || $newName === '') {
        jsonResponse(['error' => 'Item id and new name are required.'], 400);
    }

    $token = getValidGoogleAccessToken($pdo);

    if ($itemType === 'folder') {
        $folder = userCanAccessFolder($pdo, $user, (int)$itemId);
        if (!$folder) {
            jsonResponse(['error' => 'Access denied or folder not found.'], 403);
        }
        if ($token && !empty($folder['gdrive_id'])) {
            gdriveRenameItem($token, $folder['gdrive_id'], $newName);
        }
        $pdo->prepare('UPDATE folders SET name = ? WHERE id = ?')->execute([$newName, (int)$itemId]);
        jsonResponse(['message' => 'Folder renamed.']);
    } else {
        if (!ctype_digit($itemId)) {
            if ($token) {
                gdriveRenameItem($token, $itemId, $newName);
            }
            $pdo->prepare('UPDATE files SET name = ? WHERE gdrive_id = ?')->execute([$newName, $itemId]);
            jsonResponse(['message' => 'File renamed.']);
        }
        $stmt = $pdo->prepare('SELECT * FROM files WHERE id = ? LIMIT 1');
        $stmt->execute([(int)$itemId]);
        $file = $stmt->fetch();
        if (!$file) {
            jsonResponse(['error' => 'File not found.'], 404);
        }
        if ($token && !empty($file['gdrive_id'])) {
            gdriveRenameItem($token, $file['gdrive_id'], $newName);
        }
        $pdo->prepare('UPDATE files SET name = ? WHERE id = ?')->execute([$newName, (int)$itemId]);
        jsonResponse(['message' => 'File renamed.']);
    }
}

if ($method === 'POST' && $action === 'move') {
    $input = getJsonInput();
    $itemType = ($input['type'] ?? '') === 'folder' ? 'folder' : 'file';
    $itemId = trim((string)($input['id'] ?? ''));
    $targetFolderId = (int)($input['target_folder_id'] ?? 0);

    if ($itemId === '' || $targetFolderId <= 0) {
        jsonResponse(['error' => 'Item id and target_folder_id are required.'], 400);
    }

    $targetFolder = userCanAccessFolder($pdo, $user, $targetFolderId);
    if (!$targetFolder) {
        jsonResponse(['error' => 'Target folder access denied.'], 403);
    }

    $token = getValidGoogleAccessToken($pdo);
    if ($itemType === 'folder') {
        $folder = userCanAccessFolder($pdo, $user, (int)$itemId);
        if (!$folder || $folder['parent_id'] === null) {
            jsonResponse(['error' => 'Cannot move root folder or folder not found.'], 400);
        }
        $oldParent = $folder['parent_id'] ? userCanAccessFolder($pdo, $user, (int)$folder['parent_id']) : null;
        if ($token && !empty($folder['gdrive_id']) && !empty($targetFolder['gdrive_id'])) {
            gdriveMoveItem($token, $folder['gdrive_id'], $targetFolder['gdrive_id'], $oldParent['gdrive_id'] ?? null);
        }
        $pdo->prepare('UPDATE folders SET parent_id = ? WHERE id = ?')->execute([$targetFolderId, (int)$itemId]);
        jsonResponse(['message' => 'Folder moved.']);
    } else {
        if ($token && !ctype_digit($itemId) && !empty($targetFolder['gdrive_id'])) {
            $oldParentId = $input['old_parent_gdrive_id'] ?? null;
            gdriveMoveItem($token, $itemId, $targetFolder['gdrive_id'], $oldParentId);
            jsonResponse(['message' => 'File moved.']);
        }
        $stmt = $pdo->prepare('SELECT * FROM files WHERE id = ? LIMIT 1');
        $stmt->execute([(int)$itemId]);
        $file = $stmt->fetch();
        if (!$file) {
            jsonResponse(['error' => 'File not found.'], 404);
        }
        $oldParent = userCanAccessFolder($pdo, $user, (int)$file['folder_id']);
        if ($token && !empty($file['gdrive_id']) && !empty($targetFolder['gdrive_id'])) {
            gdriveMoveItem($token, $file['gdrive_id'], $targetFolder['gdrive_id'], $oldParent['gdrive_id'] ?? null);
        }
        $pdo->prepare('UPDATE files SET folder_id = ? WHERE id = ?')->execute([$targetFolderId, (int)$itemId]);
        jsonResponse(['message' => 'File moved.']);
    }
}

if ($method === 'POST' && $action === 'copy') {
    $input = getJsonInput();
    $itemId = trim((string)($input['id'] ?? ''));
    $targetFolderId = (int)($input['target_folder_id'] ?? 0);

    if ($itemId === '' || $targetFolderId <= 0) {
        jsonResponse(['error' => 'Item id and target_folder_id are required.'], 400);
    }

    $targetFolder = userCanAccessFolder($pdo, $user, $targetFolderId);
    if (!$targetFolder || empty($targetFolder['gdrive_id'])) {
        jsonResponse(['error' => 'Target folder not found or not linked to Google Drive.'], 400);
    }

    $token = getValidGoogleAccessToken($pdo);
    if (!$token) {
        jsonResponse(['error' => 'Google Drive is not linked.'], 400);
    }

    $newId = gdriveCopyItem($token, $itemId, $targetFolder['gdrive_id']);
    if (!$newId) {
        jsonResponse(['error' => 'Failed to copy file in Google Drive.'], 500);
    }
    jsonResponse(['message' => 'File copied.', 'id' => $newId]);
}

function canUserDeleteItem(array $user, array $row): bool
{
    if ($user['role'] === 'superadmin') {
        return true;
    }
    if ((int)($row['owner_id'] ?? 0) !== (int)$user['id']) {
        return false;
    }
    $createdAtStr = (string)($row['created_at'] ?? '');
    if ($createdAtStr === '') {
        return false;
    }
    global $pdo;
    if ($pdo instanceof PDO) {
        $tzStmt = $pdo->prepare('SELECT TIMESTAMPDIFF(SECOND, ?, NOW()) <= 300');
        $tzStmt->execute([$createdAtStr]);
        return (bool)$tzStmt->fetchColumn();
    }
    $createdAt = strtotime($createdAtStr);
    return $createdAt !== false && (time() - $createdAt) <= 300;
}

if ($method === 'DELETE' && $action === 'delete_file') {
    $fileId = trim((string)($_GET['file_id'] ?? ''));
    if ($fileId === '') {
        jsonResponse(['error' => 'file_id is required.'], 400);
    }
    if (!ctype_digit($fileId)) {
        $stmt = $pdo->prepare('SELECT * FROM files WHERE gdrive_id = ? LIMIT 1');
        $stmt->execute([$fileId]);
        $file = $stmt->fetch();
        if ($user['role'] !== 'superadmin' && (!$file || !canUserDeleteItem($user, $file))) {
            jsonResponse(['error' => 'Delete window (5 minutes) expired or not permitted. Please request deletion from Superadmin.'], 403);
        }
        $token = getValidGoogleAccessToken($pdo);
        if ($token) {
            gdriveDeleteItem($token, $fileId);
        }
        $pdo->prepare('DELETE FROM files WHERE gdrive_id = ?')->execute([$fileId]);
        jsonResponse(['message' => 'File deleted.']);
    }

    $stmt = $pdo->prepare('SELECT * FROM files WHERE id = ? LIMIT 1');
    $stmt->execute([(int)$fileId]);
    $file = $stmt->fetch();
    if (!$file) {
        jsonResponse(['error' => 'File not found.'], 404);
    }
    if (!canUserDeleteItem($user, $file)) {
        jsonResponse(['error' => 'Delete window (5 minutes) expired or not permitted. Please request deletion from Superadmin.'], 403);
    }

    if (!empty($file['gdrive_id'])) {
        $token = getValidGoogleAccessToken($pdo);
        if ($token) {
            gdriveDeleteItem($token, $file['gdrive_id']);
        }
    }
    $fullPath = STORAGE_ROOT . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $file['disk_path']);
    if (is_file($fullPath)) {
        @unlink($fullPath);
    }
    $pdo->prepare('DELETE FROM files WHERE id = ?')->execute([$fileId]);
    jsonResponse(['message' => 'File deleted.']);
}

if ($method === 'DELETE' && $action === 'delete_folder') {
    $folderId = (int)($_GET['folder_id'] ?? 0);
    $stmt = $pdo->prepare('SELECT * FROM folders WHERE id = ? LIMIT 1');
    $stmt->execute([$folderId]);
    $folder = $stmt->fetch();
    if (!$folder || $folder['parent_id'] === null) {
        jsonResponse(['error' => 'Cannot delete root folder or folder not found.'], 400);
    }
    if (!canUserDeleteItem($user, $folder)) {
        jsonResponse(['error' => 'Delete window (5 minutes) expired or not permitted. Please request deletion from Superadmin.'], 403);
    }

    if (!empty($folder['gdrive_id'])) {
        $token = getValidGoogleAccessToken($pdo);
        if ($token) {
            gdriveDeleteItem($token, $folder['gdrive_id']);
        }
    }
    $pdo->prepare('DELETE FROM folders WHERE id = ?')->execute([$folderId]);
    jsonResponse(['message' => 'Folder deleted.']);
}

if ($method === 'POST' && $action === 'request_delete') {
    $input = getJsonInput();
    $itemType = ($input['item_type'] ?? '') === 'folder' ? 'folder' : 'file';
    $rawId = trim((string)($input['item_id'] ?? ''));
    $reason = trim((string)($input['reason'] ?? ''));

    if ($rawId === '') {
        jsonResponse(['error' => 'item_id is required.'], 400);
    }

    $itemId = 0;
    $itemName = trim((string)($input['item_name'] ?? ''));
    $gdriveId = null;

    if (ctype_digit($rawId)) {
        $itemId = (int)$rawId;
        if ($itemType === 'folder') {
            $stmt = $pdo->prepare('SELECT id, name, gdrive_id, parent_id FROM folders WHERE id = ? LIMIT 1');
            $stmt->execute([$itemId]);
            $item = $stmt->fetch();
            if (!$item || $item['parent_id'] === null) {
                jsonResponse(['error' => 'Folder not found or cannot be deleted.'], 404);
            }
        } else {
            $stmt = $pdo->prepare('SELECT id, name, gdrive_id FROM files WHERE id = ? LIMIT 1');
            $stmt->execute([$itemId]);
            $item = $stmt->fetch();
            if (!$item) {
                jsonResponse(['error' => 'File not found.'], 404);
            }
        }
        $itemName = $item['name'];
        $gdriveId = $item['gdrive_id'] ?? null;
    } else {
        $gdriveId = $rawId;
        $table = $itemType === 'folder' ? 'folders' : 'files';
        $stmt = $pdo->prepare("SELECT id, name FROM {$table} WHERE gdrive_id = ? LIMIT 1");
        $stmt->execute([$gdriveId]);
        $item = $stmt->fetch();
        if ($item) {
            $itemId = (int)$item['id'];
            $itemName = $item['name'];
        } elseif ($itemName === '') {
            $itemName = $gdriveId;
        }
    }

    $dup = $pdo->prepare("SELECT id FROM delete_requests WHERE item_type = ? AND item_id = ? AND COALESCE(gdrive_id, '') = COALESCE(?, '') AND status = 'pending' LIMIT 1");
    $dup->execute([$itemType, $itemId, $gdriveId]);
    if ($dup->fetch()) {
        jsonResponse(['message' => 'A delete request for this item is already pending review.']);
    }

    $ins = $pdo->prepare(
        'INSERT INTO delete_requests (item_type, item_id, item_name, gdrive_id, requested_by, reason) VALUES (?, ?, ?, ?, ?, ?)'
    );
    $ins->execute([$itemType, $itemId, $itemName, $gdriveId, (int)$user['id'], $reason !== '' ? $reason : null]);
    jsonResponse(['message' => 'Delete request sent to Superadmin for review.']);
}

if ($method === 'GET' && $action === 'delete_requests') {
    if ($user['role'] === 'superadmin') {
        $rows = $pdo->query(
            "SELECT dr.*, u.name AS requester_name, u.username AS requester_email,
                    TIMESTAMPDIFF(SECOND, dr.created_at, NOW()) AS age_seconds
             FROM delete_requests dr
             LEFT JOIN users u ON u.id = dr.requested_by
             ORDER BY FIELD(dr.status, 'pending', 'approved', 'rejected'), dr.created_at DESC
             LIMIT 100"
        )->fetchAll();
    } else {
        $stmt = $pdo->prepare(
            "SELECT dr.*, u.name AS requester_name, u.username AS requester_email,
                    TIMESTAMPDIFF(SECOND, dr.created_at, NOW()) AS age_seconds
             FROM delete_requests dr
             LEFT JOIN users u ON u.id = dr.requested_by
             WHERE dr.requested_by = ?
             ORDER BY FIELD(dr.status, 'pending', 'approved', 'rejected'), dr.created_at DESC
             LIMIT 100"
        );
        $stmt->execute([$user['id']]);
        $rows = $stmt->fetchAll();
    }
    jsonResponse(['requests' => $rows]);
}

if ($method === 'POST' && $action === 'cancel_delete_request') {
    $input = getJsonInput();
    $requestId = (int)($input['request_id'] ?? 0);
    if ($requestId <= 0) {
        jsonResponse(['error' => 'Invalid request ID.'], 400);
    }

    $stmt = $pdo->prepare(
        "SELECT id, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age_seconds
         FROM delete_requests
         WHERE id = ? AND requested_by = ? AND status = 'pending'
         LIMIT 1"
    );
    $stmt->execute([$requestId, $user['id']]);
    $req = $stmt->fetch();

    if (!$req) {
        jsonResponse(['error' => 'Pending request not found.'], 404);
    }
    if ((int)$req['age_seconds'] > 30) {
        jsonResponse(['error' => 'Cancel window (30 seconds) has expired.'], 400);
    }

    $del = $pdo->prepare("DELETE FROM delete_requests WHERE id = ? AND requested_by = ? AND status = 'pending'");
    $del->execute([$requestId, $user['id']]);

    jsonResponse(['message' => 'Request cancelled.']);
}

if ($method === 'POST' && $action === 'review_delete_request') {
    if ($user['role'] !== 'superadmin') {
        jsonResponse(['error' => 'Superadmin access required.'], 403);
    }
    $input = getJsonInput();
    $requestId = (int)($input['request_id'] ?? 0);
    $decision = ($input['decision'] ?? '') === 'approve' ? 'approve' : 'reject';

    $stmt = $pdo->prepare("SELECT * FROM delete_requests WHERE id = ? AND status = 'pending' LIMIT 1");
    $stmt->execute([$requestId]);
    $req = $stmt->fetch();
    if (!$req) {
        jsonResponse(['error' => 'Pending delete request not found.'], 404);
    }

    if ($decision === 'approve') {
        $token = getValidGoogleAccessToken($pdo);
        if ($req['item_type'] === 'folder') {
            $fStmt = $pdo->prepare('SELECT * FROM folders WHERE id = ? LIMIT 1');
            $fStmt->execute([(int)$req['item_id']]);
            $folder = $fStmt->fetch();
            if ($folder && $folder['parent_id'] !== null) {
                if (!empty($folder['gdrive_id']) && $token) {
                    gdriveDeleteItem($token, $folder['gdrive_id']);
                }
                $pdo->prepare('DELETE FROM folders WHERE id = ?')->execute([(int)$folder['id']]);
            } elseif (!empty($req['gdrive_id'])) {
                if ($token) {
                    gdriveDeleteItem($token, $req['gdrive_id']);
                }
                $pdo->prepare('DELETE FROM folders WHERE gdrive_id = ? AND parent_id IS NOT NULL')->execute([$req['gdrive_id']]);
            }
        } else {
            $fStmt = $pdo->prepare('SELECT * FROM files WHERE id = ? LIMIT 1');
            $fStmt->execute([(int)$req['item_id']]);
            $file = $fStmt->fetch();
            if ($file) {
                if (!empty($file['gdrive_id']) && $token) {
                    gdriveDeleteItem($token, $file['gdrive_id']);
                }
                $fullPath = STORAGE_ROOT . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $file['disk_path']);
                if (is_file($fullPath)) {
                    @unlink($fullPath);
                }
                $pdo->prepare('DELETE FROM files WHERE id = ?')->execute([(int)$file['id']]);
            } elseif (!empty($req['gdrive_id'])) {
                if ($token) {
                    gdriveDeleteItem($token, $req['gdrive_id']);
                }
                $pdo->prepare('DELETE FROM files WHERE gdrive_id = ?')->execute([$req['gdrive_id']]);
            }
        }
        $pdo->prepare("UPDATE delete_requests SET status = 'approved', reviewed_by = ?, reviewed_at = NOW() WHERE id = ?")
            ->execute([(int)$user['id'], $requestId]);
        jsonResponse(['message' => 'Delete request approved and item deleted.']);
    }

    $pdo->prepare("UPDATE delete_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = NOW() WHERE id = ?")
        ->execute([(int)$user['id'], $requestId]);
    jsonResponse(['message' => 'Delete request rejected.']);
}

if ($method === 'POST' && $action === 'delete_delete_requests') {
    if ($user['role'] !== 'superadmin') {
        jsonResponse(['error' => 'Superadmin access required.'], 403);
    }
    $input = getJsonInput();
    $ids = array_values(array_filter(array_map('intval', (array)($input['ids'] ?? [])), fn($id) => $id > 0));
    if (empty($ids)) {
        jsonResponse(['error' => 'No request IDs provided.'], 400);
    }
    $placeholders = implode(',', array_fill(0, count($ids), '?'));
    $stmt = $pdo->prepare("DELETE FROM delete_requests WHERE id IN ({$placeholders})");
    $stmt->execute($ids);
    jsonResponse(['message' => 'Selected requests removed.', 'deleted' => $stmt->rowCount()]);
}

jsonResponse(['error' => 'Invalid files endpoint.'], 404);

