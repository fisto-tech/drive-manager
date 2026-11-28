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
    $fileAccessId = trim((string)($_GET['file_access_id'] ?? ''));
    if ($fileAccessId !== '') {
        $vStmt = $pdo->prepare('SELECT visible_to_all, public_link FROM file_visibility WHERE gdrive_file_id = ? LIMIT 1');
        $vStmt->execute([$fileAccessId]);
        $vRow = $vStmt->fetch();
        $visibleToAll = $vRow ? (bool)$vRow['visible_to_all'] : true;
        $publicLink = $vRow ? (bool)$vRow['public_link'] : false;

        $pStmt = $pdo->prepare(
            "SELECT fp.id, fp.gdrive_file_id, fp.owner_id, fp.granted_to_user_id,
                    recv_u.name AS granted_to_name, recv_u.username AS granted_to_username, recv_u.designation AS granted_to_designation
             FROM file_permissions fp
             JOIN users recv_u ON recv_u.id = fp.granted_to_user_id
             WHERE fp.gdrive_file_id = ?
             ORDER BY fp.created_at DESC"
        );
        $pStmt->execute([$fileAccessId]);

        $eStmt = $pdo->prepare('SELECT id, email, created_at FROM gdrive_email_shares WHERE gdrive_id = ? ORDER BY created_at DESC');
        $eStmt->execute([$fileAccessId]);

        jsonResponse([
            'visible_to_all' => $visibleToAll,
            'public_link' => $publicLink,
            'permissions' => $pStmt->fetchAll(),
            'email_shares' => $eStmt->fetchAll(),
        ]);
    }

    $folderAccessId = isset($_GET['folder_access_id']) ? (int)$_GET['folder_access_id'] : 0;
    if ($folderAccessId > 0) {
        $fStmt = $pdo->prepare('SELECT id, name, owner_id, gdrive_id, visible_to_all, public_link FROM folders WHERE id = ? LIMIT 1');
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

        $emailShares = [];
        if (!empty($folder['gdrive_id'])) {
            $eStmt = $pdo->prepare('SELECT id, email, created_at FROM gdrive_email_shares WHERE gdrive_id = ? ORDER BY created_at DESC');
            $eStmt->execute([$folder['gdrive_id']]);
            $emailShares = $eStmt->fetchAll();
        }

        jsonResponse([
            'folder' => $folder,
            'visible_to_all' => (bool)$folder['visible_to_all'],
            'public_link' => (bool)$folder['public_link'],
            'permissions' => $pStmt->fetchAll(),
            'email_shares' => $emailShares,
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
    if (($input['action'] ?? '') === 'toggle_public_link') {
        $itemType = ($input['item_type'] ?? 'folder') === 'file' ? 'file' : 'folder';
        $gdriveId = trim((string)($input['gdrive_id'] ?? ''));
        $folderId = (int)($input['folder_id'] ?? 0);
        $public = !empty($input['public_link']) ? 1 : 0;

        $token = getValidGoogleAccessToken($pdo);
        if ($token && $gdriveId !== '') {
            gdriveSetPublicAccess($token, $gdriveId, (bool)$public);
        }

        if ($itemType === 'file' && $gdriveId !== '') {
            $uStmt = $pdo->prepare(
                'INSERT INTO file_visibility (gdrive_file_id, public_link) VALUES (?, ?)
                 ON DUPLICATE KEY UPDATE public_link = VALUES(public_link)'
            );
            $uStmt->execute([$gdriveId, $public]);
        } elseif ($folderId > 0) {
            $pdo->prepare('UPDATE folders SET public_link = ? WHERE id = ?')->execute([$public, $folderId]);
        }

        jsonResponse(['public_link' => (bool)$public]);
    }

    if (($input['action'] ?? '') === 'grant_email') {
        $gdriveId = trim((string)($input['gdrive_id'] ?? ''));
        $email = strtolower(trim((string)($input['email'] ?? '')));
        if ($gdriveId === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            jsonResponse(['error' => 'Valid gdrive_id and email are required.'], 400);
        }

        $token = getValidGoogleAccessToken($pdo);
        if (!$token) {
            jsonResponse(['error' => 'Google Drive token not configured.'], 500);
        }

        $permId = gdriveShareWithEmail($token, $gdriveId, $email, 'reader');
        if (!$permId) {
            jsonResponse(['error' => 'Failed to share with this Gmail on Google Drive.'], 500);
        }

        $ins = $pdo->prepare(
            'INSERT INTO gdrive_email_shares (gdrive_id, email, gdrive_permission_id, created_by)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE gdrive_permission_id = VALUES(gdrive_permission_id)'
        );
        $ins->execute([$gdriveId, $email, $permId, $admin['id']]);
        jsonResponse(['message' => "Shared with {$email} on Google Drive."], 201);
    }

    if (($input['action'] ?? '') === 'toggle_file_visible') {
        $gId = trim((string)($input['gdrive_file_id'] ?? ''));
        $visible = !empty($input['visible_to_all']) ? 1 : 0;
        if ($gId === '') {
            jsonResponse(['error' => 'gdrive_file_id is required.'], 400);
        }
        $uStmt = $pdo->prepare(
            'INSERT INTO file_visibility (gdrive_file_id, visible_to_all) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE visible_to_all = VALUES(visible_to_all)'
        );
        $uStmt->execute([$gId, $visible]);
        jsonResponse(['visible_to_all' => (bool)$visible]);
    }

    if (($input['action'] ?? '') === 'grant_file') {
        $gId = trim((string)($input['gdrive_file_id'] ?? ''));
        $ownerId = (int)($input['owner_id'] ?? 0);
        $grantedToUserId = (int)($input['granted_to_user_id'] ?? 0);
        if ($gId === '' || $grantedToUserId <= 0) {
            jsonResponse(['error' => 'gdrive_file_id and granted_to_user_id are required.'], 400);
        }
        $ins = $pdo->prepare(
            'INSERT IGNORE INTO file_permissions (gdrive_file_id, owner_id, granted_to_user_id, created_by)
             VALUES (?, ?, ?, ?)'
        );
        $ins->execute([$gId, $ownerId, $grantedToUserId, $admin['id']]);
        jsonResponse(['message' => 'File access granted.'], 201);
    }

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
    $emailShareId = (int)($_GET['email_share_id'] ?? 0);
    if ($emailShareId > 0) {
        $eStmt = $pdo->prepare('SELECT gdrive_id, gdrive_permission_id FROM gdrive_email_shares WHERE id = ? LIMIT 1');
        $eStmt->execute([$emailShareId]);
        $row = $eStmt->fetch();
        if ($row) {
            $token = getValidGoogleAccessToken($pdo);
            if ($token && !empty($row['gdrive_permission_id'])) {
                gdriveRemovePermission($token, $row['gdrive_id'], $row['gdrive_permission_id']);
            }
            $pdo->prepare('DELETE FROM gdrive_email_shares WHERE id = ?')->execute([$emailShareId]);
        }
        jsonResponse(['message' => 'Gmail access revoked.']);
    }

    $filePermId = (int)($_GET['file_perm_id'] ?? 0);
    if ($filePermId > 0) {
        $stmt = $pdo->prepare('DELETE FROM file_permissions WHERE id = ?');
        $stmt->execute([$filePermId]);
        jsonResponse(['message' => 'File permission revoked.']);
    }

    $id = (int)($_GET['id'] ?? 0);
    if ($id <= 0) {
        jsonResponse(['error' => 'Valid permission id is required.'], 400);
    }
    $stmt = $pdo->prepare('DELETE FROM folder_permissions WHERE id = ?');
    $stmt->execute([$id]);
    jsonResponse(['message' => 'Permission revoked.']);
}

jsonResponse(['error' => 'Method not allowed.'], 405);

