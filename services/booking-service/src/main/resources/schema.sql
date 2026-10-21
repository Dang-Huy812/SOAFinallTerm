-- schema.sql for booking-service (idempotent)
CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    hotel_id BIGINT NOT NULL,
    owner_id BIGINT NOT NULL,
    room_type_id BIGINT NOT NULL,
    hotel_name TEXT NOT NULL,
    room_type_name TEXT NOT NULL,
    check_in DATE NOT NULL,
    check_out DATE NOT NULL,
    nights INT NOT NULL,
    guests INT NOT NULL,
    price_per_night BIGINT NOT NULL,
    total_amount BIGINT NOT NULL,
    guest_name TEXT,
    guest_phone TEXT,
    status VARCHAR(20) NOT NULL CHECK (status IN ('HOLD','OTP_SENT','CONFIRMED','CANCELLED','EXPIRED','FAILED')),
    hold_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_bookings_status_hold_expires ON bookings (status, hold_expires_at);
CREATE INDEX IF NOT EXISTS idx_bookings_user_id ON bookings (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_hotel_id ON bookings (hotel_id);

CREATE TABLE IF NOT EXISTS room_inventory (
    room_type_id BIGINT NOT NULL,
    stay_date DATE NOT NULL,
    total INT NOT NULL,
    booked INT NOT NULL DEFAULT 0,
    PRIMARY KEY (room_type_id, stay_date),
    CHECK (booked >= 0 AND booked <= total)
);

CREATE INDEX IF NOT EXISTS idx_room_inventory_status ON room_inventory (room_type_id, stay_date);

CREATE TABLE IF NOT EXISTS booking_nights (
    booking_id BIGINT NOT NULL,
    room_type_id BIGINT NOT NULL,
    stay_date DATE NOT NULL,
    PRIMARY KEY (booking_id, stay_date)
    -- Foreign keys omitted as cross‑service DB not allowed
);
