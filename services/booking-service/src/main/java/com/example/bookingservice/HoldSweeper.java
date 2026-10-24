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

    /** Một lượt quét: đọc (id, status) bằng kết nối ngắn rồi xử lý từng booking. */
    private void sweep() {
        record Expired(long id, String status) {}
        List<Expired> expired = new ArrayList<>();
        try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT id, status FROM bookings " +
                     "WHERE status IN ('HOLD','OTP_SENT') AND hold_expires_at < now() LIMIT 100")) {
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    expired.add(new Expired(rs.getLong(1), rs.getString(2)));
                }
            }
        } catch (SQLException e) {
            System.out.println("[booking] HoldSweeper: lỗi đọc danh sách booking hết hạn: " + e.getMessage());
            return;
        }
        for (Expired entry : expired) {
            try {
                // Booking OTP_SENT: có thể tiền ĐÃ bị trừ mà verify lỗi mạng giữa chừng —
                // phải ĐỐI SOÁT với payment-service trước khi dám expire (xem reconcileOtpSent).
                if ("OTP_SENT".equals(entry.status()) && reconcileOtpSent(entry.id())) {
                    continue;
                }
                // HOLD, hoặc OTP_SENT nhưng đối soát khẳng định chưa từng trừ tiền:
                // expire + nhả phòng an toàn.
                boolean released = BookingHandler.releaseBooking(entry.id(), "EXPIRED",
                        List.of("HOLD", "OTP_SENT"));
                System.out.println("[booking] HoldSweeper: booking " + entry.id() +
                        (released ? " -> EXPIRED (đã nhả phòng)" : " -> đã được xử lý bởi luồng khác, bỏ qua"));
            } catch (Exception e) {
                // Lỗi một booking không được làm vòng quét dừng lại
                System.out.println("[booking] HoldSweeper: lỗi xử lý booking " + entry.id() + ": " + e.getMessage());
            }
        }
    }

    /**
     * ĐỐI SOÁT booking OTP_SENT quá hạn (PROJECT_CONTEXT mục 7): verify có thể lỗi
     * mạng SAU khi payment đã trừ tiền, để lại booking kẹt ở OTP_SENT. Hỏi
     * payment-service GET /internal/payments/by-key/pay-{id}:
     * - 200: tiền ĐÃ trừ -> đưa về CONFIRMED (WHERE status='OTP_SENT', tuyệt đối
     *   KHÔNG nhả phòng) và gửi email xác nhận như một verify thành công.
     * - 404: chưa từng có giao dịch -> trả false để caller expire bình thường.
     * - mã khác / lỗi mạng: không kết luận được -> bỏ qua booking này ở vòng quét
     *   này (vòng sau thử lại) — tuyệt đối không expire khi còn nghi ngờ, nếu không
     *   khách vừa mất tiền vừa mất phòng.
     * Trả true nếu booking đã được xử lý xong (không cần expire), false nếu được phép expire.
     */
    private boolean reconcileOtpSent(long bookingId) {
        DownstreamResponse pay;
        try {
            pay = new PaymentClient().getPaymentByKey("pay-" + bookingId, "sweep-" + UUID.randomUUID());
        } catch (HttpException net) {
            System.out.println("[booking] HoldSweeper: không hỏi được payment cho booking " + bookingId
                    + " (" + net.getMessage() + "), thử lại ở vòng quét sau");
            return true;
        }
        if (pay.status() == 200) {
            try (Connection conn = DriverManager.getConnection(DB_URL, DB_USER, DB_PASS);
                 PreparedStatement ps = conn.prepareStatement(
                         "UPDATE bookings SET status = 'CONFIRMED', updated_at = now() " +
                         "WHERE id = ? AND status = 'OTP_SENT'")) {
                ps.setLong(1, bookingId);
                int updated = ps.executeUpdate();
                if (updated == 1) {
                    System.out.println("[booking] HoldSweeper: booking " + bookingId
                            + " đã trừ tiền nhưng kẹt OTP_SENT -> CONFIRMED (đối soát)");
                    BookingHandler.sendConfirmationEmailAsync(bookingId, "sweep-" + UUID.randomUUID());
                }
                // updated = 0: luồng khác đã đổi trạng thái, bỏ qua
            } catch (SQLException e) {
                System.out.println("[booking] HoldSweeper: lỗi chuyển CONFIRMED booking " + bookingId + ": " + e.getMessage());
            }
            return true;
        }
        if (pay.status() == 404) {
            return false; // chưa từng trừ tiền: expire bình thường
        }
        System.out.println("[booking] HoldSweeper: payment trả mã " + pay.status()
                + " cho booking " + bookingId + ", bỏ qua vòng này");
        return true;
    }
}
