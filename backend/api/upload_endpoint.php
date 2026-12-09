<?php
require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';
require_once dirname(__DIR__) . '/config/google_drive.php';

sendCorsHeaders();
$pdo = getDb();

$pdo->exec(
    "CREATE TABLE IF NOT EXISTS upload_endpoints (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        token VARCHAR(64) NOT NULL UNIQUE,
        folder_id INT NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_by INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_token (token),
        INDEX idx_folder (folder_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
);

$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';
$publicToken = trim((string)($_GET['token'] ?? ''));

// Public external upload handler: POST ?token=...
if ($method === 'POST' && $publicToken !== '') {
    $stmt = $pdo->prepare(
        'SELECT ue.*, f.disk_path, f.gdrive_id AS folder_gdrive_id, f.owner_id AS folder_owner_id, f.name AS folder_name
         FROM upload_endpoints ue
         JOIN folders f ON f.id = ue.folder_id
         WHERE ue.token = ? LIMIT 1'
    );
    $stmt->execute([$publicToken]);
    $endpoint = $stmt->fetch();

    if (!$endpoint || !(int)$endpoint['is_active']) {
        jsonResponse(['error' => 'Invalid or inactive upload endpoint.'], 404);
    }

    $password = (string)($_POST['password'] ?? ($_SERVER['HTTP_X_UPLOAD_PASSWORD'] ?? ''));
    if ($password === '' || !password_verify($password, $endpoint['password_hash'])) {
        jsonResponse(['error' => 'Invalid upload password.'], 401);
    }

    if (empty($_FILES['file'])) {
        jsonResponse(['error' => 'No file provided in form-data (expected key: file).'], 400);
    }
    if ($_FILES['file']['error'] !== UPLOAD_ERR_OK) {
        $errCode = (int)$_FILES['file']['error'];
        $msg = ($errCode === UPLOAD_ERR_INI_SIZE || $errCode === UPLOAD_ERR_FORM_SIZE)
            ? 'File exceeds server upload size limit (upload_max_filesize / post_max_size).'
            : "File upload failed (PHP error code: {$errCode}).";
        jsonResponse(['error' => $msg], 400);
    }

    $origName = basename((string)$_FILES['file']['name']);
    $tmpPath = $_FILES['file']['tmp_name'];
    $size = (int)$_FILES['file']['size'];
    $mime = (string)($_FILES['file']['type'] ?: 'application/octet-stream');

    $gdriveId = null;
    $webViewLink = null;
    $token = getValidGoogleAccessToken($pdo);
    if ($token && !empty($endpoint['folder_gdrive_id'])) {
        $uploaded = gdriveUploadFile($token, $tmpPath, $origName, $mime, $endpoint['folder_gdrive_id']);
        if ($uploaded && !empty($uploaded['id'])) {
            $gdriveId = $uploaded['id'];
            $webViewLink = $uploaded['webViewLink'] ?? ('https://drive.google.com/file/d/' . $gdriveId . '/view');
        }
    }

    $safeName = sanitizeSegment($origName);
    $diskPath = rtrim($endpoint['disk_path'], '/') . '/' . $safeName;
    if (!$gdriveId) {
        $targetDir = STORAGE_ROOT . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $endpoint['disk_path']);
        if (!is_dir($targetDir)) {
            @mkdir($targetDir, 0775, true);
        }
        move_uploaded_file($tmpPath, $targetDir . DIRECTORY_SEPARATOR . $safeName);
    }

    $ins = $pdo->prepare(
        'INSERT INTO files (name, folder_id, owner_id, size, mime_type, disk_path, gdrive_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    $ins->execute([
        $origName,
        (int)$endpoint['folder_id'],
        (int)$endpoint['folder_owner_id'],
        $size,
        $mime,
        $diskPath,
        $gdriveId,
    ]);

    jsonResponse([
        'success' => true,
        'file' => [
            'id' => $gdriveId ?: (int)$pdo->lastInsertId(),
            'name' => $origName,
            'size' => $size,
            'mime_type' => $mime,
            'folder_id' => (int)$endpoint['folder_id'],
            'folder_name' => $endpoint['folder_name'],
            'gdrive_id' => $gdriveId,
            'web_view_link' => $webViewLink,
        ],
    ], 201);
}

// Admin management endpoints (superadmin only)
$user = requireAuth();
if ($user['role'] !== 'superadmin') {
    jsonResponse(['error' => 'Superadmin access required.'], 403);
}

if ($method === 'GET') {
    $rows = $pdo->query(
        'SELECT ue.id, ue.name, ue.token, ue.folder_id, ue.is_active, ue.created_at, f.name AS folder_name
         FROM upload_endpoints ue
         LEFT JOIN folders f ON f.id = ue.folder_id
         ORDER BY ue.created_at DESC'
    )->fetchAll();

    $folders = $pdo->query(
        'SELECT id, name, parent_id FROM folders ORDER BY name ASC'
    )->fetchAll();

    jsonResponse([
        'endpoints' => $rows,
        'folders' => $folders,
    ]);
}

if ($method === 'POST' && $action === 'create') {
    $input = getJsonInput();
    $name = trim((string)($input['name'] ?? ''));
    $folderId = (int)($input['folder_id'] ?? 0);
    $password = (string)($input['password'] ?? '');

    if ($name === '' || $folderId <= 0 || $password === '') {
        jsonResponse(['error' => 'Name, target folder, and password are required.'], 400);
    }

    $fStmt = $pdo->prepare('SELECT id, name FROM folders WHERE id = ? LIMIT 1');
    $fStmt->execute([$folderId]);
    if (!$fStmt->fetch()) {
        jsonResponse(['error' => 'Target folder not found.'], 404);
    }

    $token = bin2hex(random_bytes(16));
    $hash = password_hash($password, PASSWORD_DEFAULT);

    $ins = $pdo->prepare(
        'INSERT INTO upload_endpoints (name, token, folder_id, password_hash, created_by) VALUES (?, ?, ?, ?, ?)'
    );
    $ins->execute([$name, $token, $folderId, $hash, (int)$user['id']]);

    jsonResponse([
        'id' => (int)$pdo->lastInsertId(),
        'token' => $token,
        'message' => 'Upload endpoint created.',
    ], 201);
}

if ($method === 'POST' && $action === 'toggle') {
    $input = getJsonInput();
    $id = (int)($input['id'] ?? 0);
    if ($id <= 0) {
        jsonResponse(['error' => 'Invalid endpoint ID.'], 400);
    }
    $pdo->prepare('UPDATE upload_endpoints SET is_active = 1 - is_active WHERE id = ?')->execute([$id]);
    jsonResponse(['message' => 'Endpoint status updated.']);
}

if ($method === 'DELETE') {
    $id = (int)($_GET['id'] ?? 0);
    if ($id <= 0) {
        jsonResponse(['error' => 'Invalid endpoint ID.'], 400);
    }
    $pdo->prepare('DELETE FROM upload_endpoints WHERE id = ?')->execute([$id]);
    jsonResponse(['message' => 'Endpoint deleted.']);
}

jsonResponse(['error' => 'Invalid endpoint action.'], 404);

