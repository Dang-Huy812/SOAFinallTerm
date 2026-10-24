"""
tests/concurrency/booking_inventory_test.py
Kiểm tra tính đồng thời của POST /bookings và tồn kho room_inventory.
Chỉ dùng thư viện chuẩn Python: urllib.request, threading, json, subprocess, time, sys, datetime.
"""

import json
import subprocess
import sys
import threading
import time
import urllib.request
import urllib.error
from datetime import date, timedelta

BASE_URL = "http://localhost:8080"


# ---------------------------------------------------------------------------
# Bước 0: Helpers
# ---------------------------------------------------------------------------

def http_post(url, payload, token=None, timeout=20):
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
    except urllib.error.URLError as e:
        return 503, {"error": str(e), "code": "SERVICE_UNAVAILABLE", "details": {}}


def login(username, password):
    code, body = http_post(
        f"{BASE_URL}/api/auth/login",
        {"username": username, "password": password},
        timeout=10,
    )
    if code != 200 or "token" not in body:
        raise RuntimeError(f"Login failed for {username}: {code} {body}")
    return body["token"]


def get_room_type_id_with_total_1():
    """Duyệt qua các khách sạn, tìm loại phòng có totalRooms == 1."""
    with urllib.request.urlopen(f"{BASE_URL}/api/hotels", timeout=10) as r:
        hotels = json.loads(r.read().decode("utf-8"))
    for hotel in hotels.get("items", []):
        hid = hotel["id"]
        try:
            with urllib.request.urlopen(f"{BASE_URL}/api/hotels/{hid}/room-types", timeout=10) as r:
                room_types = json.loads(r.read().decode("utf-8"))
        except Exception:
            continue
        for rt in room_types.get("items", []):
            if rt.get("totalRooms") == 1:
                return rt["id"], rt["capacity"]
    raise RuntimeError("Không tìm thấy loại phòng nào có totalRooms = 1. "
                       "Hãy tạo một loại phòng với totalRooms = 1 trước khi chạy test.")


def query_inventory(room_type_id, start: date, end: date):
    """Truy vấn room_inventory từ DB qua docker compose exec.
    Trả về dict {date_str: booked} chỉ gồm các hàng ở trong khoảng [start, end].
    """
    sql = (
        f"SELECT stay_date, booked FROM room_inventory "
        f"WHERE room_type_id={room_type_id} "
        f"AND stay_date BETWEEN '{start.isoformat()}' AND '{end.isoformat()}' "
        f"ORDER BY stay_date;"
    )
    cmd = [
        "docker", "compose", "exec", "-T", "postgres",
        "psql", "-U", "booking_user", "-d", "booking_db", "-t", "-A", "-c", sql,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    if result.returncode != 0:
        raise RuntimeError(f"psql error: {result.stderr.strip()}")
    inv = {}
    for line in result.stdout.strip().split("\n"):
        line = line.strip()
        if not line or "|" not in line:
            continue
        parts = line.split("|")
        if len(parts) == 2:
            try:
                inv[parts[0].strip()] = int(parts[1].strip())
            except ValueError:
                pass
    return inv


def psql_scalar(sql):
    cmd = [
        "docker", "compose", "exec", "-T", "postgres",
        "psql", "-U", "booking_user", "-d", "booking_db", "-t", "-A", "-c", sql,
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    if result.returncode != 0:
        raise RuntimeError(f"psql error: {result.stderr.strip()}")
    return result.stdout.strip()


def find_clean_start(room_type_id, wanted: date, nights_needed: int, max_shifts=200):
    """Tìm ngày bắt đầu cửa sổ 'sạch' bắt đầu từ `wanted`: mọi đêm trong
    [start, start + nights_needed) đều booked = 0 hoặc chưa có hàng tồn kho.
    Các test khác (saga, sweeper...) cũng tạo booking trong cùng DB và booking
    CONFIRMED giữ phòng vĩnh viễn, nên nếu cửa sổ gốc còn booking cũ thì dịch
    theo bước 8 ngày (giống bước nhảy giữa các kịch bản) tới khi sạch.
    """
    start = wanted
    for _ in range(max_shifts):
        end = start + timedelta(days=nights_needed - 1)
        booked = psql_scalar(
            f"SELECT COALESCE(MAX(booked),0) FROM room_inventory "
            f"WHERE room_type_id={room_type_id} "
            f"AND stay_date BETWEEN '{start.isoformat()}' AND '{end.isoformat()}'"
        )
        if booked in ("0", ""):
            return start
        start = start + timedelta(days=8)
    raise RuntimeError("Không tìm được cửa sổ ngày sạch sau 200 lần dịch")


def make_booking_payload(room_type_id, checkin: date, checkout: date, guests=1):
    return {
        "guestName": "Test Khach",
        "guestPhone": "0901234567",
        "checkIn": checkin.isoformat(),
        "checkOut": checkout.isoformat(),
        "roomTypeId": room_type_id,
        "guests": guests,
    }


def fmt_codes(results):
    """Đếm từng mã HTTP và in dạng {201:1, 409:19, ...}."""
    counts = {}
    for code, _ in results:
        counts[code] = counts.get(code, 0) + 1
    return ", ".join(f"{k}:{v}" for k, v in sorted(counts.items()))


def pass_fail(ok):
    return "PASS" if ok else "FAIL"


# ---------------------------------------------------------------------------
# Base day: 2028-01-01 + (int(time.time()) % 500) ngày
# Mỗi kịch bản dùng 1 cửa sổ 8 ngày, không chồng nhau.
# ---------------------------------------------------------------------------

def compute_base(run_seed=None):
    seed = run_seed if run_seed is not None else int(time.time()) % 500
    return date(2028, 1, 1) + timedelta(days=seed)


def window(base: date, scenario_index: int, round_index: int = 0):
    """Tính ngày bắt đầu của cửa sổ 8 ngày, không chồng nhau giữa kịch bản và vòng."""
    offset = (scenario_index * 100) + (round_index * 8)
    return base + timedelta(days=offset)


# ---------------------------------------------------------------------------
# Kịch bản A: 20 request song song đặt cùng 1 đêm
# ---------------------------------------------------------------------------

def run_scenario_A(label, room_type_id, tokens, check_in: date, nights=1):
    check_in = find_clean_start(room_type_id, check_in, nights)
    check_out = check_in + timedelta(days=nights)
    results = [None] * 20
    barrier = threading.Barrier(20)

    def worker(idx):
        tok = tokens[idx % len(tokens)]
        barrier.wait()
        code, body = http_post(
            f"{BASE_URL}/api/bookings",
            make_booking_payload(room_type_id, check_in, check_out),
            token=tok,
        )
        results[idx] = (code, body)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)

    ok_201 = sum(1 for c, _ in results if c == 201)
    ok_409 = sum(1 for c, _ in results if c == 409 and _.get("code") == "ROOM_UNAVAILABLE")
    bad_codes = [(c, b) for c, b in results if c not in (201, 409)]
    if bad_codes:
        pass
    # kiểm tra inventory
    inv = query_inventory(room_type_id, check_in, check_out - timedelta(days=1))
    # mỗi đêm phải booked = 1
    inv_ok = True
    for d_offset in range(nights):
        d_str = (check_in + timedelta(days=d_offset)).isoformat()
        if inv.get(d_str, 0) != 1:
            inv_ok = False

    passed = (ok_201 == 1 and ok_409 == 19 and len(bad_codes) == 0 and inv_ok)
    inv_display = ", ".join(f"{k}={v}" for k, v in sorted(inv.items())) or "(trống)"
    print(f"  [{pass_fail(passed)}] {label}")
    print(f"         Codes: {fmt_codes(results)}")
    if bad_codes:
        print(f"         !!! Mã ngoài kỳ vọng: {[(c, b.get('code','?')) for c,b in bad_codes]}")
    print(f"         Inventory ({check_in} → {check_out - timedelta(days=1)}): {inv_display}")
    if not inv_ok:
        print(f"         !!! Inventory sai: kỳ vọng mỗi đêm booked=1")
    return passed


# ---------------------------------------------------------------------------
# Kịch bản B: 2 booking chồng ngày, 10 vòng
# ---------------------------------------------------------------------------

def run_scenario_B(room_type_id, tokens, base: date):
    print("  Kịch bản B – Hai booking chồng ngày (10 vòng):")
    all_pass = True
    for round_idx in range(10):
        w = window(base, scenario_index=1, round_index=round_idx)
        # Cần 4 đêm D..D+3 đều sạch (X chiếm D..D+2, Y chiếm D+1..D+3)
        w = find_clean_start(room_type_id, w, 4)
        # X: checkIn=D, checkOut=D+3  → đêm D, D+1, D+2
        # Y: checkIn=D+1, checkOut=D+4 → đêm D+1, D+2, D+3
        ci_x = w
        co_x = w + timedelta(days=3)
        ci_y = w + timedelta(days=1)
        co_y = w + timedelta(days=4)

        results = [None, None]
        barrier = threading.Barrier(2)

        def worker_b(idx, ci, co):
            tok = tokens[idx % len(tokens)]
            barrier.wait()
            code, body = http_post(
                f"{BASE_URL}/api/bookings",
                make_booking_payload(room_type_id, ci, co),
                token=tok,
            )
            results[idx] = (code, body)

        t1 = threading.Thread(target=worker_b, args=(0, ci_x, co_x))
        t2 = threading.Thread(target=worker_b, args=(1, ci_y, co_y))
        t1.start(); t2.start()
        t1.join(timeout=30); t2.join(timeout=30)

        ok_201 = [(i, c, b) for i, (c, b) in enumerate(results) if c == 201]
        ok_409 = [c for c, b in results if c == 409 and b.get("code") == "ROOM_UNAVAILABLE"]
        bad = [(c, b) for c, b in results if c not in (201, 409)]

        # xác định booking thắng và kỳ vọng inventory
        round_pass = True
        if len(ok_201) != 1 or len(ok_409) != 1:
            round_pass = False
            inv_display = "N/A"
        else:
            # tính các đêm của booking thắng
            winner_idx = ok_201[0][0]
            ci_w = ci_x if winner_idx == 0 else ci_y
            co_w = co_x if winner_idx == 0 else co_y
            # tất cả đêm trong cả 2 booking: D đến D+3 (4 đêm)
            total_range_start = w
            total_range_end = w + timedelta(days=3)
            inv = query_inventory(room_type_id, total_range_start, total_range_end)
            inv_display = ", ".join(f"{k}={v}" for k, v in sorted(inv.items())) or "(trống)"
            # kiểm tra từng đêm
            winning_nights = {(ci_w + timedelta(days=i)).isoformat() for i in range((co_w - ci_w).days)}
            all_nights = {(w + timedelta(days=i)).isoformat() for i in range(4)}
            for night in all_nights:
                expected_booked = 1 if night in winning_nights else 0
                actual_booked = inv.get(night, 0)
                if actual_booked != expected_booked:
                    round_pass = False

        if bad:
            round_pass = False
        if not round_pass:
            all_pass = False

        codes_str = fmt_codes(results)
        print(f"    Vòng {round_idx+1:2d}: [{pass_fail(round_pass)}] Codes={codes_str}  Inv: {inv_display}")
        if bad:
            print(f"           !!! Mã ngoài kỳ vọng: {[(c, b.get('code','?')) for c,b in bad]}")

    if all_pass:
        print(f"  [PASS] Kịch bản B – Tất cả 10 vòng PASS")
    else:
        print(f"  [FAIL] Kịch bản B – Có vòng FAIL")
    return all_pass


# ---------------------------------------------------------------------------
# Kịch bản C: All-or-nothing
# ---------------------------------------------------------------------------

def run_scenario_C(room_type_id, tokens, base: date):
    w = window(base, scenario_index=2)
    # Cần 3 đêm D+1..D+3 sạch (đặt trước D+2 rồi booking 3 đêm phải 409)
    w = find_clean_start(room_type_id, w + timedelta(days=1), 3) - timedelta(days=1)
    # D = w, đặt trước đêm D+2
    ci_single = w + timedelta(days=2)
    co_single = w + timedelta(days=3)

    code1, body1 = http_post(
        f"{BASE_URL}/api/bookings",
        make_booking_payload(room_type_id, ci_single, co_single),
        token=tokens[0],
    )
    pre_ok = (code1 == 201)

    # Đặt 3 đêm D+1, D+2, D+3 (ci=D+1, co=D+4)
    ci_block = w + timedelta(days=1)
    co_block = w + timedelta(days=4)
    code2, body2 = http_post(
        f"{BASE_URL}/api/bookings",
        make_booking_payload(room_type_id, ci_block, co_block),
        token=tokens[1],
    )
    block_409 = (code2 == 409 and body2.get("code") == "ROOM_UNAVAILABLE")

    # Kiểm tra inventory: D+1 và D+3 phải booked=0, D+2 phải booked=1
    inv = query_inventory(room_type_id, w + timedelta(days=1), w + timedelta(days=3))
    d1 = (w + timedelta(days=1)).isoformat()
    d2 = (w + timedelta(days=2)).isoformat()
    d3 = (w + timedelta(days=3)).isoformat()
    inv_ok = (
        inv.get(d1, 0) == 0
        and inv.get(d2, 0) == 1
        and inv.get(d3, 0) == 0
    )

    inv_display = ", ".join(f"{k}={v}" for k, v in sorted(inv.items())) or "(trống)"
    passed = pre_ok and block_409 and inv_ok
    print(f"  [{pass_fail(passed)}] Kịch bản C – All-or-nothing")
    print(f"         Bước 1 (1 đêm {ci_single}): HTTP {code1}  {'OK' if pre_ok else '!!! Kỳ vọng 201'}")
    step2_detail = "OK" if block_409 else f"!!! Ky vong 409 ROOM_UNAVAILABLE, nhan {body2.get('code','?')}"
    print(f"         Buoc 2 (3 dem {ci_block} -> {co_block}): HTTP {code2}  {step2_detail}")
    print(f"         Inventory ({d1} tới {d3}): {inv_display}")
    if not inv_ok:
        print(f"         !!! Kỳ vọng {d1}=0, {d2}=1, {d3}=0")
    return passed


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def run_all(run_index, run_seed):
    print(f"\n{'='*60}")
    print(f"  CHẠY LẦN {run_index}  (seed={run_seed}, base={date(2028,1,1) + timedelta(days=run_seed)})")
    print(f"{'='*60}")

    # Đăng nhập 1 lần ở đầu (tránh vượt giới hạn 20 login/phút)
    print("Đang đăng nhập guest1, guest2, guest3...")
    tokens = [login(u, "123456") for u in ("guest1", "guest2", "guest3")]
    print("Đăng nhập thành công.")

    # Tìm loại phòng totalRooms=1
    room_type_id, capacity = get_room_type_id_with_total_1()
    print(f"Dùng room_type_id={room_type_id} (capacity={capacity}, totalRooms=1)\n")

    base = compute_base(run_seed)
    results = {}

    # --- Kịch bản A: 1 đêm ---
    print("Kịch bản A – 20 song song cùng 1 đêm:")
    w_a = window(base, scenario_index=0)
    results["A"] = run_scenario_A("A (1 đêm)", room_type_id, tokens, check_in=w_a, nights=1)

    # --- Kịch bản A2: 3 đêm ---
    print("\nKịch bản A2 – 20 song song 3 đêm liên tiếp:")
    w_a2 = window(base, scenario_index=0, round_index=1)
    results["A2"] = run_scenario_A("A2 (3 đêm)", room_type_id, tokens, check_in=w_a2, nights=3)

    # --- Kịch bản B ---
    print()
    results["B"] = run_scenario_B(room_type_id, tokens, base)

    # --- Kịch bản C ---
    print()
    results["C"] = run_scenario_C(room_type_id, tokens, base)

    # Bảng tổng kết
    print(f"\n{'─'*40}")
    print("  TỔNG KẾT LẦN", run_index)
    print(f"{'─'*40}")
    all_pass = True
    for k, v in results.items():
        print(f"  Kịch bản {k}: {pass_fail(v)}")
        if not v:
            all_pass = False
    print(f"{'─'*40}")
    print(f"  KẾT QUẢ CHUNG: {pass_fail(all_pass)}")
    return all_pass


def main():
    # Tính seed cho 3 lần chạy khác nhau (mỗi lần cách 500 để không chồng ngày)
    seed0 = int(time.time()) % 500
    seeds = [seed0, (seed0 + 500) % 1000, (seed0 + 1000) % 1500]
    # Với mỗi seed: kịch bản A dùng window(0,0) và (0,1); B dùng (1,0..9); C dùng (2,0)
    # Phạm vi tối đa: 2 * 8 + 10*8 + 8 = 96 ngày / 1 seed.
    # Với seed0 tăng dần 500, đảm bảo không chồng nhau giữa các lần chạy.
    # Tuy nhiên seed % 500 => seed chỉ 0..499, để tăng thêm thì cộng 500 ngày thẳng vào base.
    seeds = [seed0, seed0 + 500, seed0 + 1000]

    overall_pass = True
    for i, seed in enumerate(seeds, 1):
        ok = run_all(i, seed)
        if not ok:
            overall_pass = False
        if i < 3:
            time.sleep(1)  # tránh rate limit login

    print(f"\n{'='*60}")
    print(f"  KẾT QUẢ 3 LẦN CHẠY: {pass_fail(overall_pass)}")
    print(f"{'='*60}\n")

    sys.exit(0 if overall_pass else 1)


if __name__ == "__main__":
    main()
