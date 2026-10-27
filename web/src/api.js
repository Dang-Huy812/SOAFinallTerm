// Module DUY NHẤT gọi API của toàn ứng dụng.
// Mọi fetch phải đi qua đây: tự gắn Authorization: Bearer, timeout 20 giây,
// đọc lỗi chuẩn {"error", "code", "details"} của api-contract.md, và khi gặp
// 401 thì xoá token rồi đưa người dùng về trang đăng nhập.

const TIMEOUT_MS = 20000;
const TOKEN_KEY = 'hb_token';
const USER_KEY = 'hb_user';

export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getUser() {
  try {
    return JSON.parse(sessionStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
}

export function saveSession(token, user) {
  sessionStorage.setItem(TOKEN_KEY, token);
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
}

// Tạo đối tượng lỗi chuẩn để các trang hiển thị thông điệp tiếng Việt
function makeApiError(status, error, code, details) {
  const err = new Error(error || 'Đã xảy ra lỗi không xác định');
  err.status = status;
  err.code = code || 'UNKNOWN';
  err.details = details || {};
  err.isNetworkOr503 =
    status === 0 ||
    status === 503 ||
    code === 'NETWORK_ERROR' ||
    code === 'TIMEOUT' ||
    code === 'SERVICE_UNAVAILABLE';
  return err;
}

// Khi gặp 401: token thiếu/sai/hết hạn -> xoá phiên và về trang đăng nhập có thông báo.
// Tránh tự chuyển hướng nếu đang ở trang login (ví dụ sai mật khẩu).
function handleUnauthorized() {
  clearSession();
  if (window.location.pathname !== '/login') {
    window.location.replace('/login?expired=1');
  }
}

// Gọi API. path là đường dẫn sau tiền tố /api, ví dụ '/auth/login'.
// Tuỳ chọn: method (mặc định GET), body (đối tượng -> JSON), auth (true: khi
// gặp 401 sẽ đăng xuất và về /login; truyền false cho chính request đăng nhập).
export async function apiFetch(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') {
      throw makeApiError(0, 'Hết thời gian chờ phản hồi từ máy chủ (20 giây). Vui lòng thử lại.', 'TIMEOUT');
    }
    throw makeApiError(0, 'Mất kết nối mạng hoặc không thể tới máy chủ. Vui lòng kiểm tra lại đường truyền.', 'NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }

  // Đọc body JSON (có thể rỗng với một số mã trạng thái)
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    if (res.status === 401 && auth) {
      handleUnauthorized();
    }
    const defaultMsg =
      res.status === 503
        ? 'Dịch vụ tạm thời quá tải hoặc đang bảo trì (503). Vui lòng bấm thử lại.'
        : data && data.error;
    const code = (data && data.code) || (res.status === 503 ? 'SERVICE_UNAVAILABLE' : 'UNKNOWN');
    throw makeApiError(res.status, defaultMsg, code, data && data.details);
  }

  return data;
}

// ----- Các hàm gọi API cụ thể (tất cả đều đi qua apiFetch ở trên) -----

// Nối tham số query, bỏ qua giá trị rỗng/undefined
function qs(params) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') search.set(k, v);
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

export const api = {
  // auth
  login: (username, password) =>
    apiFetch('/auth/login', { method: 'POST', body: { username, password }, auth: false }),
  getMe: () => apiFetch('/users/me'),

  // khách sạn (công khai)
  listHotels: ({ city, checkIn, checkOut, guests } = {}) =>
    apiFetch(`/hotels${qs({ city, checkIn, checkOut, guests })}`),
  getHotel: (id) => apiFetch(`/hotels/${id}`),
  getRoomTypes: (id, { checkIn, checkOut } = {}) =>
    apiFetch(`/hotels/${id}/room-types${qs({ checkIn, checkOut })}`),

  // booking (GUEST)
  createBooking: (body) => apiFetch('/bookings', { method: 'POST', body }),
  getBookings: (status) => apiFetch(`/bookings${qs({ status })}`),
  getBooking: (id) => apiFetch(`/bookings/${id}`),
  confirmBooking: (id) => apiFetch(`/bookings/${id}/confirm`, { method: 'POST' }),
  verifyOtp: (id, otp) => apiFetch(`/bookings/${id}/verify-otp`, { method: 'POST', body: { otp } }),
  cancelBooking: (id) => apiFetch(`/bookings/${id}/cancel`, { method: 'POST' }),

  // ví (payment)
  getWallet: () => apiFetch('/wallet'),
  getTransactions: (limit = 20, offset = 0) =>
    apiFetch(`/wallet/transactions${qs({ limit, offset })}`),
  topup: (amount) => apiFetch('/wallet/topup', { method: 'POST', body: { amount } }),

  // partner
  getPartnerHotels: () => apiFetch('/partner/hotels'),
  createPartnerHotel: (body) => apiFetch('/partner/hotels', { method: 'POST', body }),
  updatePartnerHotel: (id, body) => apiFetch(`/partner/hotels/${id}`, { method: 'PUT', body }),
  createPartnerRoomType: (hotelId, body) =>
    apiFetch(`/partner/hotels/${hotelId}/room-types`, { method: 'POST', body }),
  updatePartnerRoomType: (roomTypeId, body) =>
    apiFetch(`/partner/room-types/${roomTypeId}`, { method: 'PUT', body }),
  getPartnerHotelBookings: (hotelId, status) =>
    apiFetch(`/partner/hotels/${hotelId}/bookings${qs({ status })}`),

  // admin
  getAdminHotels: (status) => apiFetch(`/admin/hotels${qs({ status })}`),
  updateHotelStatus: (id, { status, rejectReason }) =>
    apiFetch(`/admin/hotels/${id}/status`, {
      method: 'PATCH',
      body: rejectReason !== undefined ? { status, rejectReason } : { status },
    }),
  createPartner: (body) => apiFetch('/admin/partners', { method: 'POST', body }),
  getAdminBookings: ({ status, hotelId } = {}) =>
    apiFetch(`/admin/bookings${qs({ status, hotelId })}`),
};
