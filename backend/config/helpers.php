<?php

declare(strict_types=1);

define('STORAGE_ROOT', dirname(__DIR__) . DIRECTORY_SEPARATOR . 'storage');

set_exception_handler(function (Throwable $e): void {
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
    }
    echo json_encode(['error' => $e->getMessage()], JSON_UNESCAPED_UNICODE);
    exit;
});

function sendCorsHeaders(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? 'http://localhost:5173';
    header("Access-Control-Allow-Origin: {$origin}");
    header('Access-Control-Allow-Credentials: true');
    header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');

    if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

function startAppSession(): void
{
    if (session_status() === PHP_SESSION_NONE) {
        session_set_cookie_params([
            'lifetime' => 86400 * 7,
            'path' => '/',
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        session_start();
    }
}

function jsonResponse(array $data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function getJsonInput(): array
{
    $raw = file_get_contents('php://input');
    if (!$raw) {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function requireAuth(): array
{
    startAppSession();
    if (empty($_SESSION['user'])) {
        jsonResponse(['error' => 'Unauthorized. Please log in.'], 401);
    }
    return $_SESSION['user'];
}

function requireSuperadmin(): array
{
    $user = requireAuth();
    if ($user['role'] !== 'superadmin') {
        jsonResponse(['error' => 'Forbidden. Superadmin access required.'], 403);
    }
    return $user;
}

function sanitizeSegment(string $name): string
{
    $clean = preg_replace('/[^a-zA-Z0-9._-]/', '_', trim($name));
    $clean = trim($clean, '._');
    return $clean !== '' ? $clean : 'folder';
}

function ensureStorageDir(string $relativePath): string
{
    if (!is_dir(STORAGE_ROOT)) {
        mkdir(STORAGE_ROOT, 0775, true);
    }
    $fullPath = STORAGE_ROOT . DIRECTORY_SEPARATOR . str_replace(['/', '\\'], DIRECTORY_SEPARATOR, $relativePath);
    if (!is_dir($fullPath)) {
        mkdir($fullPath, 0775, true);
    }
    return $fullPath;
}

function userCanAccessFolder(PDO $pdo, array $user, int $folderId): ?array
{
    $stmt = $pdo->prepare('SELECT * FROM folders WHERE id = ?');
    $stmt->execute([$folderId]);
    $folder = $stmt->fetch();
    if (!$folder) {
        return null;
    }

    if ($user['role'] === 'superadmin') {
        return $folder;
    }

    if ((int)$folder['owner_id'] === (int)$user['id'] || !empty($folder['visible_to_all'])) {
        return $folder;
    }

    // Check 'all' permission for this folder's owner
    $permAll = $pdo->prepare(
        "SELECT 1 FROM folder_permissions 
         WHERE granted_to_user_id = ? AND target_owner_id = ? AND access_type = 'all' LIMIT 1"
    );
    $permAll->execute([$user['id'], $folder['owner_id']]);
    if ($permAll->fetchColumn()) {
        return $folder;
    }

    // Check 'specific' permission or 'visible_to_all' on this folder or any ancestor folder
    $currentId = $folderId;
    while ($currentId !== null) {
        $permSpec = $pdo->prepare(
            "SELECT 1 FROM folder_permissions 
             WHERE granted_to_user_id = ? AND folder_id = ? AND access_type = 'specific' LIMIT 1"
        );
        $permSpec->execute([$user['id'], $currentId]);
        if ($permSpec->fetchColumn()) {
            return $folder;
        }

        $parentStmt = $pdo->prepare('SELECT parent_id, visible_to_all FROM folders WHERE id = ?');
        $parentStmt->execute([$currentId]);
        $row = $parentStmt->fetch();
        if (!$row) {
            break;
        }
        if ($currentId !== $folderId && !empty($row['visible_to_all'])) {
            return $folder;
        }
        $currentId = $row['parent_id'] !== null ? (int)$row['parent_id'] : null;
    }

    if (userHasDescendantAccess($pdo, (int)$user['id'], $folderId)) {
        $folder['_partial_parent'] = true;
        return $folder;
    }

    return null;
}

function userHasDescendantAccess(PDO $pdo, int $userId, int $folderId): bool
{
    $frontier = [$folderId];
    $visited = [$folderId => true];
    while (!empty($frontier)) {
        $placeholders = implode(',', array_fill(0, count($frontier), '?'));
        $stmt = $pdo->prepare("SELECT id, visible_to_all FROM folders WHERE parent_id IN ($placeholders)");
        $stmt->execute($frontier);
        $children = $stmt->fetchAll();
        if (empty($children)) {
            return false;
        }
        $nextIds = [];
        foreach ($children as $ch) {
            $cid = (int)$ch['id'];
            if (!empty($ch['visible_to_all'])) {
                return true;
            }
            if (empty($visited[$cid])) {
                $visited[$cid] = true;
                $nextIds[] = $cid;
            }
        }
        if (empty($nextIds)) {
            return false;
        }
        $ph = implode(',', array_fill(0, count($nextIds), '?'));
        $permStmt = $pdo->prepare(
            "SELECT 1 FROM folder_permissions
             WHERE granted_to_user_id = ? AND access_type = 'specific' AND folder_id IN ($ph)
             LIMIT 1"
        );
        $permStmt->execute(array_merge([$userId], $nextIds));
        if ($permStmt->fetch()) {
            return true;
        }
        $frontier = $nextIds;
    }
    return false;
}

