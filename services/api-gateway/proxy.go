package main

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"time"
)

// writeJSONError xuất mã lỗi dạng JSON đúng chuẩn api-contract.md:
// {"error": "...", "code": "...", "details": {}}
func writeJSONError(w http.ResponseWriter, statusCode int, msg string, code string, details map[string]any) {
	if details == nil {
		details = map[string]any{}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(statusCode)
	resp := StandardErrorResponse{
		Error:   msg,
		Code:    code,
		Details: details,
	}
	_ = json.NewEncoder(w).Encode(resp)
}

// createReverseProxy cấu hình httputil.ReverseProxy với Transport có timeout và ErrorHandler xử lý 503
func createReverseProxy(targetURLStr string) (*httputil.ReverseProxy, error) {
	target, err := url.Parse(targetURLStr)
	if err != nil {
		return nil, err
	}

	// Cấu hình Transport có timeout theo yêu cầu:
	// - Kết nối (DialContext): 3 giây
	// - Đợi header phản hồi: 15 giây
	// - Idle timeout: 90 giây
	transport := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   3 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ResponseHeaderTimeout: 15 * time.Second,
		IdleConnTimeout:       90 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
	}

	proxy := &httputil.ReverseProxy{
		Transport: transport,
		Director: func(req *http.Request) {
			req.URL.Scheme = target.Scheme
			req.URL.Host = target.Host
			req.Host = target.Host
			// Lưu ý: req.URL.Path đã được cập nhật đường dẫn bỏ /api trước khi gọi proxy.ServeHTTP
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, proxyErr error) {
			// Kiểm tra nếu lỗi do vượt quá giới hạn body 1MB (http.MaxBytesReader)
			var maxBytesErr *http.MaxBytesError
			if errors.As(proxyErr, &maxBytesErr) {
				w.Header().Set("Connection", "close")
				writeJSONError(w, http.StatusRequestEntityTooLarge, "Kích thước body vượt quá giới hạn 1MB", "VALIDATION_ERROR", nil)
				return
			}

			// Khi service phía sau không phản hồi hoặc mất kết nối -> trả 503 SERVICE_UNAVAILABLE
			writeJSONError(w, http.StatusServiceUnavailable, "Dịch vụ tạm thời không khả dụng", "SERVICE_UNAVAILABLE", nil)
		},
	}

	return proxy, nil
}
