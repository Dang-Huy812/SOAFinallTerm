-- ==============================================================================
-- Dữ liệu seed mặc định cho auth_db theo docs/seed-data.md
-- ID 1: ADMIN (username: admin)
-- ID 2, 3: PARTNER (username: partner1, partner2)
-- ID 4, 5, 6: GUEST (username: guest1, guest2, guest3)
-- Mật khẩu mặc định: 123456 (băm bằng bcrypt)
-- Khi service khởi động, PHP sẽ băm mật khẩu và nạp tự động, cho phép ghi đè email bằng biến môi trường.
-- ==============================================================================

INSERT INTO users (id, username, password_hash, full_name, phone, email, role)
VALUES
    (1, 'admin', '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2', 'Hệ Thống Admin', '0900000001', 'admin@hotelbooking.local', 'ADMIN'),
    (2, 'partner1', '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2', 'Đối Tác Khách Sạn 1', '0900000002', 'partner1@example.com', 'PARTNER'),
    (3, 'partner2', '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2', 'Đối Tác Khách Sạn 2', '0900000003', 'partner2@example.com', 'PARTNER'),
    (4, 'guest1', '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2', 'Khách Hàng 1', '0900000004', 'guest1@example.com', 'GUEST'),
    (5, 'guest2', '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2', 'Khách Hàng 2', '0900000005', 'guest2@example.com', 'GUEST'),
    (6, 'guest3', '$2y$10$w0f5WlD888QcE30.5Vp4EehYw8O75F2pW1wBky8f75sV1iG5kE1m2', 'Khách Hàng 3', '0900000006', 'guest3@example.com', 'GUEST')
ON CONFLICT (id) DO NOTHING;

-- Đặt lại sequence id để người dùng mới tạo có id lớn hơn 6
SELECT setval(pg_get_serial_sequence('users', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM users), 6));
