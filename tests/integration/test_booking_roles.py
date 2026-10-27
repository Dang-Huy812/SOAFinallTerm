"""
tests/integration/test_booking_roles.py

Kiểm tra phân quyền 2 endpoint xem booking (lượt S4):
  - GET /partner/hotels/{id}/bookings: chỉ PARTNER; kiểm tra 2 lớp (đúng role VÀ
    đúng chủ sở hữu qua hotel-service /internal/hotels/{id}); lọc ?status= tuỳ chọn.
  - GET /admin/bookings: chỉ ADMIN; lọc ?status= và ?hotelId= tuỳ chọn.

Chỉ dùng thư viện chuẩn Python. Thoát mã 1 nếu có FAIL.
"""

import json
import sys
import time
import urllib.error
import urllib.request

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = "http://localhost:8080/api"

results = []


def call(method, path, payload=None, token=None, timeout=20):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.getcode(), json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode())
        except Exception:
            body = {}
        return e.code, body


def login(username):
    code, body = call("POST", "/auth/login", {"username": username, "password": "123456"})
    if code != 200 or "token" not in body:
        raise RuntimeError(f"Đăng nhập {username} thất bại: {code} {body}")
    return body["token"]


def check(name, ok, extra=""):
    results.append((name, ok))
    print(("PASS" if ok else "FAIL"), name, extra if extra else "")


def main():
    print("=" * 64)
    print("  TEST PHÂN QUYỀN BOOKING: partner/admin endpoints (lượt S4)")
    print("=" * 64)

    tok_p1 = login("partner1")   # sở hữu khách sạn 1, 2
    tok_p2 = login("partner2")   # sở hữu khách sạn 3, 4
    tok_admin = login("admin")
    tok_g1 = login("guest1")

    # Chọn room type thuộc khách sạn 1 (của partner1, APPROVED), không hard-code id
    with urllib.request.urlopen(f"{BASE}/hotels/1/room-types", timeout=10) as r:
        room_types = json.loads(r.read().decode()).get("items", [])
    rt = next(rt for rt in room_types if rt.get("totalRooms", 0) >= 1)
    print(f"Dùng hotel 1 (partner1), room_type {rt['id']} ({rt['name']})\n")

    # Tạo một booking mới của guest1 tại khách sạn 1 (giữ HOLD)
    from datetime import date, timedelta
    check_in = date.today() + timedelta(days=365 + int(time.time()) % 100)
    code, booking = call("POST", "/bookings", {
        "roomTypeId": rt["id"], "checkIn": check_in.isoformat(),
        "checkOut": (check_in + timedelta(days=1)).isoformat(),
        "guests": 1, "guestName": "Nguyen Roles", "guestPhone": "0901234567",
    }, tok_g1)
    assert code == 201, f"Tạo booking thất bại: {code} {booking}"
    hotel_id = booking["hotelId"]
    booking_id = booking["id"]
    print(f"Booking mới: id={booking_id}, hotelId={hotel_id}\n")

    # -------- Partner endpoint --------
    code, body = call("GET", f"/partner/hotels/{hotel_id}/bookings", None, tok_p1)
    items = body.get("items", []) if isinstance(body, dict) else []
    check("T1. partner1 xem booking khách sạn mình -> 200, có booking vừa tạo",
          code == 200 and any(b.get("id") == booking_id for b in items),
          f"HTTP {code}, {len(items)} items")

    code, body = call("GET", f"/partner/hotels/{hotel_id}/bookings?status=HOLD", None, tok_p1)
    items = body.get("items", []) if isinstance(body, dict) else []
    check("T2. Lọc status=HOLD -> mọi item đều HOLD và có booking mới",
          code == 200 and items and all(b.get("status") == "HOLD" for b in items)
          and any(b.get("id") == booking_id for b in items),
          f"HTTP {code}, {len(items)} items")

    code, body = call("GET", f"/partner/hotels/{hotel_id}/bookings?status=ABC", None, tok_p1)
    check("T3. status không hợp lệ -> 400 VALIDATION_ERROR",
          code == 400 and body.get("code") == "VALIDATION_ERROR", f"HTTP {code} {body.get('code')}")

    code, body = call("GET", f"/partner/hotels/{hotel_id}/bookings", None, tok_p2)
    check("T4. partner2 xem khách sạn của partner1 -> 403 FORBIDDEN",
          code == 403 and body.get("code") == "FORBIDDEN", f"HTTP {code} {body.get('code')}")

    code, body = call("GET", "/partner/hotels/9999/bookings", None, tok_p1)
    check("T5. Khách sạn không tồn tại -> 404 NOT_FOUND",
          code == 404 and body.get("code") == "NOT_FOUND", f"HTTP {code} {body.get('code')}")

    # -------- Admin endpoint --------
    code, body = call("GET", "/admin/bookings", None, tok_g1)
    check("T6a. GUEST gọi admin endpoint -> 403 FORBIDDEN",
          code == 403 and body.get("code") == "FORBIDDEN", f"HTTP {code} {body.get('code')}")

    code, body = call("GET", f"/partner/hotels/{hotel_id}/bookings", None, tok_g1)
    check("T6b. GUEST gọi partner endpoint -> 403 FORBIDDEN",
          code == 403 and body.get("code") == "FORBIDDEN", f"HTTP {code} {body.get('code')}")

    code, body = call("GET", "/admin/bookings", None, tok_admin)
    items = body.get("items", []) if isinstance(body, dict) else []
    # "Mới nhất trước": createdAt của phần tử đứng trước phải >= phần tử sau
    # (so sánh theo giây — DB sắp theo microsecond nên không xác minh chặt hơn được từ output)
    newest_first = all(items[i].get("createdAt", "") >= items[i + 1].get("createdAt", "")
                       for i in range(len(items) - 1))
    check("T7a. ADMIN xem mọi booking -> 200, có booking mới, sắp mới nhất trước",
          code == 200 and any(b.get("id") == booking_id for b in items) and newest_first,
          f"HTTP {code}, {len(items)} items")

    code, body = call("GET", f"/admin/bookings?hotelId={hotel_id}&status=HOLD", None, tok_admin)
    items = body.get("items", []) if isinstance(body, dict) else []
    check("T7b. ADMIN lọc hotelId + status -> đúng hotel, đúng trạng thái",
          code == 200 and items and all(b.get("hotelId") == hotel_id and b.get("status") == "HOLD" for b in items)
          and any(b.get("id") == booking_id for b in items),
          f"HTTP {code}, {len(items)} items")

    code, body = call("GET", "/admin/bookings?hotelId=abc", None, tok_admin)
    check("T8. hotelId không phải số -> 400 VALIDATION_ERROR",
          code == 400 and body.get("code") == "VALIDATION_ERROR", f"HTTP {code} {body.get('code')}")

    # -------- Thiếu token --------
    code, _ = call("GET", f"/partner/hotels/{hotel_id}/bookings")
    check("T9a. Partner endpoint thiếu token -> 401", code == 401, f"HTTP {code}")
    code, _ = call("GET", "/admin/bookings")
    check("T9b. Admin endpoint thiếu token -> 401", code == 401, f"HTTP {code}")

    # -------- Tổng kết --------
    print("\n" + "-" * 64)
    fails = [name for name, ok in results if not ok]
    for name, ok in results:
        print(f"  [{ 'PASS' if ok else 'FAIL' }] {name}")
    print("-" * 64)
    print(f"  TỔNG: {len(results) - len(fails)}/{len(results)} PASS")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
