package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"testing"
	"time"
)

// makeTestJWT helper tạo JWT thủ công cho unit test
func makeTestJWT(alg string, sub any, role string, exp int64, secret string) string {
	headerJSON, _ := json.Marshal(map[string]string{
		"alg": alg,
		"typ": "JWT",
	})
	headerB64 := base64.RawURLEncoding.EncodeToString(headerJSON)

	payloadMap := map[string]any{
		"role": role,
		"iat":  time.Now().Unix() - 60,
		"exp":  exp,
	}
	if sub != nil {
		payloadMap["sub"] = sub
	}
	payloadJSON, _ := json.Marshal(payloadMap)
	payloadB64 := base64.RawURLEncoding.EncodeToString(payloadJSON)

	var sigB64 string
	if alg == "none" {
		sigB64 = ""
	} else {
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(headerB64 + "." + payloadB64))
		sigB64 = base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	}

	return fmt.Sprintf("%s.%s.%s", headerB64, payloadB64, sigB64)
}

func TestVerifyJWTTableDriven(t *testing.T) {
	secret := "test_secret_key_123456"
	futureExp := time.Now().Unix() + 3600
	pastExp := time.Now().Unix() - 3600

	tests := []struct {
		name       string
		token      string
		secret     string
		wantErr    error
		wantUserID int64
		wantRole   string
	}{
		{
			name:       "valid token GUEST",
			token:      makeTestJWT("HS256", 4, "GUEST", futureExp, secret),
			secret:     secret,
			wantErr:    nil,
			wantUserID: 4,
			wantRole:   "GUEST",
		},
		{
			name:       "valid token PARTNER",
			token:      makeTestJWT("HS256", 2, "PARTNER", futureExp, secret),
			secret:     secret,
			wantErr:    nil,
			wantUserID: 2,
			wantRole:   "PARTNER",
		},
		{
			name:       "valid token ADMIN",
			token:      makeTestJWT("HS256", 1, "ADMIN", futureExp, secret),
			secret:     secret,
			wantErr:    nil,
			wantUserID: 1,
			wantRole:   "ADMIN",
		},
		{
			name:    "expired token",
			token:   makeTestJWT("HS256", 4, "GUEST", pastExp, secret),
			secret:  secret,
			wantErr: ErrTokenExpired,
		},
		{
			name:    "invalid signature (wrong secret)",
			token:   makeTestJWT("HS256", 4, "GUEST", futureExp, "wrong_secret"),
			secret:  secret,
			wantErr: ErrInvalidSignature,
		},
		{
			name:    "alg none rejected",
			token:   makeTestJWT("none", 4, "GUEST", futureExp, secret),
			secret:  secret,
			wantErr: ErrUnsupportedAlg,
		},
		{
			name:    "alg HS512 rejected",
			token:   makeTestJWT("HS512", 4, "GUEST", futureExp, secret),
			secret:  secret,
			wantErr: ErrUnsupportedAlg,
		},
		{
			name:    "missing part (only 2 parts)",
			token:   "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjR9",
			secret:  secret,
			wantErr: ErrInvalidTokenFormat,
		},
		{
			name:    "unknown role rejected",
			token:   makeTestJWT("HS256", 4, "SUPERADMIN", futureExp, secret),
			secret:  secret,
			wantErr: ErrInvalidRole,
		},
		{
			name:    "sub as string rejected",
			token:   makeTestJWT("HS256", "abc", "GUEST", futureExp, secret),
			secret:  secret,
			wantErr: ErrInvalidSub,
		},
		{
			name:    "sub as float rejected",
			token:   makeTestJWT("HS256", 4.5, "GUEST", futureExp, secret),
			secret:  secret,
			wantErr: ErrInvalidSub,
		},
		{
			name:    "sub non-positive rejected",
			token:   makeTestJWT("HS256", 0, "GUEST", futureExp, secret),
			secret:  secret,
			wantErr: ErrInvalidSub,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			claims, err := VerifyJWT(tt.token, tt.secret)
			if tt.wantErr != nil {
				if err == nil {
					t.Fatalf("VerifyJWT() expected error %v, got nil", tt.wantErr)
				}
				if err != tt.wantErr && err.Error() != tt.wantErr.Error() {
					t.Errorf("VerifyJWT() error = %v, want %v", err, tt.wantErr)
				}
				return
			}

			if err != nil {
				t.Fatalf("VerifyJWT() unexpected error: %v", err)
			}

			if claims.UserID != tt.wantUserID {
				t.Errorf("VerifyJWT() UserID = %v, want %v", claims.UserID, tt.wantUserID)
			}
			if claims.Role != tt.wantRole {
				t.Errorf("VerifyJWT() Role = %v, want %v", claims.Role, tt.wantRole)
			}
		})
	}
}
