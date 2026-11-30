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
        "SELECT u.id, u.name, u.username, u.role, u.designation, u.root_folder, u.status, u.created_at,
                (SELECT f.id FROM folders f WHERE f.owner_id = u.id AND f.parent_id IS NULL LIMIT 1) AS root_folder_id,
                COALESCE((SELECT SUM(fl.size_bytes) FROM files fl WHERE fl.owner_id = u.id), 0) AS storage_used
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
            $officeRootId = gdriveGetOrCreateRootFolder($token);
            $gdriveId = gdriveCreateFolder($token, $rootFolderName, $officeRootId);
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

if ($method === 'PUT') {
    $id = (int)($_GET['id'] ?? 0);
    if ($id <= 0) {
        jsonResponse(['error' => 'Valid employee id is required.'], 400);
    }

    $input = getJsonInput();
    $name = trim((string)($input['name'] ?? ''));
    $username = trim((string)($input['username'] ?? ''));
    $designation = trim((string)($input['designation'] ?? '')) ?: null;
    $password = (string)($input['password'] ?? '');
    $renameFolder = !empty($input['rename_folder']);

    if ($name === '' || $username === '') {
        jsonResponse(['error' => 'Name and username are required.'], 400);
    }
    if (!preg_match('/^[a-zA-Z0-9._-]{3,50}$/', $username)) {
        jsonResponse(['error' => 'Username must be 3-50 characters (letters, numbers, ., _, -).'], 400);
    }

    $dup = $pdo->prepare('SELECT id FROM users WHERE username = ? AND id != ? LIMIT 1');
    $dup->execute([$username, $id]);
    if ($dup->fetch()) {
        jsonResponse(['error' => 'Username already exists.'], 409);
    }

    $pdo->beginTransaction();
    try {
        $status = ($input['status'] ?? 'active') === 'inactive' ? 'inactive' : 'active';
        if ($password !== '') {
            $hash = password_hash($password, PASSWORD_BCRYPT);
            $stmt = $pdo->prepare(
                "UPDATE users SET name = ?, username = ?, designation = ?, status = ?, password_hash = ? WHERE id = ? AND role = 'employee'"
            );
            $stmt->execute([$name, $username, $designation, $status, $hash, $id]);
        } else {
            $stmt = $pdo->prepare(
                "UPDATE users SET name = ?, username = ?, designation = ?, status = ? WHERE id = ? AND role = 'employee'"
            );
            $stmt->execute([$name, $username, $designation, $status, $id]);
        }

        if ($renameFolder) {
            $newRootName = sanitizeSegment($name) . '_' . sanitizeSegment($username);
            $pdo->prepare("UPDATE users SET root_folder = ? WHERE id = ? AND role = 'employee'")
                ->execute([$newRootName, $id]);

            $fStmt = $pdo->prepare('SELECT id, gdrive_id FROM folders WHERE owner_id = ? AND parent_id IS NULL LIMIT 1');
            $fStmt->execute([$id]);
            $rootFolder = $fStmt->fetch();
            if ($rootFolder) {
                $pdo->prepare('UPDATE folders SET name = ?, disk_path = ? WHERE id = ?')
                    ->execute([$newRootName, $newRootName, $rootFolder['id']]);
                if (!empty($rootFolder['gdrive_id'])) {
                    $token = getValidGoogleAccessToken($pdo);
                    if ($token) {
                        gdriveRenameItem($token, $rootFolder['gdrive_id'], $newRootName);
                    }
                }
            }
        }

        $pdo->commit();
        jsonResponse(['message' => 'Employee updated.']);
    } catch (Throwable $e) {
        $pdo->rollBack();
        jsonResponse(['error' => 'Failed to update employee: ' . $e->getMessage()], 500);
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

