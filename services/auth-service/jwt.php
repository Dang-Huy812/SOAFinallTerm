<?php
/**
 * jwt.php - Tự cài đặt JSON Web Token (JWT) với thuật toán HMAC-SHA256 (HS256)
 * 
 * Tuân thủ mục 5 của PROJECT_CONTEXT.md và yêu cầu đồ án:
 * - KHÔNG dùng thư viện ngoài hoặc Composer.
 * - Chuẩn mã hóa Base64URL không có ký tự padding (=).
 * - Sử dụng hash_equals để so sánh chữ ký với thời gian cố định (chống timing attack).
 * - Kiểm tra thời hạn hiệu lực (exp) và từ chối mọi thuật toán khác ngoài HS256.
 */

/**
 * Mã hóa chuỗi nhị phân sang định dạng Base64URL theo chuẩn RFC 7515.
 * 
 * Các bước:
 * 1. Chuyển đổi nhị phân sang Base64 chuẩn bằng base64_encode().
 * 2. Thay thế dấu '+' thành '-' và dấu '/' thành '_'.
 * 3. Loại bỏ các ký tự đệm '=' ở cuối chuỗi.
 *
 * @param string $data Dữ liệu chuỗi hoặc nhị phân cần mã hóa
 * @return string Chuỗi đã mã hóa Base64URL
 */
function base64url_encode(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

/**
 * Giải mã chuỗi Base64URL trở về dữ liệu gốc.
 * 
 * Các bước:
 * 1. Tính toán độ dài phần dư để bổ sung lại các ký tự đệm '=' nếu bị thiếu.
 * 2. Chuyển đổi ký tự '-' về '+' và '_' về '/'.
 * 3. Dùng base64_decode() ở chế độ strict (true).
 *
 * @param string $data Chuỗi Base64URL cần giải mã
 * @return string|false Chuỗi gốc hoặc false nếu chuỗi không hợp lệ
 */
function base64url_decode(string $data): string|false {
    $remainder = strlen($data) % 4;
    if ($remainder !== 0) {
        $data .= str_repeat('=', 4 - $remainder);
    }
    return base64_decode(strtr($data, '-_', '+'), true);
}

/**
 * Tạo token JWT với chữ ký HMAC-SHA256 (HS256).
 *
 * Các bước thực hiện:
 * Bước 1: Khởi tạo Header chuẩn với thuật toán HS256 và định dạng JWT. Mã hóa sang Base64URL.
 * Bước 2: Chuyển đổi Payload sang định dạng JSON (bảo đảm sub là số nguyên, không escape unicode/slash)
 *         và mã hóa sang Base64URL.
 * Bước 3: Nối Header và Payload bằng dấu chấm (".") để tạo thông điệp ký (signing input).
 * Bước 4: Tính toán mã băm HMAC-SHA256 (dạng nhị phân raw) bằng khóa bí mật JWT_SECRET.
 * Bước 5: Mã hóa chữ ký sang Base64URL và ghép nối hoàn chỉnh thành chuỗi Header.Payload.Signature.
 *
 * @param array $payload Mảng chứa thông tin token (sub, role, iat, exp...)
 * @param string $secret Khóa bí mật JWT_SECRET lấy từ biến môi trường
 * @return string Chuỗi JWT hoàn chỉnh
 * @throws InvalidArgumentException Nếu secret rỗng hoặc payload không hợp lệ
 */
function jwt_create(array $payload, string $secret): string {
    if (empty($secret)) {
        throw new InvalidArgumentException("JWT_SECRET không được để trống.");
    }

    // Bước 1: Tạo Header chuẩn HS256
    $header = ['alg' => 'HS256', 'typ' => 'JWT'];
    $headerJson = json_encode($header, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $headerEncoded = base64url_encode($headerJson);

    // Bước 2: Đảm bảo sub là số nguyên và mã hóa payload
    if (isset($payload['sub'])) {
        $payload['sub'] = (int)$payload['sub'];
    }
    $payloadJson = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $payloadEncoded = base64url_encode($payloadJson);

    // Bước 3: Ghép dữ liệu ký
    $signingInput = $headerEncoded . '.' . $payloadEncoded;

    // Bước 4: Tính toán chữ ký HMAC-SHA256 với output dạng nhị phân thô (raw binary)
    $rawSignature = hash_hmac('sha256', $signingInput, $secret, true);

    // Bước 5: Mã hóa chữ ký và trả về JWT hoàn chỉnh
    $signatureEncoded = base64url_encode($rawSignature);

    return $signingInput . '.' . $signatureEncoded;
}

/**
 * Kiểm tra, xác thực chữ ký và giải mã token JWT.
 *
 * Các bước kiểm tra:
 * Bước 1: Tách token bằng dấu chấm ("."). Bắt buộc phải có đúng 3 phần (header, payload, signature).
 * Bước 2: Giải mã Header từ Base64URL, parse JSON và kiểm tra alg bắt buộc phải là 'HS256'.
 *         Từ chối tuyệt đối mọi thuật toán khác (như 'none', 'RS256'...) để tránh tấn công bypass chữ ký.
 * Bước 3: Tính toán chữ ký kỳ vọng từ signing input (headerEncoded.payloadEncoded) với JWT_SECRET.
 *         Dùng hash_equals để so sánh chữ ký nhận được với chữ ký kỳ vọng (chống tấn công đo thời gian timing attack).
 * Bước 4: Giải mã Payload từ Base64URL và parse JSON.
 * Bước 5: Kiểm tra thời hạn hiệu lực của token (trường exp). Nếu thời gian hiện tại >= exp thì từ chối.
 *
 * @param string $token Chuỗi token JWT nhận được từ client
 * @param string $secret Khóa bí mật JWT_SECRET
 * @return array Payload đã giải mã nếu token hợp lệ
 * @throws InvalidArgumentException Nếu định dạng sai, thuật toán không hợp lệ hoặc chữ ký không khớp
 * @throws RuntimeException Nếu token đã hết hạn
 */
function jwt_verify(string $token, string $secret): array {
    if (empty($secret)) {
        throw new InvalidArgumentException("JWT_SECRET không được để trống.");
    }

    // Bước 1: Tách token thành 3 phần
    $parts = explode('.', $token);
    if (count($parts) !== 3) {
        throw new InvalidArgumentException("Token không đúng định dạng JWT (phải bao gồm đúng 3 phần).");
    }

    [$headerEncoded, $payloadEncoded, $signatureEncoded] = $parts;

    // Bước 2: Giải mã và kiểm tra Header
    $headerJson = base64url_decode($headerEncoded);
    if ($headerJson === false) {
        throw new InvalidArgumentException("Header của token không phải Base64URL hợp lệ.");
    }

    $header = json_decode($headerJson, true);
    if (!is_array($header) || ($header['alg'] ?? null) !== 'HS256') {
        throw new InvalidArgumentException("Thuật toán token không được hỗ trợ hoặc bị từ chối (chỉ chấp nhận HS256).");
    }

    // Bước 3: Tính toán chữ ký kỳ vọng và so sánh an toàn bằng hash_equals
    $signingInput = $headerEncoded . '.' . $payloadEncoded;
    $expectedRawSignature = hash_hmac('sha256', $signingInput, $secret, true);
    $expectedSignatureEncoded = base64url_encode($expectedRawSignature);

    if (!hash_equals($expectedSignatureEncoded, $signatureEncoded)) {
        throw new InvalidArgumentException("Chữ ký token JWT không hợp lệ hoặc token đã bị sửa đổi.");
    }

    // Bước 4: Giải mã Payload
    $payloadJson = base64url_decode($payloadEncoded);
    if ($payloadJson === false) {
        throw new InvalidArgumentException("Payload của token không phải Base64URL hợp lệ.");
    }

    $payload = json_decode($payloadJson, true);
    if (!is_array($payload)) {
        throw new InvalidArgumentException("Payload của token không phải JSON hợp lệ.");
    }

    // Bước 5: Kiểm tra thời hạn exp
    $now = time();
    if (!isset($payload['exp']) || !is_numeric($payload['exp'])) {
        throw new InvalidArgumentException("Token thiếu trường exp (thời gian hết hạn).");
    }

    if ($now >= (int)$payload['exp']) {
        throw new RuntimeException("Token JWT đã hết hạn.");
    }

    return $payload;
}
