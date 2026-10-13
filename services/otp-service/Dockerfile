FROM python:3.12-slim

WORKDIR /app

# Cài đặt thư viện redis
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Sao chép mã nguồn ứng dụng
COPY . .

EXPOSE 8005

CMD ["python", "-u", "main.py"]
