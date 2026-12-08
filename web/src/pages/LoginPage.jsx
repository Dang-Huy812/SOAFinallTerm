import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '../auth.jsx';
import CityArt from '../components/CityArt.jsx';
import { Alert, Button, Card, Input } from '../components/ui.jsx';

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
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#E0F2FE] via-background to-[#CCFBF1] px-4 py-10">
      <div className="grid w-full max-w-4xl grid-cols-1 items-center gap-8 lg:grid-cols-12">
        {/* Tranh biển bên cạnh */}
        <div className="animate-fade-in space-y-5 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full bg-sun px-3.5 py-1 text-xs font-bold text-text">
            <span>KS Booking</span>
            <span>·</span>
            <span>Đặt phòng trực tuyến</span>
          </div>
          <h1 className="text-3xl font-bold leading-tight text-text sm:text-4xl">
            Khởi đầu kỳ nghỉ nhẹ nhàng và rõ ràng
          </h1>
          <p className="text-sm leading-relaxed text-muted sm:text-base">
            Tìm khách sạn phù hợp, giữ phòng nhanh chóng và thanh toán an toàn qua ví nội bộ.
          </p>
          <CityArt city="Đà Nẵng" hotelId={2} className="h-56 w-full shadow-soft sm:h-64" />
        </div>

        {/* Thẻ form nổi */}
        <div className="animate-fade-in lg:col-span-6">
          <Card className="p-6 shadow-soft-lg sm:p-8">
            <h2 className="text-2xl font-bold text-text">Đăng nhập</h2>
            <p className="mt-1 text-sm text-muted">
              Nhập tài khoản để đặt phòng, quản lý khách sạn hoặc duyệt hồ sơ.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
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
          </Card>
        </div>
      </div>
    </div>
  );
}
