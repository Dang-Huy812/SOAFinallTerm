#!/usr/bin/env bash
set -e

# ==============================================================================
# Script khởi tạo 4 database và 4 user riêng biệt cho từng service.
# Mỗi user chỉ có quyền truy cập vào database của chính service đó.
# ==============================================================================

echo "Bắt đầu khởi tạo database và phân quyền người dùng..."

# Thu hồi quyền CONNECT mặc định từ PUBLIC đối với database hệ thống 'postgres'
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
EOSQL

create_service_db() {
    local db_name="$1"
    local user_name="$2"
    local user_password="$3"

    echo "Đang tạo database: $db_name với user: $user_name..."

    # 1. Tạo user và database với owner là user đó
    # 2. Thu hồi quyền CONNECT tới database từ PUBLIC (ngăn tất cả user khác truy cập)
    # 3. Chỉ cấp quyền CONNECT tới database cho đúng user sở hữu
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
        CREATE USER "$user_name" WITH PASSWORD '$user_password';
        CREATE DATABASE "$db_name" OWNER "$user_name";
        REVOKE CONNECT ON DATABASE "$db_name" FROM PUBLIC;
        GRANT CONNECT ON DATABASE "$db_name" TO "$user_name";
EOSQL

    # Cấp toàn quyền trên schema public trong database cho chính user đó
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db_name" <<-EOSQL
        GRANT ALL ON SCHEMA public TO "$user_name";
        ALTER SCHEMA public OWNER TO "$user_name";
EOSQL
}

create_service_db "${AUTH_DB_NAME:-auth_db}" "${AUTH_DB_USER:-auth_user}" "${AUTH_DB_PASSWORD}"
create_service_db "${HOTEL_DB_NAME:-hotel_db}" "${HOTEL_DB_USER:-hotel_user}" "${HOTEL_DB_PASSWORD}"
create_service_db "${BOOKING_DB_NAME:-booking_db}" "${BOOKING_DB_USER:-booking_user}" "${BOOKING_DB_PASSWORD}"
create_service_db "${PAYMENT_DB_NAME:-payment_db}" "${PAYMENT_DB_USER:-payment_user}" "${PAYMENT_DB_PASSWORD}"

echo "Khởi tạo 4 database và phân quyền hoàn tất thành công!"
