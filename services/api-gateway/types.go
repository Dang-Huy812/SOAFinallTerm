package main

// ServiceTarget đại diện cho service đích nhận request
type ServiceTarget string

const (
	TargetNone    ServiceTarget = ""
	TargetAuth    ServiceTarget = "auth"
	TargetHotel   ServiceTarget = "hotel"
	TargetBooking ServiceTarget = "booking"
	TargetPayment ServiceTarget = "payment"
)

// StandardErrorResponse định dạng phản hồi lỗi chuẩn theo api-contract.md
type StandardErrorResponse struct {
	Error   string         `json:"error"`
	Code    string         `json:"code"`
	Details map[string]any `json:"details"`
}

// UserClaims chứa thông tin giải mã và xác thực từ payload JWT
type UserClaims struct {
	UserID int64  `json:"userId"`
	Role   string `json:"role"`
}
