import { createContext, useContext, useMemo, useState } from 'react';
import { apiFetch, clearSession, getToken, getUser, saveSession } from './api.js';

// Context lưu phiên đăng nhập; giá trị gốc đọc từ sessionStorage để F5 không mất.
const AuthContext = createContext(null);

// Trang chủ theo role: sau đăng nhập và khi bấm logo sẽ về đúng màn hình của role
export function homePathForRole(role) {
  if (role === 'PARTNER') return '/partner/hotels';
  if (role === 'ADMIN') return '/admin/hotels';
  return '/'; // GUEST: trang tìm phòng
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(getToken());
  const [user, setUser] = useState(getUser());

  const value = useMemo(() => {
    async function login(username, password) {
      // auth: false vì lỗi 401 của chính trang đăng nhập (sai mật khẩu)
      // chỉ hiển thị thông điệp, không cần đăng xuất
      const data = await apiFetch('/auth/login', {
        method: 'POST',
        body: { username, password },
        auth: false,
      });
      saveSession(data.token, data.user);
      setToken(data.token);
      setUser(data.user);
      return data.user;
    }

    function logout() {
      clearSession();
      setToken(null);
      setUser(null);
    }

    return { token, user, login, logout };
  }, [token, user]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
