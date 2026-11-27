<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';
require_once dirname(__DIR__) . '/config/helpers.php';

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

    $stmt = $pdo->prepare('SELECT id, name, username, password_hash, role, root_folder FROM users WHERE username = ? LIMIT 1');
    $stmt->execute([$username]);
    $user = $stmt->fetch();

    if (!$user || !password_verify($password, $user['password_hash'])) {
        jsonResponse(['error' => 'Invalid username or password.'], 401);
    }

    unset($user['password_hash']);
    $_SESSION['user'] = $user;

    jsonResponse(['user' => $user]);
}

if ($method === 'POST' && $action === 'logout') {
    $_SESSION = [];
    session_destroy();
    jsonResponse(['message' => 'Logged out.']);
}

if ($method === 'GET' && $action === 'me') {
    if (empty($_SESSION['user'])) {
        jsonResponse(['user' => null]);
    }
    jsonResponse(['user' => $_SESSION['user']]);
}

jsonResponse(['error' => 'Invalid auth endpoint.'], 404);

