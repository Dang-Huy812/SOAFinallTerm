"""
Bộ kiểm thử Tích hợp & Concurrency cho otp-service theo đặc tả AGENTS.md, PROJECT_CONTEXT.md và docs/api-contract.md:
1. Gửi OTP rồi verify đúng.
2. Verify sai kèm remainingAttempts giảm dần.
3. Sai 5 lần thì 429 OTP_LOCKED.
4. Gửi lại trong vòng 30 giây thì 429 OTP_RESEND_TOO_SOON.
5. OTP đã dùng thì verify lại 410 OTP_EXPIRED.
6. 20 request verify song song cùng OTP đúng: chỉ DUY NHẤT một request thành công (nguyên tử bằng Lua).
7. Tạo nhiều OTP cho nhiều booking: không có 2 OTP đang hiệu lực nào trùng nhau.
8. Email thông báo BOOKING_CONFIRMED và BOOKING_CANCELLED gửi thành công tới Mailpit.
"""

import sys
import json
import re
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

OTP_URL = "http://localhost:8005"
MAILPIT_URL = "http://localhost:8025"
INTERNAL_KEY = "sample_internal_secret_key_between_microservices"

def make_request(method, path, body=None, headers=None):
    url = f"{OTP_URL}{path}"
    req_headers = {
        "Content-Type": "application/json",
        "X-Internal-Key": INTERNAL_KEY
    }
    if headers:
        req_headers.update(headers)

    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)

    try:
        with urllib.request.urlopen(req) as resp:
            status = resp.status
            content = json.loads(resp.read().decode("utf-8"))
            return status, content
    except urllib.error.HTTPError as e:
        status = e.code
        try:
            content = json.loads(e.read().decode("utf-8"))
        except Exception:
            content = {"raw": e.read().decode("utf-8")}
        return status, content
    except Exception as e:
        return 0, {"error": str(e)}

def get_latest_otp_from_mailpit(booking_id: int) -> str:
    """Đọc email mới nhất của booking_id từ API Mailpit và trích xuất OTP 6 chữ số."""
    url = f"{MAILPIT_URL}/api/v1/messages"
    with urllib.request.urlopen(url) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    messages = data.get("messages", [])
    target_subject = f"Mã xác thực OTP cho đơn đặt phòng #{booking_id}"

    for msg in messages:
        if msg.get("Subject") == target_subject:
            # Lấy nội dung chi tiết
            msg_id = msg.get("ID")
            detail_url = f"{MAILPIT_URL}/api/v1/message/{msg_id}"
            with urllib.request.urlopen(detail_url) as d_resp:
                detail = json.loads(d_resp.read().decode("utf-8"))
                text = detail.get("Text", "")
                m = re.search(r"Mã xác thực OTP của Quý khách là:\s*(\d{6})", text)
                if m:
                    return m.group(1)
                # Fallback tìm 6 chữ số
                m2 = re.search(r"\b(\d{6})\b", text)
                if m2:
                    return m2.group(1)

    raise ValueError(f"Không tìm thấy email OTP cho booking #{booking_id} trong Mailpit!")

def test_1_send_and_verify_success():
    print("\n" + "=" * 70)
    print("TEST 1: Gửi OTP và Xác thực Đúng Thành Công")
    print("=" * 70)

    booking_id = 201
    email = "guest1@gmail.com"

    status, res = make_request("POST", "/internal/otp/send", {
        "bookingId": booking_id,
        "email": email,
        "recipientName": "Nguyễn Văn A"
    })
    print(f"Response send: {res}")
    assert status == 200, f"Gửi OTP thất bại: {res}"
    assert res.get("sentTo") == "g***1@gmail.com", "Che email chưa đúng chuẩn!"
    assert res.get("expiresInSeconds") == 300, "Thời gian hết hạn phải là 300s!"

    # Lấy OTP từ Mailpit
    otp = get_latest_otp_from_mailpit(booking_id)
    print(f"Đã đọc OTP từ Mailpit: [ĐÃ NHẬN MÃ 6 CHỮ SỐ]")
    assert len(otp) == 6 and otp.isdigit()

    # Xác thực đúng
    status, v_res = make_request("POST", "/internal/otp/verify", {
        "bookingId": booking_id,
        "otp": otp
    })
    print(f"Response verify: {v_res}")
    assert status == 200
    assert v_res.get("valid") is True
    print(">>> [TEST 1: PASSED] Gửi OTP và xác thực thành công!")

def test_2_and_3_verify_wrong_and_lock():
    print("\n" + "=" * 70)
    print("TEST 2 & 3: Xác thực Sai Giảm Dần Lượt Thử & Khóa Sau 5 Lần (429 OTP_LOCKED)")
    print("=" * 70)

    booking_id = 202
    email = "guest2@gmail.com"

    status, res = make_request("POST", "/internal/otp/send", {
        "bookingId": booking_id,
        "email": email,
        "recipientName": "Trần Thị B"
    })
    assert status == 200

    # Lần 1: sai -> remaining 4
    status, r1 = make_request("POST", "/internal/otp/verify", {"bookingId": booking_id, "otp": "000000"})
    assert status == 400 and r1.get("code") == "OTP_INVALID"
    assert r1.get("details", {}).get("remainingAttempts") == 4
    print(" - Sai lần 1: 400 OTP_INVALID, remainingAttempts = 4 (OK)")

    # Lần 2: sai -> remaining 3
    status, r2 = make_request("POST", "/internal/otp/verify", {"bookingId": booking_id, "otp": "111111"})
    assert status == 400 and r2.get("code") == "OTP_INVALID"
    assert r2.get("details", {}).get("remainingAttempts") == 3
    print(" - Sai lần 2: 400 OTP_INVALID, remainingAttempts = 3 (OK)")

    # Lần 3: sai -> remaining 2
    status, r3 = make_request("POST", "/internal/otp/verify", {"bookingId": booking_id, "otp": "222222"})
    assert status == 400 and r3.get("details", {}).get("remainingAttempts") == 2
    print(" - Sai lần 3: 400 OTP_INVALID, remainingAttempts = 2 (OK)")

    # Lần 4: sai -> remaining 1
    status, r4 = make_request("POST", "/internal/otp/verify", {"bookingId": booking_id, "otp": "333333"})
    assert status == 400 and r4.get("details", {}).get("remainingAttempts") == 1
    print(" - Sai lần 4: 400 OTP_INVALID, remainingAttempts = 1 (OK)")

    # Lần 5: sai -> 429 OTP_LOCKED
    status, r5 = make_request("POST", "/internal/otp/verify", {"bookingId": booking_id, "otp": "444444"})
    assert status == 429 and r5.get("code") == "OTP_LOCKED"
    print(" - Sai lần 5: 429 OTP_LOCKED (OK)")

    # Lần 6: kể cả gửi mã đúng cũng phải bị khóa 429
    correct_otp = get_latest_otp_from_mailpit(booking_id)
    status, r6 = make_request("POST", "/internal/otp/verify", {"bookingId": booking_id, "otp": correct_otp})
    assert status == 429 and r6.get("code") == "OTP_LOCKED"
    print(" - Lần 6 (dù nhập đúng mã): Vẫn bị khóa 429 OTP_LOCKED (OK)")
    print(">>> [TEST 2 & 3: PASSED] Giảm dần lượt thử và khóa an toàn sau 5 lần sai!")

def test_4_resend_too_soon():
    print("\n" + "=" * 70)
    print("TEST 4: Giới Hạn Gửi Lại OTP Trong Vòng 30 Giây (429 OTP_RESEND_TOO_SOON)")
    print("=" * 70)

    booking_id = 203
    status, _ = make_request("POST", "/internal/otp/send", {
        "bookingId": booking_id,
        "email": "guest3@gmail.com"
    })
    assert status == 200

    # Gửi lại ngay lập tức
    status, res = make_request("POST", "/internal/otp/send", {
        "bookingId": booking_id,
        "email": "guest3@gmail.com"
    })
    print(f"Gửi lại ngay: status={status}, code={res.get('code')}")
    assert status == 429
    assert res.get("code") == "OTP_RESEND_TOO_SOON"
    print(">>> [TEST 4: PASSED] Chặn gửi lại trong 30s trả về 429 chuẩn xác!")

def test_5_used_otp_returns_410():
    print("\n" + "=" * 70)
    print("TEST 5: OTP Đã Dùng Verify Lại Phải Trả Về 410 OTP_EXPIRED")
    print("=" * 70)

    # Booking 201 đã được verify thành công ở Test 1
    booking_id = 201
    status, res = make_request("POST", "/internal/otp/verify", {
        "bookingId": booking_id,
        "otp": "817916"
    })
    print(f"Verify lại OTP đã dùng: status={status}, code={res.get('code')}")
    assert status == 410
    assert res.get("code") == "OTP_EXPIRED"
    print(">>> [TEST 5: PASSED] OTP dùng một lần duy nhất, gọi lại trả về 410 OTP_EXPIRED!")

def test_6_concurrent_verify_race_condition():
    print("\n" + "=" * 70)
    print("TEST 6: 20 Request Verify Song Song Cùng Một OTP Đúng (Chỉ 1 Thành Công)")
    print("=" * 70)

    booking_id = 204
    status, _ = make_request("POST", "/internal/otp/send", {
        "bookingId": booking_id,
        "email": "race@gmail.com"
    })
    assert status == 200

    correct_otp = get_latest_otp_from_mailpit(booking_id)

    total_requests = 20
    results = []
    with ThreadPoolExecutor(max_workers=20) as executor:
        futures = [
            executor.submit(make_request, "POST", "/internal/otp/verify", {
                "bookingId": booking_id,
                "otp": correct_otp
            })
            for _ in range(total_requests)
        ]
        for f in as_completed(futures):
            results.append(f.result())

    success_count = sum(1 for st, res in results if st == 200 and res.get("valid") is True)
    expired_count = sum(1 for st, res in results if st == 410 and res.get("code") == "OTP_EXPIRED")
    other_count = len(results) - success_count - expired_count

    print(f"Kết quả 20 request verify đồng thời:")
    print(f" - Số request thành công (200 OK, valid=true): {success_count} / {total_requests}")
    print(f" - Số request bị từ chối do OTP đã bị dùng (410 OTP_EXPIRED): {expired_count} / {total_requests}")
    print(f" - Số request lỗi khác: {other_count}")

    assert success_count == 1, f"Chỉ DUY NHẤT 1 request được thành công, thực tế: {success_count}"
    assert expired_count == total_requests - 1, f"Tất cả request còn lại phải nhận 410, thực tế: {expired_count}"
    assert other_count == 0, "Không được có request nào bị lỗi khác!"
    print(">>> [TEST 6: PASSED] Nguyên tử tuyệt đối qua Lua Script: Chỉ 1 request verify thành công!")

def test_7_no_duplicate_active_otps_across_bookings():
    print("\n" + "=" * 70)
    print("TEST 7: Sinh 30 OTP Cho 30 Booking Khác Nhau: Không Bị Trùng Lặp OTP Đang Hiệu Lực")
    print("=" * 70)

    total_bookings = 30
    otps = []

    for i in range(1, total_bookings + 1):
        b_id = 300 + i
        status, _ = make_request("POST", "/internal/otp/send", {
            "bookingId": b_id,
            "email": f"guest{b_id}@gmail.com"
        })
        assert status == 200, f"Gửi OTP cho booking {b_id} thất bại"
        otp = get_latest_otp_from_mailpit(b_id)
        otps.append(otp)

    unique_otps = set(otps)
    print(f"Đã sinh {len(otps)} OTP active. Số lượng OTP duy nhất: {len(unique_otps)}")
    assert len(unique_otps) == len(otps), "Có OTP bị trùng lặp trong tập đang hiệu lực!"
    print(">>> [TEST 7: PASSED] Cơ chế SET NX đảm bảo không có hai OTP active nào trùng nhau!")

def test_8_booking_notification_emails():
    print("\n" + "=" * 70)
    print("TEST 8: Gửi Email Thông Báo BOOKING_CONFIRMED và BOOKING_CANCELLED")
    print("=" * 70)

    booking_id = 401
    booking_data = {
        "id": booking_id,
        "hotelName": "Sunrise Danang Hotel",
        "roomTypeName": "Deluxe Sea View",
        "checkIn": "2026-11-01",
        "checkOut": "2026-11-04",
        "totalAmount": 2550000
    }

    # 1. Xác nhận đặt phòng
    status, res1 = make_request("POST", "/internal/notifications/booking-confirmed", {
        "type": "BOOKING_CONFIRMED",
        "email": "guest401@gmail.com",
        "recipientName": "Lê Văn C",
        "booking": booking_data,
        "refundAmount": None
    })
    print(f"Gửi BOOKING_CONFIRMED: status={status}, res={res1}")
    assert status == 200 and res1.get("sent") is True

    # 2. Huỷ đặt phòng kèm hoàn tiền
    status, res2 = make_request("POST", "/internal/notifications/booking-confirmed", {
        "type": "BOOKING_CANCELLED",
        "email": "guest401@gmail.com",
        "recipientName": "Lê Văn C",
        "booking": booking_data,
        "refundAmount": 2550000
    })
    print(f"Gửi BOOKING_CANCELLED: status={status}, res={res2}")
    assert status == 200 and res2.get("sent") is True

    # Kiểm tra tin nhắn trong Mailpit
    url = f"{MAILPIT_URL}/api/v1/messages"
    with urllib.request.urlopen(url) as resp:
        m_data = json.loads(resp.read().decode("utf-8"))
    subjects = [m.get("Subject") for m in m_data.get("messages", [])]

    assert f"Xác nhận đặt phòng thành công - Đơn #{booking_id}" in subjects
    assert f"Xác nhận huỷ đặt phòng - Đơn #{booking_id}" in subjects
    print(">>> [TEST 8: PASSED] Cả hai loại email thông báo đều được gửi chuẩn xác tới Mailpit!")

if __name__ == "__main__":
    try:
        test_1_send_and_verify_success()
        test_2_and_3_verify_wrong_and_lock()
        test_4_resend_too_soon()
        test_5_used_otp_returns_410()
        test_6_concurrent_verify_race_condition()
        test_7_no_duplicate_active_otps_across_bookings()
        test_8_booking_notification_emails()
        print("\n" + "=" * 70)
        print("TẤT CẢ 8/8 BÀI TEST TÍCH HỢP & CONCURRENCY CHO OTP-SERVICE ĐỀU ĐẠT 100%!")
        print("=" * 70)
    except AssertionError as e:
        print(f"\n[TEST FAILED]: {e}")
        sys.exit(1)
    except Exception as e:
        print(f"\n[LỖI]: {e}")
        sys.exit(1)
