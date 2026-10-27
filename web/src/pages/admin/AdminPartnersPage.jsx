import { useState } from 'react';
import { api } from '../../api.js';
import { Alert, Button, Card, Input } from '../../components/ui.jsx';
import { isValidPhone } from '../../utils/format.js';

// Form tạo tài khoản partner cho ADMIN: hiển thị lỗi USERNAME_EXISTS,
// EMAIL_EXISTS theo từng trường cụ thể.
export default function AdminPartnersPage() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');

  const [usernameError, setUsernameError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [formError, setFormError] = useState('');
  const [createdPartner, setCreatedPartner] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setUsernameError('');
    setEmailError('');
    setFormError('');
    setCreatedPartner(null);

    // Kiểm tra sơ bộ client-side
    const u = username.trim();
    const p = password;
    const fn = fullName.trim();
    const ph = phone.trim();
    const em = email.trim();

    if (!u || u.length < 3 || u.length > 50 || !/^[a-zA-Z0-9_]+$/.test(u)) {
      setUsernameError('Tên đăng nhập từ 3-50 ký tự (chỉ gồm chữ cái, chữ số và dấu gạch dưới _)');
      return;
    }
    if (!p || p.length < 6) {
      setFormError('Mật khẩu phải từ 6 ký tự trở lên');
      return;
    }
    if (!fn || fn.length > 100) {
      setFormError('Họ tên đối tác từ 1 đến 100 ký tự');
      return;
    }
    if (!isValidPhone(ph)) {
      setFormError('Số điện thoại phải gồm 9-11 chữ số');
      return;
    }
    if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      setEmailError('Địa chỉ email không đúng định dạng');
      return;
    }

    setSubmitting(true);
    try {
      const data = await api.createPartner({
        username: u,
        password: p,
        fullName: fn,
        phone: ph,
        email: em,
      });
      setCreatedPartner(data);
      // Reset form
      setUsername('');
      setPassword('');
      setFullName('');
      setPhone('');
      setEmail('');
    } catch (err) {
      if (err.code === 'USERNAME_EXISTS') {
        setUsernameError('Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên khác.');
      } else if (err.code === 'EMAIL_EXISTS') {
        setEmailError('Địa chỉ email này đã được sử dụng cho tài khoản khác.');
      } else {
        setFormError(err.message || 'Không thể tạo tài khoản đối tác.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-slate-800">Tạo tài khoản đối tác mới</h1>
        <p className="mt-1 text-sm text-slate-500">
          Cấp tài khoản PARTNER để đối tác đăng nhập quản lý khách sạn và phòng
        </p>
      </div>

      {createdPartner && (
        <div className="mb-6">
          <Alert kind="success">
            <div>
              <p className="font-semibold">Tạo tài khoản đối tác thành công!</p>
              <ul className="mt-2 space-y-1 text-xs">
                <li>ID: <b>#{createdPartner.id}</b></li>
                <li>Tên đăng nhập: <b>{createdPartner.username}</b></li>
                <li>Họ tên: <b>{createdPartner.fullName}</b></li>
                <li>Email: <b>{createdPartner.email}</b></li>
                <li>Vai trò: <b>{createdPartner.role}</b></li>
              </ul>
            </div>
          </Alert>
        </div>
      )}

      {formError && (
        <div className="mb-4">
          <Alert kind="error">{formError}</Alert>
        </div>
      )}

      <Card className="p-6">
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            label="Tên đăng nhập (username) *"
            id="pUsername"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (usernameError) setUsernameError('');
            }}
            placeholder="VD: partner_danang"
            error={usernameError}
            required
          />
          {usernameError && <p className="-mt-3 text-xs text-red-600">{usernameError}</p>}

          <Input
            label="Mật khẩu *"
            id="pPassword"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Tối thiểu 6 ký tự"
            required
          />

          <Input
            label="Họ tên đối tác / Tên doanh nghiệp *"
            id="pFullName"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="VD: Công ty TNHH Khách Sạn Á Châu"
            required
          />

          <Input
            label="Số điện thoại *"
            id="pPhone"
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^0-9]/g, ''))}
            placeholder="VD: 0901234567 (9-11 chữ số)"
            required
          />

          <Input
            label="Địa chỉ email *"
            id="pEmail"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailError) setEmailError('');
            }}
            placeholder="VD: contact@hotelachau.com"
            error={emailError}
            required
          />
          {emailError && <p className="-mt-3 text-xs text-red-600">{emailError}</p>}

          <div className="pt-2">
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Đang tạo tài khoản...' : 'Tạo đối tác (POST /api/admin/partners)'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
