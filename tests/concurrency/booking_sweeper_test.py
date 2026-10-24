"""
tests/concurrency/booking_sweeper_test.py — Test D: job nền hết hạn giữ chỗ (HoldSweeper).

Kịch bản:
1. Đăng nhập guest1 (123456) qua gateway.
2. Chọn loại phòng có totalRooms = 1 qua GET /api/hotels và /api/hotels/{id}/room-types.
3. Đặt 1 đêm ở ngày xa (2028-01-01 + int(time.time()) % 500 ngày, lệch +300 ngày
   để không chồng với các cửa sổ của booking_inventory_test) → 201 HOLD.
4. Kiểm tra booked = 1 trong room_inventory (qua psql).
5. Ép hold_expires_at về quá khứ bằng UPDATE trong psql.
6. Chờ tối đa 25 giây, poll GET /api/bookings/{id} đến khi status = EXPIRED.
7. Kiểm tra booked quay về 0.
8. Chờ thêm hai chu kỳ job và kiểm tra booked vẫn là 0 (không âm, không bị trừ thêm).
9. Đặt lại cùng phòng cùng ngày → phải 201 (phòng thật sự đã được nhả).

Chỉ dùng thư viện chuẩn Python.
"""

import json
import subprocess
import sys
import time
import urllib.request
import urllib.error
from datetime import date, timedelta

BASE_URL = "http://localhost:8080"
HOLD_SWEEP_SECONDS = 10  # đặt trong docker-compose.override.yml
POLL_TIMEOUT = 25        # chờ tối đa 25 giây cho booking chuyển EXPIRED


def http_post(url, payload, token=None, timeout=15):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.getcode(), json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8"))
        except Exception:
            body = {}
        return e.code, body


def http_get(url, token=None, timeout=15):
    req = urllib.request.Request(url)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.getcode(), json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8"))
        except Exception:
            body = {}
        return e.code, body


def login(username, password):
    code, body = http_post(f"{BASE_URL}/api/auth/login", {"username": username, "password": password}, timeout=10)
    if code != 200 or "token" not in body:
        raise RuntimeError(f"Login failed for {username}: {code} {body}")
    return body["token"]


def find_room_type_total_1():
    """Tìm loại phòng có totalRooms == 1 từ các khách sạn APPROVED."""
    code, body = http_get(f"{BASE_URL}/api/hotels")
    if code != 200:
        raise RuntimeError(f"GET /api/hotels: {code}")
    for hotel in body.get("items", []):
        hid = hotel["id"]
        code, body = http_get(f"{BASE_URL}/api/hotels/{hid}/room-types")
        if code != 200:
            continue
        for rt in body.get("items", []):
            if rt.get("totalRooms") == 1:
                return rt["id"]
    raise RuntimeError("Không tìm thấy loại phòng nào có totalRooms = 1")


def psql(sql):
    """Chạy câu SQL trong booking_db qua docker compose exec (kết quả dạng text)."""
    cmd = [
        "docker", "compose", "exec", "-T", "postgres",
        "psql", "-U", "booking_user", "-d", "booking_db", "-t", "-A", "-c", sql,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    if result.returncode != 0:
        raise RuntimeError(f"psql error: {result.stderr.strip()}")
    return result.stdout.strip()


def query_booked(room_type_id, stay_date):
    out = psql(
        f"SELECT booked FROM room_inventory WHERE room_type_id={room_type_id} "
        f"AND stay_date='{stay_date.isoformat()}'"
    )
    return int(out) if out else None


def main():
    checks = []

    def check(label, ok, detail=""):
        checks.append(ok)
        mark = "PASS" if ok else "FAIL"
        print(f"  [{mark}] {label}" + (f"  ({detail})" if detail else ""))

    print("Đang đăng nhập guest1...")
    token = login("guest1", "123456")
    print("Đăng nhập thành công.")

    room_type_id = find_room_type_total_1()
    print(f"Dùng room_type_id={room_type_id} (totalRooms=1)")

    # Ngày test: 2028-01-01 + int(time.time()) % 500 ngày, lệch thêm +300 ngày
    # để không chồng với các cửa sổ ngày của booking_inventory_test.
    stay = date(2028, 1, 1) + timedelta(days=int(time.time()) % 500 + 300)
    stay_next = stay + timedelta(days=1)
    print(f"Đêm test: {stay}")

    # 1. Tạo booking HOLD
    code, body = http_post(f"{BASE_URL}/api/bookings", {
        "roomTypeId": room_type_id,
        "checkIn": stay.isoformat(),
        "checkOut": stay_next.isoformat(),
        "guests": 1,
        "guestName": "Sweeper Test",
        "guestPhone": "0901234567",
    }, token=token)
    check("Tạo booking HOLD (201)", code == 201 and body.get("status") == "HOLD",
          f"HTTP {code} {body.get('code', '')}")
    if code != 201:
        print("Không tạo được booking, dừng test.")
        sys.exit(1)
    booking_id = body["id"]

    # 2. booked phải = 1
    booked = query_booked(room_type_id, stay)
    check("booked = 1 sau khi giữ chỗ", booked == 1, f"booked = {booked}")

    # 3. Ép hold_expires_at về quá khứ
    psql(f"UPDATE bookings SET hold_expires_at = now() - interval '5 minutes' WHERE id = {booking_id}")
    print(f"  ... đã ép hold_expires_at về quá khứ cho booking {booking_id}")

    # 4. Poll đến khi status = EXPIRED (tối đa 25 giây)
    status = None
    deadline = time.time() + POLL_TIMEOUT
    while time.time() < deadline:
        code, body = http_get(f"{BASE_URL}/api/bookings/{booking_id}", token=token)
        if code == 200:
            status = body.get("status")
            if status == "EXPIRED":
                break
        time.sleep(1)
    check(f"booking chuyển EXPIRED trong {POLL_TIMEOUT}s", status == "EXPIRED", f"status = {status}")

    # 5. booked quay về 0
    booked = query_booked(room_type_id, stay)
    check("booked quay về 0 sau khi EXPIRED", booked == 0, f"booked = {booked}")

    # 6. Chờ thêm hai chu kỳ job, booked vẫn phải là 0 (không bị trừ thêm, không âm)
    wait = HOLD_SWEEP_SECONDS * 2 + 2
    print(f"  ... chờ {wait}s (hai chu kỳ job) rồi kiểm tra lại")
    time.sleep(wait)
    booked = query_booked(room_type_id, stay)
    check("booked vẫn = 0 sau hai chu kỳ job (không âm, không trừ thêm)", booked == 0, f"booked = {booked}")

    # 7. Đặt lại cùng phòng cùng ngày → 201 (phòng thật sự được nhả)
    code, body = http_post(f"{BASE_URL}/api/bookings", {
        "roomTypeId": room_type_id,
        "checkIn": stay.isoformat(),
        "checkOut": stay_next.isoformat(),
        "guests": 1,
        "guestName": "Sweeper Test",
        "guestPhone": "0901234567",
    }, token=token)
    check("Đặt lại cùng phòng cùng ngày được 201", code == 201, f"HTTP {code} {body.get('code', '')}")

    print(f"\nKẾT QUẢ CHUNG (test D - HoldSweeper): {'PASS' if all(checks) else 'FAIL'}")
    sys.exit(0 if all(checks) else 1)


if __name__ == "__main__":
    main()
