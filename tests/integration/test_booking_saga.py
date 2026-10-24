"""
tests/integration/test_booking_saga.py

Kiểm tra bước S1 của saga booking-service: POST /bookings/{id}/confirm.
Chỉ dùng thư viện chuẩn Python: urllib.request, json, subprocess, re, sys, time, datetime.

Các kịch bản (theo docs/api-contract.md mục 3):
  S1: confirm booking HOLD hợp lệ -> 200, booking OTP_SENT, có email OTP trong Mailpit
      gửi tới đúng email của guest.
  S2: confirm lại trong 30 giây -> 429 OTP_RESEND_TOO_SOON (chuyển nguyên từ otp-service).
  S3: confirm booking của người khác -> 404 (không lộ sự tồn tại).
  S4: role không phải GUEST (partner) -> 403 FORBIDDEN.
  S5: hold hết hạn (ép hold_expires_at quá khứ bằng psql) -> 410 HOLD_EXPIRED,
      booking về EXPIRED và tồn kho các đêm được nhả về 0.
  S6: số dư không đủ (guest3 số dư 0) -> 422 INSUFFICIENT_BALANCE, booking vẫn HOLD.

Ngày đặt được chọn khác nhau mỗi lần chạy (mốc gốc 2029-01-01 + giây hiện tại % 400),
mỗi kịch bản một cửa sổ 8 ngày riêng để không xung đột tồn kho giữa các lần chạy.
Thoát mã 1 nếu có FAIL.
"""

import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

BASE = "http://localhost:8080/api"
MAILPIT = "http://localhost:8025"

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


def psql_scalar(sql):
    """Chạy 1 câu SQL trong booking_db, trả giá trị ô đầu tiên (hoặc '')."""
    cmd = ["docker", "compose", "exec", "-T", "postgres",
           "psql", "-U", "booking_user", "-d", "booking_db", "-t", "-A", "-c", sql]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    if r.returncode != 0:
        raise RuntimeError(f"psql lỗi: {r.stderr.strip()}")
    return r.stdout.strip()


def check(name, ok, extra=""):
    results.append((name, ok))
    print(("PASS" if ok else "FAIL"), name, extra if extra else "")


def pick_room_type():
    """Không hard-code: duyệt khách sạn APPROVED, chọn loại phòng đầu tiên
    có capacity >= 1 và totalRooms >= 1."""
    with urllib.request.urlopen(f"{BASE}/hotels", timeout=10) as r:
        hotels = json.loads(r.read().decode())
    for hotel in hotels.get("items", []):
        with urllib.request.urlopen(f"{BASE}/hotels/{hotel['id']}/room-types", timeout=10) as r:
            items = json.loads(r.read().decode()).get("items", [])
        for rt in items:
            if rt.get("capacity", 0) >= 1 and rt.get("totalRooms", 0) >= 1:
                return rt
    raise RuntimeError("Không tìm thấy loại phòng phù hợp (capacity>=1, totalRooms>=1)")


def ensure_balance(token, minimum):
    """Đảm bảo số dư ví của guest hiện tại đủ để confirm (nạp nếu thiếu)."""
    with urllib.request.urlopen(urllib.request.Request(f"{BASE}/wallet",
                                headers={"Authorization": "Bearer " + token}), timeout=10) as r:
        balance = json.loads(r.read().decode()).get("balance", 0)
    if balance < minimum:
        call("POST", "/wallet/topup", {"amount": minimum - balance + 1000000}, token)
        with urllib.request.urlopen(urllib.request.Request(f"{BASE}/wallet",
                                    headers={"Authorization": "Bearer " + token}), timeout=10) as r:
            balance = json.loads(r.read().decode()).get("balance", 0)
    return balance


def find_otp_in_mailpit(email, timeout_seconds=30):
    """Poll Mailpit tìm email gửi tới `email` chứa mã OTP 6 chữ số. Trả mã hoặc None."""
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{MAILPIT}/api/v1/messages?limit=50", timeout=10) as r:
                msgs = json.loads(r.read().decode()).get("messages", [])
            for m in msgs:
                tos = [t.get("Address", "").lower() for t in m.get("To", [])]
                if email.lower() not in tos:
                    continue
                with urllib.request.urlopen(f"{MAILPIT}/api/v1/message/{m['ID']}", timeout=10) as r:
                    detail = json.loads(r.read().decode())
                text = (detail.get("Text") or "") + " " + re.sub(r"<[^>]+>", " ", detail.get("HTML") or "")
                match = re.search(r"\b(\d{6})\b", text)
                if match:
                    return match.group(1)
        except Exception:
            pass
        time.sleep(2)
    return None


def main():
    print("=" * 64)
    print("  TEST SAGA S1: POST /bookings/{id}/confirm")
    print("=" * 64)

    tok_g1 = login("guest1")
    tok_g2 = login("guest2")
    tok_p1 = login("partner1")
    tok_g3 = login("guest3")
    with urllib.request.urlopen(urllib.request.Request(f"{BASE}/users/me",
                                headers={"Authorization": "Bearer " + tok_g1}), timeout=10) as r:
        me1 = json.loads(r.read().decode())
    email_g1 = me1["email"]
    uid_g1 = me1["id"]
    print(f"guest1 id={uid_g1}, email={email_g1}")

    rt = pick_room_type()
    print(f"Dùng room_type_id={rt['id']} ({rt['name']}, giá {rt['pricePerNight']}/đêm)\n")

    # Mốc ngày riêng cho lần chạy này; mỗi kịch bản một cửa sổ 8 ngày không chồng nhau
    base_day = date(2029, 1, 1) + timedelta(days=int(time.time()) % 400)
    price = rt["pricePerNight"]

    def new_booking(token, ci: date, nights=1):
        code, body = call("POST", "/bookings", {
            "roomTypeId": rt["id"], "checkIn": ci.isoformat(),
            "checkOut": (ci + timedelta(days=nights)).isoformat(),
            "guests": 1, "guestName": "Nguyen Test", "guestPhone": "0901234567",
        }, token)
        assert code == 201, f"Tạo booking thất bại: {code} {body}"
        return body["id"]

    def booking_status(bid):
        return psql_scalar(f"SELECT status FROM bookings WHERE id = {int(bid)}")

    # ---------------- S1: confirm hợp lệ ----------------
    print("S1: confirm hợp lệ -> 200 OTP_SENT + email OTP trong Mailpit")
    ensure_balance(tok_g1, price)
    b1 = new_booking(tok_g1, base_day)
    code, body = call("POST", f"/bookings/{b1}/confirm", None, tok_g1)
    booking = body.get("booking", {}) if isinstance(body, dict) else {}
    otp_info = body.get("otp", {}) if isinstance(body, dict) else {}
    check("S1a. HTTP 200 + booking.status == OTP_SENT",
          code == 200 and booking.get("status") == "OTP_SENT", f"HTTP {code} {json.dumps(body, ensure_ascii=False)[:160]}")
    check("S1b. otp.expiresInSeconds == 300 và sentTo bị che",
          otp_info.get("expiresInSeconds") == 300 and isinstance(otp_info.get("sentTo"), str)
          and "*" in otp_info.get("sentTo", ""), f"otp={otp_info}")
    otp_code = find_otp_in_mailpit(email_g1)
    check("S1c. Có email OTP trong Mailpit gửi tới email guest1",
          otp_code is not None, f"otp tìm được: {otp_code}")

    # ---------------- S2: confirm lại trong 30 giây ----------------
    print("\nS2: confirm lại trong 30 giây -> 429 OTP_RESEND_TOO_SOON")
    code2, body2 = call("POST", f"/bookings/{b1}/confirm", None, tok_g1)
    check("S2. HTTP 429 + code OTP_RESEND_TOO_SOON",
          code2 == 429 and body2.get("code") == "OTP_RESEND_TOO_SOON",
          f"HTTP {code2} {body2.get('code')}")

    # ---------------- S3: booking của người khác -> 404 ----------------
    print("\nS3: confirm booking của người khác -> 404")
    b2 = new_booking(tok_g2, base_day + timedelta(days=8))
    code3, body3 = call("POST", f"/bookings/{b2}/confirm", None, tok_g1)
    check("S3. guest1 confirm booking của guest2 -> 404 NOT_FOUND",
          code3 == 404 and body3.get("code") == "NOT_FOUND", f"HTTP {code3} {body3.get('code')}")
    check("S3b. Booking của guest2 vẫn giữ nguyên HOLD",
          booking_status(b2) == "HOLD", f"status={booking_status(b2)}")

    # ---------------- S4: role không phải GUEST -> 403 ----------------
    print("\nS4: partner confirm -> 403 FORBIDDEN")
    code4, body4 = call("POST", f"/bookings/{b1}/confirm", None, tok_p1)
    check("S4. partner1 confirm booking guest1 -> 403 FORBIDDEN",
          code4 == 403 and body4.get("code") == "FORBIDDEN", f"HTTP {code4} {body4.get('code')}")

    # ---------------- S5: hold hết hạn -> 410 + EXPIRED ----------------
    print("\nS5: hold hết hạn -> 410 HOLD_EXPIRED, booking về EXPIRED, tồn kho nhả về 0")
    b3 = new_booking(tok_g1, base_day + timedelta(days=16))
    psql_scalar(f"UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = {int(b3)}")
    code5, body5 = call("POST", f"/bookings/{b3}/confirm", None, tok_g1)
    check("S5a. HTTP 410 + code HOLD_EXPIRED",
          code5 == 410 and body5.get("code") == "HOLD_EXPIRED", f"HTTP {code5} {body5.get('code')}")
    check("S5b. Booking về trạng thái EXPIRED", booking_status(b3) == "EXPIRED",
          f"status={booking_status(b3)}")
    booked = psql_scalar(
        f"SELECT COALESCE(SUM(booked),0) FROM room_inventory WHERE room_type_id = {int(rt['id'])} "
        f"AND stay_date = '{(base_day + timedelta(days=16)).isoformat()}'")
    check("S5c. Tồn kho đêm đã giữ được nhả về 0", booked == "0", f"booked={booked}")

    # ---------------- S6: số dư không đủ -> 422, vẫn HOLD ----------------
    print("\nS6: số dư không đủ (guest3) -> 422 INSUFFICIENT_BALANCE, booking vẫn HOLD")
    b4 = new_booking(tok_g3, base_day + timedelta(days=24))
    code6, body6 = call("POST", f"/bookings/{b4}/confirm", None, tok_g3)
    check("S6a. HTTP 422 + code INSUFFICIENT_BALANCE",
          code6 == 422 and body6.get("code") == "INSUFFICIENT_BALANCE",
          f"HTTP {code6} {body6.get('code')}")
    check("S6b. Booking vẫn HOLD sau khi thiếu số dư", booking_status(b4) == "HOLD",
          f"status={booking_status(b4)}")

    # ---------------- Tổng kết ----------------
    print("\n" + "-" * 64)
    fails = [name for name, ok in results if not ok]
    for name, ok in results:
        print(f"  [{ 'PASS' if ok else 'FAIL' }] {name}")
    print("-" * 64)
    print(f"  TỔNG: {len(results) - len(fails)}/{len(results)} PASS")
    sys.exit(1 if fails else 0)


if __name__ == "__main__":
    main()
