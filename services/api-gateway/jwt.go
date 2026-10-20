package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

var (
	ErrInvalidTokenFormat = errors.New("định dạng token không hợp lệ (phải gồm 3 phần)")
	ErrUnsupportedAlg     = errors.New("thuật toán ký không được hỗ trợ (chỉ chấp nhận HS256)")
	ErrInvalidSignature   = errors.New("chữ ký token không chính xác")
	ErrTokenExpired       = errors.New("token đã hết hạn")
	ErrInvalidRole        = errors.New("vai trò (role) không hợp lệ")
	ErrInvalidSub         = errors.New("mã định danh người dùng (sub) không hợp lệ (phải là số nguyên)")
)

// jwtHeader biểu diễn phần header của token JWT
type jwtHeader struct {
	Alg string `json:"alg"`
	Typ string `json:"typ"`
}

// jwtPayload biểu diễn phần payload chứa các claims của token JWT
type jwtPayload struct {
	Sub  json.RawMessage `json:"sub"`
	Role string          `json:"role"`
	Iat  int64           `json:"iat"`
	Exp  int64           `json:"exp"`
}

// decodeBase64URL giải mã chuỗi base64url (chuẩn RFC 7515 không đệm - no padding)
func decodeBase64URL(s string) ([]byte, error) {
	// Dùng RawURLEncoding (không có đệm '=')
	// Trường hợp client gửi có padding, tự động chuẩn hoá bỏ '='
	s = strings.TrimRight(s, "=")
	return base64.RawURLEncoding.DecodeString(s)
}

// VerifyJWT xác thực token JWT thủ công không dùng thư viện ngoài:
// 1. Tách token thành 3 phần: header.payload.signature
// 2. Giải mã base64url header và xác minh alg là "HS256" (từ chối "none" và alg khác)
// 3. Tính mã HMAC-SHA256 trên chuỗi header.payload với khóa bí mật JWT_SECRET
// 4. So sánh chữ ký bằng hmac.Equal (so sánh hằng thời gian an toàn chống timing attack)
// 5. Giải mã base64url payload, kiểm tra hạn dùng (exp), vai trò (role) và ID người dùng (sub là số nguyên)
func VerifyJWT(tokenStr string, secret string) (*UserClaims, error) {
	// Bước 1: Tách 3 phần ngăn cách bởi dấu chấm
	parts := strings.Split(tokenStr, ".")
	if len(parts) != 3 {
		return nil, ErrInvalidTokenFormat
	}
	headerB64, payloadB64, sigB64 := parts[0], parts[1], parts[2]

	if headerB64 == "" || payloadB64 == "" {
		return nil, ErrInvalidTokenFormat
	}

	// Bước 2: Giải mã header và kiểm tra thuật toán alg
	headerBytes, err := decodeBase64URL(headerB64)
	if err != nil {
		return nil, errors.New("giải mã header base64url thất bại")
	}

	var header jwtHeader
	if err := json.Unmarshal(headerBytes, &header); err != nil {
		return nil, errors.New("header JSON không hợp lệ")
	}

	// Bắt buộc alg phải là HS256, từ chối tuyệt đối "none" và mọi thuật toán khác
	if header.Alg != "HS256" {
		return nil, ErrUnsupportedAlg
	}

	if sigB64 == "" {
		return nil, ErrInvalidSignature
	}

	// Bước 3: Tính toán chữ ký HMAC-SHA256 trên chuỗi "header.payload"
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(headerB64 + "." + payloadB64))
	expectedSig := mac.Sum(nil)

	// Giải mã signature do client gửi lên
	actualSig, err := decodeBase64URL(sigB64)
	if err != nil {
		return nil, errors.New("giải mã signature base64url thất bại")
	}

	// Bước 4: So sánh an toàn bằng hmac.Equal để chống timing attack
	if !hmac.Equal(actualSig, expectedSig) {
		return nil, ErrInvalidSignature
	}

	// Bước 5: Giải mã payload và kiểm tra tính hợp lệ của các claims
	payloadBytes, err := decodeBase64URL(payloadB64)
	if err != nil {
		return nil, errors.New("giải mã payload base64url thất bại")
	}

	var payload jwtPayload
	if err := json.Unmarshal(payloadBytes, &payload); err != nil {
		return nil, errors.New("payload JSON không hợp lệ")
	}

	// Kiểm tra hạn sử dụng của token (exp so với thời điểm hiện tại UTC)
	now := time.Now().Unix()
	if payload.Exp <= 0 || now > payload.Exp {
		return nil, ErrTokenExpired
	}

	// Kiểm tra role: chỉ chấp nhận 3 vai trò hợp lệ theo đặc tả
	switch payload.Role {
	case "GUEST", "PARTNER", "ADMIN":
		// Vai trò hợp lệ
	default:
		return nil, ErrInvalidRole
	}

	// Kiểm tra sub: phải là số nguyên (int64) hợp lệ > 0
	trimmedSub := bytes.TrimSpace(payload.Sub)
	if len(trimmedSub) == 0 {
		return nil, ErrInvalidSub
	}
	// Nếu sub bị bao bởi dấu nháy kép (chuỗi) hoặc chứa dấu chấm (số thực float), từ chối
	if trimmedSub[0] == '"' || bytes.ContainsRune(trimmedSub, '.') {
		return nil, ErrInvalidSub
	}

	var subInt int64
	decoder := json.NewDecoder(bytes.NewReader(trimmedSub))
	decoder.UseNumber()
	if err := decoder.Decode(&subInt); err != nil || subInt <= 0 {
		return nil, ErrInvalidSub
	}

	return &UserClaims{
		UserID: subInt,
		Role:   payload.Role,
	}, nil
}
