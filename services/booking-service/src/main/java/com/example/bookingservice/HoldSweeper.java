package com.example.bookingservice;

import java.sql.*;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Job nền hết hạn giữ chỗ.
 * - Chạy bằng ScheduledExecutorService với luồng daemon (không chặn JVM tắt).
 * - Chu kỳ đọc từ biến môi trường HOLD_SWEEP_SECONDS (mặc định 60 giây).
 * - Mỗi lần chạy: tìm tối đa 100 booking có status IN ('HOLD','OTP_SENT')
 *   AND hold_expires_at < now(), rồi gọi releaseBooking sang EXPIRED cho từng booking.
 * - Lỗi của một booking được bắt và log, KHÔNG làm job dừng.
 * - An toàn khi chạy song song với verify/cancel: releaseBooking chỉ nhả phòng
 *   khi thắng cuộc cập nhật trạng thái có điều kiện (xem BookingHandler.releaseBooking).
 */
public class HoldSweeper {
    private static final String DB_URL = "jdbc:postgresql://" + System.getenv().getOrDefault("DB_HOST", "localhost") + ":" +
            System.getenv().getOrDefault("DB_PORT", "5432") + "/" + System.getenv().getOrDefault("DB_NAME", "booking_db");
    private static final String DB_USER = System.getenv().getOrDefault("DB_USER", "booking_user");
    private static final String DB_PASS = System.getenv().getOrDefault("DB_PASSWORD", "");

    private final ScheduledExecutorService scheduler;

    public HoldSweeper() {
        this.scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "hold-sweeper");
            t.setDaemon(true);
            return t;
        });
    }

    /** Khởi động job, chạy đúng một lần ở đầu mỗi chu kỳ rồi lặp lại đều đặn. */
    public void start() {
        long period = Long.parseLong(System.getenv().getOrDefault("HOLD_SWEEP_SECONDS", "60"));
        scheduler.scheduleAtFixedRate(this::sweep, period, period, TimeUnit.SECONDS);
        System.out.println("[booking] HoldSweeper started, period = " + period + "s");
    }

    /** Một lượt quét: đọc danh sách id booking hết hạn (kết nối riêng, đóng ngay), rồi nhả từng booking. */
    private void sweep() {
        List<Long> expiredIds = new ArrayList<>();
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT id FROM bookings " +
                     "WHERE status IN ('HOLD','OTP_SENT') AND hold_expires_at < now() LIMIT 100")) {
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    expiredIds.add(rs.getLong(1));
                }
            }
        } catch (SQLException e) {
            System.out.println("[booking] HoldSweeper: lỗi đọc danh sách booking hết hạn: " + e.getMessage());
            return;
        }
        for (Long bookingId : expiredIds) {
            try {
                // Nhả booking sang EXPIRED (cho phép từ HOLD và OTP_SENT).
                // Chỉ khi thắng cuộc cập nhật trạng thái thì tồn kho mới được trừ.
                boolean released = BookingHandler.releaseBooking(bookingId, "EXPIRED",
                        List.of("HOLD", "OTP_SENT"));
                System.out.println("[booking] HoldSweeper: booking " + bookingId +
                        (released ? " -> EXPIRED (đã nhả phòng)" : " -> đã được xử lý bởi luồng khác, bỏ qua"));
            } catch (Exception e) {
                // Lỗi một booking không được làm vòng quét dừng lại
                System.out.println("[booking] HoldSweeper: lỗi nhả booking " + bookingId + ": " + e.getMessage());
            }
        }
    }
}
