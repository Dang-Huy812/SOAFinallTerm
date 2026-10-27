"""
tests/integration/test_web_flow.py

Kiểm thử tích hợp luồng GUEST của giao diện web, mô phỏng ĐÚNG thứ tự lời gọi
API mà các trang web thực hiện, mọi request đi qua nginx của web tại cổng 3000
(http://localhost:3000) — tức là đi qua nginx -> api-gateway -> service như
trình duyệt thật. Chỉ dùng thư viện chuẩn Python (urllib, json, re, sys, time).

Thứ tự mô phỏng giao diện:
  1.  LoginPage:        POST /api/auth/login (guest1) -> token + role GUEST
  2.  SearchPage:       GET  /api/hotels?city=&checkIn=&checkOut=&guests= -> items, fromPrice
  3.  HotelDetailPage:  GET  /api/hotels/{id} và /api/hotels/{id}/room-types?checkIn=&checkOut=
                        -> có trường available, chọn loại phòng còn trống
  4.  BookingPage:      GET  /api/users/me (đặt cho chính tôi) -> điền tên/SĐT
                        POST /api/bookings -> 201 HOLD, holdExpiresAt, total = giá x số đêm
                        Kèm 2 ca lỗi form: khách vượt sức chứa -> 422 GUESTS_EXCEED_CAPACITY,
                        ngày trả trước ngày nhận -> 422 INVALID_DATES
  5.  PaymentPage:      POST /api/bookings/{id}/confirm -> OTP_SENT + sentTo che email
                        Đọc OTP thật từ Mailpit (http://localhost:8025/api/v1/messages)
                        POST /api/bookings/{id}/verify-otp -> CONFIRMED + balanceAfter
  6.  MyBookingsPage:   GET  /api/bookings -> thấy booking vừa đặt với trạng thái mới
                        POST /api/bookings/{id}/cancel -> CANCELLED + hoàn tiền theo %
  7.  WalletPage:       GET  /api/wallet (số dư sau huỷ), GET /api/wallet/transactions
                        (phân trang limit/offset), POST /api/wallet/topup -> cộng tiền

Ngày nhận/trả được sinh khác nhau mỗi lần chạy (như test_booking_saga) để không
xung đột tồn kho giữa các lần chạy. Thoát mã 1 nếu có FAIL.
"""

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

# Bảo đảm in tiếng Việt an toàn trên console Windows
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# Qua nginx của web (cổng 3000) chứ không gọi thẳng gateway/service
BASE = "http://localhost:3000/api"
MAILPIT = "http://localhost:8025/api/v1"

results = []


def call(method, path, payload=None, token=None, timeout=20):
    """Gọi API qua nginx cổng 3000; trả (mã HTTP, body JSON)."""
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


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS" if cond else "FAIL") + " - " + name + ((" | " + str(detail)) if detail else ""))


def login(username):
    code, body = call("POST", "/auth/login", {"username": username, "password": "123456"})
    if code != 200 or "token" not in body:
        raise RuntimeError(f"Đăng nhập {username} thất bại: {code} {body}")
    return body


def find_otp_in_mailpit(timeout_seconds=30):
    """Poll Mailpit tìm email gửi tới guest1 chứa mã OTP 6 chữ số. Trả mã hoặc None.
    Chú ý: endpoint chi tiết là /api/v1/message/{ID} (số ít)."""
    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(MAILPIT + "/messages?limit=50", timeout=10) as r:
                msgs = json.loads(r.read().decode()).get("messages", [])
            for m in msgs:
                tos = [t.get("Address", "").lower() for t in m.get("To", [])]
                if not any("guest1" in a for a in tos):
                    continue
                with urllib.request.urlopen(f"{MAILPIT}/message/{m['ID']}", timeout=10) as r:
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
    # Ngày đặt: mốc 2029-01-01 + giây hiện tại % 400 -> cửa sổ khác nhau mỗi lần chạy,
    # né tồn kho bẩn từ các test trước (state-independent)
    offset_days = 200 + (int(datetime.now(timezone.utc).timestamp()) % 400)
    check_in = (datetime(2029, 1, 1, tzinfo=timezone.utc) + timedelta(days=offset_days)).date().isoformat()
    check_out = (datetime.fromisoformat(check_in) + timedelta(days=2)).date().isoformat()
    guests = 2
    print(f"== Chạy luồng web GUEST với ngày {check_in} -> {check_out}, {guests} khách, qua cổng 3000 ==\n")

    # 1. LoginPage
    print("[1] Đăng nhập")
    code, login_body = call("POST", "/auth/login", {"username": "guest1", "password": "123456"})
    token = login_body.get("token")
    check("1. POST /api/auth/login trả 200 + token + role GUEST",
          code == 200 and token and login_body.get("user", {}).get("role") == "GUEST",
          f"HTTP {code}")

    # 2. SearchPage
    print("\n[2] Tìm khách sạn")
    q = urllib.parse.urlencode({"city": "Đà Nẵng", "checkIn": check_in, "checkOut": check_out, "guests": guests})
    code, search = call("GET", f"/hotels?{q}")
    hotels = search.get("items", []) if isinstance(search, dict) else []
    check("2a. GET /api/hotels trả 200 + ít nhất 1 khách sạn APPROVED",
          code == 200 and len(hotels) >= 1, f"HTTP {code}, {len(hotels)} khách sạn")
    check("2b. Mỗi khách sạn có đủ name/city/address/fromPrice",
          all(all(k in h for k in ("id", "name", "city", "address")) and "fromPrice" in h for h in hotels))
    hotel = hotels[0]

    # 3. HotelDetailPage
    print("\n[3] Chi tiết khách sạn + loại phòng")
    code, hotel_detail = call("GET", f"/hotels/{hotel['id']}")
    check("3a. GET /api/hotels/{id} trả 200 đúng khách sạn",
          code == 200 and hotel_detail.get("id") == hotel["id"], f"HTTP {code}")
    q2 = urllib.parse.urlencode({"checkIn": check_in, "checkOut": check_out})
    code, rooms_body = call("GET", f"/hotels/{hotel['id']}/room-types?{q2}")
    rooms = rooms_body.get("items", []) if isinstance(rooms_body, dict) else []
    check("3b. GET room-types kèm ngày trả 200 và có trường available (số nguyên >= 0)",
          code == 200 and rooms and all(isinstance(r.get("available"), int) and r["available"] >= 0 for r in rooms))
    available_rooms = [r for r in rooms if r["available"] >= 1 and r["capacity"] >= guests]
    check("3c. Có ít nhất một loại phòng còn trống (available >= 1) đủ sức chứa",
          len(available_rooms) >= 1, f"{len(available_rooms)}/{len(rooms)} loại phòng trống")
    room = available_rooms[0]

    # 4. BookingPage
    print("\n[4] Đặt phòng")
    code, me = call("GET", "/users/me", token=token)
    check("4a. GET /api/users/me trả hồ sơ (dùng điền sẵn 'đặt cho chính tôi')",
          code == 200 and me.get("fullName") and me.get("phone"), f"HTTP {code}")

    # Ca lỗi form: ngày trả trước ngày nhận
    bad = {"roomTypeId": room["id"], "checkIn": check_out, "checkOut": check_in, "guests": guests,
           "guestName": "Nguyễn Văn A", "guestPhone": "0901234567"}
    code, err_body = call("POST", "/bookings", bad, token=token)
    check("4b. Ngày trả trước ngày nhận -> 422 INVALID_DATES",
          code == 422 and err_body.get("code") == "INVALID_DATES", f"HTTP {code} {err_body.get('code')}")

    # Ca lỗi form: khách vượt sức chứa
    bad2 = dict(bad, checkIn=check_in, checkOut=check_out, guests=room["capacity"] + 1)
    code, err_body2 = call("POST", "/bookings", bad2, token=token)
    check("4c. Khách vượt sức chứa -> 422 GUESTS_EXCEED_CAPACITY",
          code == 422 and err_body2.get("code") == "GUESTS_EXCEED_CAPACITY", f"HTTP {code} {err_body2.get('code')}")

    booking_req = {"roomTypeId": room["id"], "checkIn": check_in, "checkOut": check_out, "guests": guests,
                   "guestName": me.get("fullName"), "guestPhone": me.get("phone")}
    code, booking = call("POST", "/bookings", booking_req, token=token)
    nights = 2
    expected_total = room["pricePerNight"] * nights
    check("4d. POST /api/bookings trả 201, trạng thái HOLD, đủ trường giữ chỗ",
          code == 201 and booking.get("status") == "HOLD" and booking.get("holdExpiresAt"),
          f"HTTP {code} status={booking.get('status') if isinstance(booking, dict) else booking}")
    check("4e. Tổng tiền = giá mỗi đêm x số đêm (snapshot)",
          booking.get("totalAmount") == expected_total and booking.get("pricePerNight") == room["pricePerNight"],
          f"total={booking.get('totalAmount')} expect={expected_total}")
    bid = booking["id"]

    # Đảm bảo số dư ví guest1 đủ để thanh toán
    code_w, w_cur = call("GET", "/wallet", token=token)
    if code_w == 200 and w_cur.get("balance", 0) < expected_total:
        call("POST", "/wallet/topup", {"amount": expected_total * 2}, token=token)

    # 5. PaymentPage
    print("\n[5] Thanh toán bằng OTP")
    code, conf = call("POST", f"/bookings/{bid}/confirm", token=token)
    check("5a. POST confirm trả 200, booking OTP_SENT, có email đã che (sentTo)",
          code == 200 and conf.get("booking", {}).get("status") == "OTP_SENT"
          and conf.get("otp", {}).get("sentTo") and "*" in conf["otp"]["sentTo"],
          f"HTTP {code} sentTo={conf.get('otp', {}).get('sentTo') if isinstance(conf, dict) else conf}")

    otp = find_otp_in_mailpit()
    check("5b. Đọc được mã OTP 6 chữ số từ Mailpit", otp is not None)

    # OTP sai -> 400 OTP_INVALID kèm remainingAttempts (như UI xử lý riêng)
    code, wrong = call("POST", f"/bookings/{bid}/verify-otp", {"otp": "000000"}, token=token)
    check("5c. OTP sai -> 400 OTP_INVALID kèm details.remainingAttempts",
          code == 400 and wrong.get("code") == "OTP_INVALID"
          and isinstance(wrong.get("details", {}).get("remainingAttempts"), int),
          f"HTTP {code} {wrong.get('details')}")

    code, verified = call("POST", f"/bookings/{bid}/verify-otp", {"otp": otp}, token=token)
    check("5d. OTP đúng -> 200, booking CONFIRMED, có payment.balanceAfter",
          code == 200 and verified.get("booking", {}).get("status") == "CONFIRMED"
          and isinstance(verified.get("payment", {}).get("balanceAfter"), int),
          f"HTTP {code} status={verified.get('booking', {}).get('status') if isinstance(verified, dict) else verified}")
    balance_after_pay = verified.get("payment", {}).get("balanceAfter") if isinstance(verified, dict) else None
    total = booking["totalAmount"]

    # 6. MyBookingsPage
    print("\n[6] Lịch sử booking + huỷ")
    code, history = call("GET", "/bookings", token=token)
    items = history.get("items", []) if isinstance(history, dict) else []
    mine = next((b for b in items if b.get("id") == bid), None)
    check("6a. GET /api/bookings trả 200 và thấy booking vừa đặt ở trạng thái CONFIRMED",
          code == 200 and mine and mine.get("status") == "CONFIRMED",
          f"HTTP {code}, {len(items)} booking")

    code, cancelled = call("POST", f"/bookings/{bid}/cancel", token=token)
    # Ngày nhận cách hiện tại > 48 giờ -> hoàn 100%
    check("6b. POST cancel trả 200, CANCELLED, hoàn 100% đúng số tiền",
          code == 200 and cancelled.get("booking", {}).get("status") == "CANCELLED"
          and cancelled.get("refund", {}).get("percent") == 100
          and cancelled.get("refund", {}).get("amount") == total,
          f"HTTP {code} refund={cancelled.get('refund') if isinstance(cancelled, dict) else cancelled}")
    balance_after_cancel = cancelled.get("refund", {}).get("balanceAfter") if isinstance(cancelled, dict) else None

    code, history2 = call("GET", "/bookings", token=token)
    items2 = history2.get("items", []) if isinstance(history2, dict) else []
    mine2 = next((b for b in items2 if b.get("id") == bid), None)
    check("6c. Sau huỷ, lịch sử hiển thị booking CANCELLED",
          code == 200 and mine2 and mine2.get("status") == "CANCELLED")

    # 7. WalletPage
    print("\n[7] Ví và giao dịch")
    code, wallet = call("GET", "/wallet", token=token)
    check("7a. GET /api/wallet trả số dư khớp balanceAfter sau huỷ",
          code == 200 and wallet.get("balance") == balance_after_cancel,
          f"HTTP {code} balance={wallet.get('balance')} expect={balance_after_cancel}")

    code, txs = call("GET", "/wallet/transactions?limit=2&offset=0", token=token)
    check("7b. GET /api/wallet/transactions phân trang trả items + total",
          code == 200 and isinstance(txs.get("items"), list) and isinstance(txs.get("total"), int),
          f"HTTP {code} total={txs.get('total') if isinstance(txs, dict) else txs}")

    topup_amount = 500000
    code, topup = call("POST", "/wallet/topup", {"amount": topup_amount}, token=token)
    check("7c. POST /api/wallet/topup cộng đúng số dư",
          code == 200 and topup.get("balance") == wallet.get("balance") + topup_amount,
          f"HTTP {code} balance={topup.get('balance') if isinstance(topup, dict) else topup}")
    code, bad_topup = call("POST", "/wallet/topup", {"amount": 9999}, token=token)
    check("7d. Nạp dưới 10.000 -> 422 (UI khoá nút, backend vẫn chặn)",
          code == 422, f"HTTP {code}")

    # =========================================================================
    # LƯỢT W3: PARTNER & ADMIN
    # =========================================================================
    suffix = str(int(time.time()))[-6:]

    # 8. Partner đăng ký khách sạn -> Admin duyệt -> Khách tìm thấy
    print("\n[8] Partner đăng ký khách sạn -> Admin duyệt -> Khách tìm thấy")
    code, p1_login = call("POST", "/auth/login", {"username": "partner1", "password": "123456"})
    token_p1 = p1_login.get("token")
    check("8a. Đăng nhập partner1 thành công (role PARTNER)",
          code == 200 and token_p1 and p1_login.get("user", {}).get("role") == "PARTNER")

    new_hotel_payload = {
        "name": f"Khách Sạn Biển Vàng {suffix}",
        "city": "Nha Trang",
        "address": f"88 Đường Trần Phú {suffix}",
        "description": "Khách sạn hướng biển đẹp, dịch vụ cao cấp.",
    }
    code, new_hotel = call("POST", "/partner/hotels", new_hotel_payload, token=token_p1)
    new_hid = new_hotel.get("id") if isinstance(new_hotel, dict) else None
    check("8b. Partner đăng ký khách sạn mới -> 201 PENDING",
          code == 201 and new_hid and new_hotel.get("status") == "PENDING",
          f"HTTP {code} id={new_hid} status={new_hotel.get('status') if isinstance(new_hotel, dict) else None}")

    # Partner thêm loại phòng
    room_payload = {
        "name": f"Deluxe Ocean {suffix}",
        "capacity": 2,
        "pricePerNight": 750000,
        "totalRooms": 8,
        "description": "Phòng nhìn ra biển",
    }
    code, new_rt = call("POST", f"/partner/hotels/{new_hid}/room-types", room_payload, token=token_p1)
    new_rtid = new_rt.get("id") if isinstance(new_rt, dict) else None
    check("8c. Partner thêm loại phòng mới cho khách sạn -> 201",
          code == 201 and new_rtid and new_rt.get("capacity") == 2,
          f"HTTP {code} rtId={new_rtid}")

    # Khách tìm kiếm lúc này KHÔNG được thấy khách sạn (vì còn PENDING)
    code, guest_search_pending = call("GET", f"/hotels?city=Nha+Trang")
    items_pending = guest_search_pending.get("items", []) if isinstance(guest_search_pending, dict) else []
    check("8d. Khách tìm kiếm không thấy khách sạn PENDING",
          code == 200 and not any(h.get("id") == new_hid for h in items_pending))

    # Admin đăng nhập và duyệt khách sạn
    code, admin_login = call("POST", "/auth/login", {"username": "admin", "password": "123456"})
    token_admin = admin_login.get("token")
    check("8e. Đăng nhập admin thành công (role ADMIN)",
          code == 200 and token_admin and admin_login.get("user", {}).get("role") == "ADMIN")

    code, approved_hotel = call("PATCH", f"/admin/hotels/{new_hid}/status",
                                {"status": "APPROVED"}, token=token_admin)
    check("8f. Admin duyệt khách sạn -> 200 APPROVED",
          code == 200 and approved_hotel.get("status") == "APPROVED",
          f"HTTP {code} status={approved_hotel.get('status') if isinstance(approved_hotel, dict) else None}")

    # Khách tìm kiếm lại -> THẤY khách sạn đã duyệt
    code, guest_search_approved = call("GET", f"/hotels?city=Nha+Trang")
    items_approved = guest_search_approved.get("items", []) if isinstance(guest_search_approved, dict) else []
    check("8g. Khách tìm kiếm thấy khách sạn vừa được duyệt APPROVED",
          code == 200 and any(h.get("id") == new_hid for h in items_approved),
          f"HTTP {code} items={len(items_approved)}")

    # Partner sửa thông tin khách sạn
    update_payload = dict(new_hotel_payload, description="Mô tả vừa được cập nhật")
    code, updated_hotel = call("PUT", f"/partner/hotels/{new_hid}", update_payload, token=token_p1)
    check("8h. Partner sửa thông tin khách sạn -> 200",
          code == 200 and updated_hotel.get("description") == update_payload["description"],
          f"HTTP {code}")

    # 9. Admin từ chối kèm lý do -> Partner thấy lý do
    print("\n[9] Admin từ chối kèm lý do -> Partner thấy lý do & sửa quay về PENDING")
    hotel2_payload = {
        "name": f"Khách Sạn Thiếu Giấy Phép {suffix}",
        "city": "Đà Lạt",
        "address": f"12 Đồi Thông {suffix}",
        "description": "Cần kiểm tra giấy tờ",
    }
    code, h2 = call("POST", "/partner/hotels", hotel2_payload, token=token_p1)
    h2_id = h2.get("id") if isinstance(h2, dict) else None
    check("9a. Partner tạo khách sạn thứ 2 -> 201 PENDING",
          code == 201 and h2_id and h2.get("status") == "PENDING")

    reject_reason = "Thiếu giấy phép kinh doanh lưu trú và PCCC"
    code, rejected_h2 = call("PATCH", f"/admin/hotels/{h2_id}/status",
                             {"status": "REJECTED", "rejectReason": reject_reason}, token=token_admin)
    check("9b. Admin từ chối kèm lý do -> 200 REJECTED",
          code == 200 and rejected_h2.get("status") == "REJECTED"
          and rejected_h2.get("rejectReason") == reject_reason,
          f"HTTP {code} reason={rejected_h2.get('rejectReason') if isinstance(rejected_h2, dict) else None}")

    # Partner xem danh sách khách sạn của mình và thấy lý do từ chối
    code, p1_hotels = call("GET", "/partner/hotels", token=token_p1)
    p1_items = p1_hotels.get("items", []) if isinstance(p1_hotels, dict) else []
    target_p1_h2 = next((h for h in p1_items if h.get("id") == h2_id), None)
    check("9c. Partner thấy khách sạn REJECTED kèm đúng lý do từ chối",
          code == 200 and target_p1_h2 and target_p1_h2.get("status") == "REJECTED"
          and target_p1_h2.get("rejectReason") == reject_reason,
          f"HTTP {code} rejectReason={target_p1_h2.get('rejectReason') if target_p1_h2 else None}")

    # Khách sạn REJECTED sau khi Partner sửa sẽ quay về PENDING và xoá rejectReason
    code, h2_resubmitted = call("PUT", f"/partner/hotels/{h2_id}",
                                dict(hotel2_payload, description="Đã bổ sung giấy phép"), token=token_p1)
    check("9d. Sửa khách sạn REJECTED -> tự động chuyển về PENDING và xoá rejectReason",
          code == 200 and h2_resubmitted.get("status") == "PENDING" and not h2_resubmitted.get("rejectReason"),
          f"HTTP {code} status={h2_resubmitted.get('status') if isinstance(h2_resubmitted, dict) else None}")

    # 10. Phân quyền: Partner khác không thấy khách sạn
    print("\n[10] Phân quyền: Partner khác không thấy khách sạn")
    code, p2_login = call("POST", "/auth/login", {"username": "partner2", "password": "123456"})
    token_p2 = p2_login.get("token")
    check("10a. Đăng nhập partner2 thành công (role PARTNER)",
          code == 200 and token_p2 and p2_login.get("user", {}).get("role") == "PARTNER")

    code, p2_hotels = call("GET", "/partner/hotels", token=token_p2)
    p2_items = p2_hotels.get("items", []) if isinstance(p2_hotels, dict) else []
    check("10b. Partner 2 gọi GET /api/partner/hotels không thấy khách sạn của Partner 1",
          code == 200 and not any(h.get("id") == new_hid for h in p2_items),
          f"HTTP {code} partner2_count={len(p2_items)}")

    # Partner 2 cố truy cập xem booking của khách sạn Partner 1 -> 403 FORBIDDEN
    code, p2_bad_access = call("GET", f"/partner/hotels/{new_hid}/bookings", token=token_p2)
    check("10c. Partner 2 truy cập booking khách sạn của Partner 1 -> 403 FORBIDDEN",
          code == 403, f"HTTP {code}")

    # Partner 1 xem booking của chính mình -> 200
    code, p1_bookings = call("GET", f"/partner/hotels/{new_hid}/bookings", token=token_p1)
    check("10d. Partner 1 xem booking khách sạn của mình -> 200",
          code == 200 and isinstance(p1_bookings.get("items"), list),
          f"HTTP {code}")

    # 11. Admin tạo partner mới & Quản trị hệ thống
    print("\n[11] Admin tạo partner mới và quản trị hệ thống")
    # Trùng username -> 409 USERNAME_EXISTS
    code, duplicate_partner = call("POST", "/admin/partners", {
        "username": "partner1",
        "password": "password123",
        "fullName": "Trùng Tên",
        "phone": "0901234999",
        "email": f"p_dup_{suffix}@example.com"
    }, token=token_admin)
    check("11a. Tạo partner trùng username -> 409 USERNAME_EXISTS",
          code == 409 and duplicate_partner.get("code") == "USERNAME_EXISTS",
          f"HTTP {code} code={duplicate_partner.get('code')}")

    # Tạo partner mới hợp lệ
    new_partner_user = f"ptn_{suffix}"
    new_partner_pass = "mypassword123"
    code, created_partner = call("POST", "/admin/partners", {
        "username": new_partner_user,
        "password": new_partner_pass,
        "fullName": f"Đối Tác Mới {suffix}",
        "phone": "0912345678",
        "email": f"ptn_{suffix}@example.com"
    }, token=token_admin)
    check("11b. Admin tạo partner mới thành công -> 201 role PARTNER",
          code == 201 and created_partner.get("username") == new_partner_user
          and created_partner.get("role") == "PARTNER",
          f"HTTP {code} user={created_partner.get('username') if isinstance(created_partner, dict) else None}")

    # Partner mới đăng nhập
    code, new_partner_login = call("POST", "/auth/login", {
        "username": new_partner_user,
        "password": new_partner_pass
    })
    check("11c. Partner mới tạo đăng nhập thành công",
          code == 200 and new_partner_login.get("token")
          and new_partner_login.get("user", {}).get("role") == "PARTNER",
          f"HTTP {code}")

    # Admin xem danh sách booking toàn hệ thống (lọc theo status)
    code, admin_bookings = call("GET", "/admin/bookings?status=CONFIRMED", token=token_admin)
    check("11d. Admin xem tất cả booking (lọc CONFIRMED) -> 200 items",
          code == 200 and isinstance(admin_bookings.get("items"), list),
          f"HTTP {code} total={len(admin_bookings.get('items', [])) if isinstance(admin_bookings, dict) else None}")

    # Admin chuyển trạng thái sai luật (REJECTED -> SUSPENDED) -> 409 INVALID_STATUS_TRANSITION
    # (Để UI bắt lỗi reload danh sách)
    code, invalid_trans = call("PATCH", f"/admin/hotels/{h2_id}/status",
                               {"status": "SUSPENDED"}, token=token_admin)
    # Lưu ý: h2_id lúc này đang ở PENDING (sau khi đã sửa ở bước 9d), PENDING -> SUSPENDED là sai luật (chỉ sang APPROVED/REJECTED)
    check("11e. Chuyển trạng thái sai luật (PENDING -> SUSPENDED) -> 409 INVALID_STATUS_TRANSITION",
          code == 409 and invalid_trans.get("code") == "INVALID_STATUS_TRANSITION",
          f"HTTP {code} code={invalid_trans.get('code')}")

    # Tổng kết
    passed = sum(1 for _, ok in results if ok)
    failed = len(results) - passed
    print(f"\n== Kết quả: {passed}/{len(results)} PASS, {failed} FAIL ==")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
