<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';
require_once dirname(__DIR__) . '/config/google_drive.php';
require_once dirname(__DIR__) . '/config/google_migration.php';

sendCorsHeaders();
$pdo = getDb();
$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';

if ($method === 'GET' && $action === 'callback') {
    startAppSession();
    $code = $_GET['code'] ?? '';
    $frontendUrl = getenv('FRONTEND_URL') ?: 'http://localhost:5005';
    $state = (string)($_GET['state'] ?? '');
    $expectedState = (string)($_SESSION['google_oauth_state'] ?? '');
    $oauthMode = (string)($_SESSION['google_oauth_mode'] ?? '');
    unset($_SESSION['google_oauth_state'], $_SESSION['google_oauth_mode']);
    if ($expectedState === '' || $state === '' || $oauthMode !== 'migration' || !hash_equals($expectedState, $state)) {
        header("Location: {$frontendUrl}/?gdrive=error&msg=" . urlencode('Google authorization state validation failed.'));
        exit;
    }

    if ($code === '') {
        $err = $_GET['error'] ?? 'No authorization code returned.';
        header("Location: {$frontendUrl}/?gdrive=error&msg=" . urlencode($err));
        exit;
    }
    try {
        exchangeGoogleCode($pdo, $code, $oauthMode === 'migration');
        header("Location: {$frontendUrl}/?gdrive=authorized");
    } catch (Throwable $e) {
        header("Location: {$frontendUrl}/?gdrive=error&msg=" . urlencode($e->getMessage()));
    }
    exit;
}

$admin = requireSuperadmin();

if ($method === 'GET' && $action === 'status') {
    $row = $pdo->query('SELECT id, expires_at, updated_at FROM google_tokens ORDER BY id DESC LIMIT 1')->fetch();
    $token = getValidGoogleAccessToken($pdo);
    $accountEmail = $token ? gdriveGetAccountEmail($token) : null;
    $expectedEmail = strtolower(trim((string)(getenv('GOOGLE_ACCOUNT_EMAIL') ?: '')));
    $migrationStatus = null;
    $pendingAccountEmail = null;
    $migrationTable = $pdo->query("SHOW TABLES LIKE 'google_drive_migrations'")->fetchColumn();
    if ($migrationTable) {
        $migrationStmt = $pdo->prepare(
            'SELECT status FROM google_drive_migrations WHERE target_email = ? LIMIT 1'
        );
        $migrationStmt->execute([$expectedEmail]);
        $migrationStatus = $migrationStmt->fetchColumn() ?: null;
    }
    $pendingTable = $pdo->query("SHOW TABLES LIKE 'google_drive_pending_tokens'")->fetchColumn();
    if ($pendingTable) {
        $pendingStmt = $pdo->prepare(
            'SELECT target_email FROM google_drive_pending_tokens WHERE target_email = ? LIMIT 1'
        );
        $pendingStmt->execute([$expectedEmail]);
        $pendingAccountEmail = $pendingStmt->fetchColumn() ?: null;
    }

    jsonResponse([
        'connected' => (bool)$token,
        'account_email' => $accountEmail,
        'pending_account_email' => $pendingAccountEmail,
        'expected_email' => $expectedEmail ?: null,
        'pending_account_matches' => $pendingAccountEmail !== null && $pendingAccountEmail === $expectedEmail,
        'migration_status' => $migrationStatus,
        'updated_at' => $row['updated_at'] ?? null,
    ]);
}

if ($method === 'GET' && $action === 'connect') {
    $state = bin2hex(random_bytes(32));
    $_SESSION['google_oauth_state'] = $state;
    $_SESSION['google_oauth_mode'] = 'migration';
    jsonResponse(['url' => getGoogleAuthUrl($state)]);
}

if ($method === 'POST' && $action === 'disconnect') {
    if ($pdo->query("SHOW TABLES LIKE 'google_drive_migrations'")->fetchColumn()) {
        $inProgress = $pdo->prepare(
            "SELECT id FROM google_drive_migrations WHERE status = 'in_progress' LIMIT 1"
        );
        $inProgress->execute();
        if ($inProgress->fetchColumn()) {
            jsonResponse(['error' => 'Cannot disconnect while a Google Drive migration is in progress.'], 409);
        }
    }
    $pdo->exec('DELETE FROM google_tokens');
    if ($pdo->query("SHOW TABLES LIKE 'google_drive_pending_tokens'")->fetchColumn()) {
        $pdo->exec('DELETE FROM google_drive_pending_tokens');
    }
    jsonResponse(['message' => 'Google Drive disconnected.']);
}

if ($method === 'POST' && $action === 'migrate') {
    $targetEmail = strtolower(trim((string)(getenv('GOOGLE_ACCOUNT_EMAIL') ?: '')));
    if ($targetEmail === '') {
        jsonResponse(['error' => 'Set GOOGLE_ACCOUNT_EMAIL to the intended target account before migrating.'], 400);
    }

    $lockName = 'drive_migration_' . substr(hash('sha256', $targetEmail), 0, 48);
    $lockStmt = $pdo->prepare('SELECT GET_LOCK(?, 0)');
    $lockStmt->execute([$lockName]);
    if ((int)$lockStmt->fetchColumn() !== 1) {
        jsonResponse(['error' => 'A Google Drive migration is already running. Wait for it to finish before retrying.'], 409);
    }

    try {
        $result = migrateGoogleDriveAccount($pdo, $targetEmail);
    } finally {
        $releaseLock = $pdo->prepare('SELECT RELEASE_LOCK(?)');
        $releaseLock->execute([$lockName]);
    }
    jsonResponse($result);
}

jsonResponse(['error' => 'Invalid Google Auth endpoint.'], 404);

