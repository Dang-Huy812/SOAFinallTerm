"""
Module kết nối cơ sở dữ liệu PostgreSQL cho hotel-service (db.py)
Quy tắc: mỗi request mở một kết nối riêng và đóng lại (không dùng pool).
"""

import time
import logging
from pathlib import Path
import psycopg
from psycopg.rows import dict_row

import config

logger = logging.getLogger("hotel-service")


def get_connection():
    """Mở một kết nối PostgreSQL mới với dict_row factory"""
    return psycopg.connect(
        host=config.DB_HOST,
        port=config.DB_PORT,
        dbname=config.DB_NAME,
        user=config.DB_USER,
        password=config.DB_PASSWORD,
        row_factory=dict_row,
        autocommit=False
    )


def init_db(retries: int = 10, delay: int = 2):
    """
    Khởi tạo schema và seed data khi dịch vụ khởi động.
    Thực hiện thử kết nối lại nhiều lần phòng trường hợp Postgres chưa sẵn sàng.
    Idempotent: schema dùng CREATE TABLE IF NOT EXISTS, seed dùng ON CONFLICT DO NOTHING.
    """
    schema_path = Path(__file__).parent / "db" / "schema.sql"
    seed_path = Path(__file__).parent / "db" / "seed.sql"

    schema_sql = schema_path.read_text(encoding="utf-8")
    seed_sql = seed_path.read_text(encoding="utf-8")

    last_error = None
    for attempt in range(1, retries + 1):
        try:
            logger.info(f"Đang thử kết nối tới PostgreSQL (lần {attempt}/{retries})...")
            with get_connection() as conn:
                with conn.cursor() as cur:
                    logger.info("Đang thực thi schema.sql...")
                    cur.execute(schema_sql)
                    logger.info("Đang thực thi seed.sql...")
                    cur.execute(seed_sql)
                conn.commit()
            logger.info("Khởi tạo cơ sở dữ liệu hotel_db và seed data thành công!")
            return
        except Exception as e:
            last_error = e
            logger.warning(f"Kết nối DB lần {attempt} thất bại: {e}. Thử lại sau {delay}s...")
            time.sleep(delay)

    logger.error("Không thể kết nối và khởi tạo cơ sở dữ liệu sau nhiều lần thử.")
    raise RuntimeError(f"Database initialization failed: {last_error}")
