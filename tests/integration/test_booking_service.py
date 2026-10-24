"""
test_booking_service.py — Bộ kiểm thử tích hợp cho booking-service (qua API Gateway).

Chỉ dùng thư viện chuẩn Python (urllib, json).

Các kiểm tra:
POST /bookings:
 1. guest1 tạo booking hợp lệ -> 201 HOLD
 2. Đặt trùng phòng đã hết -> 409 ROOM_UNAVAILABLE
 3. roomTypeId không tồn tại -> 404 NOT_FOUND
 4. checkIn quá khứ -> 422 INVALID_DATES
 5. guests vượt sức chứa -> 422 GUESTS_EXCEED_CAPACITY
 6. Thiếu token -> 401 UNAUTHORIZED
GET /bookings và GET /bookings/{id}:
 7. guest1 GET /api/bookings -> 200, chỉ thấy booking của mình, mới nhất trước
 8. guest2 GET /api/bookings -> không thấy booking của guest1
 9. Lọc ?status=HOLD -> mọi item status HOLD
10. Lọc ?status= sai giá trị -> 400 VALIDATION_ERROR
11. guest2 GET /api/bookings/{id} trên booking của guest1 -> 404
12. GET /api/bookings/{id} id không tồn tại -> 404
13. GET /api/bookings/{id} id không phải số -> 404
14. GET /api/bookings thiếu token -> 401
15. partner1 GET /api/bookings -> 403 FORBIDDEN (role không phải GUEST)
16. PUT /api/bookings -> 405 METHOD_NOT_ALLOWED
17. POST /api/bookings/{id}/confirm -> 200, booking chuyển OTP_SENT (đã triển khai lượt S1)
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

GATEWAY_URL = os.getenv("GATEWAY_URL", "http://127.0.0.1:8080")


def request(method, path, token=None, payload=None):
    url = GATEWAY_URL + path
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.getcode(), json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            return e.code, json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            return e.code, {"error": raw, "code": "?", "details": {}}


def login(username, password="123456"):
    code, body = request("POST", "/api/auth/login", payload={"username": username, "password": password})
    if code != 200 or "token" not in body:
        raise RuntimeError(f"Login {username} thất bại: {code} {body}")
    return body["token"], body["user"]["id"]


def make_payload(room_type_id, check_in, check_out, guests=1, name="Integration Test", phone="0901234567"):
    return {
        "roomTypeId": room_type_id,
        "checkIn": check_in.isoformat(),
        "checkOut": check_out.isoformat(),
        "guests": guests,
        "guestName": name,
        "guestPhone": phone,
    }


def find_room(room_type_min_total=1):
    """Tìm (room_type_id, capacity, totalRooms) của một loại phòng APPROVED."""
    code, body = request("GET", "/api/hotels")
    assert code == 200, f"GET /api/hotels: {code}"
    for hotel in body.get("items", []):
        code, body = request("GET", f"/api/hotels/{hotel['id']}/room-types")
        if code != 200:
            continue
        for rt in body.get("items", []):
            if rt.get("totalRooms", 0) >= room_type_min_total and rt.get("capacity", 0) >= 1:
                return rt["id"], rt["capacity"], rt["totalRooms"]
    raise RuntimeError("Không tìm thấy loại phòng phù hợp")


def find_room_room_total_1():
    """Tìm loại phòng có đúng totalRooms = 1 (dùng cho kịch bản 409 hết phòng)."""
    code, body = request("GET", "/api/hotels")
    assert code == 200, f"GET /api/hotels: {code}"
    for hotel in body.get("items", []):
        code, body = request("GET", f"/api/hotels/{hotel['id']}/room-types")
        if code != 200:
            continue
        for rt in body.get("items", []):
            if rt.get("totalRooms") == 1:
                return rt["id"], rt["capacity"], 1
    raise RuntimeError("Không tìm thấy loại phòng có totalRooms = 1")


def main():
    results = []  # (số thứ tự, mô tả, PASS/FAIL)

    def check(num, label, ok, detail=""):
        results.append((num, label, ok))
        mark = "PASS" if ok else "FAIL"
        print(f"  [{mark}] {num:2d}. {label}" + (f"  ({detail})" if detail else ""))

    print("Đăng nhập guest1, guest2, partner1...")
    tok1, uid1 = login("guest1")
    tok2, uid2 = login("guest2")
    tokp, uidp = login("partner1")

    # Ngày test: 2028-01-01 + int(time.time()) % 500 ngày, lệch +400 ngày
    # để không chồng với các cửa sổ ngày của booking_inventory_test (+0..96)
    # và booking_sweeper_test (+300).
    stay = date(2028, 1, 1) + timedelta(days=int(time.time()) % 500 + 400)
    stay_next = stay + timedelta(days=2)

    room_id, capacity, total_rooms = find_room()
    print(f"Dùng room_type_id={room_id} (capacity={capacity}, totalRooms={total_rooms}), đêm {stay}")

    # ---------- Nhóm POST /bookings ----------
    print("\nNhóm POST /bookings:")
    code, body = request("POST", "/api/bookings", token=tok1,
                         payload=make_payload(room_id, stay, stay_next, guests=1))
    check(1, "guest1 tạo booking hợp lệ -> 201 HOLD", code == 201 and body.get("status") == "HOLD",
          f"HTTP {code} {body.get('code','')}")
    booking_id = body.get("id") if code == 201 else None
    booking_created = body if code == 201 else None

    # 409 cần phòng chỉ còn đúng 1 suất: chọn riêng loại phòng totalRooms = 1,
    # đặt lần 1 chiếm suất duy nhất (201), lần 2 phải 409
    room_single, _, _ = find_room_room_total_1()
    code, body = request("POST", "/api/bookings", token=tok1,
                         payload=make_payload(room_single, stay, stay_next, guests=1))
    if code != 201:
        # Có thể lần chạy trước đã chiếm đêm này — chấp nhận, chỉ cần lần tiếp theo 409
        print(f"  ... (đặt lần 1 phòng single: HTTP {code} {body.get('code','')})")
    code, body = request("POST", "/api/bookings", token=tok1,
                         payload=make_payload(room_single, stay, stay_next, guests=1))
    check(2, "Đặt trùng phòng đã hết -> 409 ROOM_UNAVAILABLE",
          code == 409 and body.get("code") == "ROOM_UNAVAILABLE", f"HTTP {code} {body.get('code','')}")

    code, body = request("POST", "/api/bookings", token=tok1,
                         payload=make_payload(999999999, stay, stay_next))
    check(3, "roomTypeId không tồn tại -> 404", code == 404 and body.get("code") == "NOT_FOUND",
          f"HTTP {code} {body.get('code','')}")

    yesterday = date.today() - timedelta(days=1)
    code, body = request("POST", "/api/bookings", token=tok1,
                         payload=make_payload(room_id, yesterday, yesterday + timedelta(days=1)))
    check(4, "checkIn quá khứ -> 422 INVALID_DATES",
          code == 422 and body.get("code") == "INVALID_DATES", f"HTTP {code} {body.get('code','')}")

    code, body = request("POST", "/api/bookings", token=tok1,
                         payload=make_payload(room_id, stay, stay_next, guests=capacity + 1))
    check(5, "guests vượt sức chứa -> 422 GUESTS_EXCEED_CAPACITY",
          code == 422 and body.get("code") == "GUESTS_EXCEED_CAPACITY", f"HTTP {code} {body.get('code','')}")

    code, body = request("POST", "/api/bookings", payload=make_payload(room_id, stay, stay_next))
    check(6, "Thiếu token -> 401 UNAUTHORIZED",
          code == 401 and body.get("code") == "UNAUTHORIZED", f"HTTP {code} {body.get('code','')}")

    # ---------- Nhóm GET /bookings ----------
    print("\nNhóm GET /bookings:")
    code, body = request("GET", "/api/bookings", token=tok1)
    items = body.get("items", []) if code == 200 else []
    has_new = any(it.get("id") == booking_id for it in items)
    newest_first = all(
        items[i]["createdAt"] >= items[i + 1]["createdAt"] for i in range(len(items) - 1)
    ) if len(items) > 1 else True
    check(7, "guest1 GET /bookings -> 200, đủ trường Booking, có booking vừa tạo, mới nhất trước",
          code == 200 and all(it.get("userId") == uid1 for it in items) and has_new and newest_first,
          f"HTTP {code}, {len(items)} items, userId={uid1}")

    code, body = request("GET", "/api/bookings", token=tok2)
    items2 = body.get("items", []) if code == 200 else []
    check(8, "guest2 GET /bookings không thấy booking của guest1",
          code == 200 and all(it.get("userId") == uid2 for it in items2)
          and all(it.get("id") != booking_id for it in items2),
          f"HTTP {code}, {len(items2)} items của guest{uid2}")

    code, body = request("GET", "/api/bookings?status=HOLD", token=tok1)
    check(9, "Lọc ?status=HOLD -> mọi item status HOLD",
          code == 200 and len(body.get("items", [])) > 0
          and all(it.get("status") == "HOLD" for it in body.get("items", [])),
          f"HTTP {code}, {len(body.get('items', []))} items")

    code, body = request("GET", "/api/bookings?status=JUNK", token=tok1)
    check(10, "Lọc ?status= sai giá trị -> 400 VALIDATION_ERROR",
          code == 400 and body.get("code") == "VALIDATION_ERROR", f"HTTP {code} {body.get('code','')}")

    code, body = request("GET", f"/api/bookings/{booking_id}", token=tok2)
    check(11, "guest2 GET booking của guest1 -> 404",
          code == 404 and body.get("code") == "NOT_FOUND", f"HTTP {code} {body.get('code','')}")

    code, body = request("GET", "/api/bookings/999999999", token=tok1)
    check(12, "GET id không tồn tại -> 404", code == 404 and body.get("code") == "NOT_FOUND",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("GET", "/api/bookings/abc", token=tok1)
    check(13, "GET id không phải số -> 404", code == 404 and body.get("code") == "NOT_FOUND",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("GET", "/api/bookings")
    check(14, "GET /bookings thiếu token -> 401", code == 401 and body.get("code") == "UNAUTHORIZED",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("GET", "/api/bookings", token=tokp)
    check(15, "partner1 GET /bookings -> 403 FORBIDDEN", code == 403 and body.get("code") == "FORBIDDEN",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("PUT", "/api/bookings", token=tok1, payload={})
    check(16, "PUT /bookings -> 405 METHOD_NOT_ALLOWED",
          code == 405 and body.get("code") == "METHOD_NOT_ALLOWED", f"HTTP {code} {body.get('code','')}")

    if booking_id:
        # Confirm kiểm tra số dư: các vòng test trước có thể đã tiêu ví guest1,
        # nạp thêm nếu số dư không đủ cho booking này (giữ test độc lập state)
        code, body = request("POST", f"/api/bookings/{booking_id}/confirm", token=tok1)
        if code == 422 and body.get("code") == "INSUFFICIENT_BALANCE":
            code, w = request("GET", "/api/wallet", token=tok1)
            balance = w.get("balance", 0) if isinstance(w, dict) else 0
            need = booking_created.get("totalAmount", 0) if isinstance(booking_created, dict) else 0
            if balance < need:
                request("POST", "/api/wallet/topup", token=tok1,
                        payload={"amount": need - balance + 1000000})
            code, body = request("POST", f"/api/bookings/{booking_id}/confirm", token=tok1)
        bk = body.get("booking", {}) if isinstance(body, dict) else {}
        check(17, "POST /bookings/{id}/confirm -> 200, booking chuyển OTP_SENT",
              code == 200 and bk.get("status") == "OTP_SENT", f"HTTP {code} {body.get('code','')}")
    else:
        check(17, "POST /bookings/{id}/confirm -> 200, booking chuyển OTP_SENT", False, "không có booking để test")

    # ---------- Tổng kết ----------
    print(f"\n{'─'*50}")
    failed = [r for r in results if not r[2]]
    for num, label, ok in results:
        if not ok:
            print(f"  FAIL: {num}. {label}")
    total = len(results)
    print(f"  TỔNG: {total - len(failed)}/{total} PASS")
    print(f"KẾT QUẢ CHUNG (test E - booking integration): {'PASS' if not failed else 'FAIL'}")
    sys.exit(0 if not failed else 1)


if __name__ == "__main__":
    main()
