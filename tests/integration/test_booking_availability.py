"""
test_booking_availability.py — Test C3: POST /internal/availability của booking-service
và luồng tìm kiếm có ngày qua API Gateway.

Chỉ dùng thư viện chuẩn Python (urllib, json).

Các kiểm tra:
Nội bộ (gọi thẳng booking-service cổng 8003):
 1. Thiếu X-Internal-Key -> 403 FORBIDDEN
 2. Sai X-Internal-Key -> 403 FORBIDDEN
 3. checkIn/checkOut sai định dạng -> 400 VALIDATION_ERROR
 4. checkOut <= checkIn -> 400 VALIDATION_ERROR
 5. roomTypes quá 200 phần tử -> 400 VALIDATION_ERROR
 6. Chưa ai đặt: available = totalRooms gửi lên (truy vấn gộp nhiều loại phòng, đúng thứ tự)
 7. Sau 1 booking: available giảm đúng 1
 8. Đặt hết phòng: available = 0
Qua gateway (cổng 8080):
 9. GET /api/hotels?checkIn&checkOut&guests=2 trả khách sạn khi còn phòng
10. Sau khi loại phòng totalRooms=1 bị đặt hết: GET /api/hotels/{id}/room-types?checkIn&checkOut
    cho loại phòng đó available = 0
11. Khi MỌI loại phòng phù hợp của khách sạn đều hết: tìm kiếm không còn trả khách sạn đó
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
BOOKING_URL = os.getenv("BOOKING_URL", "http://127.0.0.1:8003")


def load_env() -> dict:
    env = {}
    p = Path(__file__).parent.parent.parent / ".env"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, _, v = line.partition("=")
            env[k.strip()] = v.strip()
    return env


ENV = load_env()
INTERNAL_KEY = ENV.get("INTERNAL_KEY", "")


def request(method, url, token=None, payload=None, internal_key=None):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json; charset=utf-8")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if internal_key is not None:
        req.add_header("X-Internal-Key", internal_key)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return resp.getcode(), json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            return e.code, json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            return e.code, {"error": raw, "code": "?", "details": {}}


def availability(check_in, check_out, room_types, internal_key=INTERNAL_KEY):
    return request("POST", f"{BOOKING_URL}/internal/availability",
                   payload={"checkIn": check_in.isoformat(), "checkOut": check_out.isoformat(),
                            "roomTypes": [{"roomTypeId": rid, "totalRooms": total} for rid, total in room_types]},
                   internal_key=internal_key)


def avail_map(code, body):
    return {it["roomTypeId"]: it["available"] for it in body.get("items", [])} if code == 200 else {}


def main():
    results = []

    def check(num, label, ok, detail=""):
        results.append((num, label, ok))
        mark = "PASS" if ok else "FAIL"
        print(f"  [{mark}] {num:2d}. {label}" + (f"  ({detail})" if detail else ""))

    # Đăng nhập guest1 (qua gateway, token thật)
    code, body = request("POST", f"{GATEWAY_URL}/api/auth/login",
                         payload={"username": "guest1", "password": "123456"})
    assert code == 200 and "token" in body, f"Login guest1 thất bại: {code} {body}"
    tok = body["token"]

    # Cửa sổ ngày riêng của test này: +450 ngày so với mốc chung
    # (inventory dùng +0..96, sweeper +300, test_booking_service +400)
    stay = date(2028, 1, 1) + timedelta(days=int(time.time()) % 500 + 450)
    stay_next = stay + timedelta(days=1)
    print(f"Đêm test: {stay}")

    # Lấy thông tin loại phòng của khách sạn 1 (công khai, không cần token)
    code, body = request("GET", f"{GATEWAY_URL}/api/hotels/1/room-types")
    assert code == 200, f"GET room-types: {code} {body}"
    room_info = {rt["id"]: rt for rt in body.get("items", [])}
    assert 1 in room_info and 2 in room_info and 3 in room_info, f"Thiếu room types seed: {sorted(room_info)}"

    # ---------- Nhóm nội bộ ----------
    print("\nNhóm nội bộ (booking-service :8003):")
    code, body = request("POST", f"{BOOKING_URL}/internal/availability",
                         payload={"checkIn": stay.isoformat(), "checkOut": stay_next.isoformat(),
                                  "roomTypes": [{"roomTypeId": 1, "totalRooms": 2}]})
    check(1, "Thiếu X-Internal-Key -> 403 FORBIDDEN", code == 403 and body.get("code") == "FORBIDDEN",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("POST", f"{BOOKING_URL}/internal/availability", internal_key="sai-key-ro-i",
                         payload={"checkIn": stay.isoformat(), "checkOut": stay_next.isoformat(),
                                  "roomTypes": [{"roomTypeId": 1, "totalRooms": 2}]})
    check(2, "Sai X-Internal-Key -> 403 FORBIDDEN", code == 403 and body.get("code") == "FORBIDDEN",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("POST", f"{BOOKING_URL}/internal/availability", internal_key=INTERNAL_KEY,
                         payload={"checkIn": "25-12-2030", "checkOut": stay_next.isoformat(),
                                  "roomTypes": [{"roomTypeId": 1, "totalRooms": 2}]})
    check(3, "checkIn sai định dạng -> 400 VALIDATION_ERROR", code == 400 and body.get("code") == "VALIDATION_ERROR",
          f"HTTP {code} {body.get('code','')}")

    code, body = request("POST", f"{BOOKING_URL}/internal/availability", internal_key=INTERNAL_KEY,
                         payload={"checkIn": stay.isoformat(), "checkOut": stay.isoformat(),
                                  "roomTypes": [{"roomTypeId": 1, "totalRooms": 2}]})
    check(4, "checkOut == checkIn -> 400 VALIDATION_ERROR", code == 400 and body.get("code") == "VALIDATION_ERROR",
          f"HTTP {code} {body.get('code','')}")

    big = [{"roomTypeId": i, "totalRooms": 1} for i in range(201)]
    code, body = request("POST", f"{BOOKING_URL}/internal/availability", internal_key=INTERNAL_KEY,
                         payload={"checkIn": stay.isoformat(), "checkOut": stay_next.isoformat(), "roomTypes": big})
    check(5, "roomTypes 201 phần tử -> 400 VALIDATION_ERROR", code == 400 and body.get("code") == "VALIDATION_ERROR",
          f"HTTP {code} {body.get('code','')}")

    # Chưa ai đặt ở cửa sổ ngày này: available = totalRooms gửi lên; truy vấn gộp 3 loại phòng
    code, body = availability(stay, stay_next, [(1, 2), (2, 1), (3, 2)])
    am = avail_map(code, body)
    check(6, "Chưa ai đặt: available = totalRooms; truy vấn gộp đúng thứ tự 3 loại phòng",
          code == 200 and [it["roomTypeId"] for it in body.get("items", [])] == [1, 2, 3]
          and am.get(1) == 2 and am.get(2) == 1 and am.get(3) == 2,
          f"HTTP {code}, items={body.get('items')}")

    def book(room_type_id):
        c, b = request("POST", f"{GATEWAY_URL}/api/bookings", token=tok, payload={
            "roomTypeId": room_type_id, "checkIn": stay.isoformat(), "checkOut": stay_next.isoformat(),
            "guests": 1, "guestName": "Availability Test", "guestPhone": "0901234567"})
        assert c == 201, f"Đặt phòng room {room_type_id} thất bại: {c} {b}"

    # ---------- Qua gateway: còn phòng ----------
    print("\nQua gateway (còn phòng):")
    code, body = request("GET", f"{GATEWAY_URL}/api/hotels?checkIn={stay.isoformat()}&checkOut={stay_next.isoformat()}&guests=2")
    hotels = body.get("items", []) if code == 200 else []
    check(9, "GET /api/hotels có ngày + guests=2 trả khách sạn 1 khi còn phòng",
          code == 200 and any(h.get("id") == 1 for h in hotels),
          f"HTTP {code}, {len(hotels)} khách sạn")

    # ---------- Đặt dần rồi kiểm tra available giảm ----------
    print("\nĐặt phòng và kiểm tra available giảm:")
    book(1)  # room 1 (totalRooms=2): booking thứ nhất
    code, body = availability(stay, stay_next, [(1, 2)])
    check(7, "Sau 1 booking: available(room 1) giảm đúng 1 (2 -> 1)",
          code == 200 and avail_map(code, body).get(1) == 1, f"items={body.get('items')}")

    book(1)  # room 1: booking thứ hai — hết phòng
    code, body = availability(stay, stay_next, [(1, 2)])
    check(8, "Đặt hết room 1 (totalRooms=2): available = 0",
          code == 200 and avail_map(code, body).get(1) == 0, f"items={body.get('items')}")

    book(2)  # room 2 (totalRooms=1): đặt hết ngay
    code, body = request("GET", f"{GATEWAY_URL}/api/hotels/1/room-types?checkIn={stay.isoformat()}&checkOut={stay_next.isoformat()}")
    rt_map = {rt["id"]: rt.get("available") for rt in body.get("items", [])} if code == 200 else {}
    check(10, "Room 2 (totalRooms=1) đặt hết: room-types có ngày cho available = 0",
          code == 200 and rt_map.get(2) == 0, f"HTTP {code}, available={rt_map}")

    # Đặt hết room 3 (totalRooms=2, capacity 4) để MỌI loại phòng phù hợp guests=2 đều hết
    book(3)
    book(3)
    code, body = request("GET", f"{GATEWAY_URL}/api/hotels?checkIn={stay.isoformat()}&checkOut={stay_next.isoformat()}&guests=2")
    hotels = body.get("items", []) if code == 200 else []
    check(11, "Mọi loại phòng phù hợp đều hết: tìm kiếm không còn trả khách sạn 1",
          code == 200 and all(h.get("id") != 1 for h in hotels),
          f"HTTP {code}, ids={[h.get('id') for h in hotels]}")

    # ---------- Tổng kết ----------
    print(f"\n{'─'*50}")
    failed = [r for r in results if not r[2]]
    for num, label, ok in results:
        if not ok:
            print(f"  FAIL: {num}. {label}")
    print(f"  TỔNG: {len(results) - len(failed)}/{len(results)} PASS")
    print(f"KẾT QUẢ CHUNG (test C3 - internal availability): {'PASS' if not failed else 'FAIL'}")
    sys.exit(0 if not failed else 1)


if __name__ == "__main__":
    main()
