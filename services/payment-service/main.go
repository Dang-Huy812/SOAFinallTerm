package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/lib/pq"
)

//go:embed db/schema.sql
var schemaSQL string

// ==============================================================================
// Cấu trúc Dữ liệu API (Khớp chính xác với docs/api-contract.md)
// ==============================================================================

type ErrorResponse struct {
	Error   string         `json:"error"`
	Code    string         `json:"code"`
	Details map[string]any `json:"details"`
}

type HealthResponse struct {
	Status  string `json:"status"`
	Service string `json:"service"`
}

type WalletResponse struct {
	UserID  int64 `json:"userId"`
	Balance int64 `json:"balance"`
}

type TransactionItem struct {
	ID           int64     `json:"id"`
	Type         string    `json:"type"`
	Amount       int64     `json:"amount"`
	BalanceAfter int64     `json:"balanceAfter"`
	BookingID    *int64    `json:"bookingId"`
	CreatedAt    time.Time `json:"createdAt"`
}

type TransactionListResponse struct {
	Items []TransactionItem `json:"items"`
	Total int64             `json:"total"`
}

type TopupRequest struct {
	Amount *int64 `json:"amount"`
}

type TopupResponse struct {
	Balance     int64           `json:"balance"`
	Transaction TransactionItem `json:"transaction"`
}

type PaymentRequest struct {
	UserID         *int64  `json:"userId"`
	Amount         *int64  `json:"amount"`
	BookingID      *int64  `json:"bookingId"`
	IdempotencyKey *string `json:"idempotencyKey"`
}

type PaymentResponse struct {
	TransactionID  int64  `json:"transactionId"`
	UserID         int64  `json:"userId"`
	Type           string `json:"type"`
	Amount         int64  `json:"amount"`
	BalanceAfter   int64  `json:"balanceAfter"`
	BookingID      *int64 `json:"bookingId"`
	IdempotencyKey string `json:"idempotencyKey"`
	Replayed       bool   `json:"replayed"`
}

// ==============================================================================
// Các hàm tiện ích phản hồi HTTP JSON
// ==============================================================================

func sendJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func sendError(w http.ResponseWriter, status int, code, message string, details map[string]any) {
	if details == nil {
		details = make(map[string]any)
	}
	sendJSON(w, status, ErrorResponse{
		Error:   message,
		Code:    code,
		Details: details,
	})
}

// ==============================================================================
// Database & App Context
// ==============================================================================

type App struct {
	db          *sql.DB
	internalKey string
}

func main() {
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	log.Println("Đang khởi động payment-service...")

	internalKey := os.Getenv("INTERNAL_KEY")
	if internalKey == "" {
		log.Println("CẢNH BÁO: Biến môi trường INTERNAL_KEY chưa được đặt!")
	}

	// Đọc thông tin kết nối database từ biến môi trường
	dbHost := getEnv("DB_HOST", "postgres")
	dbPort := getEnv("DB_PORT", "5432")
	dbUser := getEnv("DB_USER", getEnv("PAYMENT_DB_USER", "payment_user"))
	dbPassword := getEnv("DB_PASSWORD", getEnv("PAYMENT_DB_PASSWORD", "payment_pass_123"))
	dbName := getEnv("DB_NAME", getEnv("PAYMENT_DB_NAME", "payment_db"))

	connStr := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=disable",
		dbHost, dbPort, dbUser, dbPassword, dbName)

	var db *sql.DB
	var err error

	// Thử kết nối lại database vài lần khi khởi động (retry loop)
	for i := 1; i <= 10; i++ {
		db, err = sql.Open("postgres", connStr)
		if err == nil {
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			err = db.PingContext(ctx)
			cancel()
			if err == nil {
				log.Printf("Kết nối PostgreSQL thành công tại lần thử thứ %d", i)
				break
			}
		}
		log.Printf("Chưa thể kết nối database (lần %d/10): %v. Thử lại sau 2 giây...", i, err)
		time.Sleep(2 * time.Second)
	}

	if err != nil {
		log.Fatalf("Không thể kết nối đến PostgreSQL sau 10 lần thử: %v", err)
	}
	defer db.Close()

	// Thiết lập connection pool cho concurrency cao
	db.SetMaxOpenConns(50)
	db.SetMaxIdleConns(25)
	db.SetConnMaxLifetime(5 * time.Minute)

	// Chạy schema và seed dữ liệu tự động (idempotent)
	if err := runSchema(db); err != nil {
		log.Fatalf("Lỗi khi chạy schema và seed dữ liệu: %v", err)
	}

	app := &App{
		db:          db,
		internalKey: internalKey,
	}

	mux := http.NewServeMux()

	// Khai báo các endpoint đúng theo api-contract.md
	mux.HandleFunc("GET /health", app.handleHealth)
	mux.HandleFunc("GET /wallet", app.handleGetWallet)
	mux.HandleFunc("GET /wallet/transactions", app.handleGetTransactions)
	mux.HandleFunc("POST /wallet/topup", app.handleTopup)

	// Các endpoint nội bộ
	mux.HandleFunc("GET /internal/wallets/{userId}", app.handleInternalGetWallet)
	mux.HandleFunc("POST /internal/payments", app.handleInternalPayment)
	mux.HandleFunc("POST /internal/refunds", app.handleInternalRefund)
	mux.HandleFunc("GET /internal/payments/by-key/{key}", app.handleInternalGetByKey)

	// Handler mặc định bắt 404
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		sendError(w, http.StatusNotFound, "NOT_FOUND", "Đường dẫn không tồn tại", nil)
	})

	// Wrap middleware: X-Request-ID, logging, bảo vệ /internal/* và /wallet*
	handler := app.middleware(mux)

	port := getEnv("PORT", "8004")
	server := &http.Server{
		Addr:         ":" + port,
		Handler:      handler,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
	}

	log.Printf("payment-service đang lắng nghe trên cổng %s", port)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("Lỗi máy chủ HTTP: %v", err)
	}
}

// runSchema thực thi schema và seed dữ liệu ban đầu
func runSchema(db *sql.DB) error {
	log.Println("Đang kiểm tra và áp dụng schema database...")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	_, err := db.ExecContext(ctx, schemaSQL)
	if err != nil {
		return fmt.Errorf("thực thi schema.sql thất bại: %w", err)
	}
	log.Println("Áp dụng schema và seed dữ liệu thành công.")
	return nil
}

// ==============================================================================
// Middleware: Logging, X-Request-ID, Quyền truy cập
// ==============================================================================

type responseRecorder struct {
	http.ResponseWriter
	statusCode int
}

func (rec *responseRecorder) WriteHeader(code int) {
	rec.statusCode = code
	rec.ResponseWriter.WriteHeader(code)
}

func (app *App) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()

		// 1. Quản lý header X-Request-ID (tạo mới nếu client/gateway không gửi)
		reqID := r.Header.Get("X-Request-ID")
		if reqID == "" {
			reqID = generateRequestID()
		}
		w.Header().Set("X-Request-ID", reqID)

		rec := &responseRecorder{ResponseWriter: w, statusCode: http.StatusOK}

		// 2. Kiểm tra xác thực cho các route /internal/*
		if strings.HasPrefix(r.URL.Path, "/internal/") {
			internalKey := r.Header.Get("X-Internal-Key")
			if internalKey == "" || internalKey != app.internalKey {
				sendError(rec, http.StatusForbidden, "FORBIDDEN", "Khóa nội bộ không hợp lệ hoặc bị thiếu", nil)
				log.Printf("[%s] %s %s -> %d (%s)", reqID, r.Method, r.URL.Path, rec.statusCode, time.Since(start))
				return
			}
		}

		next.ServeHTTP(rec, r)

		log.Printf("[%s] %s %s -> %d (%s)", reqID, r.Method, r.URL.Path, rec.statusCode, time.Since(start))
	})
}

func generateRequestID() string {
	bytes := make([]byte, 16)
	_, _ = rand.Read(bytes)
	return hex.EncodeToString(bytes)
}

func getEnv(key, defaultVal string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return defaultVal
}

// ==============================================================================
// Handlers
// ==============================================================================

func (app *App) handleHealth(w http.ResponseWriter, r *http.Request) {
	sendJSON(w, http.StatusOK, HealthResponse{
		Status:  "ok",
		Service: "payment-service",
	})
}

// handleGetWallet: GET /wallet (yêu cầu X-User-Id, tạo ví tự động nếu chưa có)
func (app *App) handleGetWallet(w http.ResponseWriter, r *http.Request) {
	userID, err := getUserID(r)
	if err != nil {
		sendError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Chưa xác thực người dùng", nil)
		return
	}

	balance, err := app.getOrCreateWallet(r.Context(), userID)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi truy vấn ví người dùng", nil)
		return
	}

	sendJSON(w, http.StatusOK, WalletResponse{
		UserID:  userID,
		Balance: balance,
	})
}

// handleGetTransactions: GET /wallet/transactions
func (app *App) handleGetTransactions(w http.ResponseWriter, r *http.Request) {
	userID, err := getUserID(r)
	if err != nil {
		sendError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Chưa xác thực người dùng", nil)
		return
	}

	limit := 20
	offset := 0

	if lStr := r.URL.Query().Get("limit"); lStr != "" {
		if val, err := strconv.Atoi(lStr); err == nil && val > 0 {
			limit = val
			if limit > 100 {
				limit = 100
			}
		}
	}

	if oStr := r.URL.Query().Get("offset"); oStr != "" {
		if val, err := strconv.Atoi(oStr); err == nil && val >= 0 {
			offset = val
		}
	}

	// Đảm bảo ví đã tồn tại
	_, err = app.getOrCreateWallet(r.Context(), userID)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi lấy thông tin ví", nil)
		return
	}

	// Đếm tổng số giao dịch
	var total int64
	err = app.db.QueryRowContext(r.Context(), `
		SELECT COUNT(*)
		FROM transactions t
		JOIN accounts a ON t.account_id = a.id
		WHERE a.user_id = $1
	`, userID).Scan(&total)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi đếm giao dịch", nil)
		return
	}

	// Lấy danh sách giao dịch mới nhất trước
	rows, err := app.db.QueryContext(r.Context(), `
		SELECT t.id, t.type, t.amount, t.balance_after, t.booking_id, t.created_at
		FROM transactions t
		JOIN accounts a ON t.account_id = a.id
		WHERE a.user_id = $1
		ORDER BY t.created_at DESC, t.id DESC
		LIMIT $2 OFFSET $3
	`, userID, limit, offset)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi truy vấn giao dịch", nil)
		return
	}
	defer rows.Close()

	items := make([]TransactionItem, 0)
	for rows.Next() {
		var item TransactionItem
		var bookingID sql.NullInt64
		if err := rows.Scan(&item.ID, &item.Type, &item.Amount, &item.BalanceAfter, &bookingID, &item.CreatedAt); err != nil {
			sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi đọc dữ liệu giao dịch", nil)
			return
		}
		if bookingID.Valid {
			bID := bookingID.Int64
			item.BookingID = &bID
		}
		item.CreatedAt = item.CreatedAt.UTC()
		items = append(items, item)
	}

	sendJSON(w, http.StatusOK, TransactionListResponse{
		Items: items,
		Total: total,
	})
}

// handleTopup: POST /wallet/topup (chỉ dành cho GUEST)
func (app *App) handleTopup(w http.ResponseWriter, r *http.Request) {
	userID, err := getUserID(r)
	if err != nil {
		sendError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Chưa xác thực người dùng", nil)
		return
	}

	role := r.Header.Get("X-User-Role")
	if role != "GUEST" {
		sendError(w, http.StatusForbidden, "FORBIDDEN", "Chỉ tài khoản GUEST mới có thể nạp tiền", nil)
		return
	}

	var req TopupRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "Dữ liệu JSON không hợp lệ", nil)
		return
	}

	if req.Amount == nil {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "Thiếu trường amount", nil)
		return
	}

	amount := *req.Amount
	if amount < 10000 || amount > 100000000 {
		sendError(w, http.StatusUnprocessableEntity, "VALIDATION_ERROR", "Số tiền nạp phải từ 10.000 đến 100.000.000 VND", nil)
		return
	}

	// Thực hiện nạp tiền trong một database transaction
	tx, err := app.db.BeginTx(r.Context(), nil)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi khởi tạo transaction", nil)
		return
	}
	defer tx.Rollback()

	// Đảm bảo account tồn tại
	_, err = tx.ExecContext(r.Context(), `
		INSERT INTO accounts (user_id, balance) VALUES ($1, 0)
		ON CONFLICT (user_id) DO NOTHING
	`, userID)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi khởi tạo tài khoản", nil)
		return
	}

	var accountID int64
	var newBalance int64
	err = tx.QueryRowContext(r.Context(), `
		UPDATE accounts
		SET balance = balance + $1
		WHERE user_id = $2
		RETURNING id, balance
	`, amount, userID).Scan(&accountID, &newBalance)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi cập nhật số dư", nil)
		return
	}

	var txID int64
	var createdAt time.Time
	err = tx.QueryRowContext(r.Context(), `
		INSERT INTO transactions (account_id, type, amount, balance_after, booking_id, idempotency_key, created_at)
		VALUES ($1, 'TOPUP', $2, $3, NULL, NULL, NOW())
		RETURNING id, created_at
	`, accountID, amount, newBalance).Scan(&txID, &createdAt)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi ghi nhận giao dịch", nil)
		return
	}

	if err := tx.Commit(); err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi commit transaction", nil)
		return
	}

	sendJSON(w, http.StatusOK, TopupResponse{
		Balance: newBalance,
		Transaction: TransactionItem{
			ID:           txID,
			Type:         "TOPUP",
			Amount:       amount,
			BalanceAfter: newBalance,
			BookingID:    nil,
			CreatedAt:    createdAt.UTC(),
		},
	})
}

// handleInternalGetWallet: GET /internal/wallets/{userId}
func (app *App) handleInternalGetWallet(w http.ResponseWriter, r *http.Request) {
	userIdStr := r.PathValue("userId")
	userID, err := strconv.ParseInt(userIdStr, 10, 64)
	if err != nil || userID <= 0 {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "userId không hợp lệ", nil)
		return
	}

	balance, err := app.getOrCreateWallet(r.Context(), userID)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi truy vấn ví", nil)
		return
	}

	sendJSON(w, http.StatusOK, WalletResponse{
		UserID:  userID,
		Balance: balance,
	})
}

// handleInternalPayment: POST /internal/payments
func (app *App) handleInternalPayment(w http.ResponseWriter, r *http.Request) {
	app.processPaymentOrRefund(w, r, "PAYMENT")
}

// handleInternalRefund: POST /internal/refunds
func (app *App) handleInternalRefund(w http.ResponseWriter, r *http.Request) {
	app.processPaymentOrRefund(w, r, "REFUND")
}

// handleInternalGetByKey: GET /internal/payments/by-key/{key}
func (app *App) handleInternalGetByKey(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if key == "" {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "Idempotency key không được để trống", nil)
		return
	}

	txRecord, err := app.findTransactionByKey(r.Context(), key)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			sendError(w, http.StatusNotFound, "NOT_FOUND", "Không tìm thấy giao dịch với idempotency key này", nil)
			return
		}
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi truy vấn giao dịch", nil)
		return
	}

	sendJSON(w, http.StatusOK, PaymentResponse{
		TransactionID:  txRecord.ID,
		UserID:         txRecord.UserID,
		Type:           txRecord.Type,
		Amount:         txRecord.Amount,
		BalanceAfter:   txRecord.BalanceAfter,
		BookingID:      txRecord.BookingID,
		IdempotencyKey: key,
		Replayed:       true,
	})
}

// ==============================================================================
// Logic Cốt lõi: Xử lý Trừ tiền / Hoàn tiền với Idempotency & Concurrency
// ==============================================================================

type transactionRecord struct {
	ID           int64
	UserID       int64
	Type         string
	Amount       int64
	BalanceAfter int64
	BookingID    *int64
}

func (app *App) processPaymentOrRefund(w http.ResponseWriter, r *http.Request, txType string) {
	var req PaymentRequest
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "Dữ liệu JSON không hợp lệ", nil)
		return
	}

	if req.UserID == nil || *req.UserID <= 0 {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "userId bắt buộc và phải là số nguyên dương", nil)
		return
	}
	if req.Amount == nil || *req.Amount <= 0 {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "amount bắt buộc và phải lớn hơn 0", nil)
		return
	}
	if req.IdempotencyKey == nil || strings.TrimSpace(*req.IdempotencyKey) == "" {
		sendError(w, http.StatusBadRequest, "VALIDATION_ERROR", "idempotencyKey không được để trống", nil)
		return
	}

	userID := *req.UserID
	amount := *req.Amount
	key := *req.IdempotencyKey
	bookingID := req.BookingID

	// Bắt đầu database transaction để xử lý nguyên tử (atomic)
	tx, err := app.db.BeginTx(r.Context(), nil)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi khởi tạo transaction", nil)
		return
	}
	defer tx.Rollback()

	// 1. Khóa theo hash của idempotency key trong suốt transaction để serialize các request cùng key
	// Dùng 64-bit advisory xact lock: tự động giải phóng khi COMMIT hoặc ROLLBACK
	_, err = tx.ExecContext(r.Context(), `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`, key)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi khóa đồng bộ idempotency key", nil)
		return
	}

	// 2. Tra cứu idempotency_key TRƯỚC TIÊN (khi đã giữ khóa đồng bộ)
	var existingTx transactionRecord
	var existingBookingID sql.NullInt64
	err = tx.QueryRowContext(r.Context(), `
		SELECT t.id, a.user_id, t.type, t.amount, t.balance_after, t.booking_id
		FROM transactions t
		JOIN accounts a ON t.account_id = a.id
		WHERE t.idempotency_key = $1
	`, key).Scan(&existingTx.ID, &existingTx.UserID, &existingTx.Type, &existingTx.Amount, &existingTx.BalanceAfter, &existingBookingID)

	if err == nil {
		// Key đã tồn tại: kiểm tra tính nhất quán nội dung
		if existingBookingID.Valid {
			bID := existingBookingID.Int64
			existingTx.BookingID = &bID
		}

		if existingTx.UserID == userID && existingTx.Amount == amount && existingTx.Type == txType &&
			sameBookingID(existingTx.BookingID, bookingID) {
			_ = tx.Commit()
			// Cùng key, cùng nội dung -> trả lại kết quả cũ với replayed = true (không chạm vào số dư)
			sendJSON(w, http.StatusOK, PaymentResponse{
				TransactionID:  existingTx.ID,
				UserID:         existingTx.UserID,
				Type:           existingTx.Type,
				Amount:         existingTx.Amount,
				BalanceAfter:   existingTx.BalanceAfter,
				BookingID:      existingTx.BookingID,
				IdempotencyKey: key,
				Replayed:       true,
			})
			return
		}

		_ = tx.Commit()
		// Cùng key nhưng khác nội dung -> 409 IDEMPOTENCY_CONFLICT
		sendError(w, http.StatusConflict, "IDEMPOTENCY_CONFLICT", "Idempotency key đã tồn tại với nội dung khác", nil)
		return
	} else if !errors.Is(err, sql.ErrNoRows) {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi tra cứu idempotency key", nil)
		return
	}

	// 3. Key chưa tồn tại: Lúc này mới kiểm tra số dư và thực hiện trừ/cộng tiền
	// Đảm bảo tài khoản ví người dùng đã tồn tại
	_, err = tx.ExecContext(r.Context(), `
		INSERT INTO accounts (user_id, balance) VALUES ($1, 0)
		ON CONFLICT (user_id) DO NOTHING
	`, userID)
	if err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi tạo tài khoản ví", nil)
		return
	}

	var accountID int64
	var newBalance int64

	if txType == "PAYMENT" {
		// Logic trừ tiền (Mục 8 của PROJECT_CONTEXT.md):
		// UPDATE accounts SET balance = balance - ? WHERE user_id = ? AND balance >= ?
		// Nếu số dư không đủ -> 0 rows affected -> trả về 422 INSUFFICIENT_BALANCE
		err = tx.QueryRowContext(r.Context(), `
			UPDATE accounts
			SET balance = balance - $1
			WHERE user_id = $2 AND balance >= $1
			RETURNING id, balance
		`, amount, userID).Scan(&accountID, &newBalance)

		if errors.Is(err, sql.ErrNoRows) {
			// Số dư thực sự không đủ
			sendError(w, http.StatusUnprocessableEntity, "INSUFFICIENT_BALANCE", "Số dư tài khoản không đủ để thanh toán", nil)
			return
		} else if err != nil {
			sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi cập nhật trừ tiền", nil)
			return
		}
	} else {
		// REFUND: Cộng tiền vào ví
		err = tx.QueryRowContext(r.Context(), `
			UPDATE accounts
			SET balance = balance + $1
			WHERE user_id = $2
			RETURNING id, balance
		`, amount, userID).Scan(&accountID, &newBalance)
		if err != nil {
			sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi cập nhật hoàn tiền", nil)
			return
		}
	}

	// Ghi bản ghi vào bảng transactions trong CÙNG database transaction
	var txID int64
	err = tx.QueryRowContext(r.Context(), `
		INSERT INTO transactions (account_id, type, amount, balance_after, booking_id, idempotency_key, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, NOW())
		RETURNING id
	`, accountID, txType, amount, newBalance, bookingID, key).Scan(&txID)

	if err != nil {
		if isUniqueViolation(err) {
			_ = tx.Rollback()
			// Trường hợp hiếm gặp fallback: truy vấn lại key
			existingTxFallback, errFind := app.findTransactionByKey(r.Context(), key)
			if errFind == nil {
				if existingTxFallback.UserID == userID && existingTxFallback.Amount == amount && existingTxFallback.Type == txType &&
					sameBookingID(existingTxFallback.BookingID, bookingID) {
					sendJSON(w, http.StatusOK, PaymentResponse{
						TransactionID:  existingTxFallback.ID,
						UserID:         existingTxFallback.UserID,
						Type:           existingTxFallback.Type,
						Amount:         existingTxFallback.Amount,
						BalanceAfter:   existingTxFallback.BalanceAfter,
						BookingID:      existingTxFallback.BookingID,
						IdempotencyKey: key,
						Replayed:       true,
					})
					return
				}
				sendError(w, http.StatusConflict, "IDEMPOTENCY_CONFLICT", "Idempotency key đã tồn tại với nội dung khác", nil)
				return
			}
		}

		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi lưu trữ giao dịch", nil)
		return
	}

	// Commit transaction thành công
	if err := tx.Commit(); err != nil {
		sendError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "Lỗi commit giao dịch", nil)
		return
	}

	sendJSON(w, http.StatusOK, PaymentResponse{
		TransactionID:  txID,
		UserID:         userID,
		Type:           txType,
		Amount:         amount,
		BalanceAfter:   newBalance,
		BookingID:      bookingID,
		IdempotencyKey: key,
		Replayed:       false,
	})
}

func (app *App) findTransactionByKey(ctx context.Context, key string) (*transactionRecord, error) {
	var rec transactionRecord
	var bookingID sql.NullInt64

	err := app.db.QueryRowContext(ctx, `
		SELECT t.id, a.user_id, t.type, t.amount, t.balance_after, t.booking_id
		FROM transactions t
		JOIN accounts a ON t.account_id = a.id
		WHERE t.idempotency_key = $1
	`, key).Scan(&rec.ID, &rec.UserID, &rec.Type, &rec.Amount, &rec.BalanceAfter, &bookingID)

	if err != nil {
		return nil, err
	}

	if bookingID.Valid {
		bID := bookingID.Int64
		rec.BookingID = &bID
	}
	return &rec, nil
}

func (app *App) getOrCreateWallet(ctx context.Context, userID int64) (int64, error) {
	_, err := app.db.ExecContext(ctx, `
		INSERT INTO accounts (user_id, balance)
		VALUES ($1, 0)
		ON CONFLICT (user_id) DO NOTHING
	`, userID)
	if err != nil {
		return 0, err
	}

	var balance int64
	err = app.db.QueryRowContext(ctx, `SELECT balance FROM accounts WHERE user_id = $1`, userID).Scan(&balance)
	return balance, err
}

func getUserID(r *http.Request) (int64, error) {
	uidStr := r.Header.Get("X-User-Id")
	if uidStr == "" {
		return 0, errors.New("missing user id")
	}
	uid, err := strconv.ParseInt(uidStr, 10, 64)
	if err != nil || uid <= 0 {
		return 0, errors.New("invalid user id")
	}
	return uid, nil
}

func sameBookingID(a, b *int64) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return *a == *b
}

func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	var pqErr *pq.Error
	if errors.As(err, &pqErr) {
		return pqErr.Code == "23505"
	}
	return strings.Contains(err.Error(), "unique constraint") || strings.Contains(err.Error(), "23505")
}
