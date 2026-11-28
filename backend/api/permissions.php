<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';

sendCorsHeaders();
$admin = requireSuperadmin();
$pdo = getDb();
$method = $_SERVER['REQUEST_METHOD'];

if ($method === 'GET') {
    $folderAccessId = isset($_GET['folder_access_id']) ? (int)$_GET['folder_access_id'] : 0;
    if ($folderAccessId > 0) {
        $fStmt = $pdo->prepare('SELECT id, name, owner_id, visible_to_all FROM folders WHERE id = ? LIMIT 1');
        $fStmt->execute([$folderAccessId]);
        $folder = $fStmt->fetch();
        if (!$folder) {
            jsonResponse(['error' => 'Folder not found.'], 404);
        }
        $pStmt = $pdo->prepare(
            "SELECT fp.id, fp.target_owner_id, fp.folder_id, fp.granted_to_user_id, fp.access_type,
                    recv_u.name AS granted_to_name, recv_u.username AS granted_to_username, recv_u.designation AS granted_to_designation
             FROM folder_permissions fp
             JOIN users recv_u ON recv_u.id = fp.granted_to_user_id
             WHERE fp.folder_id = ? OR (fp.target_owner_id = ? AND fp.access_type = 'all')
             ORDER BY fp.created_at DESC"
        );
        $pStmt->execute([$folderAccessId, $folder['owner_id']]);
        jsonResponse([
            'folder' => $folder,
            'visible_to_all' => (bool)$folder['visible_to_all'],
            'permissions' => $pStmt->fetchAll(),
        ]);
    }

    $targetOwnerId = isset($_GET['owner_id']) ? (int)$_GET['owner_id'] : 0;
    if ($targetOwnerId > 0) {
        // Return all folders belonging to this owner for the dropdown
        $stmt = $pdo->prepare('SELECT id, name, parent_id, disk_path FROM folders WHERE owner_id = ? ORDER BY disk_path ASC');
        $stmt->execute([$targetOwnerId]);
        jsonResponse(['folders' => $stmt->fetchAll()]);
    }

    $stmt = $pdo->query(
        "SELECT fp.id, fp.target_owner_id, fp.folder_id, fp.granted_to_user_id, fp.access_type, fp.created_at,
                owner_u.name AS target_owner_name, owner_u.username AS target_owner_username,
                recv_u.name AS granted_to_name, recv_u.username AS granted_to_username,
                f.name AS folder_name, f.disk_path AS folder_path
         FROM folder_permissions fp
         JOIN users owner_u ON owner_u.id = fp.target_owner_id
         JOIN users recv_u ON recv_u.id = fp.granted_to_user_id
         LEFT JOIN folders f ON f.id = fp.folder_id
         ORDER BY fp.created_at DESC"
    );
    jsonResponse(['permissions' => $stmt->fetchAll()]);
}

if ($method === 'POST') {
    $input = getJsonInput();
    if (($input['action'] ?? '') === 'toggle_visible') {
        $fId = (int)($input['folder_id'] ?? 0);
        $visible = !empty($input['visible_to_all']) ? 1 : 0;
        if ($fId <= 0) {
            jsonResponse(['error' => 'folder_id is required.'], 400);
        }
        $uStmt = $pdo->prepare('UPDATE folders SET visible_to_all = ? WHERE id = ?');
        $uStmt->execute([$visible, $fId]);
        jsonResponse(['visible_to_all' => (bool)$visible]);
    }

    $targetOwnerId = (int)($input['target_owner_id'] ?? 0);
    $grantedToUserId = (int)($input['granted_to_user_id'] ?? 0);
    $accessType = ($input['access_type'] ?? 'specific') === 'all' ? 'all' : 'specific';
    $folderId = isset($input['folder_id']) && $input['folder_id'] !== '' ? (int)$input['folder_id'] : null;

    if ($targetOwnerId <= 0 || $grantedToUserId <= 0) {
        jsonResponse(['error' => 'Target owner and recipient employee are required.'], 400);
    }
    if ($targetOwnerId === $grantedToUserId) {
        jsonResponse(['error' => 'Cannot grant access to the same employee.'], 400);
    }
    if ($accessType === 'specific' && !$folderId) {
        jsonResponse(['error' => 'Please select a specific folder.'], 400);
    }
    if ($accessType === 'all') {
        $folderId = null;
    }

    // Prevent duplicate permission
    if ($accessType === 'all') {
        $dup = $pdo->prepare(
            "SELECT id FROM folder_permissions WHERE target_owner_id = ? AND granted_to_user_id = ? AND access_type = 'all'"
        );
        $dup->execute([$targetOwnerId, $grantedToUserId]);
    } else {
        $dup = $pdo->prepare(
            "SELECT id FROM folder_permissions WHERE target_owner_id = ? AND granted_to_user_id = ? AND folder_id = ? AND access_type = 'specific'"
        );
        $dup->execute([$targetOwnerId, $grantedToUserId, $folderId]);
    }

    if ($dup->fetch()) {
        jsonResponse(['error' => 'This permission already exists.'], 409);
    }

    $stmt = $pdo->prepare(
        'INSERT INTO folder_permissions (target_owner_id, folder_id, granted_to_user_id, access_type, created_by)
         VALUES (?, ?, ?, ?, ?)'
    );
    $stmt->execute([$targetOwnerId, $folderId, $grantedToUserId, $accessType, $admin['id']]);

    jsonResponse(['message' => 'Access granted.', 'id' => (int)$pdo->lastInsertId()], 201);
}

if ($method === 'DELETE') {
    $id = (int)($_GET['id'] ?? 0);
    if ($id <= 0) {
        jsonResponse(['error' => 'Valid permission id is required.'], 400);
    }
    $stmt = $pdo->prepare('DELETE FROM folder_permissions WHERE id = ?');
    $stmt->execute([$id]);
    jsonResponse(['message' => 'Permission revoked.']);
}

jsonResponse(['error' => 'Method not allowed.'], 405);

