import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { RequireAuth, RequireRole } from './components/guards.jsx';
import LoginPage from './pages/LoginPage.jsx';
import PlaceholderPage from './pages/PlaceholderPage.jsx';

function NotFoundPage() {
  return <PlaceholderPage title="Không tìm thấy trang" description="Đường dẫn bạn truy cập không tồn tại." />;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />

        {/* Các trang yêu cầu đăng nhập, dùng chung bố cục có thanh điều hướng */}
        <Route element={<RequireAuth />}>
          <Route element={<Layout />}>
            {/* GUEST */}
            <Route element={<RequireRole roles={['GUEST']} />}>
              <Route path="/" element={<PlaceholderPage title="Tìm phòng" />} />
              <Route path="/bookings" element={<PlaceholderPage title="Booking của tôi" />} />
              <Route path="/wallet" element={<PlaceholderPage title="Ví của tôi" />} />
            </Route>

            {/* PARTNER */}
            <Route element={<RequireRole roles={['PARTNER']} />}>
              <Route path="/partner/hotels" element={<PlaceholderPage title="Khách sạn của tôi" />} />
            </Route>

            {/* ADMIN */}
            <Route element={<RequireRole roles={['ADMIN']} />}>
              <Route path="/admin/hotels" element={<PlaceholderPage title="Duyệt khách sạn" />} />
              <Route path="/admin/bookings" element={<PlaceholderPage title="Tất cả booking" />} />
            </Route>
          </Route>
        </Route>

        <Route path="/404" element={<NotFoundPage />} />
        <Route path="*" element={<Navigate to="/404" replace />} />
      </Routes>
    </AuthProvider>
  );
}
