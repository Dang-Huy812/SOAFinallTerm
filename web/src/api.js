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
  return err;
}

// Khi gặp 401: token thiếu/sai/hết hạn -> xoá phiên và về trang đăng nhập.
// Tránh tự chuyển hướng nếu đang ở trang login (ví dụ sai mật khẩu).
function handleUnauthorized() {
  clearSession();
  if (window.location.pathname !== '/login') {
    window.location.replace('/login');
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
      throw makeApiError(0, 'Hết thời gian chờ máy chủ (20 giây), vui lòng thử lại', 'TIMEOUT');
    }
    throw makeApiError(0, 'Không thể kết nối tới máy chủ, vui lòng thử lại sau', 'NETWORK_ERROR');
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
    throw makeApiError(res.status, data && data.error, data && data.code, data && data.details);
  }

  return data;
}
