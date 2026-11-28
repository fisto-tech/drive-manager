<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/config/database.php';

$pdo = getDb();

$queries = [
    "CREATE TABLE IF NOT EXISTS `users` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `name` VARCHAR(120) NOT NULL,
      `username` VARCHAR(80) NOT NULL UNIQUE,
      `password_hash` VARCHAR(255) NOT NULL,
      `role` ENUM('superadmin', 'employee') NOT NULL DEFAULT 'employee',
      `root_folder` VARCHAR(200) DEFAULT NULL,
      `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `folders` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `name` VARCHAR(255) NOT NULL,
      `parent_id` INT DEFAULT NULL,
      `owner_id` INT NOT NULL,
      `disk_path` VARCHAR(500) NOT NULL,
      `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (`parent_id`) REFERENCES `folders`(`id`) ON DELETE CASCADE,
      FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `files` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `name` VARCHAR(255) NOT NULL,
      `folder_id` INT NOT NULL,
      `owner_id` INT NOT NULL,
      `size` BIGINT NOT NULL DEFAULT 0,
      `mime_type` VARCHAR(150) DEFAULT 'application/octet-stream',
      `disk_path` VARCHAR(500) NOT NULL,
      `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON DELETE CASCADE,
      FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `folder_permissions` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `target_owner_id` INT NOT NULL,
      `folder_id` INT DEFAULT NULL,
      `granted_to_user_id` INT NOT NULL,
      `access_type` ENUM('all', 'specific') NOT NULL DEFAULT 'specific',
      `created_by` INT NOT NULL,
      `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (`target_owner_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
      FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON DELETE CASCADE,
      FOREIGN KEY (`granted_to_user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
      FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE CASCADE
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `google_tokens` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `access_token` TEXT NOT NULL,
      `refresh_token` TEXT DEFAULT NULL,
      `expires_at` DATETIME NOT NULL,
      `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `file_permissions` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `gdrive_file_id` VARCHAR(128) NOT NULL,
      `owner_id` INT NOT NULL,
      `granted_to_user_id` INT NOT NULL,
      `created_by` INT NOT NULL,
      `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY `uniq_file_user` (`gdrive_file_id`, `granted_to_user_id`)
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `file_visibility` (
      `gdrive_file_id` VARCHAR(128) PRIMARY KEY,
      `visible_to_all` TINYINT(1) NOT NULL DEFAULT 1
    ) ENGINE=InnoDB",

    "CREATE TABLE IF NOT EXISTS `gdrive_email_shares` (
      `id` INT AUTO_INCREMENT PRIMARY KEY,
      `gdrive_id` VARCHAR(128) NOT NULL,
      `email` VARCHAR(190) NOT NULL,
      `gdrive_permission_id` VARCHAR(128) DEFAULT NULL,
      `created_by` INT NOT NULL,
      `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY `uniq_gdrive_email` (`gdrive_id`, `email`)
    ) ENGINE=InnoDB",

    "INSERT INTO `users` (`name`, `username`, `password_hash`, `role`, `root_folder`)
     SELECT 'Super Admin', 'admin', '\$2y\$10\$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi', 'superadmin', NULL
     WHERE NOT EXISTS (SELECT 1 FROM `users` WHERE `username` = 'admin')",
];

foreach ($queries as $sql) {
    $pdo->exec($sql);
}

$alterQueries = [
    "ALTER TABLE `folders` ADD COLUMN IF NOT EXISTS `gdrive_id` VARCHAR(128) DEFAULT NULL",
    "ALTER TABLE `files` ADD COLUMN IF NOT EXISTS `gdrive_id` VARCHAR(128) DEFAULT NULL",
    "ALTER TABLE `users` ADD COLUMN IF NOT EXISTS `designation` VARCHAR(100) DEFAULT NULL",
    "ALTER TABLE `folders` ADD COLUMN IF NOT EXISTS `visible_to_all` TINYINT(1) NOT NULL DEFAULT 0",
    "ALTER TABLE `folders` ADD COLUMN IF NOT EXISTS `public_link` TINYINT(1) NOT NULL DEFAULT 0",
    "ALTER TABLE `file_visibility` ADD COLUMN IF NOT EXISTS `public_link` TINYINT(1) NOT NULL DEFAULT 0",
];
foreach ($alterQueries as $sql) {
    try {
        $pdo->exec($sql);
    } catch (Throwable $e) {
        // Ignore if column already exists on older MySQL versions
    }
}

$adminHash = password_hash('admin123', PASSWORD_BCRYPT);
$stmt = $pdo->prepare("UPDATE `users` SET `password_hash` = ? WHERE `username` = 'admin'");
$stmt->execute([$adminHash]);

echo "Migration complete. Tables created and superadmin seeded.\n";

