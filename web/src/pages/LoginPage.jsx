import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '../auth.jsx';
import CityArt from '../components/CityArt.jsx';
import { Alert, Button, Input } from '../components/ui.jsx';

export default function LoginPage() {
  const { token, user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const isExpired = new URLSearchParams(location.search).get('expired') === '1';

  // Đã đăng nhập thì vào thẳng trang chủ của role
  if (token) {
    return <Navigate to={homePathForRole(user && user.role)} replace />;
  }

  const usernameError = !username.trim() ? 'Vui lòng nhập tên đăng nhập' : '';
  const passwordError = !password ? 'Vui lòng nhập mật khẩu' : '';

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitted(true);
    setError('');
    if (usernameError || passwordError) {
      setError('Vui lòng nhập tên đăng nhập và mật khẩu');
      return;
    }
    setSubmitting(true);
    try {
      const loggedInUser = await login(username.trim(), password);
      const from = location.state && location.state.from;
      navigate(from || homePathForRole(loggedInUser.role), { replace: true });
    } catch (err) {
      setError(err.message || 'Đăng nhập thất bại');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid min-h-screen grid-cols-1 bg-paper lg:grid-cols-12">
      {/* Cột trái: Tranh minh hoạ lớn và câu dẫn */}
      <div className="relative flex flex-col justify-between border-b border-ink/15 bg-ivory p-6 sm:p-10 lg:col-span-7 lg:border-b-0 lg:border-r lg:p-14">
        <div className="flex items-center justify-between">
          <span className="font-serif text-xl font-semibold tracking-tight text-ink">KS Booking</span>
          <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ash">
            Tạp chí Lữ hành
          </span>
        </div>

        <div className="my-8 animate-editorial-in lg:my-0">
          <div className="mx-auto max-w-xl">
            <CityArt city="Đà Nẵng" hotelId={2} variant="arch" className="h-56 w-full sm:h-72 lg:h-80" />
            <div className="mt-6 border-l-2 border-brass pl-4">
              <p className="font-serif text-lg italic leading-relaxed text-ink sm:text-2xl">
                “Mỗi chuyến đi là một trang giấy mới — lưu giữ dấu chân qua những miền đất Việt.”
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-ink/15 pt-4 text-xs text-ash">
          <span>Hà Nội · Đà Nẵng · TP. Hồ Chí Minh</span>
          <span className="uppercase tracking-[0.14em]">Số phát hành thường niên</span>
        </div>
      </div>

      {/* Cột phải: Form đăng nhập tối giản */}
      <div className="flex items-center justify-center bg-paper px-5 py-10 sm:px-10 lg:col-span-5">
        <div className="w-full max-w-sm animate-editorial-in">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
            Chào mừng trở lại
          </p>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            Đăng nhập
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ash">
            Truy cập hệ thống để tìm phòng, quản lý khách sạn hoặc duyệt hồ sơ lưu trú.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5" noValidate>
            <Input
              label="Tên đăng nhập"
              id="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              error={usernameError}
              showError={submitted}
              placeholder="VD: guest1"
            />
            <Input
              label="Mật khẩu"
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={passwordError}
              showError={submitted}
              placeholder="••••••••"
            />

            {isExpired && !error && (
              <Alert kind="info">
                Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.
              </Alert>
            )}
            {error && <Alert kind="error">{error}</Alert>}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Đang đăng nhập...' : 'Đăng nhập'}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
