import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Layout from './components/Layout.jsx';
import { RequireAuth, RequireRole } from './components/guards.jsx';
import LoginPage from './pages/LoginPage.jsx';
import PlaceholderPage from './pages/PlaceholderPage.jsx';
import SearchPage from './pages/guest/SearchPage.jsx';
import HotelDetailPage from './pages/guest/HotelDetailPage.jsx';
import BookingPage from './pages/guest/BookingPage.jsx';
import PaymentPage from './pages/guest/PaymentPage.jsx';
import MyBookingsPage from './pages/guest/MyBookingsPage.jsx';
import WalletPage from './pages/guest/WalletPage.jsx';
import PartnerHotelsPage from './pages/partner/PartnerHotelsPage.jsx';
import PartnerRoomTypesPage from './pages/partner/PartnerRoomTypesPage.jsx';
import PartnerBookingsPage from './pages/partner/PartnerBookingsPage.jsx';
import AdminHotelsPage from './pages/admin/AdminHotelsPage.jsx';
import AdminPartnersPage from './pages/admin/AdminPartnersPage.jsx';
import AdminBookingsPage from './pages/admin/AdminBookingsPage.jsx';

function NotFoundPage() {
  return <PlaceholderPage title="Không tìm thấy trang" description="Đường dẫn bạn truy cập không tồn tại." />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          {/* Các trang yêu cầu đăng nhập, dùng chung bố cục có thanh điều hướng */}
        <Route element={<RequireAuth />}>
          <Route element={<Layout />}>
            {/* GUEST */}
            <Route element={<RequireRole roles={['GUEST']} />}>
              <Route path="/" element={<SearchPage />} />
              <Route path="/hotels/:hotelId" element={<HotelDetailPage />} />
              <Route path="/hotels/:hotelId/book/:roomTypeId" element={<BookingPage />} />
              <Route path="/bookings" element={<MyBookingsPage />} />
              <Route path="/bookings/:bookingId/pay" element={<PaymentPage />} />
              <Route path="/wallet" element={<WalletPage />} />
            </Route>

            {/* PARTNER */}
            <Route element={<RequireRole roles={['PARTNER']} />}>
              <Route path="/partner/hotels" element={<PartnerHotelsPage />} />
              <Route path="/partner/hotels/:hotelId/room-types" element={<PartnerRoomTypesPage />} />
              <Route path="/partner/hotels/:hotelId/bookings" element={<PartnerBookingsPage />} />
            </Route>

            {/* ADMIN */}
            <Route element={<RequireRole roles={['ADMIN']} />}>
              <Route path="/admin/hotels" element={<AdminHotelsPage />} />
              <Route path="/admin/partners" element={<AdminPartnersPage />} />
              <Route path="/admin/bookings" element={<AdminBookingsPage />} />
            </Route>
          </Route>
        </Route>

        <Route path="/404" element={<NotFoundPage />} />
        <Route path="*" element={<Navigate to="/404" replace />} />
      </Routes>
    </AuthProvider>
  </ErrorBoundary>
  );
}
