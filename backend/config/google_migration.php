<?php

declare(strict_types=1);

require_once __DIR__ . '/google_drive.php';

function ensureGoogleMigrationTables(PDO $pdo): void
{
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS `google_drive_pending_tokens` (
            `target_email` VARCHAR(190) PRIMARY KEY,
            `access_token` TEXT NOT NULL,
            `refresh_token` TEXT DEFAULT NULL,
            `expires_at` DATETIME NOT NULL,
            `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB"
    );
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS `google_drive_migrations` (
            `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
            `target_email` VARCHAR(190) NOT NULL UNIQUE,
            `root_drive_id` VARCHAR(128) NOT NULL,
            `status` ENUM('in_progress', 'completed') NOT NULL DEFAULT 'in_progress',
            `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            `completed_at` DATETIME DEFAULT NULL
        ) ENGINE=InnoDB"
    );
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS `google_drive_migration_folders` (
            `migration_id` BIGINT NOT NULL,
            `folder_id` INT NOT NULL,
            `drive_id` VARCHAR(128) NOT NULL,
            PRIMARY KEY (`migration_id`, `folder_id`),
            UNIQUE KEY `uniq_migration_drive_folder` (`migration_id`, `drive_id`),
            FOREIGN KEY (`migration_id`) REFERENCES `google_drive_migrations`(`id`) ON DELETE CASCADE,
            FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB"
    );
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS `google_drive_migration_archive` (
            `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
            `migration_id` BIGINT NOT NULL,
            `source_table` VARCHAR(64) NOT NULL,
            `source_key` VARCHAR(190) NOT NULL DEFAULT '',
            `payload` LONGTEXT NOT NULL,
            `archived_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            KEY `idx_migration_archive` (`migration_id`, `source_table`),
            FOREIGN KEY (`migration_id`) REFERENCES `google_drive_migrations`(`id`) ON DELETE CASCADE
        ) ENGINE=InnoDB"
    );
}

function storeGooglePendingToken(PDO $pdo, string $targetEmail, array $tokenData): void
{
    ensureGoogleMigrationTables($pdo);
    $stmt = $pdo->prepare(
        'INSERT INTO google_drive_pending_tokens (target_email, access_token, refresh_token, expires_at)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
             access_token = VALUES(access_token),
             refresh_token = COALESCE(VALUES(refresh_token), refresh_token),
             expires_at = VALUES(expires_at)'
    );
    $stmt->execute([
        strtolower($targetEmail),
        $tokenData['access_token'],
        $tokenData['refresh_token'],
        $tokenData['expires_at'],
    ]);
}

function getPendingGoogleAccessToken(PDO $pdo, string $targetEmail): array
{
    $stmt = $pdo->prepare('SELECT * FROM google_drive_pending_tokens WHERE target_email = ? LIMIT 1');
    $stmt->execute([strtolower($targetEmail)]);
    $row = $stmt->fetch();
    if (!$row) {
        throw new RuntimeException('Authorize the target Google account before starting the migration.');
    }
    if (strtotime($row['expires_at']) > time()) {
        return $row;
    }
    if (empty($row['refresh_token'])) {
        throw new RuntimeException('The staged Google authorization expired without a refresh token. Reauthorize the target account.');
    }

    $cfg = getGoogleOAuthConfig();
    $refreshed = googleHttpPost($cfg['token_uri'], [
        'client_id' => $cfg['client_id'],
        'client_secret' => $cfg['client_secret'],
        'refresh_token' => $row['refresh_token'],
        'grant_type' => 'refresh_token',
    ]);
    if (empty($refreshed['access_token'])) {
        throw new RuntimeException($refreshed['error_description'] ?? $refreshed['error'] ?? 'Could not refresh the staged Google authorization.');
    }

    $expiresAt = date('Y-m-d H:i:s', time() + (int)($refreshed['expires_in'] ?? 3600) - 60);
    $update = $pdo->prepare(
        'UPDATE google_drive_pending_tokens SET access_token = ?, expires_at = ? WHERE target_email = ?'
    );
    $update->execute([$refreshed['access_token'], $expiresAt, strtolower($targetEmail)]);
    $row['access_token'] = $refreshed['access_token'];
    $row['expires_at'] = $expiresAt;
    return $row;
}

function activatePendingGoogleToken(PDO $pdo, array $pendingToken, string $targetEmail): void
{
    $pdo->beginTransaction();
    try {
        $pdo->exec('DELETE FROM google_tokens');
        $activateToken = $pdo->prepare(
            'INSERT INTO google_tokens (access_token, refresh_token, expires_at) VALUES (?, ?, ?)'
        );
        $activateToken->execute([
            $pendingToken['access_token'],
            $pendingToken['refresh_token'],
            $pendingToken['expires_at'],
        ]);
        $removePending = $pdo->prepare('DELETE FROM google_drive_pending_tokens WHERE target_email = ?');
        $removePending->execute([$targetEmail]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function gdriveListPermissions(string $token, string $driveId): array
{
    $url = 'https://www.googleapis.com/drive/v3/files/' . urlencode($driveId)
        . '/permissions?fields=permissions(id,type,emailAddress)';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    $resp = curl_exec($ch);
    $error = curl_error($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($resp === false) {
        throw new RuntimeException('Could not read Google Drive permissions: ' . $error);
    }
    if ($code < 200 || $code >= 300) {
        throw new RuntimeException('Could not read Google Drive permissions (HTTP ' . $code . ').');
    }

    $data = json_decode($resp, true);
    return $data['permissions'] ?? [];
}

function gdriveEnsureEmailShare(string $token, string $driveId, string $email): ?string
{
    foreach (gdriveListPermissions($token, $driveId) as $permission) {
        if (strtolower((string)($permission['emailAddress'] ?? '')) === strtolower($email)) {
            return $permission['id'] ?? null;
        }
    }

    return gdriveShareWithEmail($token, $driveId, $email, 'reader');
}

function gdriveEnsurePublicAccess(string $token, string $driveId): bool
{
    foreach (gdriveListPermissions($token, $driveId) as $permission) {
        if (($permission['type'] ?? '') === 'anyone') {
            return true;
        }
    }

    return gdriveSetPublicAccess($token, $driveId, true);
}

function archiveGoogleMigrationRow(PDO $pdo, int $migrationId, string $table, array $row): void
{
    $sourceKey = (string)($row['id'] ?? $row['gdrive_file_id'] ?? $row['gdrive_id'] ?? '');
    $stmt = $pdo->prepare(
        'INSERT INTO google_drive_migration_archive (migration_id, source_table, source_key, payload) VALUES (?, ?, ?, ?)'
    );
    $stmt->execute([
        $migrationId,
        $table,
        $sourceKey,
        json_encode($row, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
    ]);
}

function archiveGoogleMigrationTable(PDO $pdo, int $migrationId, string $table): int
{
    $allowedTables = ['files', 'file_permissions', 'file_visibility'];
    if (!in_array($table, $allowedTables, true)) {
        throw new InvalidArgumentException('Unsupported Google Drive archive table.');
    }

    $count = 0;
    $rows = $pdo->query("SELECT * FROM `{$table}`");
    while ($row = $rows->fetch()) {
        archiveGoogleMigrationRow($pdo, $migrationId, $table, $row);
        $count++;
    }
    return $count;
}

function migrateGoogleDriveAccount(PDO $pdo, string $targetEmail): array
{
    $targetEmail = strtolower(trim($targetEmail));
    if (!filter_var($targetEmail, FILTER_VALIDATE_EMAIL)) {
        throw new InvalidArgumentException('A valid target Gmail address is required.');
    }

    ensureGoogleMigrationTables($pdo);
    $migrationStmt = $pdo->prepare('SELECT * FROM google_drive_migrations WHERE target_email = ? LIMIT 1');
    $migrationStmt->execute([$targetEmail]);
    $migration = $migrationStmt->fetch();
    if ($migration && $migration['status'] === 'completed') {
        $tokenActivated = false;
        $pendingStmt = $pdo->prepare(
            'SELECT target_email FROM google_drive_pending_tokens WHERE target_email = ? LIMIT 1'
        );
        $pendingStmt->execute([$targetEmail]);
        if ($pendingStmt->fetchColumn()) {
            $pendingToken = getPendingGoogleAccessToken($pdo, $targetEmail);
            if (gdriveGetAccountEmail((string)$pendingToken['access_token']) !== $targetEmail) {
                throw new RuntimeException('The staged Google account does not match the requested target account.');
            }
            activatePendingGoogleToken($pdo, $pendingToken, $targetEmail);
            $tokenActivated = true;
        }
        return [
            'already_completed' => true,
            'target_email' => $targetEmail,
            'token_activated' => $tokenActivated,
            'folders_created' => 0,
            'files_archived' => 0,
        ];
    }

    $pendingToken = getPendingGoogleAccessToken($pdo, $targetEmail);
    $token = (string)$pendingToken['access_token'];
    $accountEmail = gdriveGetAccountEmail($token);
    if ($accountEmail !== $targetEmail) {
        throw new RuntimeException('The staged Google account does not match the requested target account.');
    }
    $currentTokenRow = $pdo->query('SELECT id FROM google_tokens ORDER BY id DESC LIMIT 1')->fetch();
    $currentToken = $currentTokenRow ? getValidGoogleAccessToken($pdo) : null;
    if ($currentToken && gdriveGetAccountEmail($currentToken) === $targetEmail) {
        throw new RuntimeException('The target account is already active. The migration requires a different Google account.');
    }

    if (!$migration) {
        $rootDriveId = gdriveGetOrCreateRootFolder($token);
        if (!$rootDriveId) {
            throw new RuntimeException('Could not create or find the office-drive-manager root in the target Drive.');
        }
        $insertMigration = $pdo->prepare(
            "INSERT INTO google_drive_migrations (target_email, root_drive_id, status) VALUES (?, ?, 'in_progress')"
        );
        $insertMigration->execute([$targetEmail, $rootDriveId]);
        $migrationId = (int)$pdo->lastInsertId();
    } else {
        $migrationId = (int)$migration['id'];
        $rootDriveId = (string)$migration['root_drive_id'];
    }

    $folderRows = $pdo->query(
        'SELECT id, name, parent_id, gdrive_id, public_link FROM folders ORDER BY id'
    )->fetchAll();
    $oldFolderIds = [];
    foreach ($folderRows as $folder) {
        if (!empty($folder['gdrive_id'])) {
            $oldFolderIds[(string)$folder['gdrive_id']] = (int)$folder['id'];
        }
    }

    $mapStmt = $pdo->prepare(
        'SELECT folder_id, drive_id FROM google_drive_migration_folders WHERE migration_id = ?'
    );
    $mapStmt->execute([$migrationId]);
    $driveIdsByFolder = [];
    foreach ($mapStmt->fetchAll() as $row) {
        $driveIdsByFolder[(int)$row['folder_id']] = (string)$row['drive_id'];
    }

    $remaining = [];
    foreach ($folderRows as $folder) {
        if (!isset($driveIdsByFolder[(int)$folder['id']])) {
            $remaining[(int)$folder['id']] = $folder;
        }
    }

    $insertMap = $pdo->prepare(
        'INSERT INTO google_drive_migration_folders (migration_id, folder_id, drive_id) VALUES (?, ?, ?)'
    );
    while ($remaining) {
        $progress = false;
        foreach ($remaining as $folderId => $folder) {
            $parentId = $folder['parent_id'] !== null ? (int)$folder['parent_id'] : null;
            if ($parentId !== null && !isset($driveIdsByFolder[$parentId])) {
                continue;
            }

            $parentDriveId = $parentId === null ? $rootDriveId : $driveIdsByFolder[$parentId];
            $driveId = gdriveCreateFolder($token, (string)$folder['name'], $parentDriveId);
            if (!$driveId) {
                throw new RuntimeException('Could not create Drive folder "' . $folder['name'] . '".');
            }
            $insertMap->execute([$migrationId, $folderId, $driveId]);
            $driveIdsByFolder[$folderId] = $driveId;
            unset($remaining[$folderId]);
            $progress = true;
        }

        if (!$progress) {
            throw new RuntimeException('Folder hierarchy contains a missing or cyclic parent reference.');
        }
    }

    $folderShareUpdates = [];
    $emailShareRows = $pdo->query('SELECT * FROM gdrive_email_shares')->fetchAll();
    foreach ($emailShareRows as $share) {
        $oldDriveId = (string)$share['gdrive_id'];
        if (!isset($oldFolderIds[$oldDriveId])) {
            continue;
        }

        $folderId = $oldFolderIds[$oldDriveId];
        $newDriveId = $driveIdsByFolder[$folderId];
        $permissionId = gdriveEnsureEmailShare($token, $newDriveId, (string)$share['email']);
        if (!$permissionId) {
            throw new RuntimeException('Could not restore a folder email share for ' . $share['email'] . '.');
        }
        $folderShareUpdates[(int)$share['id']] = [
            'drive_id' => $newDriveId,
            'permission_id' => $permissionId,
        ];
    }

    foreach ($folderRows as $folder) {
        if (!empty($folder['public_link']) && !gdriveEnsurePublicAccess(
            $token,
            $driveIdsByFolder[(int)$folder['id']]
        )) {
            throw new RuntimeException('Could not restore public-link access for folder "' . $folder['name'] . '".');
        }
    }

    $pdo->beginTransaction();
    try {
        $archiveCounts = [];
        foreach (['files', 'file_permissions', 'file_visibility'] as $table) {
            $archiveCounts[$table] = archiveGoogleMigrationTable($pdo, $migrationId, $table);
        }

        foreach ($folderRows as $folder) {
            archiveGoogleMigrationRow($pdo, $migrationId, 'folders_before_drive_migration', $folder);
        }
        foreach ($emailShareRows as $share) {
            archiveGoogleMigrationRow($pdo, $migrationId, 'gdrive_email_shares', $share);
        }

        $pdo->exec('DELETE FROM file_permissions');
        $pdo->exec('DELETE FROM file_visibility');
        $pdo->exec('DELETE FROM files');

        $deleteFileShares = $pdo->prepare('DELETE FROM gdrive_email_shares WHERE id = ?');
        $updateFolderShare = $pdo->prepare(
            'UPDATE gdrive_email_shares SET gdrive_id = ?, gdrive_permission_id = ? WHERE id = ?'
        );
        foreach ($emailShareRows as $share) {
            $shareId = (int)$share['id'];
            if (isset($folderShareUpdates[$shareId])) {
                $update = $folderShareUpdates[$shareId];
                $updateFolderShare->execute([$update['drive_id'], $update['permission_id'], $shareId]);
            } else {
                $deleteFileShares->execute([$shareId]);
            }
        }

        $updateFolder = $pdo->prepare('UPDATE folders SET gdrive_id = ? WHERE id = ?');
        foreach ($driveIdsByFolder as $folderId => $driveId) {
            $updateFolder->execute([$driveId, $folderId]);
        }

        $complete = $pdo->prepare(
            "UPDATE google_drive_migrations SET status = 'completed', completed_at = NOW() WHERE id = ?"
        );
        $complete->execute([$migrationId]);

        $pdo->exec('DELETE FROM google_tokens');
        $activateToken = $pdo->prepare(
            'INSERT INTO google_tokens (access_token, refresh_token, expires_at) VALUES (?, ?, ?)'
        );
        $activateToken->execute([
            $pendingToken['access_token'],
            $pendingToken['refresh_token'],
            $pendingToken['expires_at'],
        ]);
        $removePending = $pdo->prepare('DELETE FROM google_drive_pending_tokens WHERE target_email = ?');
        $removePending->execute([$targetEmail]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }

    return [
        'already_completed' => false,
        'token_activated' => true,
        'target_email' => $targetEmail,
        'folders_created' => count($driveIdsByFolder),
        'files_archived' => $archiveCounts['files'],
        'file_permissions_archived' => $archiveCounts['file_permissions'],
        'file_visibility_archived' => $archiveCounts['file_visibility'],
        'file_email_shares_archived' => count($emailShareRows) - count($folderShareUpdates),
    ];
}
