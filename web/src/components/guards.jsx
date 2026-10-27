import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { homePathForRole, useAuth } from '../auth.jsx';

// Bảo vệ route: chưa đăng nhập thì về /login (lưu lại nơi đang đi để quay lại sau).
// Đây chỉ là bảo vệ tiện dụng phía giao diện; phân quyền thật do backend đảm nhiệm.
export function RequireAuth() {
  const { token } = useAuth();
  const location = useLocation();
  if (!token) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  return <Outlet />;
}

// Giới hạn route theo danh sách role; sai role thì đưa về trang chủ của role đó.
export function RequireRole({ roles }) {
  const { user } = useAuth();
  if (!roles.includes(user.role)) {
    return <Navigate to={homePathForRole(user.role)} replace />;
  }
  return <Outlet />;
}
