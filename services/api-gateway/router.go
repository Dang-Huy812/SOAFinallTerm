package main

import (
	"path"
	"strings"
)

// RouteRequest là một hàm thuần (pure function) nhận vào rawPath và HTTP method,
// phân tích và trả về:
// - ServiceTarget (TargetAuth, TargetHotel, TargetBooking, TargetPayment, hoặc TargetNone)
// - strippedPath: đường dẫn đã loại bỏ tiền tố /api
// - ok: boolean xác định route có hợp lệ và khớp với upstream hay không.
//
// Bất kỳ đường dẫn nào chứa "/internal/", bắt đầu/kết thúc bằng "/internal"
// hoặc không khớp với các quy tắc định tuyến đều trả về (TargetNone, "", false).
func RouteRequest(rawPath, method string) (ServiceTarget, string, bool) {
	// Tách phần query string nếu có trong rawPath
	cleanInput := strings.Split(rawPath, "?")[0]

	// 1. Chặn tuyệt đối mọi đường dẫn có chứa /internal/ hoặc liên quan đến internal
	lowerRaw := strings.ToLower(cleanInput)
	if strings.Contains(lowerRaw, "/internal/") ||
		strings.HasSuffix(lowerRaw, "/internal") ||
		strings.HasPrefix(lowerRaw, "/internal") ||
		strings.HasPrefix(lowerRaw, "/api/internal") {
		return TargetNone, "", false
	}

	// 2. Chuẩn hoá path (path.Clean) để triệt tiêu ../ hoặc //
	cleanedPath := path.Clean(cleanInput)
	cleanLower := strings.ToLower(cleanedPath)
	if strings.Contains(cleanLower, "/internal/") ||
		strings.HasSuffix(cleanLower, "/internal") ||
		strings.HasPrefix(cleanLower, "/internal") ||
		strings.HasPrefix(cleanLower, "/api/internal") {
		return TargetNone, "", false
	}

	// 3. Đường dẫn bắt buộc phải bắt đầu bằng /api/ (hoặc chính xác /api)
	if !strings.HasPrefix(cleanedPath, "/api/") && cleanedPath != "/api" {
		return TargetNone, "", false
	}

	// Bỏ tiền tố /api
	subPath := strings.TrimPrefix(cleanedPath, "/api")
	if subPath == "" {
		subPath = "/"
	}

	// 4. Áp dụng quy tắc theo api-contract.md:
	// a. Quy tắc ưu tiên cao nhất: /api/partner/hotels/{id}/bookings -> booking-service
	//    Phân tích các segment sau khi split theo "/"
	parts := strings.Split(strings.Trim(subPath, "/"), "/")
	if len(parts) >= 4 && parts[0] == "partner" && parts[1] == "hotels" && parts[3] == "bookings" {
		return TargetBooking, subPath, true
	}

	// b. Các /api/partner/* còn lại -> hotel-service
	//    Ví dụ: /api/partner/hotels, /api/partner/hotels/5, /api/partner/room-types/3
	if subPath == "/partner" || strings.HasPrefix(subPath, "/partner/") {
		return TargetHotel, subPath, true
	}

	// c. /api/auth/*, /api/users/*, /api/admin/partners -> auth-service
	if subPath == "/auth" || strings.HasPrefix(subPath, "/auth/") ||
		subPath == "/users" || strings.HasPrefix(subPath, "/users/") ||
		subPath == "/admin/partners" || strings.HasPrefix(subPath, "/admin/partners/") {
		return TargetAuth, subPath, true
	}

	// d. /api/hotels*, /api/admin/hotels* -> hotel-service
	if subPath == "/hotels" || strings.HasPrefix(subPath, "/hotels/") ||
		subPath == "/admin/hotels" || strings.HasPrefix(subPath, "/admin/hotels/") {
		return TargetHotel, subPath, true
	}

	// e. /api/bookings*, /api/admin/bookings* -> booking-service
	if subPath == "/bookings" || strings.HasPrefix(subPath, "/bookings/") ||
		subPath == "/admin/bookings" || strings.HasPrefix(subPath, "/admin/bookings/") {
		return TargetBooking, subPath, true
	}

	// f. /api/wallet* -> payment-service
	if subPath == "/wallet" || strings.HasPrefix(subPath, "/wallet/") {
		return TargetPayment, subPath, true
	}

	// Không khớp bất kỳ quy tắc nào
	return TargetNone, "", false
}

// IsPublicRoute kiểm tra xem request có thuộc danh sách đường dẫn công khai hay không:
// - POST /api/auth/login
// - GET /api/hotels
// - GET /api/hotels/{id}
// - GET /api/hotels/{id}/room-types
// - GET /health (xử lý trực tiếp tại gateway)
func IsPublicRoute(rawPath, method string) bool {
	cleanInput := strings.Split(rawPath, "?")[0]
	cleanedPath := path.Clean(cleanInput)

	// GET /health là endpoint nội bộ của chính gateway
	if cleanedPath == "/health" && method == "GET" {
		return true
	}

	if !strings.HasPrefix(cleanedPath, "/api/") && cleanedPath != "/api" {
		return false
	}

	subPath := strings.TrimPrefix(cleanedPath, "/api")
	if subPath == "" {
		subPath = "/"
	}

	// POST /api/auth/login
	if method == "POST" && subPath == "/auth/login" {
		return true
	}

	// GET /api/hotels*
	if method == "GET" {
		if subPath == "/hotels" {
			return true
		}
		parts := strings.Split(strings.Trim(subPath, "/"), "/")
		// GET /hotels/{id} (2 segment: ["hotels", "{id}"])
		if len(parts) == 2 && parts[0] == "hotels" && parts[1] != "" {
			return true
		}
		// GET /hotels/{id}/room-types (3 segment: ["hotels", "{id}", "room-types"])
		if len(parts) == 3 && parts[0] == "hotels" && parts[1] != "" && parts[2] == "room-types" {
			return true
		}
	}

	return false
}
