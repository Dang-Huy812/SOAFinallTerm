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
  const items = NAV_BY_ROLE[user.role] || [];

  function handleLogout() {
    logout();
    navigate('/login');
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link to={homePathForRole(user.role)} className="text-lg font-bold text-primary-600">
            KS Booking
          </Link>
          <nav className="flex flex-1 flex-wrap gap-1">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-1.5 text-sm font-medium ${
                    isActive ? 'bg-primary-50 text-primary-700' : 'text-slate-600 hover:bg-slate-100'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-600">
              {user.fullName} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{ROLE_LABELS[user.role] || user.role}</span>
            </span>
            <Button variant="secondary" onClick={handleLogout}>
              Đăng xuất
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
