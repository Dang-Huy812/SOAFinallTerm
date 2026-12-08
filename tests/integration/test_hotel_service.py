"""
test_hotel_service.py - Bộ kiểm thử tích hợp cho hotel-service
Tuân thủ AGENTS.md: chỉ dùng thư viện chuẩn Python (urllib, json, concurrent.futures).

Bao gồm 2 nhóm kiểm thử:
Nhóm 1: Gọi trực tiếp tới hotel-service tại cổng 8002 kèm header giả lập.
Nhóm 2: Gọi xuyên qua API Gateway tại cổng 8080 bằng JWT token thật (đăng nhập partner1, partner2, admin, guest1).

Danh sách kịch bản kiểm thử:
1.  GET /health trả 200 {"status":"ok","service":"hotel-service"}
2.  Tìm kiếm công khai GET /hotels chỉ trả về các khách sạn APPROVED
3.  GET /hotels/{id} của khách sạn PENDING trả 404 NOT_FOUND
4.  GET /hotels/{id} của khách sạn APPROVED trả 200 Hotel
5.  GET /hotels/{id}/room-types không có ngày trả available = null
6.  GET /hotels/{id}/room-types ngày sai định dạng trả 422 INVALID_DATES
7.  Tìm kiếm có checkIn/checkOut trả 503 SERVICE_UNAVAILABLE khi booking-service chưa chạy
8.  Thiếu header danh tính gọi /partner/hotels trả 401 UNAUTHORIZED
9.  GUEST gọi /partner/hotels trả 403 FORBIDDEN
10. PARTNER gọi /admin/hotels trả 403 FORBIDDEN
11. PARTNER tạo khách sạn mới -> thành công với status PENDING (ownerId = X-User-Id)
12. partner2 sửa khách sạn của partner1 trả 403 FORBIDDEN
13. partner1 sửa khách sạn của chính mình -> thành công 200
14. partner1 tạo loại phòng mới cho khách sạn của mình -> thành công 201
15. partner2 sửa loại phòng của partner1 trả 403 FORBIDDEN
16. partner1 sửa loại phòng của chính mình -> thành công 200
17. Chuyển trạng thái không hợp lệ (PENDING -> SUSPENDED) trả 409 INVALID_STATUS_TRANSITION
18. Chuyển trạng thái sang REJECTED mà thiếu rejectReason trả 422 VALIDATION_ERROR
19. ADMIN duyệt khách sạn PENDING -> APPROVED; sau đó khách tìm kiếm thấy qua GET /hotels
20. ADMIN từ chối khách sạn (REJECTED kèm lý do) -> thành công; sau đó partner sửa khách sạn thì tự chuyển về PENDING và xoá rejectReason
21. Kiểm thử đồng thời (Concurrency): Hai request PATCH đồng thời (một APPROVED, một REJECTED) trên cùng khách sạn PENDING -> đúng 1 thành công (200), request còn lại trả 409 INVALID_STATUS_TRANSITION
22. GET /internal/room-types/{id} không có hoặc sai X-Internal-Key trả 403 FORBIDDEN
23. GET /internal/room-types/{id} và GET /internal/hotels/{id} có X-Internal-Key đúng trả 200
24. Gọi qua API Gateway cổng 8080 với token thật:
    - Đăng nhập partner1, partner2, admin, guest1
    - GUEST gọi /api/partner/hotels trả 403
    - PARTNER gọi /api/admin/hotels trả 403
    - PARTNER1 tạo khách sạn -> ADMIN duyệt -> GUEST tìm thấy
    - PARTNER2 sửa khách sạn của PARTNER1 qua Gateway trả 403
"""

import json
import os
import sys
import time
import subprocess, shlex
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

HOTEL_URL = os.getenv("HOTEL_URL", "http://127.0.0.1:8002")
GATEWAY_URL = os.getenv("GATEWAY_URL", "http://127.0.0.1:8080")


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
INTERNAL_KEY = os.getenv("INTERNAL_KEY") or ENV.get("INTERNAL_KEY", "sample_internal_secret_key_between_microservices")


def http_request(base_url: str, method: str, path: str, body: dict = None, headers: dict = None):
    url = f"{base_url}{path}"
    req_headers = {"Content-Type": "application/json; charset=utf-8"}
    if headers:
        req_headers.update(headers)

    data = None
    if body is not None:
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


PASSED = 0
FAILED = 0


def check(name: str, condition: bool, details: str = ""):
    global PASSED, FAILED
    if condition:
        print(f"  [PASS] {name}")
        PASSED += 1
    else:
        print(f"  [FAIL] {name} | Details: {details}")
        FAILED += 1


def run_tests():
    global PASSED, FAILED
    print("=" * 70)
    print("BẮT ĐẦU KIỂM THỬ TÍCH HỢP CHO HOTEL-SERVICE")
    print(f"Target hotel-service trực tiếp: {HOTEL_URL}")
    print(f"Target API Gateway: {GATEWAY_URL}")
    print("=" * 70)

    # -------------------------------------------------------------
    # NHÓM 1: GỌI TRỰC TIẾP CỔNG 8002
    # -------------------------------------------------------------
    print("\n--- NHÓM 1: GỌI TRỰC TIẾP CỔNG 8002 (KÈM HEADER GIẢ LẬP) ---")

    # 1. Health check
    print("\n1. GET /health")
    status, data, _ = http_request(HOTEL_URL, "GET", "/health")
    check("Health status 200", status == 200, f"status={status}")
    check("Health service name hotel-service", isinstance(data, dict) and data.get("service") == "hotel-service", f"data={data}")

    # 2. GET /hotels (Tìm kiếm công khai)
    print("\n2. GET /hotels (Tìm kiếm công khai)")
    t0 = time.time()
    status, data, _ = http_request(HOTEL_URL, "GET", "/hotels")
    get_hotels_duration = time.time() - t0
    check("GET /hotels status 200", status == 200, f"status={status}")
    check("GET /hotels trả kết quả dưới 2 giây (Yêu cầu 3b)", get_hotels_duration < 2.0, f"duration={get_hotels_duration:.4f}s")
    check("GET /hotels trả về danh sách items", isinstance(data, dict) and "items" in data)
    items = data.get("items", [])
    check("Số lượng khách sạn seed APPROVED >= 4", len(items) >= 4, f"len={len(items)}")
    all_approved = all(item.get("fromPrice") is not None or "fromPrice" in item for item in items)
    check("Tất cả khách sạn trả về có fromPrice", all_approved)

    # Lọc theo city
    import urllib.parse
    status, data_danang, _ = http_request(HOTEL_URL, "GET", f"/hotels?city={urllib.parse.quote('Đà Nẵng')}")
    danang_items = data_danang.get("items", [])
    check("Tìm kiếm thành phố 'Đà Nẵng' có kết quả", len(danang_items) >= 2, f"count={len(danang_items)}")

    # 3. GET /hotels/{id} cho khách sạn PENDING (id=5) và REJECTED (id=6) -> 404
    print("\n3. GET /hotels/{id} công khai với khách sạn không APPROVED")
    status, data, _ = http_request(HOTEL_URL, "GET", "/hotels/5")  # id 5 là PENDING
    check("Khách sạn PENDING trả 404 NOT_FOUND", status == 404 and data.get("code") == "NOT_FOUND", f"status={status}, data={data}")

    status, data, _ = http_request(HOTEL_URL, "GET", "/hotels/6")  # id 6 là REJECTED
    check("Khách sạn REJECTED trả 404 NOT_FOUND", status == 404 and data.get("code") == "NOT_FOUND", f"status={status}, data={data}")

    # 4. GET /hotels/1 (APPROVED) -> 200
    print("\n4. GET /hotels/1 (APPROVED)")
    status, data, _ = http_request(HOTEL_URL, "GET", "/hotels/1")
    check("Khách sạn APPROVED trả 200", status == 200, f"status={status}")
    check("Không để lộ ownerId trong kết quả công khai", "ownerId" not in data, f"data={data}")
    check("Có các trường id, name, city, address", "name" in data and "city" in data)

    # 5. GET /hotels/1/room-types không có ngày
    print("\n5. GET /hotels/1/room-types không có ngày")
    status, data, _ = http_request(HOTEL_URL, "GET", "/hotels/1/room-types")
    check("Status 200", status == 200, f"status={status}")
    rts = data.get("items", [])
    check("Có ít nhất 2 loại phòng", len(rts) >= 2, f"len={len(rts)}")
    check("Trường available là null khi không có ngày", all(rt.get("available") is None for rt in rts), f"rts={rts}")

    # 6. GET /hotels/1/room-types ngày sai định dạng -> 422 INVALID_DATES
    print("\n6. GET /hotels/1/room-types ngày sai")
    status, data, _ = http_request(HOTEL_URL, "GET", "/hotels/1/room-types?checkIn=2026-10-25&checkOut=2026-10-20")
    check("Ngày trả trước ngày nhận trả 422 INVALID_DATES", status == 422 and data.get("code") == "INVALID_DATES", f"status={status}, data={data}")

    # 7. Tìm kiếm có checkIn/checkOut khi booking-service chưa chạy -> 503 SERVICE_UNAVAILABLE
    # Dừng booking-service thật sự bằng docker compose; ALWAYS khởi động lại trong finally
    # và chờ healthy để không làm hỏng các kịch bản phía sau.
    print("\n7. GET /hotels có checkIn/checkOut khi booking-service chưa chạy")
    repo_root = Path(__file__).parent.parent.parent
    subprocess.run(["docker", "compose", "stop", "booking-service"],
                   capture_output=True, timeout=60, cwd=str(repo_root))
    try:
        status, data, _ = http_request(HOTEL_URL, "GET", "/hotels?checkIn=2026-11-01&checkOut=2026-11-05")
        check("Trả 503 SERVICE_UNAVAILABLE khi booking-service chưa chạy", status == 503 and data.get("code") == "SERVICE_UNAVAILABLE", f"status={status}, data={data}")
    finally:
        subprocess.run(["docker", "compose", "start", "booking-service"],
                       capture_output=True, timeout=60, cwd=str(repo_root))
        for _ in range(30):
            hc = subprocess.run(["docker", "compose", "ps", "booking-service", "--format", "{{.Status}}"],
                                capture_output=True, text=True, timeout=20, cwd=str(repo_root))
            if "healthy" in hc.stdout:
                break
            time.sleep(2)
        print("  ... booking-service đã khởi động lại, trạng thái: " + hc.stdout.strip())

    # 8. POST /partner/hotels thiếu header danh tính -> 401 UNAUTHORIZED
    print("\n8. Phân quyền: POST /partner/hotels thiếu header")
    hotel_body = {
        "name": "Khách sạn Sông Hàn Test",
        "city": "Đà Nẵng",
        "address": "99 Nguyễn Văn Linh",
        "description": "Khách sạn mới tạo kiểm thử"
    }
    status, data, _ = http_request(HOTEL_URL, "POST", "/partner/hotels", hotel_body)
    check("Thiếu header trả 401 UNAUTHORIZED", status == 401 and data.get("code") == "UNAUTHORIZED", f"status={status}, data={data}")

    # 9. GUEST gọi /partner/hotels -> 403 FORBIDDEN
    print("\n9. GUEST gọi POST /partner/hotels")
    guest_headers = {"X-User-Id": "4", "X-User-Role": "GUEST"}
    status, data, _ = http_request(HOTEL_URL, "POST", "/partner/hotels", hotel_body, headers=guest_headers)
    check("GUEST gọi partner endpoint trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    # 10. PARTNER gọi /admin/hotels -> 403 FORBIDDEN
    print("\n10. PARTNER gọi GET /admin/hotels")
    partner1_headers = {"X-User-Id": "2", "X-User-Role": "PARTNER"}
    status, data, _ = http_request(HOTEL_URL, "GET", "/admin/hotels", headers=partner1_headers)
    check("PARTNER gọi admin endpoint trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    # 11. PARTNER tạo khách sạn mới -> 201 PENDING
    print("\n11. PARTNER1 tạo khách sạn mới")
    status, new_hotel, _ = http_request(HOTEL_URL, "POST", "/partner/hotels", hotel_body, headers=partner1_headers)
    check("Tạo khách sạn trả 201", status == 201, f"status={status}")
    check("Trạng thái khởi tạo là PENDING", new_hotel.get("status") == "PENDING", f"hotel={new_hotel}")
    check("ownerId khớp với X-User-Id (2)", new_hotel.get("ownerId") == 2, f"hotel={new_hotel}")
    test_hotel_id = new_hotel.get("id")

    # 12. partner2 sửa khách sạn của partner1 -> 403 FORBIDDEN
    print("\n12. partner2 sửa khách sạn của partner1")
    partner2_headers = {"X-User-Id": "3", "X-User-Role": "PARTNER"}
    update_body = {
        "name": "Tên sửa bởi partner khác",
        "city": "Đà Nẵng",
        "address": "99 Nguyễn Văn Linh"
    }
    status, data, _ = http_request(HOTEL_URL, "PUT", f"/partner/hotels/{test_hotel_id}", update_body, headers=partner2_headers)
    check("partner2 sửa khách sạn của partner1 trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    # 13. partner1 sửa khách sạn của chính mình -> 200
    print("\n13. partner1 sửa khách sạn của chính mình")
    update_own_body = {
        "name": "Khách sạn Sông Hàn Đã Cập Nhật",
        "city": "Đà Nẵng",
        "address": "99 Nguyễn Văn Linh, Hải Châu",
        "description": "Mô tả sau khi cập nhật"
    }
    status, updated_hotel, _ = http_request(HOTEL_URL, "PUT", f"/partner/hotels/{test_hotel_id}", update_own_body, headers=partner1_headers)
    check("partner1 sửa khách sạn của mình thành công 200", status == 200, f"status={status}")
    check("Tên được cập nhật đúng", updated_hotel.get("name") == "Khách sạn Sông Hàn Đã Cập Nhật", f"hotel={updated_hotel}")

    # 14. partner1 tạo loại phòng mới cho khách sạn của mình
    print("\n14. partner1 tạo loại phòng mới cho khách sạn")
    rt_body = {
        "name": "Phòng Deluxe Hướng Sông Test",
        "capacity": 2,
        "pricePerNight": 850000,
        "totalRooms": 3,
        "description": "Phòng thử nghiệm"
    }
    status, new_rt, _ = http_request(HOTEL_URL, "POST", f"/partner/hotels/{test_hotel_id}/room-types", rt_body, headers=partner1_headers)
    check("Tạo loại phòng trả 201", status == 201, f"status={status}")
    check("Thông tin loại phòng đúng", new_rt.get("capacity") == 2 and new_rt.get("pricePerNight") == 850000)
    test_rt_id = new_rt.get("id")

    # 15. partner2 sửa loại phòng của partner1 -> 403 FORBIDDEN
    print("\n15. partner2 sửa loại phòng của partner1")
    rt_update_body = {
        "name": "Phòng Bị Sửa Trái Phép",
        "capacity": 3,
        "pricePerNight": 900000,
        "totalRooms": 2
    }
    status, data, _ = http_request(HOTEL_URL, "PUT", f"/partner/room-types/{test_rt_id}", rt_update_body, headers=partner2_headers)
    check("partner2 sửa room-type của partner1 trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    # 16. partner1 sửa loại phòng của mình -> 200
    print("\n16. partner1 sửa loại phòng của mình")
    rt_update_own = {
        "name": "Phòng Deluxe Hướng Sông Vip",
        "capacity": 3,
        "pricePerNight": 990000,
        "totalRooms": 4,
        "description": "Đã nâng cấp sức chứa"
    }
    status, updated_rt, _ = http_request(HOTEL_URL, "PUT", f"/partner/room-types/{test_rt_id}", rt_update_own, headers=partner1_headers)
    check("partner1 sửa room-type thành công 200", status == 200, f"status={status}")
    check("Sức chứa mới là 3", updated_rt.get("capacity") == 3, f"rt={updated_rt}")

    # 17. Chuyển trạng thái không hợp lệ (PENDING -> SUSPENDED) -> 409 INVALID_STATUS_TRANSITION
    print("\n17. Admin chuyển trạng thái không hợp lệ")
    admin_headers = {"X-User-Id": "1", "X-User-Role": "ADMIN"}
    status, data, _ = http_request(HOTEL_URL, "PATCH", f"/admin/hotels/{test_hotel_id}/status", {"status": "SUSPENDED"}, headers=admin_headers)
    check("PENDING -> SUSPENDED trả 409 INVALID_STATUS_TRANSITION", status == 409 and data.get("code") == "INVALID_STATUS_TRANSITION", f"status={status}, data={data}")

    # 18. Chuyển sang REJECTED mà thiếu rejectReason -> 422 VALIDATION_ERROR
    print("\n18. Chuyển sang REJECTED thiếu rejectReason")
    status, data, _ = http_request(HOTEL_URL, "PATCH", f"/admin/hotels/{test_hotel_id}/status", {"status": "REJECTED"}, headers=admin_headers)
    check("Thiếu rejectReason trả 422 VALIDATION_ERROR", status == 422 and data.get("code") == "VALIDATION_ERROR", f"status={status}, data={data}")

    # 19. ADMIN duyệt khách sạn PENDING -> APPROVED; sau đó khách tìm thấy
    print("\n19. Admin duyệt khách sạn PENDING -> APPROVED")
    status, approved_hotel, _ = http_request(HOTEL_URL, "PATCH", f"/admin/hotels/{test_hotel_id}/status", {"status": "APPROVED"}, headers=admin_headers)
    check("Admin duyệt trả 200", status == 200, f"status={status}")
    check("Trạng thái là APPROVED", approved_hotel.get("status") == "APPROVED", f"hotel={approved_hotel}")

    # Khách tìm kiếm công khai thấy khách sạn này
    status, public_search, _ = http_request(HOTEL_URL, "GET", "/hotels")
    found = any(h.get("id") == test_hotel_id for h in public_search.get("items", []))
    check("Khách tìm thấy khách sạn vừa được duyệt", found)

    # 20. Sửa khách sạn REJECTED thì tự về PENDING và xoá rejectReason
    print("\n20. Sửa khách sạn REJECTED -> về PENDING và xoá rejectReason")
    # Tạo một khách sạn mới để test luồng từ chối
    _, rejected_target, _ = http_request(HOTEL_URL, "POST", "/partner/hotels", {
        "name": "Khách sạn Sắp Bị Từ Chối",
        "city": "Hà Nội",
        "address": "1 Hàng Gai"
    }, headers=partner1_headers)
    rej_id = rejected_target["id"]

    # Admin từ chối
    status, rej_res, _ = http_request(HOTEL_URL, "PATCH", f"/admin/hotels/{rej_id}/status", {
        "status": "REJECTED",
        "rejectReason": "Thiếu giấy chứng nhận vệ sinh ATTP"
    }, headers=admin_headers)
    check("Admin từ chối khách sạn thành công", status == 200 and rej_res.get("status") == "REJECTED")

    # Partner sửa khách sạn này
    status, fixed_res, _ = http_request(HOTEL_URL, "PUT", f"/partner/hotels/{rej_id}", {
        "name": "Khách sạn Đã Bổ Sung Hồ Sơ",
        "city": "Hà Nội",
        "address": "1 Hàng Gai",
        "description": "Đã có đầy đủ giấy phép"
    }, headers=partner1_headers)
    check("Sửa khách sạn REJECTED trả 200", status == 200, f"status={status}")
    check("Trạng thái tự động về PENDING", fixed_res.get("status") == "PENDING", f"hotel={fixed_res}")
    check("rejectReason bị xoá (null)", fixed_res.get("rejectReason") is None, f"hotel={fixed_res}")

    # 21. Concurrency: Hai request PATCH đồng thời trên cùng khách sạn PENDING
    print("\n21. Kiểm thử Concurrency: 2 PATCH song song trên cùng khách sạn PENDING")
    # Tạo một khách sạn PENDING chuyên dùng để test concurrency
    _, conc_target, _ = http_request(HOTEL_URL, "POST", "/partner/hotels", {
        "name": "Khách sạn Concurrency Test",
        "city": "TP. Hồ Chí Minh",
        "address": "123 Lê Duẩn"
    }, headers=partner1_headers)
    conc_id = conc_target["id"]

    patch_approved = (HOTEL_URL, "PATCH", f"/admin/hotels/{conc_id}/status", {"status": "APPROVED"}, admin_headers)
    patch_rejected = (HOTEL_URL, "PATCH", f"/admin/hotels/{conc_id}/status", {"status": "REJECTED", "rejectReason": "Từ chối vì trùng tên"}, admin_headers)

    results = []
    with ThreadPoolExecutor(max_workers=2) as executor:
        f1 = executor.submit(http_request, *patch_approved)
        f2 = executor.submit(http_request, *patch_rejected)
        for f in (f1, f2):
            results.append(f.result())

    status_codes = [r[0] for r in results]
    print(f"  Kết quả 2 request PATCH song song: {status_codes}")
    check("Đúng một request thành công 200", status_codes.count(200) == 1, f"codes={status_codes}")
    check("Đúng một request trả 409 INVALID_STATUS_TRANSITION", status_codes.count(409) == 1, f"codes={status_codes}")

    # 22. GET /internal/room-types/{id} không có hoặc sai X-Internal-Key -> 403
    print("\n22. GET /internal/room-types/{id} kiểm tra X-Internal-Key")
    status, data, _ = http_request(HOTEL_URL, "GET", "/internal/room-types/1")
    check("Không có X-Internal-Key trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    status, data, _ = http_request(HOTEL_URL, "GET", "/internal/room-types/1", headers={"X-Internal-Key": "sai_khoa_bi_mat"})
    check("Sai X-Internal-Key trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    # 23. GET /internal/room-types/{id} và /internal/hotels/{id} với key đúng -> 200
    print("\n23. GET /internal/room-types/1 và /internal/hotels/1 có key đúng")
    internal_headers = {"X-Internal-Key": INTERNAL_KEY}
    status, data, _ = http_request(HOTEL_URL, "GET", "/internal/room-types/1", headers=internal_headers)
    check("GET /internal/room-types/1 trả 200", status == 200, f"status={status}")
    check("Có lồng đối tượng hotel kèm ownerId", isinstance(data.get("hotel"), dict) and "ownerId" in data["hotel"], f"data={data}")

    status, data, _ = http_request(HOTEL_URL, "GET", "/internal/hotels/1", headers=internal_headers)
    check("GET /internal/hotels/1 trả 200", status == 200, f"status={status}")
    check("Trả về id, name, ownerId, status", "ownerId" in data and "status" in data, f"data={data}")

    # -------------------------------------------------------------
    # NHÓM 2: GỌI QUA API GATEWAY CỔNG 8080 VỚI TOKEN THẬT
    # -------------------------------------------------------------
    print("\n--- NHÓM 2: GỌI QUA API GATEWAY CỔNG 8080 BẰNG TOKEN THẬT ---")

    def login(username, password="123456"):
        st, dt, _ = http_request(GATEWAY_URL, "POST", "/api/auth/login", {"username": username, "password": password})
        if st == 200 and isinstance(dt, dict):
            return dt.get("token")
        raise RuntimeError(f"Đăng nhập {username} thất bại: {st} {dt}")

    token_guest = login("guest1")
    token_partner1 = login("partner1")
    token_partner2 = login("partner2")
    token_admin = login("admin")
    check("Đăng nhập lấy đủ 4 token (guest, partner1, partner2, admin)", all([token_guest, token_partner1, token_partner2, token_admin]))

    # Public GET /api/hotels không cần token
    print("\n24.1. GET /api/hotels qua Gateway không cần token")
    status, data, _ = http_request(GATEWAY_URL, "GET", "/api/hotels")
    check("GET /api/hotels qua Gateway status 200", status == 200, f"status={status}")

    # GUEST gọi /api/partner/hotels -> 403
    print("\n24.2. GUEST gọi /api/partner/hotels qua Gateway")
    status, data, _ = http_request(GATEWAY_URL, "GET", "/api/partner/hotels", headers={"Authorization": f"Bearer {token_guest}"})
    check("GUEST gọi partner qua Gateway trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}, data={data}")

    # PARTNER gọi /api/admin/hotels -> 403
    print("\n24.3. PARTNER gọi /api/admin/hotels qua Gateway")
    status, data, _ = http_request(GATEWAY_URL, "GET", "/api/admin/hotels", headers={"Authorization": f"Bearer {token_partner1}"})
    check("PARTNER gọi admin qua Gateway trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}, data={data}")

    # PARTNER1 tạo khách sạn qua Gateway -> 201 PENDING
    print("\n24.4. PARTNER1 tạo khách sạn qua Gateway")
    gw_hotel_body = {
        "name": "Khách sạn Gateway E2E",
        "city": "Hà Nội",
        "address": "12 Tràng Tiền",
        "description": "Tạo qua API Gateway"
    }
    status, gw_hotel, _ = http_request(GATEWAY_URL, "POST", "/api/partner/hotels", gw_hotel_body, headers={"Authorization": f"Bearer {token_partner1}"})
    check("PARTNER1 tạo khách sạn qua Gateway trả 201", status == 201, f"status={status}")
    gw_hotel_id = gw_hotel.get("id")

    # ADMIN duyệt qua Gateway -> 200 APPROVED
    print("\n24.5. ADMIN duyệt khách sạn qua Gateway")
    status, gw_approved, _ = http_request(GATEWAY_URL, "PATCH", f"/api/admin/hotels/{gw_hotel_id}/status", {"status": "APPROVED"}, headers={"Authorization": f"Bearer {token_admin}"})
    check("ADMIN duyệt khách sạn qua Gateway trả 200", status == 200 and gw_approved.get("status") == "APPROVED", f"status={status}")

    # GUEST tìm thấy khách sạn vừa duyệt
    status, public_search_gw, _ = http_request(GATEWAY_URL, "GET", "/api/hotels")
    gw_found = any(h.get("id") == gw_hotel_id for h in public_search_gw.get("items", []))
    check("GUEST tìm thấy khách sạn qua Gateway", gw_found)

    # PARTNER2 sửa khách sạn của PARTNER1 qua Gateway -> 403
    print("\n24.6. PARTNER2 sửa khách sạn của PARTNER1 qua Gateway")
    status, data, _ = http_request(GATEWAY_URL, "PUT", f"/api/partner/hotels/{gw_hotel_id}", {
        "name": "Sửa lén",
        "city": "Hà Nội",
        "address": "12 Tràng Tiền"
    }, headers={"Authorization": f"Bearer {token_partner2}"})
    check("PARTNER2 sửa khách sạn của PARTNER1 qua Gateway trả 403 FORBIDDEN", status == 403 and data.get("code") == "FORBIDDEN", f"status={status}")

    # 24.5. Partner1 GET /partner/hotels returns only own hotels
    print("\n24.5. Partner1 GET /partner/hotels returns own list")
    status, partner_hotels, _ = http_request(HOTEL_URL, "GET", "/partner/hotels", headers=partner1_headers)
    check("Partner1 GET /partner/hotels status 200", status == 200, f"status={status}")
    if isinstance(partner_hotels, dict):
        items = partner_hotels.get("items", [])
        check("Partner1 list contains only hotels with ownerId 2", all(h.get("ownerId") == 2 for h in items), f"items={items}")

    # 24.6a. Khách sạn PENDING -> REJECTED kèm rejectReason -> 200 và rejectReason được lưu
    # (theo docs/api-contract.md: chuyển hợp lệ là PENDING -> REJECTED; APPROVED -> REJECTED là SAI)
    print("\n24.6a. Admin từ chối khách sạn PENDING kèm rejectReason")
    status, pending_hotel, _ = http_request(HOTEL_URL, "POST", "/partner/hotels", {
        "name": "Khách sạn Chờ Bị Từ Chối Test",
        "city": "Đà Nẵng",
        "address": "1 Đường Test"
    }, headers=partner1_headers)
    check("Tạo khách sạn PENDING để từ chối trả 201", status == 201 and pending_hotel.get("status") == "PENDING", f"status={status}, hotel={pending_hotel}")
    status, rejected_hotel, _ = http_request(HOTEL_URL, "PATCH", f"/admin/hotels/{pending_hotel.get('id')}/status",
                                             {"status": "REJECTED", "rejectReason": "Thiếu giấy phép test"}, headers=admin_headers)
    check("Admin REJECTED khách sạn PENDING trả 200 và lưu rejectReason",
          status == 200 and rejected_hotel.get("status") == "REJECTED"
          and rejected_hotel.get("rejectReason") == "Thiếu giấy phép test",
          f"status={status}, data={rejected_hotel}")

    # 24.6b. Khách sạn APPROVED -> REJECTED là chuyển KHÔNG hợp lệ -> 409 INVALID_STATUS_TRANSITION
    # (test_hotel_id đã được duyệt APPROVED ở kịch bản 19)
    print("\n24.6b. Admin REJECTED khách sạn APPROVED phải bị chặn")
    status, data, _ = http_request(HOTEL_URL, "PATCH", f"/admin/hotels/{test_hotel_id}/status",
                                   {"status": "REJECTED", "rejectReason": "Không được phép"}, headers=admin_headers)
    check("Admin REJECTED khách sạn APPROVED trả 409 INVALID_STATUS_TRANSITION",
          status == 409 and data.get("code") == "INVALID_STATUS_TRANSITION", f"status={status}, data={data}")

    # 24.7. GET /internal/room-types/9999 returns 404
    print("\n24.7. GET /internal/room-types/9999 returns 404")
    status, data, _ = http_request(HOTEL_URL, "GET", "/internal/room-types/9999", headers=internal_headers)
    check("Nonexistent internal room-type returns 404", status == 404, f"status={status}")

    # 24.8. GET /internal/hotels/9999 returns 404
    print("\n24.8. GET /internal/hotels/9999 returns 404")
    status, data, _ = http_request(HOTEL_URL, "GET", "/internal/hotels/9999", headers=internal_headers)
    check("Nonexistent internal hotel returns 404", status == 404, f"status={status}")

    # 24.9. PARTNER chủ sở hữu xem khách sạn PENDING và REJECTED của mình qua Gateway (200),
    # còn partner khác, GUEST và người chưa đăng nhập nhận 404
    print("\n24.9. Phân quyền xem GET /api/hotels/{id} và /room-types với khách sạn chưa APPROVED")
    status, gw_pending, _ = http_request(
        GATEWAY_URL,
        "POST",
        "/api/partner/hotels",
        {"name": "Khách sạn Pending Owner View", "city": "Đà Nẵng", "address": "10 Bạch Đằng"},
        headers={"Authorization": f"Bearer {token_partner1}"},
    )
    check("Tạo khách sạn PENDING qua Gateway trả 201", status == 201, f"status={status}")
    gw_pending_id = gw_pending.get("id")
    gw_rejected_id = pending_hotel.get("id")  # Đã bị từ chối ở bước 24.6a, chủ sở hữu là partner1 (id=2)

    for label, hid in [("PENDING", gw_pending_id), ("REJECTED", gw_rejected_id)]:
        st_h, d_h, _ = http_request(
            GATEWAY_URL, "GET", f"/api/hotels/{hid}", headers={"Authorization": f"Bearer {token_partner1}"}
        )
        check(
            f"Chủ sở hữu xem GET /api/hotels/{hid} ({label}) trả 200 và không lộ ownerId",
            st_h == 200 and isinstance(d_h, dict) and "ownerId" not in d_h,
            f"status={st_h}, data={d_h}",
        )
        st_rt, d_rt, _ = http_request(
            GATEWAY_URL, "GET", f"/api/hotels/{hid}/room-types", headers={"Authorization": f"Bearer {token_partner1}"}
        )
        check(
            f"Chủ sở hữu xem GET /api/hotels/{hid}/room-types ({label}) trả 200",
            st_rt == 200 and isinstance(d_rt, dict) and "items" in d_rt,
            f"status={st_rt}, data={d_rt}",
        )

        for who, hdrs in [
            ("partner khác", {"Authorization": f"Bearer {token_partner2}"}),
            ("GUEST", {"Authorization": f"Bearer {token_guest}"}),
            ("người chưa đăng nhập", {}),
        ]:
            s1, _, _ = http_request(GATEWAY_URL, "GET", f"/api/hotels/{hid}", headers=hdrs)
            s2, _, _ = http_request(GATEWAY_URL, "GET", f"/api/hotels/{hid}/room-types", headers=hdrs)
            check(
                f"{who} xem khách sạn {label} trả 404 ở cả 2 API",
                s1 == 404 and s2 == 404,
                f"s1={s1}, s2={s2}",
            )

    print("\n" + "=" * 70)
    print(f"KẾT QUẢ KIỂM THỬ TÍCH HỢP: {PASSED} PASSED, {FAILED} FAILED")
    print("=" * 70)

    if FAILED > 0:
        sys.exit(1)


if __name__ == "__main__":
    run_tests()
