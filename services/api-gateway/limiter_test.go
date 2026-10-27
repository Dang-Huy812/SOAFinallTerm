package main

import "testing"

// TestEffectiveClientIP kiểm tra bảng logic xác định IP client cho rate limit:
// chỉ tin X-Forwarded-For / X-Real-IP khi kết nối trực tiếp từ dải riêng/loopback.
func TestEffectiveClientIP(t *testing.T) {
	cases := []struct {
		name           string
		remoteAddr     string
		xForwardedFor  string
		xRealIP        string
		want           string
	}{
		{
			name:          "Ngoại công khai với XFF giả -> bỏ qua header, dùng RemoteAddr",
			remoteAddr:    "203.0.113.10:5555",
			xForwardedFor: "9.9.9.9",
			xRealIP:       "8.8.8.8",
			want:          "203.0.113.10",
		},
		{
			name:          "Ngoại công khai chỉ có X-Real-IP giả -> bỏ qua header",
			remoteAddr:    "198.51.100.7:1234",
			xRealIP:       "8.8.8.8",
			want:          "198.51.100.7",
		},
		{
			name:          "Ngoại công khai không header -> RemoteAddr",
			remoteAddr:    "192.0.2.50:1000",
			want:          "192.0.2.50",
		},
		{
			name:          "Kết nối từ nginx (IP riêng Docker) -> tin XFF, lấy phần tử đầu",
			remoteAddr:    "172.18.0.5:33112",
			xForwardedFor: "203.0.113.99, 172.18.0.5",
			xRealIP:       "203.0.113.99",
			want:          "203.0.113.99",
		},
		{
			name:          "Kết nối từ IP riêng nhưng chỉ có X-Real-IP -> tin X-Real-IP",
			remoteAddr:    "10.0.0.3:40000",
			xRealIP:       "203.0.113.77",
			want:          "203.0.113.77",
		},
		{
			name:          "Loopback không header -> 127.0.0.1 (chế độ dev)",
			remoteAddr:    "127.0.0.1:52341",
			want:          "127.0.0.1",
		},
		{
			name:          "Loopback IPv6 không header -> ::1",
			remoteAddr:    "[::1]:52341",
			want:          "::1",
		},
		{
			name:          "Loopback với XFF rỗng nhưng có X-Real-IP -> X-Real-IP",
			remoteAddr:    "127.0.0.1:9000",
			xForwardedFor: " , ",
			xRealIP:       "203.0.113.5",
			want:          "203.0.113.5",
		},
		{
			name:          "Kết nối riêng, XFF có nhiều phần, phần đầu rỗng -> X-Real-IP",
			remoteAddr:    "192.168.1.20:2211",
			xForwardedFor: " , 172.18.0.9",
			xRealIP:       "203.0.113.31",
			want:          "203.0.113.31",
		},
		{
			name:          "RemoteAddr thiếu cổng (trường hiếm) -> vẫn dùng host",
			remoteAddr:    "172.16.4.4",
			want:          "172.16.4.4",
		},
		{
			name:          "XFF chứa giá trị không phải IP nhưng kết nối tin cậy -> trả nguyên văn để rate-limit theo chuỗi",
			remoteAddr:    "172.18.0.5:33112",
			xForwardedFor: "not-an-ip",
			want:          "not-an-ip",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := effectiveClientIP(tc.remoteAddr, tc.xForwardedFor, tc.xRealIP)
			if got != tc.want {
				t.Errorf("effectiveClientIP(%q, %q, %q) = %q, want %q",
					tc.remoteAddr, tc.xForwardedFor, tc.xRealIP, got, tc.want)
			}
		})
	}
}

// TestIsTrustedProxyHost kiểm tra dải IP được coi là reverse proxy tin cậy
func TestIsTrustedProxyHost(t *testing.T) {
	cases := []struct {
		host string
		want bool
	}{
		{"127.0.0.1", true},        // loopback
		{"127.9.9.9", true},        // 127/8
		{"::1", true},              // loopback IPv6
		{"10.1.2.3", true},         // 10/8
		{"172.16.0.1", true},       // 172.16/12 đầu
		{"172.31.255.255", true},   // 172.16/12 cuối
		{"192.168.0.5", true},      // 192.168/16
		{"172.32.0.1", false},      // ngoài 172.16/12
		{"172.15.0.1", false},      // ngoài 172.16/12
		{"203.0.113.10", false},    // IP công khai
		{"8.8.8.8", false},         // IP công khai
		{"khong-phai-ip", false},   // chuỗi rác
		{"", false},                // rỗng
	}

	for _, tc := range cases {
		if got := isTrustedProxyHost(tc.host); got != tc.want {
			t.Errorf("isTrustedProxyHost(%q) = %v, want %v", tc.host, got, tc.want)
		}
	}
}
