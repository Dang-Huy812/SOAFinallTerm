import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { homePathForRole, useAuth } from '../auth.jsx';
import { Alert, Button, Card, Input } from '../components/ui.jsx';

export default function LoginPage() {
  const { token, user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isExpired = new URLSearchParams(location.search).get('expired') === '1';

  // Đã đăng nhập thì vào thẳng trang chủ của role
  if (token) {
    return <Navigate to={homePathForRole(user && user.role)} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Vui lòng nhập tên đăng nhập và mật khẩu');
      return;
    }
    setSubmitting(true);
    try {
      const user = await login(username.trim(), password);
      // Điều hướng theo role; ưu tiên quay lại trang người dùng định vào trước đó
      const from = location.state && location.state.from;
      navigate(from || homePathForRole(user.role), { replace: true });
    } catch (err) {
      setError(err.message || 'Đăng nhập thất bại');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <Card className="w-full max-w-md p-8">
        <h1 className="mb-1 text-2xl font-bold text-slate-800">Đặt phòng khách sạn</h1>
        <p className="mb-6 text-sm text-slate-500">Đăng nhập để tìm phòng, quản lý khách sạn hoặc duyệt hồ sơ.</p>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            label="Tên đăng nhập"
            id="username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <Input
            label="Mật khẩu"
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
  );
}
