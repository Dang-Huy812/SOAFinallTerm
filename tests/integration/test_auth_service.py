"""
test_auth_service.py - Bộ kiểm thử tích hợp cho auth-service
Tuân thủ yêu cầu đồ án: chỉ dùng thư viện chuẩn Python, không Pytest.

Kiểm thử bao gồm:
1.  GET /health trả 200 {"status":"ok","service":"auth-service"}
2.  POST /auth/login đúng trả token + user info
3.  POST /auth/login sai password trả 401 INVALID_CREDENTIALS
4.  POST /auth/login sai username trả 401 INVALID_CREDENTIALS (cùng thông điệp)
5.  POST /auth/login thiếu field trả 400 VALIDATION_ERROR
6.  Token được XÁC MINH ĐỘC LẬP bằng Python: tách 3 phần, tính lại HMAC-SHA256 bằng JWT_SECRET từ .env, so sánh chữ ký, kiểm tra payload và exp
7.  Token bị sửa một ký tự phải bị phát hiện bởi /users/me (gateway sẽ check, nhưng test trực tiếp bằng verify logic)
8.  GET /users/me với đúng header trả 200
9.  GET /users/me thiếu header trả 401 UNAUTHORIZED
10. POST /admin/partners ADMIN tạo partner mới thành công -> 201, id > 6
11. POST /admin/partners tạo lại username cũ -> 409 USERNAME_EXISTS
12. POST /admin/partners tạo lại email cũ -> 409 EMAIL_EXISTS
13. POST /admin/partners GUEST bị từ chối -> 403 FORBIDDEN
14. POST /admin/partners validate sai -> 422 VALIDATION_ERROR
15. GET /internal/users/{id} có X-Internal-Key đúng -> 200
16. GET /internal/users/{id} không có X-Internal-Key -> 403 FORBIDDEN
17. GET /internal/users/{id} sai X-Internal-Key -> 403 FORBIDDEN
18. GET /internal/users/999999 -> 404 NOT_FOUND
19. Đường dẫn không tồn tại -> 404 NOT_FOUND
"""

import sys
import json
import hmac
import hashlib
import base64
import os
import time
import urllib.request
import urllib.error
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

AUTH_URL = "http://localhost:8001"

# ============================================================
# Đọc JWT_SECRET và INTERNAL_KEY từ .env (thư mục gốc project)
# ============================================================

def load_env(env_file: str) -> dict:
    """Đọc file .env trả về dict key=value, bỏ qua comment và dòng trống."""
    env = {}
    path = Path(env_file)
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            key, _, value = line.partition("=")
            env[key.strip()] = value.strip()
    return env

# Tìm .env trong thư mục gốc (2 cấp trên thư mục tests/integration)
_env_candidates = [
    Path(__file__).parent.parent.parent / ".env",  # project root
    Path(".env"),
]
ENV = {}
for c in _env_candidates:
    if c.exists():
        ENV = load_env(str(c))
        print(f"[ENV] Đọc cấu hình từ {c}")
        break

JWT_SECRET = ENV.get("JWT_SECRET", "")
INTERNAL_KEY = ENV.get("INTERNAL_KEY", "sample_internal_secret_key_between_microservices")

if not JWT_SECRET:
    print("[WARN] Không tìm thấy JWT_SECRET trong .env. Xác minh token độc lập sẽ thất bại.")


# ============================================================
# Tiện ích gửi HTTP request
# ============================================================

def http(method: str, path: str, body=None, headers: dict = None, base_url: str = AUTH_URL):
    url = f"{base_url}{path}"
    req_headers = {"Content-Type": "application/json; charset=utf-8"}
    if headers:
        req_headers.update(headers)
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            content = json.loads(e.read().decode("utf-8"))
        except Exception:
            content = {}
        return e.code, content
    except Exception as ex:
        return 0, {"_exception": str(ex)}


# ============================================================
# Xác minh JWT độc lập bằng Python (không gọi auth-service)
# ============================================================

def base64url_decode(data: str) -> bytes:
    """Giải mã Base64URL (không padding) sang bytes."""
    rem = len(data) % 4
    if rem:
        data += "=" * (4 - rem)
    return base64.urlsafe_b64decode(data)

def verify_jwt_independently(token: str, secret: str) -> dict:
    """
    Xác minh JWT hoàn toàn độc lập bằng Python:
    - Tách 3 phần Header.Payload.Signature
    - Kiểm tra alg == HS256
    - Tính lại HMAC-SHA256 bằng JWT_SECRET, so sánh bằng hmac.compare_digest
    - Kiểm tra payload có sub (integer), role, iat, exp
    - Kiểm tra exp > now (chưa hết hạn)
    """
    parts = token.split(".")
    assert len(parts) == 3, f"Token phải có đúng 3 phần, nhận được {len(parts)}"

    header_b64, payload_b64, sig_b64 = parts

    # Kiểm tra Header
    header = json.loads(base64url_decode(header_b64).decode("utf-8"))
    assert header.get("alg") == "HS256", f"Thuật toán phải là HS256, nhận được: {header.get('alg')}"
    assert header.get("typ") == "JWT", f"Loại phải là JWT"

    # Tính lại chữ ký kỳ vọng
    signing_input = f"{header_b64}.{payload_b64}".encode("utf-8")
    expected_sig_raw = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    expected_sig_b64 = base64.urlsafe_b64encode(expected_sig_raw).rstrip(b"=").decode("utf-8")

    # So sánh bằng hmac.compare_digest (chống timing attack)
    assert hmac.compare_digest(expected_sig_b64, sig_b64), "Chữ ký JWT KHÔNG KHỚP - token bị giả mạo!"

    # Giải mã payload
    payload = json.loads(base64url_decode(payload_b64).decode("utf-8"))
    assert isinstance(payload.get("sub"), int), f"sub phải là số nguyên, nhận được: {type(payload.get('sub'))}"
    assert "role" in payload, "Payload thiếu trường role"
    assert "iat" in payload, "Payload thiếu trường iat"
    assert "exp" in payload, "Payload thiếu trường exp"

    now = int(time.time())
    assert payload["exp"] > now, f"Token đã hết hạn! exp={payload['exp']}, now={now}"
    assert payload["exp"] - payload["iat"] == 7200, f"Thời hạn token phải đúng 7200 giây"

    return payload


# ============================================================
# Framework test nhỏ
# ============================================================

_results = []
_created_partner_id = None
_created_partner_username = None
_created_partner_email = None

def test(name: str):
    """Decorator đánh dấu test case."""
    def decorator(fn):
        def wrapper():
            try:
                fn()
                _results.append((name, True, ""))
                print(f"  ✅ PASS: {name}")
            except AssertionError as e:
                _results.append((name, False, str(e)))
                print(f"  ❌ FAIL: {name}\n       {e}")
            except Exception as e:
                _results.append((name, False, f"Exception: {e}"))
                print(f"  ❌ ERROR: {name}\n       {e}")
        return wrapper
    return decorator


# ============================================================
# CÁC TEST CASE
# ============================================================

@test("1. GET /health -> 200 {status:ok, service:auth-service}")
def t01():
    status, body = http("GET", "/health")
    assert status == 200, f"HTTP {status} != 200"
    assert body.get("status") == "ok", f"status != ok: {body}"
    assert body.get("service") == "auth-service", f"service sai: {body}"
    _r_t01 = True


@test("2. POST /auth/login đúng -> 200 trả token và user info")
def t02():
    status, body = http("POST", "/auth/login", {"username": "guest1", "password": "123456"})
    assert status == 200, f"HTTP {status}: {body}"
    assert "token" in body, f"Thiếu trường token: {body}"
    assert body.get("expiresIn") == 7200, f"expiresIn sai: {body}"
    user = body.get("user", {})
    assert user.get("id") == 4, f"id user sai: {user}"
    assert user.get("username") == "guest1", f"username sai: {user}"
    assert user.get("role") == "GUEST", f"role sai: {user}"
    # Lưu token để test sau
    t02.token = body["token"]


@test("3. POST /auth/login sai password -> 401 INVALID_CREDENTIALS")
def t03():
    status, body = http("POST", "/auth/login", {"username": "guest1", "password": "wrongpass"})
    assert status == 401, f"HTTP {status} != 401"
    assert body.get("code") == "INVALID_CREDENTIALS", f"code sai: {body}"


@test("4. POST /auth/login sai username -> 401 INVALID_CREDENTIALS (cùng thông điệp)")
def t04():
    status, body = http("POST", "/auth/login", {"username": "no_such_user_xyz", "password": "123456"})
    assert status == 401, f"HTTP {status} != 401"
    assert body.get("code") == "INVALID_CREDENTIALS", f"code sai: {body}"
    # Thông điệp phải GIỐNG với trường hợp sai password để không lộ username
    s_wrong_pass, b_wrong_pass = http("POST", "/auth/login", {"username": "guest1", "password": "wrong"})
    assert body.get("error") == b_wrong_pass.get("error"), \
        f"Thông điệp lỗi khác nhau khi sai username vs sai password!"


@test("5. POST /auth/login thiếu field -> 400 VALIDATION_ERROR")
def t05():
    status, body = http("POST", "/auth/login", {"username": "guest1"})
    assert status == 400, f"HTTP {status} != 400"
    assert body.get("code") == "VALIDATION_ERROR", f"code sai: {body}"


@test("6. XÁC MINH TOKEN ĐỘC LẬP bằng Python (HMAC-SHA256, payload, exp)")
def t06():
    if not JWT_SECRET:
        raise AssertionError("Không có JWT_SECRET để xác minh - kiểm tra .env")
    token = getattr(t02, "token", None)
    if not token:
        raise AssertionError("Không có token từ test 2 - test 2 phải chạy trước")
    payload = verify_jwt_independently(token, JWT_SECRET)
    assert payload["sub"] == 4, f"sub phải là 4 (guest1), nhận: {payload['sub']}"
    assert payload["role"] == "GUEST", f"role phải là GUEST, nhận: {payload['role']}"


@test("7. Token bị sửa một ký tự phải bị phát hiện")
def t07():
    if not JWT_SECRET:
        raise AssertionError("Không có JWT_SECRET để xác minh")
    token = getattr(t02, "token", None)
    if not token:
        raise AssertionError("Không có token từ test 2")
    # Sửa 1 ký tự ở phần chữ ký (phần cuối sau dấu chấm thứ 2)
    parts = token.split(".")
    sig = parts[2]
    # Xoay ký tự đầu tiên của chữ ký
    if sig[0] == "A":
        tampered_sig = "B" + sig[1:]
    else:
        tampered_sig = "A" + sig[1:]
    tampered_token = parts[0] + "." + parts[1] + "." + tampered_sig
    try:
        verify_jwt_independently(tampered_token, JWT_SECRET)
        raise AssertionError("Token giả mạo KHÔNG bị phát hiện - lỗi bảo mật nghiêm trọng!")
    except AssertionError as e:
        if "Token giả mạo" in str(e):
            raise
        # Bình thường - lỗi chữ ký được bắt đúng
        pass


@test("8. GET /users/me với X-User-Id + X-User-Role đúng -> 200")
def t08():
    status, body = http("GET", "/users/me", headers={
        "X-User-Id": "4",
        "X-User-Role": "GUEST",
    })
    assert status == 200, f"HTTP {status}: {body}"
    assert body.get("id") == 4
    assert body.get("username") == "guest1"
    assert body.get("role") == "GUEST"
    assert "email" in body, f"Thiếu trường email: {body}"
    assert "phone" in body, f"Thiếu trường phone: {body}"
    assert "fullName" in body, f"Thiếu trường fullName: {body}"
    # Tuyệt đối không có password_hash trong response
    assert "password_hash" not in body, "Phản hồi bị lộ password_hash!"
    assert "password" not in body, "Phản hồi bị lộ password!"


@test("9. GET /users/me thiếu header -> 401 UNAUTHORIZED")
def t09():
    status, body = http("GET", "/users/me")
    assert status == 401, f"HTTP {status} != 401"
    assert body.get("code") == "UNAUTHORIZED", f"code sai: {body}"


@test("10. POST /admin/partners ADMIN tạo partner mới -> 201, id > 6")
def t10():
    global _created_partner_id, _created_partner_username, _created_partner_email
    _created_partner_username = f"newpartner_{int(time.time())}"
    _created_partner_email = f"{_created_partner_username}@test.com"
    status, body = http("POST", "/admin/partners",
        body={
            "username": _created_partner_username,
            "password": "secret123",
            "fullName": "Công Ty Test",
            "phone": "0909999999",
            "email": _created_partner_email,
        },
        headers={
            "X-User-Id": "1",
            "X-User-Role": "ADMIN",
        }
    )
    assert status == 201, f"HTTP {status}: {body}"
    assert body.get("role") == "PARTNER", f"role sai: {body}"
    assert body.get("username") == _created_partner_username
    assert "id" in body, f"Thiếu id trong response: {body}"
    assert body["id"] > 6, f"id của partner mới ({body['id']}) phải lớn hơn 6 (id seed cuối cùng là 6)"
    # Tuyệt đối không có password_hash trong response
    assert "password_hash" not in body, "Phản hồi bị lộ password_hash!"
    assert "password" not in body, "Phản hồi bị lộ password!"
    _created_partner_id = body["id"]


@test("11. POST /admin/partners tạo lại username cũ -> 409 USERNAME_EXISTS")
def t11():
    if not _created_partner_username:
        raise AssertionError("Test 10 phải chạy trước")
    status, body = http("POST", "/admin/partners",
        body={
            "username": _created_partner_username,
            "password": "other123",
            "fullName": "Công Ty Khác",
            "phone": "0908888888",
            "email": "differentemail@test.com",
        },
        headers={"X-User-Id": "1", "X-User-Role": "ADMIN"}
    )
    assert status == 409, f"HTTP {status} != 409: {body}"
    assert body.get("code") == "USERNAME_EXISTS", f"code sai: {body}"


@test("12. POST /admin/partners tạo lại email cũ -> 409 EMAIL_EXISTS")
def t12():
    if not _created_partner_email:
        raise AssertionError("Test 10 phải chạy trước")
    status, body = http("POST", "/admin/partners",
        body={
            "username": f"uniqueuser_{int(time.time())}",
            "password": "other123",
            "fullName": "Công Ty Khác",
            "phone": "0907777777",
            "email": _created_partner_email,  # email trùng
        },
        headers={"X-User-Id": "1", "X-User-Role": "ADMIN"}
    )
    assert status == 409, f"HTTP {status} != 409: {body}"
    assert body.get("code") == "EMAIL_EXISTS", f"code sai: {body}"


@test("13. POST /admin/partners GUEST bị từ chối -> 403 FORBIDDEN")
def t13():
    status, body = http("POST", "/admin/partners",
        body={
            "username": "shouldnotwork",
            "password": "secret123",
            "fullName": "Không Được",
            "phone": "0900000000",
            "email": "notallowed@test.com",
        },
        headers={"X-User-Id": "4", "X-User-Role": "GUEST"}
    )
    assert status == 403, f"HTTP {status} != 403: {body}"
    assert body.get("code") == "FORBIDDEN", f"code sai: {body}"


@test("14. POST /admin/partners validate sai (username ngắn, phone sai) -> 422 VALIDATION_ERROR")
def t14():
    status, body = http("POST", "/admin/partners",
        body={
            "username": "ab",       # < 3 ký tự
            "password": "12345",    # < 6 ký tự
            "fullName": "Test",
            "phone": "abc",         # không phải số
            "email": "not-an-email",
        },
        headers={"X-User-Id": "1", "X-User-Role": "ADMIN"}
    )
    assert status == 422, f"HTTP {status} != 422: {body}"
    assert body.get("code") == "VALIDATION_ERROR", f"code sai: {body}"


@test("15. GET /internal/users/{id} với X-Internal-Key đúng -> 200")
def t15():
    status, body = http("GET", "/internal/users/4",
        headers={"X-Internal-Key": INTERNAL_KEY}
    )
    assert status == 200, f"HTTP {status}: {body}"
    assert body.get("id") == 4
    assert "fullName" in body, f"Thiếu fullName: {body}"
    assert "email" in body, f"Thiếu email: {body}"
    assert "phone" in body, f"Thiếu phone: {body}"
    assert "role" in body, f"Thiếu role: {body}"
    # Không được lộ password_hash hay username
    assert "password_hash" not in body, "Phản hồi bị lộ password_hash!"
    assert "username" not in body, "Phản hồi internal bị lộ username!"


@test("16. GET /internal/users/{id} không có X-Internal-Key -> 403 FORBIDDEN")
def t16():
    status, body = http("GET", "/internal/users/4")
    assert status == 403, f"HTTP {status} != 403: {body}"
    assert body.get("code") == "FORBIDDEN", f"code sai: {body}"


@test("17. GET /internal/users/{id} sai X-Internal-Key -> 403 FORBIDDEN")
def t17():
    status, body = http("GET", "/internal/users/4",
        headers={"X-Internal-Key": "wrong_key_12345"}
    )
    assert status == 403, f"HTTP {status} != 403: {body}"
    assert body.get("code") == "FORBIDDEN", f"code sai: {body}"


@test("18. GET /internal/users/999999 không tồn tại -> 404 NOT_FOUND")
def t18():
    status, body = http("GET", "/internal/users/999999",
        headers={"X-Internal-Key": INTERNAL_KEY}
    )
    assert status == 404, f"HTTP {status} != 404: {body}"
    assert body.get("code") == "NOT_FOUND", f"code sai: {body}"


@test("19. Đường dẫn không tồn tại -> 404 NOT_FOUND (JSON đúng chuẩn)")
def t19():
    status, body = http("GET", "/nonexistent/path/xyz")
    assert status == 404, f"HTTP {status} != 404: {body}"
    assert "error" in body, f"Thiếu trường error: {body}"
    assert "code" in body, f"Thiếu trường code: {body}"
    assert "details" in body, f"Thiếu trường details: {body}"
    assert body.get("code") == "NOT_FOUND", f"code sai: {body}"


# ============================================================
# Chạy toàn bộ test theo thứ tự
# ============================================================

if __name__ == "__main__":
    print(f"\n{'='*60}")
    print(f"  auth-service Integration Tests")
    print(f"  Target: {AUTH_URL}")
    print(f"  JWT_SECRET: {'*** (đã tải)' if JWT_SECRET else 'KHÔNG TÌM THẤY'}")
    print(f"  INTERNAL_KEY: {INTERNAL_KEY[:10]}...")
    print(f"{'='*60}\n")

    # Thứ tự test quan trọng: token từ t02 dùng lại ở t06, t07; partner từ t10 dùng ở t11, t12
    tests_in_order = [t01, t02, t03, t04, t05, t06, t07, t08, t09, t10, t11, t12, t13, t14, t15, t16, t17, t18, t19]
    for fn in tests_in_order:
        fn()

    print(f"\n{'='*60}")
    passed = sum(1 for _, ok, _ in _results if ok)
    total = len(_results)
    print(f"  Kết quả: {passed}/{total} test PASS")
    if passed < total:
        print(f"\n  Các test FAIL:")
        for name, ok, msg in _results:
            if not ok:
                print(f"    - {name}")
                print(f"      {msg}")
    print(f"{'='*60}\n")

    sys.exit(0 if passed == total else 1)
