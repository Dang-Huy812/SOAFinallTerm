package com.example.bookingservice;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Client gọi otp-service.
 * - POST /internal/otp/send: sinh và gửi OTP cho một booking.
 * - POST /internal/otp/verify: kiểm tra OTP (dùng ở lượt sau của saga).
 * - POST /internal/notifications/booking-confirmed: email xác nhận/huỷ.
 */
public class OtpClient extends InternalClient {

    public OtpClient() {
        this(System.getenv("OTP_URL"), System.getenv("INTERNAL_KEY"),
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    }

    OtpClient(String baseUrl, String internalKey, HttpClient client) {
        super(baseUrl, internalKey, client);
    }

    /** Gửi OTP; 429/502/503 từ otp-service được trả thô để handler chuyển nguyên cho client. */
    public DownstreamResponse sendOtp(long bookingId, String email, String recipientName, String requestId) throws HttpException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("bookingId", bookingId);
        body.put("email", email);
        body.put("recipientName", recipientName);
        return post("/internal/otp/send", Json.stringify(body), requestId);
    }

    /** Kiểm tra OTP; 400 OTP_INVALID kèm details.remainingAttempts, 410 OTP_EXPIRED, 429 OTP_LOCKED. */
    public DownstreamResponse verifyOtp(long bookingId, String otp, String requestId) throws HttpException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("bookingId", bookingId);
        body.put("otp", otp);
        return post("/internal/otp/verify", Json.stringify(body), requestId);
    }

    /** Email xác nhận (BOOKING_CONFIRMED) hoặc huỷ (BOOKING_CANCELLED) kèm booking. */
    public DownstreamResponse notifyBookingConfirmed(String type, String email, String recipientName,
                                                     Object booking, Object refundAmount, String requestId) throws HttpException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", type);
        body.put("email", email);
        body.put("recipientName", recipientName);
        body.put("booking", booking);
        body.put("refundAmount", refundAmount);
        return post("/internal/notifications/booking-confirmed", Json.stringify(body), requestId);
    }
}
