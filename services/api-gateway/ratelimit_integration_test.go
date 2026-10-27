package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// TestLoginRateLimitKhongNeDuocBangXFFGia kiểm tra tích hợp: kẻ tấn công kết nối
// TỪ NGOÀI (RemoteAddr là IP công khai) gửi X-Forwarded-For khác nhau mỗi request
// để giả mạo "mỗi IP một bucket" và né giới hạn đăng nhập 20 lần/phút — phải bị
// chặn 429 vì gateway bỏ qua hai header đó với kết nối không tin cậy.
func TestLoginRateLimitKhongNeDuocBangXFFGia(t *testing.T) {
	// Upstream giả lập auth-service; rate limit được kiểm tra TRƯỚC khi proxy
	// nên request bị chặn 429 sẽ không bao giờ chạm tới đây.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write([]byte(`{"token":"fake"}`))
	}))
	defer upstream.Close()

	authProxy, err := createReverseProxy(upstream.URL)
	if err != nil {
		t.Fatalf("khởi tạo proxy auth thất bại: %v", err)
	}

	// Dùng giới hạn nhỏ (3) cho nhanh; logic giống hệt giới hạn đăng nhập 20/phút
	app := &GatewayApp{
		authProxy:     authProxy,
		globalLimiter: NewIPRateLimiter(1000, time.Minute),
		loginLimiter:  NewIPRateLimiter(3, time.Minute),
	}

	// Kẻ tấn công từ IP công khai 203.0.113.10, mỗi lần gửi XFF "IP" khác nhau
	const attacker = "203.0.113.10:44444"
	const limit = 3
	for i := 1; i <= limit+2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
		req.RemoteAddr = attacker
		// Mỗi request một XFF giả khác nhau — nếu gateway tin header này thì
		// mỗi bucket riêng, không bao giờ đạt 3 request trong cửa sổ
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("9.9.9.%d", i))
		req.Header.Set("X-Real-IP", fmt.Sprintf("8.8.8.%d", i))

		rec := httptest.NewRecorder()
		app.ServeHTTP(rec, req)

		if i <= limit && rec.Code != http.StatusOK {
			t.Fatalf("request %d (dưới giới hạn): got %d, want 200", i, rec.Code)
		}
		if i > limit {
			if rec.Code != http.StatusTooManyRequests {
				t.Fatalf("XFF giả từ IP ngoài KHÔNG được chặn: request %d got %d, want 429 (rate limit bị né!)", i, rec.Code)
			}
			assertRateLimitedBody(t, rec)
		}
	}
}

// TestLoginRateLimitIPKhacKhongAnhHuongLanNhau: hai client ngoài với RemoteAddr
// khác nhau phải có bucket riêng, kẻ bị chặn không làm sập client kia.
func TestLoginRateLimitIPKhacKhongAnhHuongLanNhau(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"token":"fake"}`))
	}))
	defer upstream.Close()

	authProxy, err := createReverseProxy(upstream.URL)
	if err != nil {
		t.Fatalf("khởi tạo proxy auth thất bại: %v", err)
	}

	app := &GatewayApp{
		authProxy:     authProxy,
		globalLimiter: NewIPRateLimiter(1000, time.Minute),
		loginLimiter:  NewIPRateLimiter(2, time.Minute),
	}

	const attacker = "198.51.100.99:1111"
	const victim = "198.51.100.100:2222"

	// Kẻ tấn công dùng hết hạn mức (2 request)
	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
		req.RemoteAddr = attacker
		rec := httptest.NewRecorder()
		app.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("attacker request %d: got %d, want 200", i+1, rec.Code)
		}
	}

	// Request thứ 3 của kẻ tấn công -> 429
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	req.RemoteAddr = attacker
	rec := httptest.NewRecorder()
	app.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("attacker request 3: got %d, want 429", rec.Code)
	}

	// Client vô tội với IP khác vẫn đăng nhập bình thường
	req = httptest.NewRequest(http.MethodPost, "/api/auth/login", nil)
	req.RemoteAddr = victim
	rec = httptest.NewRecorder()
	app.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("victim request: got %d, want 200 (bucket bị trộn giữa các IP)", rec.Code)
	}
}

// assertRateLimitedBody kiểm tra body lỗi đúng chuẩn api-contract.md
func assertRateLimitedBody(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	body := rec.Body.String()
	if !strings.Contains(body, `"code":"RATE_LIMITED"`) {
		t.Errorf("body 429 thiếu mã RATE_LIMITED: %s", body)
	}
}
