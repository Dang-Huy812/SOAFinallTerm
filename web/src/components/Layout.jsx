import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '../auth.jsx';
import { Button } from './ui.jsx';

// Mục điều hướng theo role; phân quyền thật do backend đảm nhiệm,
// menu chỉ để tiện dụng (giấu link của role khác).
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
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <header className="sticky top-0 z-40 border-b border-ink/15 bg-ivory/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-8">
            <Link
              to={homePathForRole(user.role)}
              className="font-serif text-xl font-semibold tracking-tight text-ink transition-colors hover:text-lacquer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer"
            >
              KS Booking
            </Link>

            <nav aria-label="Điều hướng chính" className="hidden items-center gap-6 md:flex">
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `relative py-5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer ${
                      isActive
                        ? 'text-ink after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-lacquer'
                        : 'text-ash hover:text-ink'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="hidden items-center gap-4 md:flex">
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium text-ink">{user.fullName}</span>
              <span className="rounded-[2px] border border-brass/50 bg-paper px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ash">
                {ROLE_LABELS[user.role] || user.role}
              </span>
            </div>
            <Button variant="secondary" className="!px-3.5 !py-1.5 !text-xs" onClick={handleLogout}>
              Đăng xuất
            </Button>
          </div>

          {/* Nút menu gọn trên mobile */}
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'}
            className="inline-flex items-center gap-2 rounded-[2px] border border-ink/20 bg-paper px-3 py-1.5 text-xs font-medium uppercase tracking-wider text-ink md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer"
          >
            <span>{menuOpen ? 'Đóng' : 'Menu'}</span>
            <span aria-hidden="true">{menuOpen ? '✕' : '☰'}</span>
          </button>
        </div>

        {/* Ngăn kéo menu trên mobile */}
        {menuOpen && (
          <div className="border-t border-ink/15 bg-ivory px-4 py-4 md:hidden">
            <nav aria-label="Điều hướng di động" className="flex flex-col space-y-1">
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMenuOpen(false)}
                  className={({ isActive }) =>
                    `border-l-2 px-3 py-2.5 text-sm font-medium ${
                      isActive
                        ? 'border-lacquer bg-paper text-ink'
                        : 'border-transparent text-ash hover:bg-paper/60 hover:text-ink'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
            <div className="mt-4 flex items-center justify-between border-t border-ink/15 pt-4">
              <div className="text-sm">
                <span className="font-medium text-ink">{user.fullName}</span>
                <span className="ml-2 rounded-[2px] border border-brass/50 bg-paper px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-ash">
                  {ROLE_LABELS[user.role] || user.role}
                </span>
              </div>
              <Button variant="secondary" className="!px-3 !py-1.5 !text-xs" onClick={handleLogout}>
                Đăng xuất
              </Button>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>

      <footer className="border-t border-ink/15 bg-ivory/70">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 py-5 text-xs text-ash sm:flex-row sm:items-center sm:px-6">
          <span className="font-serif text-sm text-ink">KS Booking</span>
          <span>Lưu trú &amp; Lữ hành Đông Dương · Thanh toán ví nội bộ</span>
        </div>
      </footer>
    </div>
  );
}
