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
import threading
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone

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


def get_wallet(token):
    with urllib.request.urlopen(urllib.request.Request(f"{BASE}/wallet",
                                headers={"Authorization": "Bearer " + token}), timeout=10) as r:
        return json.loads(r.read().decode()).get("balance", 0)


def topup(token, amount):
    return call("POST", "/wallet/topup", {"amount": amount}, token)


def wallet_transactions(token, limit=100):
    with urllib.request.urlopen(urllib.request.Request(
            f"{BASE}/wallet/transactions?limit={limit}",
            headers={"Authorization": "Bearer " + token}), timeout=10) as r:
        return json.loads(r.read().decode()).get("items", [])


def find_otp_not_equal(email, exclude, timeout_seconds=30):
    """Tìm OTP mới nhất của guest khác với mã đã biết (đợi email thứ hai đến)."""
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        otp = find_otp_in_mailpit(email, timeout_seconds=1)
        if otp is not None and otp != exclude:
            return otp
        time.sleep(1)
    return None


def find_confirmation_email(email, booking_id, timeout_seconds=30):
    """Tìm email XÁC NHẬN gửi tới guest: chứa số booking (như 'Đơn #<id>') và
    không chứa mã OTP 6 chữ số — để phân biệt với email OTP."""
    needle = f"#{int(booking_id)}"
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
                text = (detail.get("Text") or "") + " " + (detail.get("Subject") or "") \
                       + " " + re.sub(r"<[^>]+>", " ", detail.get("HTML") or "")
                if needle in text and not re.search(r"\b\d{6}\b", text):
                    return detail.get("Subject", "")
        except Exception:
            pass
        time.sleep(2)
    return None


def read_internal_key():
    with open(".env", encoding="utf-8") as f:
        for line in f:
            if line.startswith("INTERNAL_KEY="):
                return line.strip().split("=", 1)[1]
    raise RuntimeError("Thiếu INTERNAL_KEY trong .env")


PAY_SNIPPET = """
import sys, json, urllib.request
key, payload = sys.argv[1], sys.argv[2]
req = urllib.request.Request("http://payment-service:8004/internal/payments", data=payload.encode(), method="POST")
req.add_header("X-Internal-Key", key)
req.add_header("Content-Type", "application/json")
try:
    with urllib.request.urlopen(req, timeout=10) as r:
        print(r.getcode(), r.read().decode())
except urllib.error.HTTPError as e:
    print(e.code, e.read().decode())
"""


def pay_direct(booking_id, user_id, amount):
    """Mô phỏng tiền đã bị trừ mà booking chưa kịp CONFIRMED: gọi thẳng
    POST /internal/payments của payment-service với key pay-{id}.
    Cổng 8004 không expose ra host nên gọi qua container hotel-service (có python)."""
    payload = json.dumps({"userId": user_id, "amount": amount, "bookingId": booking_id,
                          "idempotencyKey": f"pay-{booking_id}"})
    r = subprocess.run(["docker", "compose", "exec", "-T", "hotel-service", "python", "-c",
                        PAY_SNIPPET, read_internal_key(), payload],
                       capture_output=True, text=True, timeout=30)
    out = r.stdout.strip()
    status = int(out.split(" ", 1)[0]) if out and out[0].isdigit() else 0
    return status, out


def find_cancellation_email(email, booking_id, timeout_seconds=30):
    """Tìm email HUỶ gửi tới guest: chứa số booking 'Đơn #<id>', chứa từ huỷ/cancel,
    và không chứa mã OTP 6 chữ số."""
    needle = f"#{int(booking_id)}"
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
                text = (detail.get("Text") or "") + " " + (detail.get("Subject") or "") \
                       + " " + re.sub(r"<[^>]+>", " ", detail.get("HTML") or "")
                lower = text.lower()
                if (needle in text and not re.search(r"\b\d{6}\b", text)
                        and any(k in lower for k in ("huỷ", "hủy", "cancel"))):
                    return detail.get("Subject", "")
        except Exception:
            pass
        time.sleep(2)
    return None


def vn_now():
    """Thời điểm hiện tại theo giờ Việt Nam (UTC+7, không DST)."""
    return datetime.now(timezone(timedelta(hours=7)))


def count_transactions(token, booking_id, tx_type):
    return [t for t in wallet_transactions(token)
            if t.get("bookingId") == booking_id and t.get("type") == tx_type]


def confirm_and_verify(token, email, bid):
    """Confirm -> đợi OTP -> verify OK; trả (otp, balance trước verify)."""
    c, body = call("POST", f"/bookings/{bid}/confirm", None, token)
    assert c == 200, f"confirm thất bại: {c} {body}"
    otp = find_otp_in_mailpit(email)
    assert otp is not None, "Không tìm thấy OTP trong Mailpit"
    bal = get_wallet(token)
    c, body = call("POST", f"/bookings/{bid}/verify-otp", {"otp": otp}, token)
    assert c == 200, f"verify thất bại: {c} {json.dumps(body, ensure_ascii=False)[:150]}"
    return otp, bal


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
    with urllib.request.urlopen(urllib.request.Request(f"{BASE}/users/me",
                                headers={"Authorization": "Bearer " + tok_g3}), timeout=10) as r:
        email_g3 = json.loads(r.read().decode())["email"]
    print(f"guest1 id={uid_g1}, email={email_g1}")

    rt = pick_room_type()
    print(f"Dùng room_type_id={rt['id']} ({rt['name']}, giá {rt['pricePerNight']}/đêm)\n")

    # Mốc ngày riêng cho lần chạy này; mỗi kịch bản một cửa sổ 8 ngày không chồng nhau
    base_day = date(2029, 1, 1) + timedelta(days=int(time.time()) % 400)
    price = rt["pricePerNight"]

    def new_booking(token, ci: date, nights=1):
        # Các booking CONFIRMED của những lần chạy trước giữ phòng vĩnh viễn nên
        # ngày gốc có thể đã hết phòng: dịch cửa sổ từng bước 8 ngày tới khi sạch
        start = ci
        for _ in range(200):
            end = start + timedelta(days=nights - 1)
            booked = psql_scalar(
                f"SELECT COALESCE(MAX(booked),0) FROM room_inventory WHERE room_type_id = {int(rt['id'])} "
                f"AND stay_date BETWEEN '{start.isoformat()}' AND '{end.isoformat()}'")
            if booked in ("0", ""):
                break
            start = start + timedelta(days=8)
        else:
            raise RuntimeError("Không tìm được cửa sổ ngày sạch sau 200 lần dịch")
        code, body = call("POST", "/bookings", {
            "roomTypeId": rt["id"], "checkIn": start.isoformat(),
            "checkOut": (start + timedelta(days=nights)).isoformat(),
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
    ci3 = psql_scalar(f"SELECT check_in FROM bookings WHERE id = {int(b3)}")
    psql_scalar(f"UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = {int(b3)}")
    code5, body5 = call("POST", f"/bookings/{b3}/confirm", None, tok_g1)
    check("S5a. HTTP 410 + code HOLD_EXPIRED",
          code5 == 410 and body5.get("code") == "HOLD_EXPIRED", f"HTTP {code5} {body5.get('code')}")
    check("S5b. Booking về trạng thái EXPIRED", booking_status(b3) == "EXPIRED",
          f"status={booking_status(b3)}")
    booked = psql_scalar(
        f"SELECT COALESCE(SUM(booked),0) FROM room_inventory WHERE room_type_id = {int(rt['id'])} "
        f"AND stay_date = '{ci3}'")
    check("S5c. Tồn kho đêm đã giữ được nhả về 0", booked == "0", f"booked={booked}")

    # ---------------- S6: số dư không đủ -> 422, vẫn HOLD ----------------
    print("\nS6: số dư không đủ (guest3) -> 422 INSUFFICIENT_BALANCE, booking vẫn HOLD")
    # Guest3 có thể đã có tiền từ các lần chạy trước (topup của S10/S11), nên thay vì
    # giả định số dư 0, chọn số đêm sao cho tổng tiền vượt số dư hiện tại → thiếu tiền chắc chắn
    bal3 = get_wallet(tok_g3)
    nights_s6 = 1
    while nights_s6 * price <= bal3:
        nights_s6 += 1
    b4 = new_booking(tok_g3, base_day + timedelta(days=24), nights=nights_s6)
    code6, body6 = call("POST", f"/bookings/{b4}/confirm", None, tok_g3)
    check("S6a. HTTP 422 + code INSUFFICIENT_BALANCE",
          code6 == 422 and body6.get("code") == "INSUFFICIENT_BALANCE",
          f"HTTP {code6} {body6.get('code')}")
    check("S6b. Booking vẫn HOLD sau khi thiếu số dư", booking_status(b4) == "HOLD",
          f"status={booking_status(b4)}")

    # ============ LƯỢT S2: verify-otp, bù trừ, đối soát ============

    # ---------------- S7 (a): đường hạnh phúc ----------------
    print("\nS7 (a): verify đúng OTP -> 200 CONFIRMED, trừ tiền đúng, có giao dịch + email xác nhận")
    ensure_balance(tok_g1, price)
    b_a = new_booking(tok_g1, base_day + timedelta(days=32))
    c, _ = call("POST", f"/bookings/{b_a}/confirm", None, tok_g1)
    assert c == 200, f"confirm thất bại: {c}"
    otp_a = find_otp_in_mailpit(email_g1)
    assert otp_a is not None, "Không tìm thấy OTP cho booking a"
    bal0 = get_wallet(tok_g1)
    code, body = call("POST", f"/bookings/{b_a}/verify-otp", {"otp": otp_a}, tok_g1)
    bk = body.get("booking", {}) if isinstance(body, dict) else {}
    pm = body.get("payment", {}) if isinstance(body, dict) else {}
    check("S7a. HTTP 200 + booking CONFIRMED", code == 200 and bk.get("status") == "CONFIRMED",
          f"HTTP {code} {json.dumps(body, ensure_ascii=False)[:160]}")
    check("S7b. payment.amount == totalAmount", pm.get("amount") == bk.get("totalAmount"),
          f"payment={pm}, totalAmount={bk.get('totalAmount')}")
    bal1 = get_wallet(tok_g1)
    check("S7c. Số dư giảm đúng totalAmount", bal0 - bal1 == bk.get("totalAmount"),
          f"trước {bal0}, sau {bal1}")
    txs = [t for t in wallet_transactions(tok_g1)
           if t.get("bookingId") == b_a and t.get("type") == "PAYMENT"]
    check("S7d. Có giao dịch PAYMENT với bookingId", len(txs) == 1 and txs[0].get("amount") == bk.get("totalAmount"),
          f"{txs}")
    subj = find_confirmation_email(email_g1, b_a)
    check("S7e. Mailpit có email xác nhận (không phải OTP)", subj != "", f"subject: {subj!r}")

    # ---------------- S8 (b): OTP sai ----------------
    print("\nS8 (b): OTP sai -> 400 OTP_INVALID remainingAttempts giảm dần, sai 5 lần -> 429 OTP_LOCKED")
    ensure_balance(tok_g1, price)
    b_b = new_booking(tok_g1, base_day + timedelta(days=40))
    c, _ = call("POST", f"/bookings/{b_b}/confirm", None, tok_g1)
    assert c == 200, f"confirm thất bại: {c}"
    attempts_ok = True
    detail_last = ""
    for attempt in range(4):
        code, body = call("POST", f"/bookings/{b_b}/verify-otp", {"otp": "000000"}, tok_g1)
        ra = body.get("details", {}).get("remainingAttempts") if isinstance(body, dict) else None
        detail_last = f"lần {attempt + 1}: HTTP {code} {body.get('code')} remainingAttempts={ra}"
        if not (code == 400 and body.get("code") == "OTP_INVALID" and ra == 4 - attempt):
            attempts_ok = False
            break
    check("S8a. Sai 4 lần: 400 OTP_INVALID, remainingAttempts 4→1", attempts_ok, detail_last)
    code5, body5 = call("POST", f"/bookings/{b_b}/verify-otp", {"otp": "000000"}, tok_g1)
    check("S8b. Sai lần 5: 429 OTP_LOCKED",
          code5 == 429 and body5.get("code") == "OTP_LOCKED", f"HTTP {code5} {body5.get('code')}")
    check("S8c. Booking vẫn OTP_SENT sau khi sai OTP", booking_status(b_b) == "OTP_SENT",
          f"status={booking_status(b_b)}")

    # ---------------- S9 (c): verify khi HOLD + verify hai lần ----------------
    print("\nS9 (c): verify khi HOLD -> 409; verify hai lần: lần hai 409, tiền chỉ trừ một lần")
    b_c1 = new_booking(tok_g1, base_day + timedelta(days=48))
    code, body = call("POST", f"/bookings/{b_c1}/verify-otp", {"otp": "123456"}, tok_g1)
    check("S9a. Verify booking đang HOLD -> 409 INVALID_STATE",
          code == 409 and body.get("code") == "INVALID_STATE", f"HTTP {code} {body.get('code')}")
    ensure_balance(tok_g1, price)
    b_c2 = new_booking(tok_g1, base_day + timedelta(days=56))
    c, _ = call("POST", f"/bookings/{b_c2}/confirm", None, tok_g1)
    assert c == 200, f"confirm thất bại: {c}"
    otp_c2 = find_otp_in_mailpit(email_g1)
    assert otp_c2 is not None
    code, body = call("POST", f"/bookings/{b_c2}/verify-otp", {"otp": otp_c2}, tok_g1)
    check("S9b. Verify lần đầu -> 200 CONFIRMED", code == 200, f"HTTP {code} {json.dumps(body, ensure_ascii=False)[:120]}")
    code, body = call("POST", f"/bookings/{b_c2}/verify-otp", {"otp": otp_c2}, tok_g1)
    check("S9c. Verify lần hai -> 409 INVALID_STATE", code == 409 and body.get("code") == "INVALID_STATE",
          f"HTTP {code} {body.get('code')}")
    txs = [t for t in wallet_transactions(tok_g1)
           if t.get("bookingId") == b_c2 and t.get("type") == "PAYMENT"]
    check("S9d. Tiền chỉ trừ đúng một lần (1 giao dịch PAYMENT)", len(txs) == 1, f"{txs}")

    # ---------------- S10 (d): số dư biến mất giữa confirm và verify ----------------
    print("\nS10 (d): verify A trừ hết số dư -> verify B trả 422, B thành FAILED, phòng được nhả")
    # Điều kiện cần: cả A và B phải CONFIRM được (số dư đủ khi confirm), nhưng sau khi
    # A trừ xong thì B phải hết tiền. Chọn số dư = 2*price - 1: đủ 1 đêm, không đủ 2 đêm.
    bal3 = get_wallet(tok_g3)
    target_d = 2 * price - 1
    if bal3 < target_d:
        topup(tok_g3, target_d - bal3)
        bal3 = get_wallet(tok_g3)
    # B đủ dài để giá > (số dư - giá A) kể cả khi số dư còn dư từ lần chạy trước
    nights_b = max(1, bal3 // price)
    b_d1 = new_booking(tok_g3, base_day + timedelta(days=64), nights=1)
    b_d2 = new_booking(tok_g3, base_day + timedelta(days=72), nights=nights_b)
    ci_d2 = psql_scalar(f"SELECT check_in FROM bookings WHERE id = {int(b_d2)}")
    c, _ = call("POST", f"/bookings/{b_d1}/confirm", None, tok_g3)
    assert c == 200
    otp_d1 = find_otp_in_mailpit(email_g3)
    assert otp_d1 is not None
    c, _ = call("POST", f"/bookings/{b_d2}/confirm", None, tok_g3)
    assert c == 200
    otp_d2 = find_otp_not_equal(email_g3, otp_d1)
    assert otp_d2 is not None, "Không tìm thấy OTP thứ hai cho guest3"
    code, body = call("POST", f"/bookings/{b_d1}/verify-otp", {"otp": otp_d1}, tok_g3)
    check("S10a. Verify A (trừ hết tiền) -> 200 CONFIRMED", code == 200, f"HTTP {code} {json.dumps(body, ensure_ascii=False)[:120]}")
    code, body = call("POST", f"/bookings/{b_d2}/verify-otp", {"otp": otp_d2}, tok_g3)
    check("S10b. Verify B (hết tiền) -> 422 INSUFFICIENT_BALANCE",
          code == 422 and body.get("code") == "INSUFFICIENT_BALANCE", f"HTTP {code} {body.get('code')}")
    check("S10c. Booking B thành FAILED", booking_status(b_d2) == "FAILED", f"status={booking_status(b_d2)}")
    booked = psql_scalar(
        f"SELECT COALESCE(SUM(booked),0) FROM room_inventory WHERE room_type_id = {int(rt['id'])} "
        f"AND stay_date >= '{ci_d2}' "
        f"AND stay_date < '{(date.fromisoformat(ci_d2) + timedelta(days=nights_b)).isoformat()}'")
    check("S10d. Các đêm của B được nhả (booked về 0)", booked == "0", f"booked={booked}")

    # ---------------- S11 (e): đồng thời trên ví, 5 vòng ----------------
    print("\nS11 (e): hai verify song tranh ví (số dư chỉ đủ một booking), 5 vòng")
    target = 2 * price - 1  # đủ cho đúng MỘT booking 1 đêm, không đủ cả hai
    rounds_ok = True
    detail = ""
    for rnd in range(5):
        bal = get_wallet(tok_g3)
        if bal < target:
            topup(tok_g3, target - bal)
        elif bal > target:
            raise RuntimeError(f"guest3 có số dư {bal} vượt mốc {target}, không thể hạ xuống — cần reset ví")
        d_x = base_day + timedelta(days=80 + 8 * rnd)
        d_y = base_day + timedelta(days=84 + 8 * rnd)
        b_x = new_booking(tok_g3, d_x)
        b_y = new_booking(tok_g3, d_y)
        c, _ = call("POST", f"/bookings/{b_x}/confirm", None, tok_g3)
        assert c == 200, f"confirm X vòng {rnd}: {c}"
        otp_x = find_otp_in_mailpit(email_g3)
        assert otp_x is not None
        c, _ = call("POST", f"/bookings/{b_y}/confirm", None, tok_g3)
        assert c == 200, f"confirm Y vòng {rnd}: {c}"
        otp_y = find_otp_not_equal(email_g3, otp_x)
        assert otp_y is not None, f"Không tìm thấy OTP thứ hai vòng {rnd}"
        res = [None, None]
        barrier = threading.Barrier(2)

        def worker_e(i, bid, otp):
            barrier.wait()
            res[i] = call("POST", f"/bookings/{bid}/verify-otp", {"otp": otp}, tok_g3)

        t1 = threading.Thread(target=worker_e, args=(0, b_x, otp_x))
        t2 = threading.Thread(target=worker_e, args=(1, b_y, otp_y))
        t1.start(); t2.start(); t1.join(30); t2.join(30)
        codes = sorted(r[0] for r in res if r is not None)
        st_x, st_y = booking_status(b_x), booking_status(b_y)
        bal_after = get_wallet(tok_g3)
        txs = [t for t in wallet_transactions(tok_g3)
               if t.get("bookingId") in (b_x, b_y) and t.get("type") == "PAYMENT"]
        ok = (codes == [200, 422]
              and sorted([st_x, st_y]) == ["CONFIRMED", "FAILED"]
              and 0 <= bal_after <= target
              and len(txs) == 1)
        if not ok:
            rounds_ok = False
            detail = (f"vòng {rnd + 1}: codes={codes} X={st_x} Y={st_y} bal={bal_after} "
                      f"(trước {target}) txs={len(txs)}")
            break
    check("S11. 5 vòng: đúng 1 CONFIRMED/1 FAILED, số dư >= 0, chỉ trừ đúng một booking", rounds_ok, detail)

    # ---------------- S12 (f): hai verify song song cùng OTP ----------------
    print("\nS12 (f): hai verify song song cùng OTP đúng -> một 200, một 4xx (không 500), trừ tiền một lần")
    ensure_balance(tok_g1, price)
    b_f = new_booking(tok_g1, base_day + timedelta(days=128))
    c, _ = call("POST", f"/bookings/{b_f}/confirm", None, tok_g1)
    assert c == 200
    otp_f = find_otp_in_mailpit(email_g1)
    assert otp_f is not None
    res = [None, None]
    barrier = threading.Barrier(2)

    def worker_f(i):
        barrier.wait()
        res[i] = call("POST", f"/bookings/{b_f}/verify-otp", {"otp": otp_f}, tok_g1)

    t1 = threading.Thread(target=worker_f, args=(0,))
    t2 = threading.Thread(target=worker_f, args=(1,))
    t1.start(); t2.start(); t1.join(30); t2.join(30)
    codes = sorted(r[0] for r in res if r is not None)
    one_200 = codes.count(200) == 1
    other_ok = all(c in (400, 409, 410) for c in codes if c != 200)
    check("S12a. Đúng một 200, request kia 400/409/410 (không 500)",
          one_200 and other_ok and len(codes) == 2, f"codes={codes}, bodies={[r[1].get('code') for r in res]}")
    txs = [t for t in wallet_transactions(tok_g1)
           if t.get("bookingId") == b_f and t.get("type") == "PAYMENT"]
    check("S12b. Tiền chỉ trừ một lần", len(txs) == 1, f"{txs}")
    check("S12c. Booking CONFIRMED", booking_status(b_f) == "CONFIRMED", f"status={booking_status(b_f)}")

    # ---------------- S13 (g): đối soát trong HoldSweeper ----------------
    print("\nS13 (g): tiền đã trừ nhưng kẹt OTP_SENT quá hạn -> sweeper đối soát -> CONFIRMED")
    ensure_balance(tok_g1, price)
    b_g = new_booking(tok_g1, base_day + timedelta(days=136))
    c, _ = call("POST", f"/bookings/{b_g}/confirm", None, tok_g1)
    assert c == 200
    status_pay, out = pay_direct(b_g, uid_g1, price)
    check("S13a. Gọi thẳng POST /internal/payments (mô phỏng đã trừ tiền) -> 200",
          status_pay == 200, f"HTTP {status_pay}: {out[:120]}")
    psql_scalar(f"UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = {int(b_g)}")
    deadline = time.time() + 30
    final_status = ""
    while time.time() < deadline:
        final_status = booking_status(b_g)
        if final_status == "CONFIRMED":
            break
        time.sleep(2)
    check("S13b. Trong 30 giây sweeper đối soát -> CONFIRMED (không EXPIRED)",
          final_status == "CONFIRMED", f"status cuối: {final_status}")

    # ---------------- S14 (h): verify khi hold hết hạn ----------------
    print("\nS14 (h): verify khi hold hết hạn -> 410 HOLD_EXPIRED")
    ensure_balance(tok_g1, price)  # confirm cần đủ số dư; các bước trước có thể đã tiêu hết
    b_h = new_booking(tok_g1, base_day + timedelta(days=144))
    c, _ = call("POST", f"/bookings/{b_h}/confirm", None, tok_g1)
    assert c == 200
    psql_scalar(f"UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE id = {int(b_h)}")
    code, body = call("POST", f"/bookings/{b_h}/verify-otp", {"otp": "000000"}, tok_g1)
    check("S14. HTTP 410 + code HOLD_EXPIRED",
          code == 410 and body.get("code") == "HOLD_EXPIRED", f"HTTP {code} {body.get('code')}")

    # ============ LƯỢT S3: cancel ============

    # ---------------- S15: huỷ booking xa (>= 48h) -> hoàn 100% ----------------
    print("\nS15: huỷ booking check_in cách 4 ngày -> 200, hoàn 100%, phòng nhả, email huỷ")
    ensure_balance(tok_g1, price)
    b_ca = new_booking(tok_g1, base_day + timedelta(days=152))
    bal_pre = get_wallet(tok_g1)
    confirm_and_verify(tok_g1, email_g1, b_ca)
    code, body = call("POST", f"/bookings/{b_ca}/cancel", None, tok_g1)
    rf = body.get("refund", {}) if isinstance(body, dict) else {}
    check("S15a. HTTP 200 + booking CANCELLED + refund 100%",
          code == 200 and body.get("booking", {}).get("status") == "CANCELLED"
          and rf.get("percent") == 100 and rf.get("amount") == price,
          f"HTTP {code} refund={rf}")
    check("S15b. Số dư về như trước khi verify", get_wallet(tok_g1) == bal_pre,
          f"trước {bal_pre}, sau {get_wallet(tok_g1)}")
    booked = psql_scalar(
        f"SELECT COALESCE(SUM(booked),0) FROM room_inventory WHERE room_type_id = {int(rt['id'])} "
        f"AND stay_date = '{(base_day + timedelta(days=152)).isoformat()}'")
    check("S15c. Phòng được nhả (booked về 0)", booked == "0", f"booked={booked}")
    subj = find_cancellation_email(email_g1, b_ca)
    check("S15d. Mailpit có email huỷ", subj != "", f"subject: {subj!r}")

    # ---------------- S16: huỷ check_in hôm nay / ngày mai (kỳ vọng động) ----------------
    print("\nS16: huỷ booking check_in hôm nay (kỳ vọng theo giờ) và ngày mai (50%)")
    ensure_balance(tok_g1, price)
    b_t1 = new_booking(tok_g1, vn_now().date())
    confirm_and_verify(tok_g1, email_g1, b_t1)
    after_cutoff = vn_now().hour >= 14  # mốc huỷ là 14:00 giờ Việt Nam
    code, body = call("POST", f"/bookings/{b_t1}/cancel", None, tok_g1)
    rf = body.get("refund", {}) if isinstance(body, dict) else {}
    if after_cutoff:
        check("S16a. Đã qua 14:00 hôm nay -> 422 CANCEL_NOT_ALLOWED, booking vẫn CONFIRMED",
              code == 422 and body.get("code") == "CANCEL_NOT_ALLOWED"
              and booking_status(b_t1) == "CONFIRMED",
              f"HTTP {code} {body.get('code')} status={booking_status(b_t1)}")
    else:
        check("S16a. Chưa tới 14:00 hôm nay -> 200 hoàn 50% (làm tròn xuống)",
              code == 200 and rf.get("percent") == 50
              and rf.get("amount") == price * 50 // 100,
              f"HTTP {code} refund={rf}")
    ensure_balance(tok_g1, price)
    b_t2 = new_booking(tok_g1, vn_now().date() + timedelta(days=1))
    confirm_and_verify(tok_g1, email_g1, b_t2)
    code, body = call("POST", f"/bookings/{b_t2}/cancel", None, tok_g1)
    rf = body.get("refund", {}) if isinstance(body, dict) else {}
    # Ngày mai: mốc 14:00 ngày mai luôn cách bây giờ ít hơn 48h -> luôn 50%
    check("S16b. Huỷ booking ngày mai -> 200 hoàn 50%",
          code == 200 and rf.get("percent") == 50 and rf.get("amount") == price * 50 // 100,
          f"HTTP {code} refund={rf}")

    # ---------------- S17: huỷ hai lần -> lần hai 409, hoàn một lần ----------------
    print("\nS17: huỷ hai lần -> lần hai 409 INVALID_STATE, tiền chỉ hoàn một lần")
    ensure_balance(tok_g1, price)
    b_c2 = new_booking(tok_g1, base_day + timedelta(days=168))
    confirm_and_verify(tok_g1, email_g1, b_c2)
    code, body = call("POST", f"/bookings/{b_c2}/cancel", None, tok_g1)
    check("S17a. Huỷ lần đầu -> 200 CANCELLED", code == 200, f"HTTP {code}")
    code, body = call("POST", f"/bookings/{b_c2}/cancel", None, tok_g1)
    check("S17b. Huỷ lần hai -> 409 INVALID_STATE", code == 409 and body.get("code") == "INVALID_STATE",
          f"HTTP {code} {body.get('code')}")
    refunds = count_transactions(tok_g1, b_c2, "REFUND")
    check("S17c. Chỉ có đúng một giao dịch REFUND", len(refunds) == 1, f"{refunds}")

    # ---------------- S18: 10 huỷ song song cùng booking ----------------
    print("\nS18: 10 request huỷ song song cùng booking -> đúng 1 x200, 9 x409, hoàn một lần")
    ensure_balance(tok_g1, price)
    b_p = new_booking(tok_g1, base_day + timedelta(days=176))
    confirm_and_verify(tok_g1, email_g1, b_p)
    bal_before_cancel = get_wallet(tok_g1)
    res = [None] * 10
    barrier = threading.Barrier(10)

    def worker_c(i):
        barrier.wait()
        res[i] = call("POST", f"/bookings/{b_p}/cancel", None, tok_g1)

    threads = [threading.Thread(target=worker_c, args=(i,)) for i in range(10)]
    for t in threads: t.start()
    for t in threads: t.join(30)
    codes = sorted(r[0] for r in res if r is not None)
    check("S18a. Đúng 1 x200, 9 x409", codes == [200] + [409] * 9, f"codes={codes}")
    refunds = count_transactions(tok_g1, b_p, "REFUND")
    check("S18b. Chỉ hoàn tiền một lần", len(refunds) == 1, f"{len(refunds)} giao dịch REFUND")
    check("S18c. Số dư tăng đúng một lần hoàn", get_wallet(tok_g1) == bal_before_cancel + price,
          f"trước {bal_before_cancel}, sau {get_wallet(tok_g1)}")

    # ---------------- S19: huỷ booking chưa CONFIRMED (HOLD) -> 409 ----------------
    print("\nS19: huỷ booking đang HOLD -> 409 INVALID_STATE")
    b_h2 = new_booking(tok_g1, base_day + timedelta(days=184))
    code, body = call("POST", f"/bookings/{b_h2}/cancel", None, tok_g1)
    check("S19. HTTP 409 + INVALID_STATE", code == 409 and body.get("code") == "INVALID_STATE",
          f"HTTP {code} {body.get('code')}")

    # ---------------- S20: huỷ booking của người khác -> 404 ----------------
    print("\nS20: guest1 huỷ booking của guest2 -> 404 NOT_FOUND")
    b_o = new_booking(tok_g2, base_day + timedelta(days=192))
    code, body = call("POST", f"/bookings/{b_o}/cancel", None, tok_g1)
    check("S20. HTTP 404 + NOT_FOUND", code == 404 and body.get("code") == "NOT_FOUND",
          f"HTTP {code} {body.get('code')}")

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
