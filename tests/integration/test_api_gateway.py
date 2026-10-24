"""
test_api_gateway.py - Bộ kiểm thử tích hợp cho API Gateway
Tuân thủ yêu cầu: chỉ dùng thư viện chuẩn Python (không pytest, không requests).
Tất cả các lời gọi đi qua API Gateway tại cổng 8080 (http://localhost:8080).

Danh sách kiểm thử:
1.  GET /health qua gateway trả 200 {"status":"ok","service":"api-gateway"}
2.  POST /api/auth/login đăng nhập guest1 qua gateway lấy token thật từ auth-service
3.  GET /api/users/me qua gateway với token trả đúng user
4.  GET /api/wallet có token trả số dư (gọi payment-service)
5.  GET /api/wallet không có token trả 401 UNAUTHORIZED
6.  Token hết hạn (exp trong quá khứ) trả 401 UNAUTHORIZED
7.  Token bị sửa (tampered payload/signature) trả 401 UNAUTHORIZED
8.  Token alg none trả 401 UNAUTHORIZED
9.  Client tự gửi header X-User-Role: ADMIN kèm token GUEST gọi POST /api/admin/partners
    thì vẫn bị 403 FORBIDDEN (chứng minh header giả mạo bị gateway xoá)
10. GET /api/internal/users/4 trả 404 NOT_FOUND (gateway chặn đường dẫn nội bộ)
11. GET /api/hotels khi hotel-service đang chạy trả 200; dừng hotel-service (docker compose stop) trả 503 SERVICE_UNAVAILABLE trong 20 giây rồi khởi động lại
12. X-Request-ID: được sinh khi thiếu và giữ nguyên khi client có gửi; trả lại trong response header
13. Body lớn hơn 1 MB gửi lên trả 413
14. Vượt giới hạn tốc độ của login (POST /api/auth/login) trả 429 RATE_LIMITED
"""

import base64
import hashlib
import hmac
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

GATEWAY_URL = os.getenv("GATEWAY_URL", "http://127.0.0.1:8080")

# ============================================================
# Đọc JWT_SECRET từ .env
# ============================================================
def load_env() -> dict:
    env = {}
    candidates = [
        Path(__file__).parent.parent.parent / ".env",
        Path(".env"),
    ]
    for p in candidates:
        if p.exists():
            for line in p.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if "=" in line:
                    k, _, v = line.partition("=")
                    env[k.strip()] = v.strip()
            break
    return env

ENV = load_env()
JWT_SECRET = os.getenv("JWT_SECRET") or ENV.get("JWT_SECRET", "secret123")

# ============================================================
# Helper tạo JWT thủ công bằng Python thư viện chuẩn
# ============================================================
def create_jwt(payload: dict, secret: str, alg: str = "HS256") -> str:
    header = {"alg": alg, "typ": "JWT"}
    h_b64 = base64.urlsafe_b64encode(json.dumps(header, separators=(',', ':')).encode('utf-8')).decode('utf-8').rstrip('=')
    p_b64 = base64.urlsafe_b64encode(json.dumps(payload, separators=(',', ':')).encode('utf-8')).decode('utf-8').rstrip('=')
    if alg == "none":
        sig_b64 = ""
    else:
        sig = hmac.new(secret.encode('utf-8'), f"{h_b64}.{p_b64}".encode('utf-8'), hashlib.sha256).digest()
        sig_b64 = base64.urlsafe_b64encode(sig).decode('utf-8').rstrip('=')
    return f"{h_b64}.{p_b64}.{sig_b64}"

# ============================================================
# Helper gửi HTTP Request
# ============================================================
def request(method: str, path: str, body: dict = None, headers: dict = None, raw_body: bytes = None):
    url = f"{GATEWAY_URL}{path}"
    req_headers = {"Content-Type": "application/json; charset=utf-8"}
    if headers:
        req_headers.update(headers)

    data = None
    if raw_body is not None:
        data = raw_body
    elif body is not None:
        data = json.dumps(body).encode("utf-8")

    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            status = resp.status
            resp_headers = dict(resp.headers)
            content = resp.read().decode("utf-8")
            try:
                data = json.loads(content)
            except Exception:
                data = content
            return status, data, resp_headers
    except urllib.error.HTTPError as e:
        status = e.code
        resp_headers = dict(e.headers)
        content = e.read().decode("utf-8")
        try:
            data = json.loads(content)
        except Exception:
            data = content
        return status, data, resp_headers
    except urllib.error.URLError as e:
        return 0, str(e), {}


# ============================================================
# Runner
# ============================================================
PASSED = 0
FAILED = 0

def check(name: str, condition: bool, details: str = ""):
    global PASSED, FAILED
    if condition:
        print(f"  [PASS] {name}")
        PASSED += 1
    else:
        print(f"  [FAIL] {name}: {details}")
        FAILED += 1

def main():
    global PASSED, FAILED
    print("=" * 60)
    print("BAT DAU KIEM THU TICH HOP CHO API GATEWAY")
    print(f"Target Gateway: {GATEWAY_URL}")
    print("=" * 60)

    # 1. Health check
    print("\n1. GET /health của Gateway")
    status, data, _ = request("GET", "/health")
    check("Health status 200", status == 200, f"status={status}")
    check("Health service name api-gateway", isinstance(data, dict) and data.get("service") == "api-gateway", f"data={data}")

    # 2. Đăng nhập guest1 qua gateway (password đúng theo seed: 123456)
    print("\n2. POST /api/auth/login qua gateway (chuyển tiếp tới auth-service)")
    status, data, _ = request("POST", "/api/auth/login", {"username": "guest1", "password": "123456"})
    check("Login guest1 status 200", status == 200, f"status={status}, data={data}")
    real_token = data.get("token") if isinstance(data, dict) else None
    check("Có trả về JWT token", bool(real_token), f"data={data}")

    # 3. GET /api/users/me qua gateway với token thật
    print("\n3. GET /api/users/me qua gateway với token hợp lệ")
    headers = {"Authorization": f"Bearer {real_token}"}
    status, data, _ = request("GET", "/api/users/me", headers=headers)
    check("GET /api/users/me status 200", status == 200, f"status={status}, data={data}")
    check("GET /api/users/me đúng user guest1", isinstance(data, dict) and data.get("username") == "guest1", f"data={data}")

    # 4. GET /api/wallet có token (gọi payment-service)
    print("\n4. GET /api/wallet có token hợp lệ")
    status, data, _ = request("GET", "/api/wallet", headers=headers)
    check("GET /api/wallet status 200", status == 200, f"status={status}, data={data}")
    check("GET /api/wallet trả về userId và balance", isinstance(data, dict) and "balance" in data, f"data={data}")

    # 5. GET /api/wallet không có token trả 401
    print("\n5. GET /api/wallet không có token -> 401 UNAUTHORIZED")
    status, data, _ = request("GET", "/api/wallet")
    check("GET /api/wallet không token trả 401", status == 401, f"status={status}")
    check("Mã lỗi UNAUTHORIZED", isinstance(data, dict) and data.get("code") == "UNAUTHORIZED", f"data={data}")

    # 6. Token hết hạn trả 401
    print("\n6. Token hết hạn (exp trong quá khứ) -> 401 UNAUTHORIZED")
    expired_token = create_jwt({
        "sub": 4,
        "role": "GUEST",
        "iat": int(time.time()) - 7200,
        "exp": int(time.time()) - 3600
    }, JWT_SECRET)
    status, data, _ = request("GET", "/api/wallet", headers={"Authorization": f"Bearer {expired_token}"})
    check("Token hết hạn trả 401", status == 401, f"status={status}")
    check("Mã lỗi UNAUTHORIZED", isinstance(data, dict) and data.get("code") == "UNAUTHORIZED", f"data={data}")

    # 7. Token bị sửa (tampered) trả 401
    print("\n7. Token bị sửa một ký tự -> 401 UNAUTHORIZED")
    tampered_token = real_token[:-4] + "abcd" if real_token else "invalid.token.here"
    status, data, _ = request("GET", "/api/wallet", headers={"Authorization": f"Bearer {tampered_token}"})
    check("Token bị sửa trả 401", status == 401, f"status={status}")
    check("Mã lỗi UNAUTHORIZED", isinstance(data, dict) and data.get("code") == "UNAUTHORIZED", f"data={data}")

    # 8. Token alg none trả 401
    print("\n8. Token có alg none -> 401 UNAUTHORIZED")
    none_token = create_jwt({
        "sub": 4,
        "role": "GUEST",
        "iat": int(time.time()),
        "exp": int(time.time()) + 3600
    }, JWT_SECRET, alg="none")
    status, data, _ = request("GET", "/api/wallet", headers={"Authorization": f"Bearer {none_token}"})
    check("Token alg none trả 401", status == 401, f"status={status}")
    check("Mã lỗi UNAUTHORIZED", isinstance(data, dict) and data.get("code") == "UNAUTHORIZED", f"data={data}")

    # 9. Client tự gửi header X-User-Role: ADMIN kèm token GUEST gọi POST /api/admin/partners
    print("\n9. Client giả mạo header X-User-Role: ADMIN kèm token GUEST")
    fake_admin_headers = {
        "Authorization": f"Bearer {real_token}",
        "X-User-Role": "ADMIN",
        "X-User-Id": "1"
    }
    status, data, _ = request("POST", "/api/admin/partners", {
        "username": "hackerpartner",
        "password": "password123",
        "fullName": "Hacker",
        "phone": "0912345678",
        "email": "hacker@example.com"
    }, headers=fake_admin_headers)
    check("Client gửi role ADMIN giả mạo bị 403 FORBIDDEN", status == 403, f"status={status}, data={data}")
    check("Mã lỗi FORBIDDEN", isinstance(data, dict) and data.get("code") == "FORBIDDEN", f"data={data}")

    # 10. Chặn đường dẫn nội bộ /api/internal/users/4
    print("\n10. GET /api/internal/users/4 -> 404 NOT_FOUND")
    status, data, _ = request("GET", "/api/internal/users/4", headers=headers)
    check("Đường dẫn internal bị trả 404", status == 404, f"status={status}")
    check("Mã lỗi NOT_FOUND", isinstance(data, dict) and data.get("code") == "NOT_FOUND", f"data={data}")

    # 11a. Khi hotel-service ĐANG CHẠY: GET /api/hotels trả 200
    print("\n11a. GET /api/hotels qua gateway khi hotel-service đang chạy -> 200")
    status, data, _ = request("GET", "/api/hotels")
    check("Hotel service đang chạy trả 200", status == 200 and isinstance(data, dict) and "items" in data, f"status={status}")

    # 11b. Dừng hotel-service thật sự: GET /api/hotels trả 503 SERVICE_UNAVAILABLE
    # trong khoảng tối đa 20 giây; ALWAYS khởi động lại trong finally và chờ healthy.
    print("\n11b. GET /api/hotels qua gateway khi hotel-service đã dừng -> 503 SERVICE_UNAVAILABLE")
    import subprocess
    repo_root = Path(__file__).parent.parent.parent
    subprocess.run(["docker", "compose", "stop", "hotel-service"],
                   capture_output=True, timeout=60, cwd=str(repo_root))
    try:
        deadline = time.time() + 20
        status, data = 0, {}
        while time.time() < deadline:
            status, data, _ = request("GET", "/api/hotels")
            if status == 503:
                break
            time.sleep(1)
        check("Hotel service dừng trả 503 trong 20 giây", status == 503, f"status={status}")
        check("Mã lỗi SERVICE_UNAVAILABLE", isinstance(data, dict) and data.get("code") == "SERVICE_UNAVAILABLE", f"data={data}")
    finally:
        subprocess.run(["docker", "compose", "start", "hotel-service"],
                       capture_output=True, timeout=60, cwd=str(repo_root))
        hc = ""
        for _ in range(30):
            hc = subprocess.run(["docker", "compose", "ps", "hotel-service", "--format", "{{.Status}}"],
                                capture_output=True, text=True, timeout=20, cwd=str(repo_root)).stdout
            if "healthy" in hc:
                break
            time.sleep(2)
        print("  ... hotel-service đã khởi động lại, trạng thái: " + hc.strip())

    # 12. X-Request-ID sinh mới và giữ nguyên
    print("\n12. Kiểm tra xử lý header X-Request-ID")
    # Khi client không gửi X-Request-ID
    status, _, res_headers = request("GET", "/health")
    gen_req_id = res_headers.get("X-Request-Id") or res_headers.get("x-request-id")
    check("Gateway tự sinh X-Request-ID khi client không gửi", bool(gen_req_id) and len(gen_req_id) == 32, f"req_id={gen_req_id}")

    # Khi client có gửi X-Request-ID
    custom_req_id = "test-custom-request-id-12345"
    status, _, res_headers2 = request("GET", "/health", headers={"X-Request-ID": custom_req_id})
    returned_req_id = res_headers2.get("X-Request-Id") or res_headers2.get("x-request-id")
    check("Gateway giữ nguyên X-Request-ID do client gửi", returned_req_id == custom_req_id, f"returned={returned_req_id}")

    # 13. Giới hạn body request > 1 MB
    print("\n13. Giới hạn body > 1 MB -> 413")
    # Gửi 1.2 MB data
    big_body = b"A" * (1024 * 1024 + 1024 * 200)
    status, data, _ = request("POST", "/api/auth/login", raw_body=big_body)
    check("Body > 1 MB trả 413", status == 413, f"status={status}, data={data}")

    # 14. Rate limit cho login (POST /api/auth/login) - đặt cuối để không ảnh hưởng các test trên
    print("\n14. Giới hạn tốc độ login (vượt quá 20 request/phút) -> 429 RATE_LIMITED")
    got_429 = False
    for i in range(25):
        s, d, _ = request("POST", "/api/auth/login", {"username": "guest1", "password": "wrongpassword"})
        if s == 429:
            got_429 = True
            check(f"Nhận 429 tại request thứ {i+1}", True)
            check("Mã lỗi RATE_LIMITED", isinstance(d, dict) and d.get("code") == "RATE_LIMITED", f"data={d}")
            break
    check("Rate limit login hoạt động và trả 429", got_429)

    # ============================================================
    # Tổng kết
    # ============================================================
    print("\n" + "=" * 60)
    print(f"KET QUA: {PASSED} PASSED, {FAILED} FAILED")
    print("=" * 60)
    if FAILED > 0:
        sys.exit(1)

if __name__ == "__main__":
    main()
