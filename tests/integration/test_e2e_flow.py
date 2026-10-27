"""
tests/integration/test_e2e_flow.py

Kịch bản kiểm thử End-to-End (E2E) toàn diện toàn bộ hành trình qua Nginx cổng 3000:
1. Partner đăng ký khách sạn mới và tạo loại phòng (PENDING).
2. Admin duyệt khách sạn thành APPROVED.
3. Guest topup tiền vào ví.
4. Guest tìm kiếm khách sạn (thấy khách sạn mới được duyệt).
5. Guest xem chi tiết và loại phòng (kiểm tra tồn kho ban đầu available).
6. Guest đặt phòng (POST /api/bookings -> HOLD, tồn kho giảm 1).
7. Guest gửi yêu cầu OTP (POST confirm -> OTP_SENT).
8. Đọc mã OTP 6 số từ Mailpit.
9. Guest verify OTP -> CONFIRMED, ví bị trừ tiền.
10. Kiểm tra ví và lịch sử booking của Guest.
11. Guest huỷ booking (> 48h) -> CANCELLED, hoàn 100% tiền vào ví.
12. Kiểm tra tồn kho phòng được nhả lại đầy đủ như ban đầu.

Yêu cầu: Chỉ sử dụng thư viện chuẩn của Python (urllib, json, re, time).
"""

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

BASE = "http://localhost:3000/api"
MAILPIT = "http://localhost:8025/api/v1"

results = []


def call(method, path, payload=None, token=None, timeout=20):
    """Gọi API qua nginx cổng 3000; trả (mã HTTP, body JSON)."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body_text = r.read().decode("utf-8")
            return r.getcode(), json.loads(body_text) if body_text else {}
    except urllib.error.HTTPError as e:
        try:
            body_text = e.read().decode("utf-8")
            body = json.loads(body_text) if body_text else {}
        except Exception:
            body = {}
        return e.code, body


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    status = "PASS" if cond else "FAIL"
    detail_str = f" | {detail}" if detail else ""
    print(f"[{status}] - {name}{detail_str}")


def login(username, password="123456"):
    code, body = call("POST", "/auth/login", {"username": username, "password": password})
    if code != 200 or "token" not in body:
        raise RuntimeError(f"Đăng nhập {username} thất bại: {code} {body}")
    return body["token"]


def find_otp_in_mailpit(recipient_hint="guest1", timeout_seconds=30):
    """Tìm mã OTP 6 chữ số gửi qua Mailpit."""
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(MAILPIT + "/messages?limit=50", timeout=10) as r:
                msgs = json.loads(r.read().decode("utf-8")).get("messages", [])
            for m in msgs:
                tos = [t.get("Address", "").lower() for t in m.get("To", [])]
                if any(recipient_hint in a for a in tos):
                    mid = m.get("ID")
                    with urllib.request.urlopen(f"{MAILPIT}/message/{mid}", timeout=10) as r2:
                        detail = json.loads(r2.read().decode("utf-8"))
                    text = detail.get("Text", "") + " " + detail.get("Snippet", "")
                    match = re.search(r"\b(\d{6})\b", text)
                    if match:
                        return match.group(1)
        except Exception:
            pass
        time.sleep(1)
    return None


def main():
    print("=" * 70)
    print("  KỊCH BẢN E2E: TOÀN BỘ HÀNH TRÌNH TỪ PARTNER -> ADMIN -> GUEST -> HUỶ")
    print("=" * 70)

    # 1. Partner đăng nhập và tạo khách sạn + loại phòng
    print("\n--- BƯỚC 1: Partner đăng ký khách sạn & loại phòng ---")
    p1_token = login("partner1")
    ts = int(time.time())
    new_hotel = {
        "name": f"Khách Sạn E2E Luxury {ts}",
        "city": "Hà Nội",
        "address": f"100 Đường E2E, Quận Hoàn Kiếm, Hà Nội",
        "description": "Khách sạn đạt chuẩn 5 sao thử nghiệm luồng E2E"
    }
    code, h_body = call("POST", "/partner/hotels", new_hotel, token=p1_token)
    check("1a. Partner đăng ký khách sạn mới trả 201 PENDING",
          code == 201 and h_body.get("status") == "PENDING", f"HTTP {code} id={h_body.get('id')}")
    hotel_id = h_body.get("id")

    room_type_payload = {
        "name": "Deluxe E2E Suite",
        "capacity": 2,
        "pricePerNight": 1200000,
        "totalRooms": 2
    }
    code, rt_body = call("POST", f"/partner/hotels/{hotel_id}/room-types", room_type_payload, token=p1_token)
    check("1b. Partner thêm loại phòng mới trả 201",
          code == 201 and rt_body.get("totalRooms") == 2, f"HTTP {code} rtId={rt_body.get('id')}")
    room_type_id = rt_body.get("id")

    # 2. Admin duyệt khách sạn
    print("\n--- BƯỚC 2: Admin duyệt khách sạn sang APPROVED ---")
    admin_token = login("admin")
    code, patch_body = call("PATCH", f"/admin/hotels/{hotel_id}/status", {"status": "APPROVED"}, token=admin_token)
    check("2. Admin duyệt khách sạn sang APPROVED",
          code == 200 and patch_body.get("status") == "APPROVED", f"HTTP {code}")

    # 3. Guest nạp tiền vào ví
    print("\n--- BƯỚC 3: Guest đăng nhập và nạp tiền (Topup) ---")
    guest_token = login("guest1")
    topup_amount = 3000000
    code, w_topup = call("POST", "/wallet/topup", {"amount": topup_amount}, token=guest_token)
    check("3. Guest nạp tiền thành công",
          code == 200 and isinstance(w_topup.get("balance"), int), f"HTTP {code} balance={w_topup.get('balance')}")
    bal_after_topup = w_topup.get("balance")

    # 4. Guest tìm kiếm khách sạn
    print("\n--- BƯỚC 4: Guest tìm kiếm khách sạn theo thành phố Hà Nội ---")
    check_in = (date.today() + timedelta(days=10)).isoformat()
    check_out = (date.today() + timedelta(days=12)).isoformat()
    nights = 2
    city_encoded = urllib.parse.quote("Hà Nội")
    code, search_res = call("GET", f"/hotels?city={city_encoded}&checkIn={check_in}&checkOut={check_out}&guests=2")
    items = search_res.get("items", []) if isinstance(search_res, dict) else []
    found_hotel = next((h for h in items if h.get("id") == hotel_id), None)
    check("4. Khách tìm thấy khách sạn vừa duyệt trong danh sách tìm kiếm",
          code == 200 and found_hotel is not None, f"HTTP {code} tìm thấy {len(items)} khách sạn")

    # 5. Chi tiết phòng & tồn kho ban đầu
    print("\n--- BƯỚC 5: Kiểm tra tồn kho phòng trước khi đặt ---")
    code, rts_res = call("GET", f"/hotels/{hotel_id}/room-types?checkIn={check_in}&checkOut={check_out}")
    rt_list = rts_res.get("items", []) if isinstance(rts_res, dict) else []
    target_rt = next((r for r in rt_list if r.get("id") == room_type_id), None)
    check("5. Tồn kho phòng ban đầu đầy đủ (available = 2)",
          code == 200 and target_rt is not None and target_rt.get("available") == 2,
          f"available={target_rt.get('available') if target_rt else None}")

    # 6. Guest đặt phòng (HOLD)
    print("\n--- BƯỚC 6: Guest đặt phòng (Tạo booking HOLD) ---")
    booking_payload = {
        "roomTypeId": room_type_id,
        "checkIn": check_in,
        "checkOut": check_out,
        "guests": 2,
        "guestName": "Nguyễn Văn Khách E2E",
        "guestPhone": "0987654321"
    }
    code, b_res = call("POST", "/bookings", booking_payload, token=guest_token)
    expected_total = room_type_payload["pricePerNight"] * nights
    check("6a. Đặt phòng trả 201 HOLD, có thời hạn giữ chỗ holdExpiresAt",
          code == 201 and b_res.get("status") == "HOLD" and b_res.get("holdExpiresAt"),
          f"HTTP {code} status={b_res.get('status')}")
    check("6b. Tổng tiền tính đúng (1.200.000 x 2 = 2.400.000)",
          b_res.get("totalAmount") == expected_total,
          f"totalAmount={b_res.get('totalAmount')} expect={expected_total}")
    booking_id = b_res.get("id")

    # Kiểm tra tồn kho đã giảm 1 còn 1
    code, rts_after_hold = call("GET", f"/hotels/{hotel_id}/room-types?checkIn={check_in}&checkOut={check_out}")
    target_rt_hold = next((r for r in rts_after_hold.get("items", []) if r.get("id") == room_type_id), None)
    check("6c. Tồn kho phòng giảm ngay sau khi HOLD (available = 1)",
          target_rt_hold and target_rt_hold.get("available") == 1,
          f"available={target_rt_hold.get('available') if target_rt_hold else None}")

    # 7. Gửi yêu cầu OTP (confirm)
    print("\n--- BƯỚC 7: Guest gửi yêu cầu OTP thanh toán ---")
    code, conf_res = call("POST", f"/bookings/{booking_id}/confirm", token=guest_token)
    check("7. Chuyển sang OTP_SENT và trả sentTo bị che",
          code == 200 and conf_res.get("booking", {}).get("status") == "OTP_SENT"
          and "*" in conf_res.get("otp", {}).get("sentTo", ""),
          f"HTTP {code} sentTo={conf_res.get('otp', {}).get('sentTo')}")

    # 8. Đọc OTP từ Mailpit
    print("\n--- BƯỚC 8: Đọc mã OTP từ Mailpit ---")
    otp_code = find_otp_in_mailpit("guest1")
    check("8. Đọc thành công mã OTP từ Mailpit",
          otp_code is not None and len(otp_code) == 6, f"OTP={otp_code}")

    # 9. Verify OTP và thanh toán
    print("\n--- BƯỚC 9: Xác thực OTP và thanh toán ---")
    code, verify_res = call("POST", f"/bookings/{booking_id}/verify-otp", {"otp": otp_code}, token=guest_token)
    expected_balance_after_pay = bal_after_topup - expected_total
    check("9a. Verify thành công -> HTTP 200, CONFIRMED",
          code == 200 and verify_res.get("booking", {}).get("status") == "CONFIRMED",
          f"HTTP {code} status={verify_res.get('booking', {}).get('status')}")
    check("9b. Số dư tài khoản giảm đúng số tiền thanh toán",
          verify_res.get("payment", {}).get("balanceAfter") == expected_balance_after_pay,
          f"balanceAfter={verify_res.get('payment', {}).get('balanceAfter')} expect={expected_balance_after_pay}")

    # 10. Kiểm tra ví và danh sách My Bookings
    print("\n--- BƯỚC 10: Đối soát ví & danh sách booking ---")
    code, my_wallet = call("GET", "/wallet", token=guest_token)
    check("10a. GET /api/wallet trả đúng số dư đã trừ",
          code == 200 and my_wallet.get("balance") == expected_balance_after_pay,
          f"balance={my_wallet.get('balance')}")

    code, my_bk = call("GET", "/bookings", token=guest_token)
    bks = my_bk.get("items", []) if isinstance(my_bk, dict) else []
    current_bk = next((b for b in bks if b.get("id") == booking_id), None)
    check("10b. Đơn đặt phòng nằm trong lịch sử với trạng thái CONFIRMED",
          code == 200 and current_bk and current_bk.get("status") == "CONFIRMED",
          f"HTTP {code} status={current_bk.get('status') if current_bk else None}")

    # 11. Huỷ booking và hoàn tiền
    print("\n--- BƯỚC 11: Huỷ booking (còn > 48h) và hoàn tiền 100% ---")
    code, cancel_res = call("POST", f"/bookings/{booking_id}/cancel", token=guest_token)
    check("11a. Huỷ booking thành công 200 CANCELLED",
          code == 200 and cancel_res.get("booking", {}).get("status") == "CANCELLED",
          f"HTTP {code} status={cancel_res.get('booking', {}).get('status')}")
    check("11b. Hoàn tiền 100% do còn cách xa ngày checkIn",
          cancel_res.get("refund", {}).get("percent") == 100
          and cancel_res.get("refund", {}).get("amount") == expected_total,
          f"percent={cancel_res.get('refund', {}).get('percent')} amount={cancel_res.get('refund', {}).get('amount')}")
    check("11c. Số dư ví phục hồi nguyên trạng sau hoàn tiền",
          cancel_res.get("refund", {}).get("balanceAfter") == bal_after_topup,
          f"balanceAfter={cancel_res.get('refund', {}).get('balanceAfter')} expect={bal_after_topup}")

    # 12. Kiểm tra tồn kho được nhả về như ban đầu
    print("\n--- BƯỚC 12: Kiểm tra tồn kho phòng được nhả hoàn toàn ---")
    code, rts_final = call("GET", f"/hotels/{hotel_id}/room-types?checkIn={check_in}&checkOut={check_out}")
    target_rt_final = next((r for r in rts_final.get("items", []) if r.get("id") == room_type_id), None)
    check("12. Tồn kho phòng phục hồi về 2 sau khi huỷ booking",
          code == 200 and target_rt_final and target_rt_final.get("available") == 2,
          f"available={target_rt_final.get('available') if target_rt_final else None}")

    print("\n" + "=" * 70)
    passed = sum(1 for _, ok in results if ok)
    total = len(results)
    print(f"  KẾT QUẢ E2E: {passed}/{total} PASS")
    print("=" * 70)
    if passed < total:
        sys.exit(1)


if __name__ == "__main__":
    main()
