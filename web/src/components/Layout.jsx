import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '../auth.jsx';
import { Button } from './ui.jsx';

const NAV_BY_ROLE = {
  GUEST: [
    { to: '/', label: 'Tìm phòng', end: true },
    { to: '/bookings', label: 'Booking của tôi' },
    { to: '/wallet', label: 'Ví của tôi' },
  ],
  PARTNER: [{ to: '/partner/hotels', label: 'Khách sạn của tôi' }],
  ADMIN: [
    { to: '/admin/hotels', label: 'Duyệt khách sạn' },
    { to: '/admin/bookings', label: 'Tất cả booking' },
    { to: '/admin/partners', label: 'Tạo đối tác' },
  ],
};

const ROLE_LABELS = { GUEST: 'Khách', PARTNER: 'Đối tác', ADMIN: 'Quản trị' };

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const items = NAV_BY_ROLE[user.role] || [];

  function handleLogout() {
    setMenuOpen(false);
    logout();
    navigate('/login');
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-text">
      <header className="sticky top-0 z-40 border-b border-primary/10 bg-surface/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-8">
            <Link
              to={homePathForRole(user.role)}
              className="flex items-center gap-2 text-lg font-bold text-primary transition-colors hover:text-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="inline-block h-3 w-3 rounded-full bg-sun" aria-hidden="true" />
              <span>KS Booking</span>
            </Link>

            <nav aria-label="Điều hướng chính" className="hidden items-center gap-2 md:flex">
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `rounded-full px-4 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      isActive
                        ? 'bg-primary-soft text-primary'
                        : 'text-muted hover:bg-background hover:text-text'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="hidden items-center gap-3 md:flex">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-semibold text-text">{user.fullName}</span>
              <span className="rounded-full bg-sun px-2.5 py-0.5 text-xs font-semibold text-text">
                {ROLE_LABELS[user.role] || user.role}
              </span>
            </div>
            <Button variant="secondary" className="!px-4 !py-1.5 !text-xs" onClick={handleLogout}>
              Đăng xuất
            </Button>
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'}
            className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-surface px-3.5 py-1.5 text-xs font-semibold text-text md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span>{menuOpen ? 'Đóng' : 'Menu'}</span>
            <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
          </button>
        </div>

        {menuOpen && (
          <div className="border-t border-primary/10 bg-surface px-4 py-4 md:hidden">
            <nav aria-label="Điều hướng di động" className="flex flex-col space-y-1">
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) =>
                    `rounded-input px-3.5 py-2.5 text-sm font-semibold ${
                      isActive
                        ? 'bg-primary-soft text-primary'
                        : 'text-muted hover:bg-background hover:text-text'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
            <div className="mt-4 flex items-center justify-between border-t border-primary/10 pt-4">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-text">{user.fullName}</span>
                <span className="rounded-full bg-sun px-2 py-0.5 text-xs font-semibold text-text">
                  {ROLE_LABELS[user.role] || user.role}
                </span>
              </div>
              <Button variant="secondary" className="!px-3.5 !py-1.5 !text-xs" onClick={handleLogout}>
                Đăng xuất
              </Button>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>

      <footer className="border-t border-primary/10 bg-surface/80">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 py-5 text-xs text-muted sm:flex-row sm:items-center sm:px-6">
          <span className="font-bold text-primary">KS Booking</span>
          <span>Đặt phòng khách sạn trực tuyến · Thanh toán ví nội bộ</span>
        </div>
      </footer>
    </div>
  );
}
