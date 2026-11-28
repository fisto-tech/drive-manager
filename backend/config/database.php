<?php

declare(strict_types=1);

require_once __DIR__ . '/env.php';

function getDb(): PDO
{
    static $pdo = null;
    if ($pdo !== null) {
        return $pdo;
    }

    $host = getenv('DB_HOST') ?: '';
    $port = getenv('DB_PORT') ?: '3306';
    $dbName = getenv('DB_NAME') ?: '';
    $user = getenv('DB_USER') ?: '';
    $pass = getenv('DB_PASS') !== false ? (string)getenv('DB_PASS') : '';

    if ($host === '' || $dbName === '' || $user === '') {
        throw new RuntimeException('Database configuration missing. Set DB_HOST, DB_NAME, DB_USER, and DB_PASS in backend/.env.');
    }

    $dsn = "mysql:host={$host};port={$port};dbname={$dbName};charset=utf8mb4";
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_PERSISTENT => true,
    ];

    $pdo = new PDO($dsn, $user, $pass, $options);
    return $pdo;
}
