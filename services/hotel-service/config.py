import os

PORT = int(os.getenv("PORT", "8002"))
DB_HOST = os.getenv("DB_HOST", "postgres")
DB_PORT = int(os.getenv("DB_PORT", "5432"))
DB_USER = os.getenv("DB_USER", "hotel_user")
DB_PASSWORD = os.getenv("DB_PASSWORD", "")
DB_NAME = os.getenv("DB_NAME", "hotel_db")
INTERNAL_KEY = os.getenv("INTERNAL_KEY", "")
BOOKING_URL = os.getenv("BOOKING_URL", "http://booking-service:8003")
