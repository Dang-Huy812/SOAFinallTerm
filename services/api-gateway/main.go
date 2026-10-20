package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"net/http"
	"net/http/httputil"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// responseRecorder bọc http.ResponseWriter để ghi nhận mã trạng thái phản hồi phục vụ cho việc ghi log
type responseRecorder struct {
	http.ResponseWriter
	statusCode int
}

func (rw *responseRecorder) WriteHeader(code int) {
	rw.statusCode = code
	rw.ResponseWriter.WriteHeader(code)
}

// generateRequestID sinh chuỗi ngẫu nhiên 16 byte (32 ký tự hex) cho X-Request-ID
func generateRequestID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%032x", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

// getEnv đọc giá trị biến môi trường hoặc trả về giá trị mặc định nếu rỗng
func getEnv(key, defaultVal string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return defaultVal
}

// getEnvInt đọc biến môi trường kiểu số nguyên hoặc trả về mặc định
func getEnvInt(key string, defaultVal int) int {
	if val := os.Getenv(key); val != "" {
		if i, err := strconv.Atoi(val); err == nil && i > 0 {
			return i
		}
	}
	return defaultVal
}

// GatewayApp chứa các thành phần vận hành của API Gateway
type GatewayApp struct {
	jwtSecret     string
	authProxy     *httputil.ReverseProxy
	hotelProxy    *httputil.ReverseProxy
	bookingProxy  *httputil.ReverseProxy
	paymentProxy  *httputil.ReverseProxy
	globalLimiter *IPRateLimiter
	loginLimiter  *IPRateLimiter
}

func main() {
	// 1. Đọc cấu hình từ biến môi trường
	port := getEnv("PORT", "8080")
	jwtSecret := getEnv("JWT_SECRET", "default_secret_key_change_me")
	authURL := getEnv("AUTH_URL", "http://auth-service:8001")
	hotelURL := getEnv("HOTEL_URL", "http://hotel-service:8002")
	bookingURL := getEnv("BOOKING_URL", "http://booking-service:8003")
	paymentURL := getEnv("PAYMENT_URL", "http://payment-service:8004")

	rateLimitGlobal := getEnvInt("RATE_LIMIT_GLOBAL", 600)
	rateLimitLogin := getEnvInt("RATE_LIMIT_LOGIN", 20)

	// 2. Khởi tạo các ReverseProxy cho upstream service
	authProxy, err := createReverseProxy(authURL)
	if err != nil {
		log.Fatalf("Khởi tạo proxy cho Auth Service thất bại: %v", err)
	}
	hotelProxy, err := createReverseProxy(hotelURL)
	if err != nil {
		log.Fatalf("Khởi tạo proxy cho Hotel Service thất bại: %v", err)
	}
	bookingProxy, err := createReverseProxy(bookingURL)
	if err != nil {
		log.Fatalf("Khởi tạo proxy cho Booking Service thất bại: %v", err)
	}
	paymentProxy, err := createReverseProxy(paymentURL)
	if err != nil {
		log.Fatalf("Khởi tạo proxy cho Payment Service thất bại: %v", err)
	}

	// 3. Khởi tạo Rate Limiter
	globalLimiter := NewIPRateLimiter(rateLimitGlobal, time.Minute)
	defer globalLimiter.Stop()
	loginLimiter := NewIPRateLimiter(rateLimitLogin, time.Minute)
	defer loginLimiter.Stop()

	app := &GatewayApp{
		jwtSecret:     jwtSecret,
		authProxy:     authProxy,
		hotelProxy:    hotelProxy,
		bookingProxy:  bookingProxy,
		paymentProxy:  paymentProxy,
		globalLimiter: globalLimiter,
		loginLimiter:  loginLimiter,
	}

	// 4. Cấu hình HTTP Server
	server := &http.Server{
		Addr:         ":" + port,
		Handler:      app,
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  120 * time.Second,
	}

	// 5. Xử lý tắt server êm dịu (Graceful Shutdown) khi nhận tín hiệu SIGTERM hoặc SIGINT
	shutdownDone := make(chan struct{})
	go func() {
		sigChan := make(chan os.Signal, 1)
		signal.Notify(sigChan, os.Interrupt, syscall.SIGTERM)
		sig := <-sigChan
		log.Printf("Đã nhận tín hiệu %v, đang đóng API Gateway gracefully...", sig)

		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()

		if err := server.Shutdown(ctx); err != nil {
			log.Printf("Lỗi khi shutdown server: %v", err)
		}
		close(shutdownDone)
	}()

	log.Printf("API Gateway đang lắng nghe tại cổng %s (auth=%s, hotel=%s, booking=%s, payment=%s)",
		port, authURL, hotelURL, bookingURL, paymentURL)

	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("Lỗi khi chạy HTTP server: %v", err)
	}

	<-shutdownDone
	log.Println("API Gateway đã tắt hoàn tất.")
}

// ServeHTTP là router và middleware xử lý mọi request gửi đến Gateway
func (app *GatewayApp) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	startTime := time.Now()
	rec := &responseRecorder{ResponseWriter: w, statusCode: http.StatusOK}

	// Yêu cầu 6: X-Request-ID: nếu client không gửi thì sinh mới (16 byte hex ngẫu nhiên)
	reqID := r.Header.Get("X-Request-ID")
	if reqID == "" {
		reqID = generateRequestID()
		r.Header.Set("X-Request-ID", reqID)
	}
	// Luôn trả lại X-Request-ID trong response header
	rec.Header().Set("X-Request-ID", reqID)

	var loggedUserID = "-"

	// Middleware ghi log request sau khi xử lý xong (Yêu cầu 9: không ghi token hay Authorization header)
	defer func() {
		duration := time.Since(startTime)
		log.Printf("[%s] %s %s %d %v req_id=%s user_id=%s",
			time.Now().UTC().Format(time.RFC3339),
			r.Method,
			r.URL.Path,
			rec.statusCode,
			duration,
			reqID,
			loggedUserID,
		)
	}()

	// Endpoint kiểm tra sức khỏe của chính Gateway (GET /health)
	if r.URL.Path == "/health" && r.Method == "GET" {
		rec.Header().Set("Content-Type", "application/json; charset=utf-8")
		rec.WriteHeader(http.StatusOK)
		_, _ = rec.Write([]byte(`{"status":"ok","service":"api-gateway"}`))
		return
	}

	// Yêu cầu 8: Giới hạn kích thước body request 1 MB (1048576 bytes)
	// Kiểm tra qua Content-Length nếu có để từ chối sớm
	if r.ContentLength > 1048576 {
		rec.Header().Set("Connection", "close")
		writeJSONError(rec, http.StatusRequestEntityTooLarge, "Kích thước body vượt quá giới hạn 1MB", "VALIDATION_ERROR", nil)
		return
	}
	// Đồng thời giới hạn stream bằng http.MaxBytesReader
	r.Body = http.MaxBytesReader(rec, r.Body, 1048576)

	// Yêu cầu 7: Giới hạn tốc độ theo IP
	clientIP := GetClientIP(r)

	// Kiểm tra giới hạn chung (mặc định 600 req/phút/IP)
	if !app.globalLimiter.Allow(clientIP) {
		writeJSONError(rec, http.StatusTooManyRequests, "Yêu cầu quá nhanh, vui lòng thử lại sau", "RATE_LIMITED", nil)
		return
	}

	// Kiểm tra giới hạn riêng cho POST /api/auth/login (mặc định 20 req/phút/IP)
	if r.Method == "POST" && (r.URL.Path == "/api/auth/login" || r.URL.Path == "/auth/login") {
		if !app.loginLimiter.Allow(clientIP) {
			writeJSONError(rec, http.StatusTooManyRequests, "Yêu cầu đăng nhập quá nhanh, vui lòng thử lại sau", "RATE_LIMITED", nil)
			return
		}
	}

	// Yêu cầu 2: Định tuyến upstream bằng hàm thuần RouteRequest
	target, strippedPath, ok := RouteRequest(r.URL.Path, r.Method)
	if !ok || target == TargetNone {
		// Đường dẫn không khớp hoặc chứa /internal/ -> trả 404 NOT_FOUND
		writeJSONError(rec, http.StatusNotFound, "Đường dẫn không tồn tại", "NOT_FOUND", nil)
		return
	}

	// Yêu cầu 5: BẢO MẬT: Trước khi chuyển tiếp, XOÁ các header mà client tự gửi lên
	// để ngăn chặn hoàn toàn việc giả danh người dùng hoặc xâm nhập tài nguyên nội bộ
	r.Header.Del("X-User-Id")
	r.Header.Del("X-User-Role")
	r.Header.Del("X-Internal-Key")

	// Yêu cầu 4: Kiểm tra đường dẫn công khai
	isPublic := IsPublicRoute(r.URL.Path, r.Method)

	// Yêu cầu 3: Xác thực JWT tự cài
	var claims *UserClaims
	authHeader := r.Header.Get("Authorization")

	if authHeader != "" {
		if strings.HasPrefix(authHeader, "Bearer ") {
			tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
			var err error
			claims, err = VerifyJWT(tokenStr, app.jwtSecret)
			if err != nil {
				// Nếu token sai hoặc hết hạn
				writeJSONError(rec, http.StatusUnauthorized, "Token xác thực không hợp lệ hoặc đã hết hạn", "UNAUTHORIZED", nil)
				return
			}
		} else {
			// Header Authorization sai định dạng Bearer
			writeJSONError(rec, http.StatusUnauthorized, "Header Authorization phải có định dạng 'Bearer <token>'", "UNAUTHORIZED", nil)
			return
		}
	} else if !isPublic {
		// Không có token ở đường dẫn yêu cầu đăng nhập
		writeJSONError(rec, http.StatusUnauthorized, "Yêu cầu đăng nhập để truy cập tài nguyên này", "UNAUTHORIZED", nil)
		return
	}

	// Nếu có token hợp lệ, MỚI gắn X-User-Id và X-User-Role từ token đã xác minh
	if claims != nil {
		userIDStr := strconv.FormatInt(claims.UserID, 10)
		r.Header.Set("X-User-Id", userIDStr)
		r.Header.Set("X-User-Role", claims.Role)
		loggedUserID = userIDStr
	}

	// Bỏ tiền tố /api khi chuyển tiếp tới upstream service
	r.URL.Path = strippedPath

	// Giới hạn thời gian chờ tối đa 15 giây cho toàn bộ quá trình proxy tới upstream
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	r = r.WithContext(ctx)

	// Chuyển tiếp request tới đúng service
	switch target {
	case TargetAuth:
		app.authProxy.ServeHTTP(rec, r)
	case TargetHotel:
		app.hotelProxy.ServeHTTP(rec, r)
	case TargetBooking:
		app.bookingProxy.ServeHTTP(rec, r)
	case TargetPayment:
		app.paymentProxy.ServeHTTP(rec, r)
	default:
		writeJSONError(rec, http.StatusNotFound, "Đường dẫn không tồn tại", "NOT_FOUND", nil)
	}
}
