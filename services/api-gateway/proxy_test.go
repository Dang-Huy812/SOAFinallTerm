package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReverseProxyTimeout(t *testing.T) {
	// Khởi tạo một upstream server giả cố tình treo (không trả lời)
	hangingServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(30 * time.Second):
		case <-r.Context().Done():
		}
	}))
	defer hangingServer.Close()

	proxy, err := createReverseProxy(hangingServer.URL)
	if err != nil {
		t.Fatalf("Không thể khởi tạo reverse proxy: %v", err)
	}

	req := httptest.NewRequest("GET", "/test", nil)
	rec := httptest.NewRecorder()

	start := time.Now()
	proxy.ServeHTTP(rec, req)
	duration := time.Since(start)

	t.Logf("proxy.ServeHTTP duration: %v, status: %d", duration, rec.Code)

	// 1. Kiểm tra thời gian chờ: phải trong khoảng 15 giây (cho phép chênh lệch 1-2 giây)
	if duration < 14*time.Second || duration > 17*time.Second {
		t.Errorf("Thời gian timeout không đúng: mong đợi ~15s, thực tế: %v", duration)
	}

	// 2. Kiểm tra mã trạng thái: phải là 503 SERVICE_UNAVAILABLE
	if rec.Code != http.StatusServiceUnavailable {
		t.Errorf("Mã trạng thái không đúng: mong đợi 503, thực tế: %d", rec.Code)
	}

	// 3. Kiểm tra định dạng lỗi JSON
	var errResp StandardErrorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &errResp); err != nil {
		t.Fatalf("Phản hồi không phải JSON hợp lệ: %v", err)
	}

	if errResp.Code != "SERVICE_UNAVAILABLE" {
		t.Errorf("Mã lỗi không đúng: mong đợi SERVICE_UNAVAILABLE, thực tế: %s", errResp.Code)
	}
}
