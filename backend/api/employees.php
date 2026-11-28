<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';
require_once dirname(__DIR__) . '/config/google_drive.php';

sendCorsHeaders();
$admin = requireSuperadmin();
$pdo = getDb();
$method = $_SERVER['REQUEST_METHOD'];

if ($method === 'GET') {
    $stmt = $pdo->query(
        "SELECT u.id, u.name, u.username, u.role, u.designation, u.root_folder, u.created_at,
                (SELECT f.id FROM folders f WHERE f.owner_id = u.id AND f.parent_id IS NULL LIMIT 1) AS root_folder_id
         FROM users u
         WHERE u.role = 'employee'
         ORDER BY u.created_at DESC"
    );
    jsonResponse(['employees' => $stmt->fetchAll()]);
}

if ($method === 'POST') {
    $input = getJsonInput();
    $name = trim((string)($input['name'] ?? ''));
    $username = trim((string)($input['username'] ?? ''));
    $password = (string)($input['password'] ?? '');
    $designation = trim((string)($input['designation'] ?? '')) ?: null;

    if ($name === '' || $username === '' || $password === '') {
        jsonResponse(['error' => 'Name, username, and password are required.'], 400);
    }

    if (!preg_match('/^[a-zA-Z0-9._-]{3,50}$/', $username)) {
        jsonResponse(['error' => 'Username must be 3-50 characters (letters, numbers, ., _, -).'], 400);
    }

    $check = $pdo->prepare('SELECT id FROM users WHERE username = ? LIMIT 1');
    $check->execute([$username]);
    if ($check->fetch()) {
        jsonResponse(['error' => 'Username already exists.'], 409);
    }

    $rootFolderName = sanitizeSegment($name) . '_' . sanitizeSegment($username);
    $passwordHash = password_hash($password, PASSWORD_BCRYPT);

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare(
            "INSERT INTO users (name, username, password_hash, role, designation, root_folder) VALUES (?, ?, ?, 'employee', ?, ?)"
        );
        $stmt->execute([$name, $username, $passwordHash, $designation, $rootFolderName]);
        $userId = (int)$pdo->lastInsertId();

        $gdriveId = null;
        $token = getValidGoogleAccessToken($pdo);
        if ($token) {
            $gdriveId = gdriveCreateFolder($token, $rootFolderName, null);
        }

        $folderStmt = $pdo->prepare(
            'INSERT INTO folders (name, parent_id, owner_id, disk_path, gdrive_id) VALUES (?, NULL, ?, ?, ?)'
        );
        $folderStmt->execute([$rootFolderName, $userId, $rootFolderName, $gdriveId]);
        $folderId = (int)$pdo->lastInsertId();

        $pdo->commit();

        jsonResponse([
            'employee' => [
                'id' => $userId,
                'name' => $name,
                'username' => $username,
                'role' => 'employee',
                'root_folder' => $rootFolderName,
                'root_folder_id' => $folderId,
            ],
        ], 201);
    } catch (Throwable $e) {
        $pdo->rollBack();
        jsonResponse(['error' => 'Failed to create employee: ' . $e->getMessage()], 500);
    }
}

if ($method === 'DELETE') {
    $id = (int)($_GET['id'] ?? 0);
    if ($id <= 0) {
        jsonResponse(['error' => 'Valid employee id is required.'], 400);
    }
    $stmt = $pdo->prepare("DELETE FROM users WHERE id = ? AND role = 'employee'");
    $stmt->execute([$id]);
    jsonResponse(['message' => 'Employee deleted.']);
}

jsonResponse(['error' => 'Method not allowed.'], 405);

