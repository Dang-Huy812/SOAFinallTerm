"""
run_all_tests.py

Script chạy toàn bộ các bài kiểm thử tự động của hệ thống Microservices:
1. test_auth_service.py (Xác thực, tạo partner, JWT HMAC-SHA256)
2. test_hotel_service.py (Khách sạn, duyệt phòng, nghiệp vụ partner/admin)
3. test_otp_service.py (OTP Redis + Mailpit, concurrency verify)
4. test_booking_service.py (Nghiệp vụ giữ chỗ, transaction DB)
5. test_booking_availability.py (Tồn kho theo đêm, availability matrix)
6. test_booking_roles.py (Phân quyền booking)
7. test_booking_saga.py (Toàn bộ chu trình Saga S1-S3, bù trừ, timeout)
8. test_api_gateway.py (Gateway routing, rate limiting, security headers)
9. test_web_flow.py (Hành trình Web qua Nginx cổng 3000)
10. test_e2e_flow.py (Kịch bản End-to-End toàn diện qua cổng 3000)

Tổng hợp và in bảng kết quả PASS / FAIL chi tiết.
"""

import os
import subprocess
import sys
import time

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

TEST_SUITES = [
    ("Auth Service", "tests/integration/test_auth_service.py"),
    ("Hotel Service", "tests/integration/test_hotel_service.py"),
    ("OTP Service", "tests/integration/test_otp_service.py"),
    ("Booking Service", "tests/integration/test_booking_service.py"),
    ("Booking Availability", "tests/integration/test_booking_availability.py"),
    ("Booking Roles", "tests/integration/test_booking_roles.py"),
    ("Booking Saga", "tests/integration/test_booking_saga.py"),
    ("API Gateway", "tests/integration/test_api_gateway.py"),
    ("Web Flow (Guest/Partner/Admin)", "tests/integration/test_web_flow.py"),
    ("E2E Full Journey", "tests/integration/test_e2e_flow.py"),
]


def main():
    print("=" * 80)
    print("   BẮT ĐẦU CHẠY TOÀN BỘ BỘ KIỂM THỬ TỰ ĐỘNG HỆ THỐNG (ALL TEST SUITES)")
    print("=" * 80)

    summary = []
    total_start = time.time()

    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"

    for idx, (title, script_path) in enumerate(TEST_SUITES, 1):
        print(f"\n[{idx}/{len(TEST_SUITES)}] Đang chạy {title} ({script_path})...")
        start_time = time.time()
        res = subprocess.run(
            [sys.executable, script_path],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=env
        )
        duration = round(time.time() - start_time, 2)
        status = "PASS" if res.returncode == 0 else "FAIL"
        summary.append((title, script_path, status, duration, res.stdout, res.stderr))

        if status == "PASS":
            print(f" -> [PASS] Hoàn thành trong {duration}s")
        else:
            print(f" -> [FAIL] Thất bại (exit code {res.returncode}) sau {duration}s")
            # In dòng lỗi cuối để dễ quan sát
            last_lines = (res.stdout + "\n" + res.stderr).strip().splitlines()[-10:]
            print("    " + "\n    ".join(last_lines))

        # Reset rate limits trên gateway sau mỗi bài kiểm thử để bài sau không bị 429 RATE_LIMITED
        try:
            subprocess.run(["docker", "restart", "api-gateway"], capture_output=True, timeout=10)
            time.sleep(2)
        except Exception:
            pass

    total_duration = round(time.time() - total_start, 2)

    print("\n" + "=" * 80)
    print("                    BẢNG TỔNG HỢP KẾT QUẢ KIỂM THỬ")
    print("=" * 80)
    print(f"{'STT':<4} | {'Tên bộ kiểm thử':<32} | {'Đường dẫn file':<42} | {'Kết quả':<8} | {'Thời gian':<8}")
    print("-" * 105)

    all_passed = True
    for idx, (title, path, status, dur, _, _) in enumerate(summary, 1):
        if status != "PASS":
            all_passed = False
        print(f"{idx:<4} | {title:<32} | {path:<42} | {status:<8} | {str(dur) + 's':<8}")

    print("-" * 105)
    total_passed = sum(1 for _, _, s, _, _, _ in summary if s == "PASS")
    print(f"TỔNG KẾT: {total_passed}/{len(TEST_SUITES)} bộ kiểm thử đạt (PASS)")
    print(f"Tổng thời gian thực thi: {total_duration}s")
    print("=" * 80)

    if not all_passed:
        sys.exit(1)


if __name__ == "__main__":
    main()
