package main

import (
	"testing"
)

func TestRouteRequestTableDriven(t *testing.T) {
	tests := []struct {
		name         string
		path         string
		method       string
		wantTarget   ServiceTarget
		wantStripped string
		wantOK       bool
	}{
		{
			name:         "partner hotel bookings goes to booking-service",
			path:         "/api/partner/hotels/5/bookings",
			method:       "GET",
			wantTarget:   TargetBooking,
			wantStripped: "/partner/hotels/5/bookings",
			wantOK:       true,
		},
		{
			name:         "partner hotel detail goes to hotel-service",
			path:         "/api/partner/hotels/5",
			method:       "GET",
			wantTarget:   TargetHotel,
			wantStripped: "/partner/hotels/5",
			wantOK:       true,
		},
		{
			name:         "partner room types goes to hotel-service",
			path:         "/api/partner/room-types/3",
			method:       "PUT",
			wantTarget:   TargetHotel,
			wantStripped: "/partner/room-types/3",
			wantOK:       true,
		},
		{
			name:         "hotel room types goes to hotel-service",
			path:         "/api/hotels/1/room-types",
			method:       "GET",
			wantTarget:   TargetHotel,
			wantStripped: "/hotels/1/room-types",
			wantOK:       true,
		},
		{
			name:         "internal payments must be blocked",
			path:         "/api/internal/payments",
			method:       "POST",
			wantTarget:   TargetNone,
			wantStripped: "",
			wantOK:       false,
		},
		{
			name:         "booking confirm goes to booking-service",
			path:         "/api/bookings/10/confirm",
			method:       "POST",
			wantTarget:   TargetBooking,
			wantStripped: "/bookings/10/confirm",
			wantOK:       true,
		},
		{
			name:         "wallet topup goes to payment-service",
			path:         "/api/wallet/topup",
			method:       "POST",
			wantTarget:   TargetPayment,
			wantStripped: "/wallet/topup",
			wantOK:       true,
		},
		{
			name:         "unknown path /api/unknown must not match",
			path:         "/api/unknown",
			method:       "GET",
			wantTarget:   TargetNone,
			wantStripped: "",
			wantOK:       false,
		},
		{
			name:         "path without /api prefix must not match",
			path:         "/something/else",
			method:       "GET",
			wantTarget:   TargetNone,
			wantStripped: "",
			wantOK:       false,
		},
		{
			name:         "internal path traversal must be blocked",
			path:         "/api/hotels/../internal/users/1",
			method:       "GET",
			wantTarget:   TargetNone,
			wantStripped: "",
			wantOK:       false,
		},
		{
			name:         "admin partners goes to auth-service",
			path:         "/api/admin/partners",
			method:       "POST",
			wantTarget:   TargetAuth,
			wantStripped: "/admin/partners",
			wantOK:       true,
		},
		{
			name:         "auth login goes to auth-service",
			path:         "/api/auth/login",
			method:       "POST",
			wantTarget:   TargetAuth,
			wantStripped: "/auth/login",
			wantOK:       true,
		},
		{
			name:         "admin bookings goes to booking-service",
			path:         "/api/admin/bookings",
			method:       "GET",
			wantTarget:   TargetBooking,
			wantStripped: "/admin/bookings",
			wantOK:       true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotTarget, gotStripped, gotOK := RouteRequest(tt.path, tt.method)
			if gotTarget != tt.wantTarget {
				t.Errorf("RouteRequest(%q, %q) target = %v, want %v", tt.path, tt.method, gotTarget, tt.wantTarget)
			}
			if gotStripped != tt.wantStripped {
				t.Errorf("RouteRequest(%q, %q) stripped = %v, want %v", tt.path, tt.method, gotStripped, tt.wantStripped)
			}
			if gotOK != tt.wantOK {
				t.Errorf("RouteRequest(%q, %q) ok = %v, want %v", tt.path, tt.method, gotOK, tt.wantOK)
			}
		})
	}
}

func TestIsPublicRoute(t *testing.T) {
	tests := []struct {
		name   string
		path   string
		method string
		want   bool
	}{
		{"health endpoint", "/health", "GET", true},
		{"health POST not public", "/health", "POST", false},
		{"auth login POST", "/api/auth/login", "POST", true},
		{"auth login GET not public", "/api/auth/login", "GET", false},
		{"get hotels list", "/api/hotels", "GET", true},
		{"get hotel detail", "/api/hotels/123", "GET", true},
		{"get hotel room types", "/api/hotels/123/room-types", "GET", true},
		{"partner hotels GET not public", "/api/partner/hotels", "GET", false},
		{"wallet GET not public", "/api/wallet", "GET", false},
		{"bookings POST not public", "/api/bookings", "POST", false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := IsPublicRoute(tt.path, tt.method)
			if got != tt.want {
				t.Errorf("IsPublicRoute(%q, %q) = %v, want %v", tt.path, tt.method, got, tt.want)
			}
		})
	}
}
