import http.server
import json
import logging
import os
import re
import secrets
import smtplib
import sys
import time
import hmac
import hashlib
from email.message import EmailMessage
from typing import Optional, Dict, Any, Tuple
import redis

# Cấu hình logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S'
)
logger = logging.getLogger("otp-service")

# Đọc cấu hình từ biến môi trường
PORT = int(os.getenv("PORT", "8005"))
INTERNAL_KEY = os.getenv("INTERNAL_KEY", "")
OTP_HMAC_KEY = os.getenv("OTP_HMAC_KEY", "default_secret_hmac_key_for_otp")

REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))

SMTP_HOST = os.getenv("SMTP_HOST", "mailpit")
SMTP_PORT = int(os.getenv("SMTP_PORT", "1025"))
SMTP_SECURITY = os.getenv("SMTP_SECURITY", "none").lower()  # none, starttls, ssl
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("SMTP_FROM", "noreply@hotelbooking.local")

# Regex kiểm tra định dạng email
EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")

# Lua Script cho xác thực OTP nguyên tử trong Redis
# KEYS[1]: otp:{bookingId}
# ARGV[1]: input_code_hash
VERIFY_LUA_SCRIPT = """
local otp_key = KEYS[1]
local input_hash = ARGV[1]

local exists = redis.call('EXISTS', otp_key)
if exists == 0 then
    return { "EXPIRED", 0 }
end

local current_hash = redis.call('HGET', otp_key, 'code_hash')
local attempts_str = redis.call('HGET', otp_key, 'attempts')
local attempts = tonumber(attempts_str) or 0

if attempts >= 5 then
    return { "LOCKED", 0 }
end

if current_hash and current_hash == input_hash then
    redis.call('DEL', otp_key)
    redis.call('DEL', 'otp_code:' .. current_hash)
    return { "VALID", 0 }
else
    local new_attempts = redis.call('HINCRBY', otp_key, 'attempts', 1)
    if new_attempts >= 5 then
        return { "LOCKED", 0 }
    else
        local remaining = 5 - new_attempts
        return { "INVALID", remaining }
    end
end
"""

def get_redis_client() -> redis.Redis:
    """Kết nối tới Redis với cơ chế thử lại vài lần khi khởi động."""
    logger.info(f"Đang kết nối Redis tại {REDIS_HOST}:{REDIS_PORT}...")
    for i in range(1, 11):
        try:
            client = redis.Redis(
                host=REDIS_HOST,
                port=REDIS_PORT,
                decode_responses=True,
                socket_timeout=5,
                retry_on_timeout=True
            )
            if client.ping():
                logger.info(f"Kết nối Redis thành công tại lần thử {i}.")
                return client
        except Exception as e:
            logger.warning(f"Chưa kết nối được Redis (lần {i}/10): {e}. Thử lại sau 2 giây...")
            time.sleep(2)
    logger.error("Không thể kết nối tới Redis sau 10 lần thử.")
    sys.exit(1)

redis_client = get_redis_client()
verify_script_sha = redis_client.script_load(VERIFY_LUA_SCRIPT)

def hash_otp(otp_str: str) -> str:
    """Băm OTP bằng HMAC-SHA256 với khoá bí mật OTP_HMAC_KEY."""
    return hmac.new(
        OTP_HMAC_KEY.encode('utf-8'),
        otp_str.encode('utf-8'),
        hashlib.sha256
    ).hexdigest()

def mask_email(email: str) -> str:
    """Che email: ký tự đầu + *** + ký tự cuối của phần trước @ (ví dụ: g***1@gmail.com)."""
    if "@" not in email:
        return email
    local, domain = email.split("@", 1)
    if len(local) <= 1:
        masked_local = f"{local}***"
    elif len(local) == 2:
        masked_local = f"{local[0]}***{local[1]}"
    else:
        masked_local = f"{local[0]}***{local[-1]}"
    return f"{masked_local}@{domain}"

def send_smtp_email(to_email: str, subject: str, content: str) -> None:
    """Gửi email qua giao thức SMTP hỗ trợ STARTTLS, SSL hoặc không bảo mật."""
    msg = EmailMessage()
    msg['Subject'] = subject
    msg['From'] = SMTP_FROM
    msg['To'] = to_email
    msg.set_content(content, charset='utf-8')

    if SMTP_SECURITY == 'ssl':
        with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=10) as server:
            if SMTP_USER:
                server.login(SMTP_USER, SMTP_PASSWORD)
            server.send_message(msg)
    else:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
            if SMTP_SECURITY == 'starttls':
                server.starttls()
            if SMTP_USER:
                server.login(SMTP_USER, SMTP_PASSWORD)
            server.send_message(msg)

class OTPRequestHandler(http.server.BaseHTTPRequestHandler):
    """Handler xử lý HTTP request không dùng framework."""

    def log_message(self, format, *args):
        # Tắt log mặc định của http.server để dùng log chuẩn theo format yêu cầu
        pass

    def send_json(self, status_code: int, data: Dict[str, Any]):
        response_bytes = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(response_bytes)))
        self.send_header("X-Request-ID", self.request_id)
        self.end_headers()
        self.wfile.write(response_bytes)

    def send_error_response(self, status_code: int, code: str, message: str, details: Optional[Dict[str, Any]] = None):
        if details is None:
            details = {}
        self.send_json(status_code, {
            "error": message,
            "code": code,
            "details": details
        })

    def parse_json_body(self) -> Tuple[bool, Optional[Dict[str, Any]]]:
        content_length = self.headers.get('Content-Length')
        if not content_length:
            self.send_error_response(400, "VALIDATION_ERROR", "Thiếu dữ liệu body")
            return False, None
        try:
            length = int(content_length)
            body_bytes = self.rfile.read(length)
            body = json.loads(body_bytes.decode('utf-8'))
            if not isinstance(body, dict):
                self.send_error_response(400, "VALIDATION_ERROR", "Body phải là một đối tượng JSON")
                return False, None
            return True, body
        except Exception:
            self.send_error_response(400, "VALIDATION_ERROR", "Dữ liệu JSON không hợp lệ")
            return False, None

    def check_internal_key(self) -> bool:
        """Xác thực header X-Internal-Key đối với các endpoint /internal/*."""
        key = self.headers.get("X-Internal-Key")
        if not key or not hmac.compare_digest(key, INTERNAL_KEY):
            self.send_error_response(403, "FORBIDDEN", "Khóa nội bộ không hợp lệ hoặc bị thiếu")
            return False
        return True

    def do_GET(self):
        start_time = time.time()
        self.request_id = self.headers.get("X-Request-ID", secrets.token_hex(16))

        if self.path == "/health":
            self.send_json(200, {
                "status": "ok",
                "service": "otp-service"
            })
        else:
            self.send_error_response(404, "NOT_FOUND", "Đường dẫn không tồn tại")

        duration_ms = (time.time() - start_time) * 1000
        logger.info(f"[{self.request_id}] GET {self.path} -> {duration_ms:.2f}ms")

    def do_POST(self):
        start_time = time.time()
        self.request_id = self.headers.get("X-Request-ID", secrets.token_hex(16))

        if not self.path.startswith("/internal/"):
            self.send_error_response(404, "NOT_FOUND", "Đường dẫn không tồn tại")
            return

        if not self.check_internal_key():
            duration_ms = (time.time() - start_time) * 1000
            logger.info(f"[{self.request_id}] POST {self.path} -> 403 Forbidden ({duration_ms:.2f}ms)")
            return

        if self.path == "/internal/otp/send":
            self.handle_otp_send()
        elif self.path == "/internal/otp/verify":
            self.handle_otp_verify()
        elif self.path == "/internal/notifications/booking-confirmed":
            self.handle_booking_notification()
        else:
            self.send_error_response(404, "NOT_FOUND", "Đường dẫn không tồn tại")

        duration_ms = (time.time() - start_time) * 1000
        logger.info(f"[{self.request_id}] POST {self.path} -> {duration_ms:.2f}ms")

    def handle_otp_send(self):
        """Xử lý sinh và gửi OTP qua email (Mục 6 & 9 PROJECT_CONTEXT.md)."""
        ok, body = self.parse_json_body()
        if not ok:
            return

        booking_id = body.get("bookingId")
        email = body.get("email")
        recipient_name = body.get("recipientName", "Quý khách")

        if not isinstance(booking_id, int) or booking_id <= 0:
            self.send_error_response(400, "VALIDATION_ERROR", "bookingId bắt buộc và phải là số nguyên dương")
            return

        if not isinstance(email, str) or not EMAIL_REGEX.match(email):
            self.send_error_response(400, "VALIDATION_ERROR", "email không hợp lệ hoặc sai định dạng")
            return

        cooldown_key = f"otp_cooldown:{booking_id}"
        otp_key = f"otp:{booking_id}"

        # 1. Kiểm tra giới hạn gửi lại (cooldown 30s)
        if redis_client.exists(cooldown_key):
            self.send_error_response(429, "OTP_RESEND_TOO_SOON", "Yêu cầu gửi lại OTP quá nhanh. Vui lòng đợi 30 giây.")
            return

        # 2. Xóa liên kết OTP cũ của booking nếu có
        old_hash = redis_client.hget(otp_key, "code_hash")
        if old_hash:
            redis_client.delete(f"otp_code:{old_hash}")
        redis_client.delete(otp_key)

        # 3. Sinh mã OTP 6 chữ số ngẫu nhiên an toàn (secrets) và đảm bảo không trùng lặp
        otp_code = None
        code_hash = None

        for attempt in range(10):
            candidate_otp = f"{secrets.randbelow(1000000):06d}"
            candidate_hash = hash_otp(candidate_otp)

            # SET NX đảm bảo không trùng với OTP đang có hiệu lực của booking khác
            if redis_client.set(f"otp_code:{candidate_hash}", booking_id, ex=300, nx=True):
                otp_code = candidate_otp
                code_hash = candidate_hash
                break

        if not otp_code or not code_hash:
            self.send_error_response(500, "INTERNAL_ERROR", "Không thể sinh mã OTP duy nhất sau 10 lần thử")
            return

        # 4. Lưu thông tin OTP vào Redis với TTL 300s (5 phút)
        pipe = redis_client.pipeline()
        pipe.hset(otp_key, mapping={
            "code_hash": code_hash,
            "attempts": 0
        })
        pipe.expire(otp_key, 300)
        # Thiết lập cooldown 30s
        pipe.set(cooldown_key, 1, ex=30)
        pipe.execute()

        # 5. Gửi email chứa mã OTP (chỉ mã trong email, tuyệt đối không log mã OTP)
        subject = f"Mã xác thực OTP cho đơn đặt phòng #{booking_id}"
        content = (
            f"Kính gửi {recipient_name},\n\n"
            f"Mã xác thực OTP của Quý khách là: {otp_code}\n\n"
            f"Mã có hiệu lực trong vòng 5 phút (300 giây).\n"
            f"CẢNH BÁO: Quý khách tuyệt đối KHÔNG chia sẻ mã này cho bất kỳ ai để bảo vệ tài khoản.\n\n"
            f"Trân trọng,\nĐội ngũ Khách sạn"
        )

        try:
            send_smtp_email(email, subject, content)
        except Exception as e:
            logger.error(f"Gửi email OTP thất bại tới {email}: {e}")
            # Dọn dẹp OTP vừa tạo nếu gửi email thất bại
            redis_client.delete(otp_key)
            redis_client.delete(f"otp_code:{code_hash}")
            redis_client.delete(cooldown_key)
            self.send_error_response(502, "EMAIL_SEND_FAILED", "Gửi email OTP thất bại")
            return

        self.send_json(200, {
            "expiresInSeconds": 300,
            "sentTo": mask_email(email)
        })

    def handle_otp_verify(self):
        """Xử lý xác thực OTP nguyên tử bằng Lua Script."""
        ok, body = self.parse_json_body()
        if not ok:
            return

        booking_id = body.get("bookingId")
        otp = body.get("otp")

        if not isinstance(booking_id, int) or booking_id <= 0:
            self.send_error_response(400, "VALIDATION_ERROR", "bookingId bắt buộc và phải là số nguyên dương")
            return

        if not isinstance(otp, str) or not re.match(r"^\d{6}$", otp):
            self.send_error_response(400, "VALIDATION_ERROR", "otp phải là chuỗi 6 chữ số")
            return

        otp_key = f"otp:{booking_id}"
        input_hash = hash_otp(otp)

        # Thực thi script Lua nguyên tử trên Redis
        try:
            result = redis_client.evalsha(
                verify_script_sha,
                1,
                otp_key,
                input_hash
            )
        except redis.exceptions.NoScriptError:
            result = redis_client.eval(
                VERIFY_LUA_SCRIPT,
                1,
                otp_key,
                input_hash
            )

        status, detail = result[0], int(result[1])

        if status == "VALID":
            self.send_json(200, {
                "valid": True
            })
        elif status == "INVALID":
            self.send_error_response(400, "OTP_INVALID", "Mã OTP không chính xác", {
                "remainingAttempts": detail
            })
        elif status == "LOCKED":
            self.send_error_response(429, "OTP_LOCKED", "Mã OTP đã bị khóa do nhập sai quá 5 lần")
        elif status == "EXPIRED":
            self.send_error_response(410, "OTP_EXPIRED", "Mã OTP đã hết hạn hoặc chưa được tạo")
        else:
            self.send_error_response(500, "INTERNAL_ERROR", "Lỗi trạng thái xác thực không xác định")

    def handle_booking_notification(self):
        """Gửi email xác nhận đặt phòng hoặc thông báo hủy phòng."""
        ok, body = self.parse_json_body()
        if not ok:
            return

        notif_type = body.get("type")
        email = body.get("email")
        recipient_name = body.get("recipientName", "Quý khách")
        booking = body.get("booking")
        refund_amount = body.get("refundAmount")

        if notif_type not in ("BOOKING_CONFIRMED", "BOOKING_CANCELLED"):
            self.send_error_response(400, "VALIDATION_ERROR", "type phải là BOOKING_CONFIRMED hoặc BOOKING_CANCELLED")
            return

        if not isinstance(email, str) or not EMAIL_REGEX.match(email):
            self.send_error_response(400, "VALIDATION_ERROR", "email không hợp lệ")
            return

        if not isinstance(booking, dict):
            self.send_error_response(400, "VALIDATION_ERROR", "booking là trường bắt buộc")
            return

        booking_id = booking.get("id", "N/A")
        hotel_name = booking.get("hotelName", "")
        room_type_name = booking.get("roomTypeName", "")
        check_in = booking.get("checkIn", "")
        check_out = booking.get("checkOut", "")
        total_amount = booking.get("totalAmount", 0)

        if notif_type == "BOOKING_CONFIRMED":
            subject = f"Xác nhận đặt phòng thành công - Đơn #{booking_id}"
            content = (
                f"Kính gửi {recipient_name},\n\n"
                f"Đơn đặt phòng #{booking_id} của Quý khách đã được xác nhận thành công!\n\n"
                f"Chi tiết đặt phòng:\n"
                f"- Khách sạn: {hotel_name}\n"
                f"- Loại phòng: {room_type_name}\n"
                f"- Nhận phòng: {check_in}\n"
                f"- Trả phòng: {check_out}\n"
                f"- Tổng số tiền: {total_amount:,} VND (đã thanh toán toàn bộ qua ví)\n\n"
                f"Chúc Quý khách có một kỳ nghỉ tuyệt vời!\nĐội ngũ Khách sạn"
            )
        else:
            subject = f"Xác nhận huỷ đặt phòng - Đơn #{booking_id}"
            refund_str = f"{refund_amount:,} VND" if refund_amount is not None else "0 VND"
            content = (
                f"Kính gửi {recipient_name},\n\n"
                f"Đơn đặt phòng #{booking_id} của Quý khách đã được huỷ thành công.\n\n"
                f"Chi tiết:\n"
                f"- Khách sạn: {hotel_name}\n"
                f"- Loại phòng: {room_type_name}\n"
                f"- Số tiền hoàn về ví: {refund_str}\n\n"
                f"Cảm ơn Quý khách và hy vọng được phục vụ Quý khách trong những chuyến đi tiếp theo.\nĐội ngũ Khách sạn"
            )

        try:
            send_smtp_email(email, subject, content)
        except Exception as e:
            logger.error(f"Gửi email thông báo thất bại tới {email}: {e}")
            self.send_error_response(502, "EMAIL_SEND_FAILED", "Gửi email thông báo thất bại")
            return

        self.send_json(200, {
            "sent": True
        })

def run_server():
    server_address = ('', PORT)
    # Sử dụng ThreadingHTTPServer để xử lý song song các request
    httpd = http.server.ThreadingHTTPServer(server_address, OTPRequestHandler)
    logger.info(f"otp-service đang lắng nghe trên cổng {PORT} (ThreadingHTTPServer)...")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        logger.info("Đang dừng otp-service...")
        httpd.server_close()

if __name__ == "__main__":
    run_server()
