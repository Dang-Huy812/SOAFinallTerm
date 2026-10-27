// Định dạng và tính toán dùng chung cho luồng GUEST.

// Tiền VND: số nguyên có dấu chấm ngăn cách nghìn
export function formatVND(amount) {
  if (amount === null || amount === undefined) return '-';
  return `${amount.toLocaleString('vi-VN')} ₫`;
}

// Ngày ISO "YYYY-MM-DD" -> hiển thị dd/MM/yyyy
export function formatDate(isoDate) {
  if (!isoDate) return '-';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

// Thời điểm ISO -> dd/MM/yyyy HH:mm theo giờ máy
export function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Ngày hôm nay theo giờ máy, dạng YYYY-MM-DD (dùng so sánh với input date)
export function todayISO() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

// Số đêm giữa hai ngày "YYYY-MM-DD": khoảng ở là [checkIn, checkOut)
export function calcNights(checkIn, checkOut) {
  return Math.round((new Date(checkOut) - new Date(checkIn)) / 86400000);
}

// Kiểm tra khoảng ngày hợp lệ theo nghiệp vụ: không quá khứ, checkOut sau
// checkIn, tối đa 30 đêm. Trả chuỗi lỗi tiếng Việt hoặc null.
export function validateStay(checkIn, checkOut) {
  if (!checkIn || !checkOut) return 'Vui lòng chọn ngày nhận và trả phòng';
  if (checkIn < todayISO()) return 'Ngày nhận phòng không thể ở trong quá khứ';
  if (checkOut <= checkIn) return 'Ngày trả phòng phải sau ngày nhận phòng';
  if (calcNights(checkIn, checkOut) > 30) return 'Thời gian lưu trú tối đa 30 đêm';
  return null;
}

// SĐT hợp lệ: 9-11 chữ số (theo api-contract.md)
export function isValidPhone(phone) {
  return /^[0-9]{9,11}$/.test(phone);
}

// Chính sách hoàn tiền khi huỷ: mốc là 14:00 giờ Việt Nam ngày nhận phòng.
// Còn >= 48 giờ đến mốc: hoàn 100%; ít hơn: hoàn 50% (làm tròn xuống).
export function refundInfo(checkIn, totalAmount, now = new Date()) {
  const deadline = new Date(`${checkIn}T14:00:00+07:00`);
  const hoursLeft = (deadline.getTime() - now.getTime()) / 3600000;
  const percent = hoursLeft >= 48 ? 100 : 50;
  return {
    percent,
    amount: Math.floor((totalAmount * percent) / 100),
    hoursLeft,
    deadline,
  };
}
