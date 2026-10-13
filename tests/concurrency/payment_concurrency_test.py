"""
Kiểm thử Concurrency cho payment-service theo mục 8 của PROJECT_CONTEXT.md:
(a) 50 request trừ tiền song song trên ví 5.000.000, mỗi request 200.000:
    - Kiểm tra tổng trừ không vượt số dư, số dư không âm.
    - Đúng 25 request thành công (200), 25 request bị từ chối (422 INSUFFICIENT_BALANCE).
(b) 20 request song song cùng idempotencyKey:
    - Kiểm tra chỉ trừ tiền đúng 1 lần, các request còn lại nhận replayed=true.
"""

import sys
import json
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

BASE_URL = "http://localhost:8004"
INTERNAL_KEY = "sample_internal_secret_key_between_microservices"

def make_request(method, path, body=None, headers=None):
    url = f"{BASE_URL}{path}"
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

def reset_seed_data():
    import subprocess
    cmd = [
        "docker", "compose", "exec", "-e", "PGPASSWORD=payment_pass_123", "postgres",
        "psql", "-U", "payment_user", "-d", "payment_db", "-c",
        "TRUNCATE transactions; UPDATE accounts SET balance = 5000000 WHERE user_id = 4; UPDATE accounts SET balance = 2000000 WHERE user_id = 5; UPDATE accounts SET balance = 0 WHERE user_id = 6;"
    ]
    try:
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        print("[RESET] Đã khôi phục số dư ví ban đầu theo seed data.")
    except Exception as e:
        print(f"[RESET CẢNH BÁO] Không thể reset qua docker compose: {e}")

def test_scenario_a():
    print("\n" + "=" * 70)
    print("TEST SCENARIO (A): 50 request trừ tiền song song trên ví 5.000.000")
    print("=" * 70)

    user_id = 4
    # Kiểm tra số dư ban đầu
    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    assert status == 200, f"Không lấy được thông tin ví user {user_id}"
    initial_balance = wallet.get("balance", 0)
    print(f"Số dư ban đầu của User {user_id}: {initial_balance:,} VND")
    assert initial_balance == 5000000, f"Số dư ban đầu phải là 5.000.000 VND, hiện tại là: {initial_balance}"

    deduct_amount = 200000
    total_requests = 50
    print(f"Bắt đầu gửi {total_requests} request song song, mỗi request trừ {deduct_amount:,} VND...")

    results = []
    with ThreadPoolExecutor(max_workers=50) as executor:
        futures = []
        for i in range(1, total_requests + 1):
            body = {
                "userId": user_id,
                "amount": deduct_amount,
                "bookingId": 1000 + i,
                "idempotencyKey": f"pay-concurrent-a-{i}"
            }
            futures.append(executor.submit(make_request, "POST", "/internal/payments", body))

        for f in as_completed(futures):
            results.append(f.result())

    success_count = sum(1 for status, _ in results if status == 200)
    insufficient_count = sum(1 for status, res in results if status == 422 and res.get("code") == "INSUFFICIENT_BALANCE")
    other_count = len(results) - success_count - insufficient_count

    print(f"\nKết quả:")
    print(f" - Số request thành công (200 OK): {success_count} / {total_requests}")
    print(f" - Số request từ chối do thiếu số dư (422 INSUFFICIENT_BALANCE): {insufficient_count} / {total_requests}")
    if other_count > 0:
        print(f" - Số request lỗi khác: {other_count}")

    # Kiểm tra số dư cuối cùng
    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    final_balance = wallet.get("balance", 0)
    print(f"Số dư sau khi thực hiện: {final_balance:,} VND")

    total_deducted = initial_balance - final_balance
    print(f"Tổng số tiền đã bị trừ: {total_deducted:,} VND (kỳ vọng: 5.000.000 VND)")

    assert success_count == 25, f"Kỳ vọng đúng 25 request thành công, thực tế: {success_count}"
    assert insufficient_count == 25, f"Kỳ vọng đúng 25 request bị 422, thực tế: {insufficient_count}"
    assert final_balance == 0, f"Số dư cuối cùng phải bằng đúng 0, thực tế: {final_balance}"
    assert total_deducted <= initial_balance, "Tổng trừ đã vượt quá số dư ban đầu!"
    assert final_balance >= 0, "Số dư tài khoản bị âm!"

    print(">>> [SCENARIO A: PASSED] Ví không bị âm, tổng trừ không vượt quá số dư, đúng 25 thành công và 25 từ chối!")

def test_scenario_b():
    print("\n" + "=" * 70)
    print("TEST SCENARIO (B): 20 request song song CÙNG một idempotencyKey")
    print("=" * 70)

    user_id = 5
    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    assert status == 200, f"Không lấy được thông tin ví user {user_id}"
    initial_balance = wallet.get("balance", 0)
    print(f"Số dư ban đầu của User {user_id}: {initial_balance:,} VND")

    deduct_amount = 300000
    same_idempotency_key = "pay-race-b-same-key"
    total_requests = 20

    print(f"Bắt đầu gửi {total_requests} request song song CÙNG key '{same_idempotency_key}'...")

    results = []
    with ThreadPoolExecutor(max_workers=20) as executor:
        futures = []
        for i in range(total_requests):
            body = {
                "userId": user_id,
                "amount": deduct_amount,
                "bookingId": 555,
                "idempotencyKey": same_idempotency_key
            }
            futures.append(executor.submit(make_request, "POST", "/internal/payments", body))

        for f in as_completed(futures):
            results.append(f.result())

    success_count = sum(1 for status, _ in results if status == 200)
    replayed_count = sum(1 for status, res in results if status == 200 and res.get("replayed") is True)
    original_count = sum(1 for status, res in results if status == 200 and res.get("replayed") is False)

    print(f"\nKết quả:")
    print(f" - Tổng request thành công (200 OK): {success_count} / {total_requests}")
    print(f" - Request ghi nhận lần đầu (replayed = false): {original_count}")
    print(f" - Request phát lại idempotent (replayed = true): {replayed_count}")

    # Kiểm tra số dư cuối cùng
    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    final_balance = wallet.get("balance", 0)
    print(f"Số dư sau khi thực hiện: {final_balance:,} VND")

    expected_balance = initial_balance - deduct_amount
    print(f"Số dư kỳ vọng (trừ đúng 1 lần): {expected_balance:,} VND")

    assert success_count == total_requests, f"Tất cả {total_requests} request đều phải trả về 200 OK!"
    assert original_count == 1, f"Phải có đúng 1 request ghi nhận lần đầu, thực tế: {original_count}"
    assert replayed_count == total_requests - 1, f"Phải có đúng {total_requests - 1} request replayed, thực tế: {replayed_count}"
    assert final_balance == expected_balance, f"Số dư không đúng! Kỳ vọng {expected_balance}, thực tế: {final_balance}"

    print(">>> [SCENARIO B: PASSED] Chỉ trừ tiền đúng 1 lần duy nhất, toàn bộ 20 request đều nhận kết quả nhất quán!")

def test_scenario_c_exact_balance_race():
    print("\n" + "=" * 70)
    print("TEST SCENARIO (C): 20 request CÙNG key song song khi số dư CHỈ ĐỦ ĐÚNG 1 LẦN TRỪ (200.000 VND)")
    print("=" * 70)

    import subprocess
    user_id = 6
    # Thiết lập số dư User 6 thành đúng 200.000 VND
    subprocess.run([
        "docker", "compose", "exec", "-e", "PGPASSWORD=payment_pass_123", "postgres",
        "psql", "-U", "payment_user", "-d", "payment_db", "-c",
        f"UPDATE accounts SET balance = 200000 WHERE user_id = {user_id};"
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    assert status == 200, f"Không lấy được thông tin ví user {user_id}"
    initial_balance = wallet.get("balance", 0)
    print(f"Số dư ban đầu của User {user_id}: {initial_balance:,} VND (chỉ đủ trừ đúng 1 lần)")
    assert initial_balance == 200000, f"Số dư ban đầu phải là 200.000 VND, thực tế: {initial_balance}"

    deduct_amount = 200000
    same_idempotency_key = "pay-race-exact-balance-200k"
    total_requests = 20

    print(f"Bắt đầu gửi {total_requests} request song song CÙNG key '{same_idempotency_key}' (mỗi request trừ {deduct_amount:,} VND)...")

    results = []
    with ThreadPoolExecutor(max_workers=20) as executor:
        futures = []
        for i in range(total_requests):
            body = {
                "userId": user_id,
                "amount": deduct_amount,
                "bookingId": 888,
                "idempotencyKey": same_idempotency_key
            }
            futures.append(executor.submit(make_request, "POST", "/internal/payments", body))

        for f in as_completed(futures):
            results.append(f.result())

    success_count = sum(1 for status, _ in results if status == 200)
    replayed_count = sum(1 for status, res in results if status == 200 and res.get("replayed") is True)
    original_count = sum(1 for status, res in results if status == 200 and res.get("replayed") is False)
    insufficient_422_count = sum(1 for status, _ in results if status == 422)

    print(f"\nKết quả:")
    print(f" - Tổng request thành công (200 OK): {success_count} / {total_requests}")
    print(f" - Request ghi nhận lần đầu (replayed = false): {original_count}")
    print(f" - Request phát lại idempotent (replayed = true): {replayed_count}")
    print(f" - Request bị lỗi 422 (thiếu số dư): {insufficient_422_count} / {total_requests}")

    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    final_balance = wallet.get("balance", 0)
    print(f"Số dư sau khi thực hiện: {final_balance:,} VND")

    assert success_count == total_requests, f"Tất cả {total_requests} request phải thành công 200 OK, thực tế: {success_count}"
    assert original_count == 1, f"Phải có đúng 1 request replayed=false, thực tế: {original_count}"
    assert replayed_count == total_requests - 1, f"Phải có đúng {total_requests - 1} request replayed=true, thực tế: {replayed_count}"
    assert insufficient_422_count == 0, f"KHÔNG ĐƯỢC CÓ request nào bị 422, thực tế có: {insufficient_422_count}"
    assert final_balance == 0, f"Số dư cuối cùng phải bằng 0 VND, thực tế: {final_balance}"

    print(">>> [SCENARIO C: PASSED] Đúng 1 request replayed=false, các request còn lại replayed=true, KHÔNG request nào trả 422!")

def test_scenario_d_seed_persistence_on_restart():
    print("\n" + "=" * 70)
    print("TEST SCENARIO (D): Kiểm tra ON CONFLICT DO NOTHING khi khởi động lại container (không ghi đè số dư)")
    print("=" * 70)

    import subprocess
    import time

    user_id = 4
    # Đặt số dư ban đầu 5.000.000 VND
    subprocess.run([
        "docker", "compose", "exec", "-e", "PGPASSWORD=payment_pass_123", "postgres",
        "psql", "-U", "payment_user", "-d", "payment_db", "-c",
        f"UPDATE accounts SET balance = 5000000 WHERE user_id = {user_id};"
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # 1. Trừ 1.000.000 VND
    deduct_body = {
        "userId": user_id,
        "amount": 1000000,
        "bookingId": 777,
        "idempotencyKey": "pay-seed-persistence-test"
    }
    status, res = make_request("POST", "/internal/payments", deduct_body)
    assert status == 200, f"Trừ tiền thất bại: {res}"
    print(f"Đã trừ 1.000.000 VND từ ví User {user_id}. Số dư hiện tại: {res.get('balanceAfter'):,} VND")
    assert res.get("balanceAfter") == 4000000

    # 2. Khởi động lại container payment-service
    print("Đang khởi động lại container payment-service (docker compose restart payment-service)...")
    subprocess.run(["docker", "compose", "restart", "payment-service"], check=True)

    # 3. Đợi container khởi động xong và healthy
    print("Đang đợi payment-service khởi động lại và chạy qua bước schema...")
    for _ in range(15):
        time.sleep(1)
        h_status, h_res = make_request("GET", "/health")
        if h_status == 200 and h_res.get("status") == "ok":
            print("payment-service đã sẵn sàng (healthy).")
            break

    # 4. Kiểm tra lại số dư: phải giữ nguyên 4.000.000 VND, KHÔNG bị seed ghi đè thành 5.000.000 VND
    status, wallet = make_request("GET", f"/internal/wallets/{user_id}")
    assert status == 200, "Không lấy được số dư sau restart"
    persisted_balance = wallet.get("balance", 0)
    print(f"Số dư User {user_id} sau khi restart container: {persisted_balance:,} VND (kỳ vọng: 4.000.000 VND)")

    assert persisted_balance == 4000000, f"LỖI: Số dư bị ghi đè! Kỳ vọng 4.000.000 VND, thực tế: {persisted_balance}"
    print(">>> [SCENARIO D: PASSED] Sau khi container restart và chạy schema, số dư VẪN ĐƯỢC GIỮ NGUYÊN (ON CONFLICT DO NOTHING hoạt động chuẩn xác)!")

if __name__ == "__main__":
    try:
        reset_seed_data()
        test_scenario_a()
        test_scenario_b()
        test_scenario_c_exact_balance_race()
        test_scenario_d_seed_persistence_on_restart()
        reset_seed_data()
        print("\n" + "=" * 70)
        print("TẤT CẢ CÁC BÀI TEST CONCURRENCY & SEED PERSISTENCE ĐỀU ĐẠT CHUẨN 100%!")
        print("=" * 70)
    except AssertionError as e:
        print(f"\n[TEST FAILED]: {e}")
        sys.exit(1)
    except Exception as e:
        print(f"\n[LỖI HỆ THỐNG]: {e}")
        sys.exit(1)
