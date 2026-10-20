-- ==============================================================================
-- Seed data cho hotel-service (PostgreSQL hotel_db)
-- Idempotent: ON CONFLICT DO NOTHING và cập nhật sequence setval
-- ==============================================================================

-- 1. Khách sạn (Ít nhất 6: 4 APPROVED, 1 PENDING, 1 REJECTED)
-- owner_id = 2 (partner1), owner_id = 3 (partner2)
INSERT INTO hotels (id, name, city, address, description, owner_id, status, reject_reason, created_at, updated_at)
VALUES
    -- Hotel 1: Đà Nẵng, partner1 (2), APPROVED
    (1, 'Khách sạn Biển Đông Đà Nẵng', 'Đà Nẵng', '12 Võ Nguyên Giáp, Sơn Trà', 'Khách sạn 4 sao nhìn ra bãi biển Mỹ Khê', 2, 'APPROVED', NULL, NOW(), NOW()),
    -- Hotel 2: Hà Nội, partner1 (2), APPROVED
    (2, 'Hà Nội Heritage Hotel', 'Hà Nội', '36 Phố Cổ, Hoàn Kiếm', 'Khách sạn mang phong cách phố cổ Hà Nội ấm cúng', 2, 'APPROVED', NULL, NOW(), NOW()),
    -- Hotel 3: TP. Hồ Chí Minh, partner2 (3), APPROVED
    (3, 'Sài Gòn Riverside Hotel', 'TP. Hồ Chí Minh', '10 Tôn Đức Thắng, Quận 1', 'Khách sạn cao cấp bên bờ sông Sài Gòn sôi động', 3, 'APPROVED', NULL, NOW(), NOW()),
    -- Hotel 4: Đà Nẵng, partner2 (3), APPROVED
    (4, 'Đà Nẵng Riverside Luxury', 'Đà Nẵng', '88 Bạch Đằng, Hải Châu', 'Khách sạn sang trọng bên bờ sông Hàn thơ mộng', 3, 'APPROVED', NULL, NOW(), NOW()),
    -- Hotel 5: TP. Hồ Chí Minh, partner1 (2), PENDING
    (5, 'Sài Gòn Boutique Hotel', 'TP. Hồ Chí Minh', '45 Bùi Viện, Quận 1', 'Khách sạn boutique trẻ trung náo nhiệt chờ duyệt', 2, 'PENDING', NULL, NOW(), NOW()),
    -- Hotel 6: Hà Nội, partner2 (3), REJECTED
    (6, 'Hà Nội Sunset Villa', 'Hà Nội', '15 Quảng An, Tây Hồ', 'Villa ven hồ Tây lãng mạn', 3, 'REJECTED', 'Thiếu giấy chứng nhận thẩm duyệt thiết kế phòng cháy chữa cháy', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

-- 2. Loại phòng cho các khách sạn APPROVED và khách sạn khác
-- Mỗi khách sạn APPROVED có 2-3 loại phòng với total_rooms 1 và 2 để dễ test hết phòng
INSERT INTO room_types (id, hotel_id, name, capacity, price_per_night, total_rooms, description, created_at, updated_at)
VALUES
    -- Khách sạn 1 (Biển Đông Đà Nẵng - APPROVED): 3 loại phòng
    (1, 1, 'Standard Double', 2, 800000, 2, 'Phòng tiêu chuẩn 1 giường đôi cho 2 khách', NOW(), NOW()),
    (2, 1, 'Deluxe Ocean View', 2, 1200000, 1, 'Phòng deluxe ban công nhìn ra biển Mỹ Khê', NOW(), NOW()),
    (3, 1, 'Family Suite Ocean', 4, 2000000, 2, 'Phòng gia đình rộng rãi 2 giường lớn cho 4 khách', NOW(), NOW()),

    -- Khách sạn 2 (Hà Nội Heritage Hotel - APPROVED): 2 loại phòng
    (4, 2, 'Superior City View', 2, 950000, 2, 'Phòng superior ngắm phố cổ Hà Nội', NOW(), NOW()),
    (5, 2, 'Executive Suite Old Quarter', 3, 1800000, 1, 'Phòng executive cao cấp kèm trà chiều cho 3 khách', NOW(), NOW()),

    -- Khách sạn 3 (Sài Gòn Riverside Hotel - APPROVED): 2 loại phòng
    (6, 3, 'River Deluxe', 2, 1500000, 2, 'Phòng deluxe view sông Sài Gòn', NOW(), NOW()),
    (7, 3, 'Grand Suite Riverside', 4, 3200000, 1, 'Phòng grand suite đẳng cấp cho 4 khách', NOW(), NOW()),

    -- Khách sạn 4 (Đà Nẵng Riverside Luxury - APPROVED): 2 loại phòng
    (8, 4, 'Classic King Han River', 2, 1100000, 2, 'Phòng classic giường lớn ngắm sông Hàn', NOW(), NOW()),
    (9, 4, 'Family Riverview', 4, 2500000, 1, 'Phòng gia đình rộng rãi nhìn ra cầu Rồng', NOW(), NOW()),

    -- Khách sạn 5 (Sài Gòn Boutique Hotel - PENDING): 1 loại phòng
    (10, 5, 'Cozy Studio', 2, 600000, 5, 'Phòng studio tiện nghi dành cho khách du lịch tự túc', NOW(), NOW()),

    -- Khách sạn 6 (Hà Nội Sunset Villa - REJECTED): 1 loại phòng
    (11, 6, 'Villa Garden View', 6, 4500000, 1, 'Villa nguyên căn sân vườn ngắm hồ Tây cho 6 người', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

-- 3. Cập nhật sequence để bản ghi mới sinh ra có ID lớn hơn dữ liệu seed
SELECT setval(pg_get_serial_sequence('hotels', 'id'), COALESCE((SELECT MAX(id) FROM hotels), 1));
SELECT setval(pg_get_serial_sequence('room_types', 'id'), COALESCE((SELECT MAX(id) FROM room_types), 1));
