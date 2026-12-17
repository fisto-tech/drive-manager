<?php

declare(strict_types=1);

require_once __DIR__ . '/env.php';

function getGoogleOAuthConfig(): array
{
    $path = __DIR__ . '/google_oauth.json';
    $data = [];
    if (is_file($path)) {
        $data = json_decode((string)file_get_contents($path), true);
        if (!is_array($data)) {
            throw new RuntimeException('Google OAuth config is not valid JSON.');
        }
    }

    $cfg = $data['web'] ?? $data['installed'] ?? [];
    if (!is_array($cfg)) {
        throw new RuntimeException('Google OAuth config must contain a web or installed client object.');
    }
    $cfg['client_id'] = getenv('CLIENT_ID') ?: (getenv('GOOGLE_CLIENT_ID') ?: ($cfg['client_id'] ?? ''));
    $cfg['client_secret'] = getenv('CLIENT_SECRET') ?: (getenv('GOOGLE_CLIENT_SECRET') ?: ($cfg['client_secret'] ?? ''));
    $cfg['auth_uri'] = $cfg['auth_uri'] ?? 'https://accounts.google.com/o/oauth2/auth';
    $cfg['token_uri'] = $cfg['token_uri'] ?? 'https://oauth2.googleapis.com/token';

    if ($cfg['client_id'] === '' || $cfg['client_secret'] === '') {
        throw new RuntimeException('Set GOOGLE_CLIENT_ID/CLIENT_ID and GOOGLE_CLIENT_SECRET/CLIENT_SECRET, or configure backend/config/google_oauth.json.');
    }

    return $cfg;
}

function getGoogleRedirectUri(): string
{
    $cfg = getGoogleOAuthConfig();
    return getenv('REDIRECT_URI')
        ?: (getenv('GOOGLE_REDIRECT_URI') ?: ($cfg['redirect_uris'][0] ?? 'http://localhost:8000/api/google_auth.php?action=callback'));
}

function getGoogleAuthUrl(?string $state = null): string
{
    $cfg = getGoogleOAuthConfig();
    $params = [
        'client_id' => $cfg['client_id'],
        'redirect_uri' => getGoogleRedirectUri(),
        'response_type' => 'code',
        'scope' => 'https://www.googleapis.com/auth/drive',
        'access_type' => 'offline',
        'prompt' => 'select_account consent',
    ];
    $expectedEmail = trim((string)(getenv('GOOGLE_ACCOUNT_EMAIL') ?: ''));
    if ($expectedEmail !== '') {
        $params['login_hint'] = $expectedEmail;
    }
    if ($state !== null) {
        $params['state'] = $state;
    }
    return ($cfg['auth_uri'] ?? 'https://accounts.google.com/o/oauth2/auth') . '?' . http_build_query($params);
}

function gdriveGetAccountEmail(string $token): ?string
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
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
        throw new RuntimeException('Could not verify the connected Google account: ' . $error);
    }
    if ($code < 200 || $code >= 300) {
        throw new RuntimeException('Could not verify the connected Google account (HTTP ' . $code . ').');
    }

    $data = json_decode($resp, true);
    return isset($data['user']['emailAddress']) ? strtolower((string)$data['user']['emailAddress']) : null;
}

function googleHttpPost(string $url, array $postFields): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => http_build_query($postFields),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Content-Type: application/x-www-form-urlencoded'],
    ]);
    $resp = curl_exec($ch);
    $err = curl_error($ch);
    curl_close($ch);

    if ($resp === false) {
        throw new RuntimeException('Google OAuth request failed: ' . $err);
    }
    return json_decode($resp, true) ?: [];
}

function exchangeGoogleCode(PDO $pdo, string $code, bool $storeForMigration = false): array
{
    $cfg = getGoogleOAuthConfig();
    $tokenData = googleHttpPost($cfg['token_uri'] ?? 'https://oauth2.googleapis.com/token', [
        'code' => $code,
        'client_id' => $cfg['client_id'],
        'client_secret' => $cfg['client_secret'],
        'redirect_uri' => getGoogleRedirectUri(),
        'grant_type' => 'authorization_code',
    ]);

    if (empty($tokenData['access_token'])) {
        throw new RuntimeException($tokenData['error_description'] ?? $tokenData['error'] ?? 'Failed to obtain access token.');
    }

    $accountEmail = gdriveGetAccountEmail($tokenData['access_token']);
    $expectedEmail = strtolower(trim((string)(getenv('GOOGLE_ACCOUNT_EMAIL') ?: '')));
    if ($expectedEmail !== '' && $accountEmail !== $expectedEmail) {
        throw new RuntimeException('Authorized Google account does not match GOOGLE_ACCOUNT_EMAIL.');
    }

    $expiresAt = date('Y-m-d H:i:s', time() + (int)($tokenData['expires_in'] ?? 3600) - 60);
    $refreshToken = $tokenData['refresh_token'] ?? null;

    if ($storeForMigration) {
        if ($accountEmail === null) {
            throw new RuntimeException('Google did not return an account email for the authorization.');
        }
        if (empty($refreshToken)) {
            throw new RuntimeException('Google did not issue a refresh token. Reauthorize with offline access before migrating.');
        }
        storeGooglePendingToken($pdo, $expectedEmail !== '' ? $expectedEmail : $accountEmail, [
            'access_token' => $tokenData['access_token'],
            'refresh_token' => $refreshToken,
            'expires_at' => $expiresAt,
            'account_email' => $accountEmail,
        ]);
    } else {
        $pdo->exec('DELETE FROM google_tokens');
        $stmt = $pdo->prepare(
            'INSERT INTO google_tokens (access_token, refresh_token, expires_at) VALUES (?, ?, ?)'
        );
        $stmt->execute([$tokenData['access_token'], $refreshToken, $expiresAt]);
    }

    return $tokenData;
}

function getValidGoogleAccessToken(PDO $pdo, bool $forceRefresh = false): ?string
{
    $row = $pdo->query('SELECT * FROM google_tokens ORDER BY id DESC LIMIT 1')->fetch();
    if (!$forceRefresh && $row && strtotime($row['expires_at']) > time()) {
        return $row['access_token'];
    }

    $refreshToken = $row['refresh_token'] ?? null;
    $usedEnvRefreshToken = false;
    if (empty($refreshToken)) {
        $refreshToken = getenv('GOOGLE_REFRESH_TOKEN') ?: null;
        $usedEnvRefreshToken = !empty($refreshToken);
    }
    if (empty($refreshToken)) {
        return null;
    }

    $cfg = getGoogleOAuthConfig();
    $refreshed = googleHttpPost($cfg['token_uri'] ?? 'https://oauth2.googleapis.com/token', [
        'client_id' => $cfg['client_id'],
        'client_secret' => $cfg['client_secret'],
        'refresh_token' => $refreshToken,
        'grant_type' => 'refresh_token',
    ]);

    if (empty($refreshed['access_token'])) {
        return null;
    }

    $expectedEmail = strtolower(trim((string)(getenv('GOOGLE_ACCOUNT_EMAIL') ?: '')));
    if ($usedEnvRefreshToken && $expectedEmail !== '') {
        $accountEmail = gdriveGetAccountEmail($refreshed['access_token']);
        if ($accountEmail !== $expectedEmail) {
            throw new RuntimeException('GOOGLE_REFRESH_TOKEN belongs to a different Google account than GOOGLE_ACCOUNT_EMAIL.');
        }
    }

    $expiresAt = date('Y-m-d H:i:s', time() + (int)($refreshed['expires_in'] ?? 3600) - 60);
    if ($row) {
        $stmt = $pdo->prepare('UPDATE google_tokens SET access_token = ?, expires_at = ? WHERE id = ?');
        $stmt->execute([$refreshed['access_token'], $expiresAt, $row['id']]);
    } else {
        $stmt = $pdo->prepare('INSERT INTO google_tokens (access_token, refresh_token, expires_at) VALUES (?, ?, ?)');
        $stmt->execute([$refreshed['access_token'], $refreshToken, $expiresAt]);
    }

    return $refreshed['access_token'];
}

function gdriveGetOrCreateRootFolder(string $token, string $name = 'office-drive-manager'): ?string
{
    $escaped = str_replace("'", "\\'", $name);
    $q = urlencode("'root' in parents and mimeType = 'application/vnd.google-apps.folder' and name = '{$escaped}' and trashed = false");
    $url = "https://www.googleapis.com/drive/v3/files?q={$q}&fields=files(id)&pageSize=1";

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        if (!empty($data['files'][0]['id'])) {
            return $data['files'][0]['id'];
        }
    }

    return gdriveCreateFolder($token, $name, null);
}

function gdriveGetOrCreateProjectsFolder(string $token): ?string
{
    $officeId = gdriveGetOrCreateRootFolder($token, 'office-drive-manager');
    if (!$officeId) {
        return null;
    }

    $q = urlencode("'{$officeId}' in parents and mimeType = 'application/vnd.google-apps.folder' and name = 'projects' and trashed = false");
    $url = "https://www.googleapis.com/drive/v3/files?q={$q}&fields=files(id)&pageSize=1";

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        if (!empty($data['files'][0]['id'])) {
            return $data['files'][0]['id'];
        }
    }

    return gdriveCreateFolder($token, 'projects', $officeId);
}

function gdriveShareWithEmail(string $token, string $driveId, string $email, string $role = 'reader'): ?string
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId) . '/permissions?sendNotificationEmail=true');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ],
        CURLOPT_POSTFIELDS => json_encode([
            'type' => 'user',
            'role' => $role,
            'emailAddress' => $email,
        ]),
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        return $data['id'] ?? null;
    }
    return null;
}

function gdriveRemovePermission(string $token, string $driveId, string $permissionId): bool
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId) . '/permissions/' . urlencode($permissionId));
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'DELETE',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $code >= 200 && $code < 300;
}

function gdriveSetPublicAccess(string $token, string $driveId, bool $public): bool
{
    if ($public) {
        $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId) . '/permissions');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $token,
                'Content-Type: application/json',
            ],
            CURLOPT_POSTFIELDS => json_encode([
                'type' => 'anyone',
                'role' => 'reader',
            ]),
        ]);
        curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        return $code >= 200 && $code < 300;
    }

    return gdriveRemovePermission($token, $driveId, 'anyoneWithLink');
}

function gdriveCreateFolder(string $token, string $name, ?string $parentDriveId = null): ?string
{
    $meta = [
        'name' => $name,
        'mimeType' => 'application/vnd.google-apps.folder',
    ];
    if ($parentDriveId) {
        $meta['parents'] = [$parentDriveId];
    }

    $ch = curl_init('https://www.googleapis.com/drive/v3/files?fields=id');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ],
        CURLOPT_POSTFIELDS => json_encode($meta),
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        return $data['id'] ?? null;
    }
    return null;
}

function gdriveUploadFile(string $token, string $localPath, string $fileName, string $mimeType, ?string $parentDriveId = null): ?string
{
    $meta = ['name' => $fileName];
    if ($parentDriveId) {
        $meta['parents'] = [$parentDriveId];
    }

    $boundary = 'fisto_' . uniqid();
    $metaJson = json_encode($meta);
    $fileContent = file_get_contents($localPath);

    $body = "--{$boundary}\r\n"
        . "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        . $metaJson . "\r\n"
        . "--{$boundary}\r\n"
        . "Content-Type: " . ($mimeType ?: 'application/octet-stream') . "\r\n\r\n"
        . $fileContent . "\r\n"
        . "--{$boundary}--";

    $ch = curl_init('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: multipart/related; boundary=' . $boundary,
            'Content-Length: ' . strlen($body),
        ],
        CURLOPT_POSTFIELDS => $body,
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        return $data['id'] ?? null;
    }
    return null;
}

function gdriveDeleteItem(string $token, string $driveId): void
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId));
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'DELETE',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    curl_exec($ch);
    curl_close($ch);
}

function gdriveRenameItem(string $token, string $driveId, string $newName): bool
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId));
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'PATCH',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ],
        CURLOPT_POSTFIELDS => json_encode(['name' => $newName]),
    ]);
    curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $code >= 200 && $code < 300;
}

function gdriveCopyItem(string $token, string $driveId, string $targetParentId): ?string
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId) . '/copy?fields=id');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ],
        CURLOPT_POSTFIELDS => json_encode(['parents' => [$targetParentId]]),
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        return $data['id'] ?? null;
    }
    return null;
}

function gdriveMoveItem(string $token, string $driveId, string $newParentId, ?string $oldParentId = null): bool
{
    $query = 'addParents=' . urlencode($newParentId);
    if ($oldParentId) {
        $query .= '&removeParents=' . urlencode($oldParentId);
    }
    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId) . '?' . $query);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'PATCH',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: application/json',
        ],
        CURLOPT_POSTFIELDS => '{}',
    ]);
    curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $code >= 200 && $code < 300;
}

function gdriveDownloadStream(string $token, string $driveId): void
{
    @set_time_limit(0);
    while (ob_get_level() > 0) {
        @ob_end_flush();
    }
    header('X-Accel-Buffering: no');

    $headers = ['Authorization: Bearer ' . $token];
    $rangeHeader = $_SERVER['HTTP_RANGE'] ?? '';
    if ($rangeHeader !== '') {
        $headers[] = 'Range: ' . $rangeHeader;
    }

    $ch = curl_init('https://www.googleapis.com/drive/v3/files/' . urlencode($driveId) . '?alt=media');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => false,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_WRITEFUNCTION => function ($curl, $data) {
            echo $data;
            flush();
            return strlen($data);
        },
        CURLOPT_HEADERFUNCTION => function ($curl, $headerLine) {
            $trimmed = trim($headerLine);
            if ($trimmed === '') {
                return strlen($headerLine);
            }
            if (preg_match('/^HTTP\/\d(?:\.\d)?\s+206\b/i', $trimmed)) {
                http_response_code(206);
            } elseif (stripos($trimmed, 'Content-Range:') === 0 || stripos($trimmed, 'Content-Length:') === 0) {
                header($trimmed);
            }
            return strlen($headerLine);
        },
    ]);
    curl_exec($ch);
    curl_close($ch);
}

function gdriveListChildren(string $token, string $parentDriveId): array
{
    $q = urlencode("'{$parentDriveId}' in parents and trashed = false");
    $fields = urlencode('files(id,name,mimeType,size,createdTime,modifiedTime,webViewLink,thumbnailLink)');
    $url = "https://www.googleapis.com/drive/v3/files?q={$q}&fields={$fields}&orderBy=folder,name&pageSize=1000";

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        return $data['files'] ?? [];
    }
    return [];
}

function gdriveGetStorageQuota(string $token): ?array
{
    $ch = curl_init('https://www.googleapis.com/drive/v3/about?fields=storageQuota');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token],
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        $data = json_decode($resp, true);
        return $data['storageQuota'] ?? null;
    }
    return null;
}

function gdriveInitResumableUpload(string $token, string $fileName, string $mimeType, ?string $parentDriveId, string $origin): ?string
{
    $meta = ['name' => $fileName];
    if ($parentDriveId) {
        $meta['parents'] = [$parentDriveId];
    }

    $headers = [
        'Authorization: Bearer ' . $token,
        'Content-Type: application/json; charset=UTF-8',
        'X-Upload-Content-Type: ' . ($mimeType ?: 'application/octet-stream'),
    ];
    if ($origin !== '') {
        $headers[] = 'Origin: ' . $origin;
    }

    $ch = curl_init('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable');
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HEADER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_POSTFIELDS => json_encode($meta),
    ]);
    $resp = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($code >= 200 && $code < 300 && $resp) {
        if (preg_match('/^Location:\s*(.+)$/mi', $resp, $m)) {
            return trim($m[1]);
        }
    }
    return null;
}

function gdriveUpdateFileContent(string $token, string $driveId, string $content, string $mimeType = 'text/plain'): bool
{
    $ch = curl_init("https://www.googleapis.com/upload/drive/v3/files/{$driveId}?uploadType=media");
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'PATCH',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_HTTPHEADER => [
            'Authorization: Bearer ' . $token,
            'Content-Type: ' . ($mimeType ?: 'text/plain') . '; charset=UTF-8',
            'Content-Length: ' . strlen($content),
        ],
        CURLOPT_POSTFIELDS => $content,
    ]);
    curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $code >= 200 && $code < 300;
}

