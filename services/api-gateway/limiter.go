package main

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// ipEntry lưu trữ lịch sử các mốc thời gian request của một IP trong cửa sổ trượt
type ipEntry struct {
	timestamps []time.Time
	lastSeen   time.Time
}

// IPRateLimiter cài đặt thuật toán Sliding Window Counter theo từng địa chỉ IP,
// sử dụng sync.Mutex bảo vệ dữ liệu và goroutine dọn dẹp định kỳ để tránh rò rỉ bộ nhớ.
type IPRateLimiter struct {
	mu          sync.Mutex
	limit       int
	window      time.Duration
	clients     map[string]*ipEntry
	stopCleanup chan struct{}
}

// NewIPRateLimiter khởi tạo một Rate Limiter với số request tối đa và khoảng thời gian trượt
func NewIPRateLimiter(limit int, window time.Duration) *IPRateLimiter {
	limiter := &IPRateLimiter{
		limit:       limit,
		window:      window,
		clients:     make(map[string]*ipEntry),
		stopCleanup: make(chan struct{}),
	}
	go limiter.cleanupRoutine()
	return limiter
}

// Allow kiểm tra xem request từ IP này có được phép hay bị giới hạn
func (l *IPRateLimiter) Allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	cutoff := now.Add(-l.window)

	entry, exists := l.clients[ip]
	if !exists {
		l.clients[ip] = &ipEntry{
			timestamps: []time.Time{now},
			lastSeen:   now,
		}
		return true
	}

	// Lọc bỏ các timestamp nằm ngoài khoảng thời gian sliding window
	validIdx := len(entry.timestamps)
	for i, t := range entry.timestamps {
		if t.After(cutoff) {
			validIdx = i
			break
		}
	}
	entry.timestamps = entry.timestamps[validIdx:]
	entry.lastSeen = now

	// Nếu số lượng request trong cửa sổ đạt hoặc vượt giới hạn -> từ chối
	if len(entry.timestamps) >= l.limit {
		return false
	}

	// Chấp nhận request và ghi nhận mốc thời gian mới
	entry.timestamps = append(entry.timestamps, now)
	return true
}

// cleanupRoutine chạy định kỳ mỗi 2 phút để giải phóng các IP không hoạt động
func (l *IPRateLimiter) cleanupRoutine() {
	ticker := time.NewTicker(2 * time.Minute)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			l.mu.Lock()
			now := time.Now()
			for ip, entry := range l.clients {
				// Nếu IP không có hoạt động trong 2 phút vừa qua, xóa khỏi map
				if now.Sub(entry.lastSeen) > 2*time.Minute {
					delete(l.clients, ip)
				}
			}
			l.mu.Unlock()
		case <-l.stopCleanup:
			return
		}
	}
}

// Stop dừng goroutine dọn dẹp khi tắt server
func (l *IPRateLimiter) Stop() {
	close(l.stopCleanup)
}

// isTrustedProxyHost kiểm tra host kết nối trực tiếp có thuộc dải IP riêng của
// Docker/loopback hay không (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8).
// Chỉ các reverse proxy mà ta kiểm soát (như nginx của web) mới nằm trong dải này.
func isTrustedProxyHost(host string) bool {
	ip := net.ParseIP(host)
	if ip == nil {
		return false
	}
	return ip.IsPrivate() || ip.IsLoopback()
}

// effectiveClientIP xác định IP của client để dùng cho rate limit.
// BẢO MẬT: chỉ tin X-Forwarded-For / X-Real-IP khi kết nối TCP đến TRỰC TIẾP từ
// dải IP riêng (Docker) hoặc loopback, tức là từ reverse proxy của hệ thống;
// kết nối từ IP công khai thì LUÔN dùng RemoteAddr, bỏ qua hai header đó để
// kẻ xấu không thể tự giả header né giới hạn đăng nhập.
func effectiveClientIP(remoteAddr, xForwardedFor, xRealIP string) string {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil || host == "" {
		host = remoteAddr
	}

	if !isTrustedProxyHost(host) {
		return host
	}

	if xff := strings.TrimSpace(xForwardedFor); xff != "" {
		parts := strings.Split(xff, ",")
		if ip := strings.TrimSpace(parts[0]); ip != "" {
			return ip
		}
	}
	if xri := strings.TrimSpace(xRealIP); xri != "" {
		return xri
	}
	return host
}

// GetClientIP trích xuất địa chỉ IP của client từ HTTP request
func GetClientIP(r *http.Request) string {
	return effectiveClientIP(
		r.RemoteAddr,
		r.Header.Get("X-Forwarded-For"),
		r.Header.Get("X-Real-IP"),
	)
}
