<?php
/**
 * router.php - Router thuần và bộ điều phối request cho auth-service
 * 
 * Khởi chạy bằng PHP built-in server:
 * php -S 0.0.0.0:8001 router.php
 * 
 * Tuân thủ yêu cầu:
 * - KHÔNG dùng framework hoặc thư viện ngoài.
 * - Tuân thủ tuyệt đối docs/api-contract.md.
 * - Ghi log mỗi request kèm X-Request-ID.
 * - Tuyệt đối không log mật khẩu hoặc token.
 * - Xử lý timing attack trong đăng nhập bằng dummy hash.
 * - Bắt lỗi unique_violation trực tiếp khi tạo partner.
 */

declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors', '1');

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/jwt.php';

// ==============================================================================
// Tiện ích gửi phản hồi HTTP JSON & Error
// ==============================================================================

function send_json(int $status, array $data, ?string $requestId = null): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    if ($requestId) {
        header('X-Request-ID: ' . $requestId);
    }
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function send_error(int $status, string $code, string $message, array $details = [], ?string $requestId = null): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    if ($requestId) {
        header('X-Request-ID: ' . $requestId);
    }
    // details luôn là đối tượng JSON {}, ngay cả khi mảng rỗng trong PHP
    echo json_encode([
        'error' => $message,
        'code' => $code,
        'details' => empty($details) ? (object)[] : $details,
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

// ==============================================================================
// Xử lý thông tin request & X-Request-ID
// ==============================================================================

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uri = $_SERVER['REQUEST_URI'] ?? '/';
$path = parse_url($uri, PHP_URL_PATH);

// Lấy hoặc sinh mới X-Request-ID
$requestId = $_SERVER['HTTP_X_REQUEST_ID'] ?? '';
if (empty($requestId)) {
    try {
        $requestId = bin2hex(random_bytes(16));
    } catch (Exception $e) {
        $requestId = uniqid('req_', true);
    }
}

$startTime = microtime(true);

// Đăng ký ghi log request an toàn khi hoàn tất (không bao giờ log mật khẩu hay token)
register_shutdown_function(function() use ($method, $path, $requestId, $startTime) {
    $statusCode = http_response_code();
    $durationMs = round((microtime(true) - $startTime) * 1000, 2);
    error_log(sprintf("[%s] [%s] %s %s -> HTTP %d (%.2f ms)", date('c'), $requestId, $method, $path, $statusCode, $durationMs));
});

// ==============================================================================
// Định tuyến yêu cầu (Routing)
// ==============================================================================

try {
    // 1. GET /health
    if ($method === 'GET' && $path === '/health') {
        send_json(200, [
            'status' => 'ok',
            'service' => 'auth-service',
        ], $requestId);
    }

    // 2. POST /auth/login
    if ($method === 'POST' && $path === '/auth/login') {
        $rawInput = file_get_contents('php://input');
        $body = json_decode($rawInput, true);

        if (!is_array($body) || json_last_error() !== JSON_ERROR_NONE) {
            send_error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu phải là JSON hợp lệ', [], $requestId);
        }

        $username = trim($body['username'] ?? '');
        $password = $body['password'] ?? '';

        if ($username === '' || !is_string($password) || $password === '') {
            send_error(400, 'VALIDATION_ERROR', 'Tên đăng nhập và mật khẩu không được để trống', [], $requestId);
        }

        $pdo = Database::getConnection();
        $stmt = $pdo->prepare("SELECT id, username, password_hash, full_name, phone, email, role FROM users WHERE username = :username");
        $stmt->execute([':username' => $username]);
        $user = $stmt->fetch();

        // Chống timing attack: Khi username không tồn tại, vẫn chạy password_verify với một hash giả
        // để thời gian phản hồi giữa user tồn tại và không tồn tại là như nhau, không làm lộ danh tính.
        $dummyHash = '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2';

        $isValidPassword = false;
        if ($user) {
            $isValidPassword = password_verify($password, $user['password_hash']);
        } else {
            password_verify($password, $dummyHash);
        }

        // Cả sai username và sai password đều trả CÙNG một thông điệp lỗi (401 INVALID_CREDENTIALS)
        if (!$user || !$isValidPassword) {
            send_error(401, 'INVALID_CREDENTIALS', 'Tên đăng nhập hoặc mật khẩu không chính xác', [], $requestId);
        }

        // Tạo JWT
        $jwtSecret = getenv('JWT_SECRET');
        if (empty($jwtSecret)) {
            throw new RuntimeException("Chưa cấu hình biến môi trường JWT_SECRET.");
        }

        $now = time();
        $expiresIn = 7200; // 2 giờ
        $payload = [
            'sub' => (int)$user['id'],
            'role' => $user['role'],
            'iat' => $now,
            'exp' => $now + $expiresIn,
        ];

        $token = jwt_create($payload, $jwtSecret);

        send_json(200, [
            'token' => $token,
            'expiresIn' => $expiresIn,
            'user' => [
                'id' => (int)$user['id'],
                'username' => $user['username'],
                'fullName' => $user['full_name'],
                'role' => $user['role'],
            ],
        ], $requestId);
    }

    // 3. GET /users/me
    if ($method === 'GET' && $path === '/users/me') {
        $userIdHeader = $_SERVER['HTTP_X_USER_ID'] ?? '';
        $userRoleHeader = $_SERVER['HTTP_X_USER_ROLE'] ?? '';

        if (empty($userIdHeader) || !ctype_digit((string)$userIdHeader) || (int)$userIdHeader <= 0 || empty($userRoleHeader)) {
            send_error(401, 'UNAUTHORIZED', 'Thiếu hoặc sai thông tin xác thực', [], $requestId);
        }

        $pdo = Database::getConnection();
        $stmt = $pdo->prepare("SELECT id, username, full_name, phone, email, role FROM users WHERE id = :id");
        $stmt->execute([':id' => (int)$userIdHeader]);
        $user = $stmt->fetch();

        if (!$user) {
            send_error(401, 'UNAUTHORIZED', 'Người dùng không tồn tại hoặc phiên đăng nhập không hợp lệ', [], $requestId);
        }

        send_json(200, [
            'id' => (int)$user['id'],
            'username' => $user['username'],
            'fullName' => $user['full_name'],
            'phone' => $user['phone'],
            'email' => $user['email'],
            'role' => $user['role'],
        ], $requestId);
    }

    // 4. POST /admin/partners
    if ($method === 'POST' && $path === '/admin/partners') {
        $userIdHeader = $_SERVER['HTTP_X_USER_ID'] ?? '';
        $userRoleHeader = $_SERVER['HTTP_X_USER_ROLE'] ?? '';

        if (empty($userIdHeader) || !ctype_digit((string)$userIdHeader) || (int)$userIdHeader <= 0 || empty($userRoleHeader)) {
            send_error(401, 'UNAUTHORIZED', 'Thiếu hoặc sai thông tin xác thực', [], $requestId);
        }

        // Chỉ ADMIN mới có quyền tạo tài khoản PARTNER
        if ($userRoleHeader !== 'ADMIN') {
            send_error(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này', [], $requestId);
        }

        $rawInput = file_get_contents('php://input');
        $body = json_decode($rawInput, true);

        if (!is_array($body) || json_last_error() !== JSON_ERROR_NONE) {
            send_error(400, 'VALIDATION_ERROR', 'Dữ liệu yêu cầu phải là JSON hợp lệ', [], $requestId);
        }

        // Kiểm tra các trường bắt buộc
        $requiredFields = ['username', 'password', 'fullName', 'phone', 'email'];
        $missingFields = [];
        foreach ($requiredFields as $field) {
            if (!isset($body[$field]) || !is_string($body[$field])) {
                $missingFields[$field] = "Trường {$field} là bắt buộc và phải là chuỗi ký tự.";
            }
        }
        if (!empty($missingFields)) {
            send_error(400, 'VALIDATION_ERROR', 'Thiếu trường bắt buộc hoặc sai kiểu dữ liệu', $missingFields, $requestId);
        }

        $username = trim($body['username']);
        $password = $body['password'];
        $fullName = trim($body['fullName']);
        $phone = trim($body['phone']);
        $email = trim($body['email']);

        // Xác thực định dạng theo docs/api-contract.md:
        // - username 3-50 ký tự (chữ, số, _)
        // - password >= 6 ký tự
        // - fullName 1-100 ký tự
        // - phone 9-11 chữ số
        // - email đúng định dạng
        $fieldErrors = [];
        if (!preg_match('/^[a-zA-Z0-9_]{3,50}$/', $username)) {
            $fieldErrors['username'] = 'Tên đăng nhập phải từ 3 đến 50 ký tự, chỉ gồm chữ cái, số và dấu gạch dưới (_).';
        }
        if (mb_strlen($password, 'UTF-8') < 6) {
            $fieldErrors['password'] = 'Mật khẩu phải có độ dài tối thiểu từ 6 ký tự.';
        }
        if (mb_strlen($fullName, 'UTF-8') < 1 || mb_strlen($fullName, 'UTF-8') > 100) {
            $fieldErrors['fullName'] = 'Họ tên phải từ 1 đến 100 ký tự.';
        }
        if (!preg_match('/^[0-9]{9,11}$/', $phone)) {
            $fieldErrors['phone'] = 'Số điện thoại phải gồm 9 đến 11 chữ số.';
        }
        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 255) {
            $fieldErrors['email'] = 'Địa chỉ email không đúng định dạng.';
        }

        if (!empty($fieldErrors)) {
            send_error(422, 'VALIDATION_ERROR', 'Dữ liệu không hợp lệ', $fieldErrors, $requestId);
        }

        // Băm mật khẩu bằng bcrypt
        $passwordHash = password_hash($password, PASSWORD_BCRYPT);
        $pdo = Database::getConnection();

        try {
            // Chèn trực tiếp và bắt lỗi unique_violation, không tra cứu trước
            $stmt = $pdo->prepare("
                INSERT INTO users (username, password_hash, full_name, phone, email, role)
                VALUES (:username, :password_hash, :full_name, :phone, :email, 'PARTNER')
                RETURNING id, username, full_name, phone, email, role
            ");
            $stmt->execute([
                ':username' => $username,
                ':password_hash' => $passwordHash,
                ':full_name' => $fullName,
                ':phone' => $phone,
                ':email' => $email,
            ]);
            $newUser = $stmt->fetch();

            send_json(201, [
                'id' => (int)$newUser['id'],
                'username' => $newUser['username'],
                'fullName' => $newUser['full_name'],
                'phone' => $newUser['phone'],
                'email' => $newUser['email'],
                'role' => $newUser['role'],
            ], $requestId);
        } catch (PDOException $e) {
            $isUniqueViolation = ($e->getCode() === '23505' || ($e->errorInfo[0] ?? '') === '23505');
            if ($isUniqueViolation) {
                $errorMsg = $e->getMessage();
                if (stripos($errorMsg, 'username') !== false || stripos($errorMsg, 'uq_users_username') !== false) {
                    send_error(409, 'USERNAME_EXISTS', 'Tên đăng nhập đã tồn tại', [], $requestId);
                }
                if (stripos($errorMsg, 'email') !== false || stripos($errorMsg, 'uq_users_email') !== false) {
                    send_error(409, 'EMAIL_EXISTS', 'Email đã tồn tại', [], $requestId);
                }
                send_error(409, 'CONFLICT', 'Dữ liệu bị trùng lặp', [], $requestId);
            }
            throw $e;
        }
    }

    // 5. GET /internal/users/{id}
    if ($method === 'GET' && preg_match('#^/internal/users/([0-9]+)$#', $path, $matches)) {
        $internalKeyHeader = $_SERVER['HTTP_X_INTERNAL_KEY'] ?? '';
        $configuredInternalKey = getenv('INTERNAL_KEY') ?: '';

        if (empty($configuredInternalKey) || !hash_equals($configuredInternalKey, $internalKeyHeader)) {
            send_error(403, 'FORBIDDEN', 'Không có quyền truy cập API nội bộ', [], $requestId);
        }

        $userId = (int)$matches[1];
        if ($userId <= 0) {
            send_error(404, 'NOT_FOUND', 'Không tìm thấy người dùng', [], $requestId);
        }

        $pdo = Database::getConnection();
        $stmt = $pdo->prepare("SELECT id, full_name, phone, email, role FROM users WHERE id = :id");
        $stmt->execute([':id' => $userId]);
        $user = $stmt->fetch();

        if (!$user) {
            send_error(404, 'NOT_FOUND', 'Không tìm thấy người dùng', [], $requestId);
        }

        // Endpoint nội bộ chỉ trả thông tin cần thiết, tuyệt đối không lộ password_hash hay username
        send_json(200, [
            'id' => (int)$user['id'],
            'fullName' => $user['full_name'],
            'phone' => $user['phone'],
            'email' => $user['email'],
            'role' => $user['role'],
        ], $requestId);
    }

    // 6. Đường dẫn hoặc phương thức không tồn tại -> 404 NOT_FOUND
    send_error(404, 'NOT_FOUND', 'Đường dẫn không tồn tại', [], $requestId);

} catch (Throwable $e) {
    // Ghi log chi tiết lỗi 500 ra stderr để gỡ lỗi nội bộ
    error_log(sprintf("[%s] [%s] Lỗi nghiêm trọng 500: %s in %s:%d\n%s", 
        date('c'), $requestId, $e->getMessage(), $e->getFile(), $e->getLine(), $e->getTraceAsString()));

    // Trả phản hồi thống nhất cho client, không lộ stack trace hay câu lệnh SQL ra ngoài
    send_error(500, 'INTERNAL_ERROR', 'Lỗi máy chủ nội bộ', [], $requestId);
}
