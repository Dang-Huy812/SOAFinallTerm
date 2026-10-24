package com.example.bookingservice;

import java.sql.*;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;

/**
 * Test releaseBooking() khi có 10 luồng đồng thời gọi trên cùng một booking.
 * Chạy bằng main(), không dùng JUnit.
 *
 * Kịch bản:
 * 1. Tạo trực tiếp bằng SQL: 1 booking HOLD + 1 dòng booking_nights + 1 hàng
 *    room_inventory (booked = 1), dùng room_type_id giả để không đụng dữ liệu seed.
 * 2. 10 luồng cùng gọi BookingHandler.releaseBooking(id, "EXPIRED", [HOLD, OTP_SENT]).
 * 3. Kiểm tra: đúng MỘT luồng trả true, booked giảm đúng một lần (từ 1 về 0).
 */
public class ReleaseBookingTest {

    private static Connection connect() throws SQLException {
        String host = System.getenv().getOrDefault("DB_HOST", "localhost");
        String port = System.getenv().getOrDefault("DB_PORT", "5432");
        String db = System.getenv().getOrDefault("DB_NAME", "booking_db");
        String user = System.getenv().getOrDefault("DB_USER", "booking_user");
        String pass = System.getenv("DB_PASSWORD");
        return DriverManager.getConnection("jdbc:postgresql://" + host + ":" + port + "/" + db, user, pass);
    }

    public static void main(String[] args) throws Exception {
        long roomTypeId = 990_000_000L + (System.currentTimeMillis() % 100_000);
        LocalDate stay = LocalDate.now().plusDays(200); // ngày xa, không đụng dữ liệu test khác

        long bookingId;
        try (Connection conn = connect()) {
            conn.setAutoCommit(false);
            try {
                long userId = 4L; // guest1
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO bookings (user_id, hotel_id, owner_id, room_type_id, hotel_name, " +
                        "room_type_name, check_in, check_out, nights, guests, price_per_night, total_amount, " +
                        "guest_name, guest_phone, status, hold_expires_at) " +
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'HOLD', now() + interval '10 minutes')",
                        Statement.RETURN_GENERATED_KEYS)) {
                    ps.setLong(1, userId);
                    ps.setLong(2, 1L);
                    ps.setLong(3, 2L);
                    ps.setLong(4, roomTypeId);
                    ps.setString(5, "Test Hotel");
                    ps.setString(6, "Test Room");
                    ps.setDate(7, java.sql.Date.valueOf(stay));
                    ps.setDate(8, java.sql.Date.valueOf(stay.plusDays(1)));
                    ps.setInt(9, 1);
                    ps.setInt(10, 1);
                    ps.setLong(11, 100000L);
                    ps.setLong(12, 100000L);
                    ps.setString(13, "Test Khach");
                    ps.setString(14, "0901234567");
                    ps.executeUpdate();
                    try (ResultSet rs = ps.getGeneratedKeys()) {
                        if (!rs.next()) throw new SQLException("Không lấy được booking id");
                        bookingId = rs.getLong(1);
                    }
                }
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO booking_nights (booking_id, room_type_id, stay_date) VALUES (?,?,?)")) {
                    ps.setLong(1, bookingId);
                    ps.setLong(2, roomTypeId);
                    ps.setDate(3, java.sql.Date.valueOf(stay));
                    ps.executeUpdate();
                }
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO room_inventory (room_type_id, stay_date, total, booked) VALUES (?,?,1,1)")) {
                    ps.setLong(1, roomTypeId);
                    ps.setDate(2, java.sql.Date.valueOf(stay));
                    ps.executeUpdate();
                }
                conn.commit();
                System.out.println("Đã tạo booking " + bookingId + ", room_type " + roomTypeId +
                        ", stay " + stay + ", booked = 1");
            } catch (Exception e) {
                conn.rollback();
                throw e;
            }
        }

        // 10 luồng cùng gọi releaseBooking đồng thời
        int threads = 10;
        CyclicBarrier barrier = new CyclicBarrier(threads);
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        List<Future<Boolean>> futures = new ArrayList<>();
        for (int i = 0; i < threads; i++) {
            futures.add(pool.submit(() -> {
                barrier.await(); // đồng bộ để các luồng bắn gần nhất có thể
                return BookingHandler.releaseBooking(bookingId, "EXPIRED", List.of("HOLD", "OTP_SENT"));
            }));
        }
        int trueCount = 0;
        int falseCount = 0;
        for (Future<Boolean> f : futures) {
            if (f.get(30, TimeUnit.SECONDS)) trueCount++;
            else falseCount++;
        }
        pool.shutdown();

        // Đọc lại booked
        int booked;
        String status;
        try (Connection conn = connect();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT booked FROM room_inventory WHERE room_type_id = ? AND stay_date = ?")) {
            ps.setLong(1, roomTypeId);
            ps.setDate(2, java.sql.Date.valueOf(stay));
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) throw new SQLException("Mất hàng room_inventory");
                booked = rs.getInt(1);
            }
        }
        try (Connection conn = connect();
             PreparedStatement ps = conn.prepareStatement("SELECT status FROM bookings WHERE id = ?")) {
            ps.setLong(1, bookingId);
            try (ResultSet rs = ps.executeQuery()) {
                if (!rs.next()) throw new SQLException("Mất booking");
                status = rs.getString(1);
            }
        }

        System.out.println("Kết quả: trueCount = " + trueCount + ", falseCount = " + falseCount +
                ", booked = " + booked + ", status = " + status);

        boolean pass = (trueCount == 1) && (falseCount == threads - 1)
                && booked == 0 && "EXPIRED".equals(status);
        System.out.println(pass ? "PASS: releaseBooking đồng thời đúng 1 luồng nhả phòng." :
                "FAIL: kỳ vọng trueCount=1, booked=0, status=EXPIRED");

        // Dọn dữ liệu test (booking giả này không thuộc service nào khác)
        try (Connection conn = connect();
             PreparedStatement ps1 = conn.prepareStatement("DELETE FROM booking_nights WHERE booking_id = ?");
             PreparedStatement ps2 = conn.prepareStatement("DELETE FROM room_inventory WHERE room_type_id = ?");
             PreparedStatement ps3 = conn.prepareStatement("DELETE FROM bookings WHERE id = ?")) {
            ps1.setLong(1, bookingId); ps1.executeUpdate();
            ps2.setLong(1, roomTypeId); ps2.executeUpdate();
            ps3.setLong(1, bookingId); ps3.executeUpdate();
        }

        System.exit(pass ? 0 : 1);
    }
}
