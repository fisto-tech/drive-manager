<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';
require_once dirname(__DIR__) . '/config/google_drive.php';

sendCorsHeaders();
$pdo = getDb();
$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';

if ($method === 'GET' && $action === 'callback') {
    $code = $_GET['code'] ?? '';
    $frontendUrl = getenv('FRONTEND_URL') ?: 'http://localhost:5005';
    if ($code === '') {
        $err = $_GET['error'] ?? 'No authorization code returned.';
        header("Location: {$frontendUrl}/?gdrive=error&msg=" . urlencode($err));
        exit;
    }
    try {
        exchangeGoogleCode($pdo, $code);
        header("Location: {$frontendUrl}/?gdrive=connected");
    } catch (Throwable $e) {
        header("Location: {$frontendUrl}/?gdrive=error&msg=" . urlencode($e->getMessage()));
    }
    exit;
}

$admin = requireSuperadmin();

if ($method === 'GET' && $action === 'status') {
    $row = $pdo->query('SELECT id, expires_at, updated_at FROM google_tokens ORDER BY id DESC LIMIT 1')->fetch();
    $hasEnvToken = !empty(getenv('GOOGLE_REFRESH_TOKEN'));
    jsonResponse([
        'connected' => (bool)$row || $hasEnvToken,
        'updated_at' => $row['updated_at'] ?? null,
    ]);
}

if ($method === 'GET' && $action === 'connect') {
    jsonResponse(['url' => getGoogleAuthUrl()]);
}

if ($method === 'POST' && $action === 'disconnect') {
    $pdo->exec('DELETE FROM google_tokens');
    jsonResponse(['message' => 'Google Drive disconnected.']);
}

jsonResponse(['error' => 'Invalid Google Auth endpoint.'], 404);

