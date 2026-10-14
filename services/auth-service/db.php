<?php
/**
 * db.php - Quản lý kết nối cơ sở dữ liệu PostgreSQL qua PDO thuần
 * và tự động chạy schema / seed dữ liệu khi service khởi động.
 * 
 * Tuân thủ yêu cầu:
 * - Không dùng framework hay ORM.
 * - PDO với ATTR_EMULATE_PREPARES = false, ERRMODE_EXCEPTION.
 * - Cơ chế thử lại kết nối (retry loop) khi khởi động.
 * - Chạy schema và seed dữ liệu idempotent (ON CONFLICT DO NOTHING).
 * - Cho phép ghi đè email seed qua biến môi trường.
 * - Đặt lại sequence sau khi seed để user mới có id > 6.
 */

class Database {
    private static ?PDO $pdo = null;
    private static bool $initialized = false;

    /**
     * Lấy kết nối PDO (Singleton cho mỗi tiến trình worker).
     * Có cơ chế thử lại nhiều lần nếu cơ sở dữ liệu chưa sẵn sàng.
     */
    public static function getConnection(): PDO {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        $host = getenv('DB_HOST') ?: 'postgres';
        $port = getenv('DB_PORT') ?: '5432';
        $dbName = getenv('DB_NAME') ?: (getenv('AUTH_DB_NAME') ?: 'auth_db');
        $user = getenv('DB_USER') ?: (getenv('AUTH_DB_USER') ?: 'auth_user');
        $pass = getenv('DB_PASSWORD') ?: (getenv('AUTH_DB_PASSWORD') ?: '');

        $dsn = "pgsql:host={$host};port={$port};dbname={$dbName};";

        $maxRetries = 10;
        $delaySeconds = 2;

        for ($attempt = 1; $attempt <= $maxRetries; $attempt++) {
            try {
                $pdo = new PDO($dsn, $user, $pass, [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES => false,
                ]);

                error_log(sprintf("[DB] Kết nối thành công tới %s@%s:%s/%s (lần thử %d)", $user, $host, $port, $dbName, $attempt));
                self::$pdo = $pdo;

                // Tự động khởi tạo schema và seed dữ liệu nếu chưa khởi tạo trong worker
                self::ensureInitialized($pdo);

                return self::$pdo;
            } catch (PDOException $e) {
                error_log(sprintf("[DB] Lỗi kết nối lần %d/%d: %s. Thử lại sau %d giây...", $attempt, $maxRetries, $e->getMessage(), $delaySeconds));
                if ($attempt === $maxRetries) {
                    throw $e;
                }
                sleep($delaySeconds);
            }
        }

        throw new RuntimeException("Không thể kết nối cơ sở dữ liệu sau $maxRetries lần thử.");
    }

    /**
     * Đảm bảo schema và seed dữ liệu được nạp vào DB (idempotent).
     */
    private static function ensureInitialized(PDO $pdo): void {
        if (self::$initialized) {
            return;
        }

        // 1. Thực thi schema.sql để tạo bảng và index
        $schemaPath = __DIR__ . '/db/schema.sql';
        if (file_exists($schemaPath)) {
            $schemaSql = file_get_contents($schemaPath);
            if (!empty(trim($schemaSql))) {
                $pdo->exec($schemaSql);
            }
        }

        // 2. Nạp dữ liệu seed chuẩn theo docs/seed-data.md
        // Mật khẩu chung là 123456, được băm bằng bcrypt (password_hash)
        $seedPassword = '123456';
        $passwordHash = password_hash($seedPassword, PASSWORD_BCRYPT);

        // Đọc email cấu hình từ biến môi trường nếu có
        $guest1Email = getenv('SEED_GUEST1_EMAIL') ?: 'guest1@example.com';
        $guest2Email = getenv('SEED_GUEST2_EMAIL') ?: 'guest2@example.com';
        $guest3Email = getenv('SEED_GUEST3_EMAIL') ?: 'guest3@example.com';

        $seeds = [
            [
                'id' => 1,
                'username' => 'admin',
                'full_name' => 'Hệ Thống Admin',
                'phone' => '0900000001',
                'email' => 'admin@hotelbooking.local',
                'role' => 'ADMIN',
            ],
            [
                'id' => 2,
                'username' => 'partner1',
                'full_name' => 'Đối Tác Khách Sạn 1',
                'phone' => '0900000002',
                'email' => 'partner1@example.com',
                'role' => 'PARTNER',
            ],
            [
                'id' => 3,
                'username' => 'partner2',
                'full_name' => 'Đối Tác Khách Sạn 2',
                'phone' => '0900000003',
                'email' => 'partner2@example.com',
                'role' => 'PARTNER',
            ],
            [
                'id' => 4,
                'username' => 'guest1',
                'full_name' => 'Khách Hàng 1',
                'phone' => '0900000004',
                'email' => $guest1Email,
                'role' => 'GUEST',
            ],
            [
                'id' => 5,
                'username' => 'guest2',
                'full_name' => 'Khách Hàng 2',
                'phone' => '0900000005',
                'email' => $guest2Email,
                'role' => 'GUEST',
            ],
            [
                'id' => 6,
                'username' => 'guest3',
                'full_name' => 'Khách Hàng 3',
                'phone' => '0900000006',
                'email' => $guest3Email,
                'role' => 'GUEST',
            ],
        ];

        // Câu lệnh INSERT idempotent với ON CONFLICT (id) DO NOTHING
        $stmt = $pdo->prepare("
            INSERT INTO users (id, username, password_hash, full_name, phone, email, role)
            VALUES (:id, :username, :password_hash, :full_name, :phone, :email, :role)
            ON CONFLICT (id) DO NOTHING
        ");

        foreach ($seeds as $u) {
            $stmt->execute([
                ':id' => $u['id'],
                ':username' => $u['username'],
                ':password_hash' => $passwordHash,
                ':full_name' => $u['full_name'],
                ':phone' => $u['phone'],
                ':email' => $u['email'],
                ':role' => $u['role'],
            ]);
        }

        // 3. Đặt lại sequence id để user tạo mới tiếp theo có id lớn hơn 6
        $pdo->exec("SELECT setval(pg_get_serial_sequence('users', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM users), 6))");

        self::$initialized = true;
        error_log("[DB] Khởi tạo schema và seed hoàn tất thành công (id sequence đã được đặt lại > 6).");
    }
}
