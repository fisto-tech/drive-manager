<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';
require_once dirname(__DIR__) . '/config/google_drive.php';

sendCorsHeaders();
startAppSession();

$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';
$pdo = getDb();

if ($method === 'POST' && $action === 'login') {
    $input = getJsonInput();
    $username = trim((string)($input['username'] ?? ''));
    $password = (string)($input['password'] ?? '');

    if ($username === '' || $password === '') {
        jsonResponse(['error' => 'Username and password are required.'], 400);
    }

    $stmt = $pdo->prepare('SELECT id, name, username, password_hash, role, root_folder, status FROM users WHERE username = ? LIMIT 1');
    $stmt->execute([$username]);
    $user = $stmt->fetch();

    if (!$user || !password_verify($password, $user['password_hash'])) {
        jsonResponse(['error' => 'Invalid username or password.'], 401);
    }
    if (($user['status'] ?? 'active') === 'inactive') {
        jsonResponse(['error' => 'Your account is inactive. Please contact Superadmin.'], 403);
    }

    unset($user['password_hash']);
    $_SESSION['user'] = $user;

    // Force-refresh Google Drive access token on login for a fresh 1-hour window
    try {
        getValidGoogleAccessToken($pdo, true);
    } catch (Throwable $e) {
        // Non-fatal: login still succeeds
    }

    jsonResponse(['user' => $user]);
}

if ($method === 'POST' && $action === 'logout') {
    $_SESSION = [];
    session_destroy();
    jsonResponse(['message' => 'Logged out.']);
}

if ($method === 'GET' && $action === 'me') {
    if (empty($_SESSION['user']['id'])) {
        jsonResponse(['user' => null]);
    }

    $stmt = $pdo->prepare('SELECT id, name, username, role, root_folder, status FROM users WHERE id = ? LIMIT 1');
    $stmt->execute([$_SESSION['user']['id']]);
    $user = $stmt->fetch();

    if (!$user || ($user['status'] ?? 'active') === 'inactive') {
        $_SESSION = [];
        session_destroy();
        jsonResponse(['user' => null]);
    }

    $_SESSION['user'] = $user;
    jsonResponse(['user' => $user]);
}

jsonResponse(['error' => 'Invalid auth endpoint.'], 404);

