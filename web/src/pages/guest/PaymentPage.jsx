import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, Spinner } from '../../components/ui.jsx';
import useCountdown, { formatMMSS } from '../../hooks/useCountdown.js';
import { formatDate, formatVND } from '../../utils/format.js';

// Trang thanh toán: đồng hồ đếm ngược thời hạn giữ chỗ (10 phút), gửi OTP,
// xác nhận thanh toán và trang kết quả. Mỗi mã lỗi được xử lý riêng:
// OTP_INVALID (còn số lần thử), OTP_EXPIRED (cho gửi lại), OTP_LOCKED,
// HOLD_EXPIRED (về tìm phòng), INSUFFICIENT_BALANCE (đến nạp tiền),
// OTP_RESEND_TOO_SOON (đếm ngược 30 giây).
export default function PaymentPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();

  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // idle: chưa gửi OTP | sent: đã gửi, đang nhập | success: thanh toán xong
  const [phase, setPhase] = useState('idle');
  const [otp, setOtp] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState(null);
  const [resendAllowedAt, setResendAllowedAt] = useState(0); // epoch ms
  const [actionError, setActionError] = useState(null); // { code, message }
  const [holdExpired, setHoldExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const b = await api.getBooking(bookingId);
        setBooking(b);
      } catch (err) {
        setLoadError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [bookingId]);

  const hold = useCountdown(booking ? booking.holdExpiresAt : null);
  const holdGone = hold.has && hold.expired; // chỉ tin khi đã có mốc thật
  const otpLeft = useCountdown(otpExpiresAt);
  const resendLeft = useCountdown(resendAllowedAt || null);

  // Giữ chỗ hết hạn -> khoá mọi thao tác
  useEffect(() => {
    if (holdGone && booking && (booking.status === 'HOLD' || booking.status === 'OTP_SENT')) {
      setHoldExpired(true);
    }
  }, [holdGone, booking]);

  function handleActionError(err) {
    if (err.code === 'HOLD_EXPIRED') {
      setHoldExpired(true);
      setActionError({ code: err.code, message: 'Giữ chỗ đã hết hạn. Hãy đặt lại phòng.' });
    } else if (err.code === 'OTP_EXPIRED') {
      setActionError({ code: err.code, message: 'Mã OTP đã hết hạn. Vui lòng gửi lại mã mới.' });
    } else if (err.code === 'OTP_LOCKED') {
      setActionError({ code: err.code, message: `${err.message} Bạn có thể gửi mã mới sau 30 giây.` });
      setResendAllowedAt(Date.now() + 30 * 1000);
    } else if (err.code === 'OTP_RESEND_TOO_SOON') {
      const wait = (err.details && err.details.retryAfterSeconds) || 30;
      setActionError({ code: err.code, message: `Vui lòng đợi ${wait} giây trước khi gửi lại mã OTP.` });
      setResendAllowedAt(Date.now() + wait * 1000);
    } else if (err.code === 'INSUFFICIENT_BALANCE') {
      setActionError({ code: err.code, message: 'Số dư ví không đủ để thanh toán đơn này. Vui lòng nạp thêm.' });
    } else if (err.code === 'OTP_INVALID') {
      const left = err.details && err.details.remainingAttempts;
      setActionError({
        code: err.code,
        message: left != null ? `Mã OTP không đúng. Còn ${left} lần thử.` : err.message,
      });
    } else {
      setActionError({ code: err.code, message: err.message });
    }
  }

  async function sendOtp() {
    setBusy(true);
    setActionError(null);
    try {
      const d = await api.confirmBooking(bookingId);
      setBooking(d.booking);
      setSentTo(d.otp.sentTo);
      setOtpExpiresAt(Date.now() + d.otp.expiresInSeconds * 1000);
      setOtp('');
      setPhase('sent');
    } catch (err) {
      handleActionError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(e) {
    e.preventDefault();
    if (otp.length !== 6 || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const d = await api.verifyOtp(bookingId, otp);
      setResult({ booking: d.booking, payment: d.payment });
      setPhase('success');
    } catch (err) {
      handleActionError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Spinner label="Đang tải booking..." />;

  if (loadError) {
    return (
      <div className="space-y-4">
        <Alert kind="error">{loadError}</Alert>
        <Link to="/bookings" className="text-sm text-primary-600 hover:underline">← Về booking của tôi</Link>
      </div>
    );
  }

  // ---- Trang kết quả sau khi thanh toán thành công ----
  if (phase === 'success' && result) {
    return (
      <div className="mx-auto max-w-lg">
        <Card className="p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-green-100 text-2xl">✓</div>
          <h1 className="text-xl font-bold text-slate-800">Đặt phòng thành công!</h1>
          <p className="mt-1 text-sm text-slate-500">Email xác nhận đã được gửi tới hộp thư của bạn.</p>
          <dl className="mt-6 space-y-2 text-left text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Mã đặt phòng</dt><dd className="font-semibold">#{result.booking.id}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Khách sạn</dt><dd>{result.booking.hotelName}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Loại phòng</dt><dd>{result.booking.roomTypeName}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Thời gian</dt><dd>{formatDate(result.booking.checkIn)} → {formatDate(result.booking.checkOut)} ({result.booking.nights} đêm)</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Tổng tiền đã trả</dt><dd className="font-semibold">{formatVND(result.booking.totalAmount)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-2"><dt className="text-slate-500">Số dư còn lại</dt><dd className="font-semibold text-primary-600">{formatVND(result.payment.balanceAfter)}</dd></div>
          </dl>
          <div className="mt-6 flex justify-center gap-3">
            <Link to="/bookings"><Button variant="secondary">Booking của tôi</Button></Link>
            <Link to="/"><Button>Tìm phòng tiếp</Button></Link>
          </div>
        </Card>
      </div>
    );
  }

  // ---- Booking không còn ở trạng thái giữ chỗ ----
  if (booking.status === 'CONFIRMED') {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-lg font-bold text-slate-800">Booking #{booking.id} đã được xác nhận và thanh toán.</h1>
        <Link to="/bookings" className="mt-4 inline-block text-sm text-primary-600 hover:underline">Xem booking của tôi</Link>
      </Card>
    );
  }
  if (['CANCELLED', 'EXPIRED', 'FAILED'].includes(booking.status)) {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-lg font-bold text-slate-800">Booking #{booking.id} đã ở trạng thái {booking.status}, không thể thanh toán.</h1>
        <Link to="/" className="mt-4 inline-block text-sm text-primary-600 hover:underline">Về trang tìm phòng</Link>
      </Card>
    );
  }

  const isOtpSent = phase === 'sent' || booking.status === 'OTP_SENT';

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Link to="/bookings" className="inline-block text-sm text-primary-600 hover:underline">← Về booking của tôi</Link>
      <h1 className="text-xl font-bold text-slate-800">Thanh toán booking #{booking.id}</h1>

      {/* Tóm tắt + đồng hồ giữ chỗ */}
      <Card className="p-5">
        <div className="flex items-start justify-between gap-4">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between gap-6"><dt className="text-slate-500">Khách sạn</dt><dd className="font-medium">{booking.hotelName}</dd></div>
            <div className="flex justify-between gap-6"><dt className="text-slate-500">Loại phòng</dt><dd>{booking.roomTypeName}</dd></div>
            <div className="flex justify-between gap-6"><dt className="text-slate-500">Thời gian</dt><dd>{formatDate(booking.checkIn)} → {formatDate(booking.checkOut)}</dd></div>
            <div className="flex justify-between gap-6"><dt className="text-slate-500">Khách</dt><dd>{booking.guestName} · {booking.guestPhone}</dd></div>
            <div className="flex justify-between gap-6 border-t border-slate-200 pt-1"><dt className="text-slate-500">Tổng tiền</dt><dd className="font-bold text-primary-600">{formatVND(booking.totalAmount)}</dd></div>
          </dl>
        </div>
        {!holdExpired ? (
          <div className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-700">
            Chỗ giữ còn hiệu lực trong{' '}
            <span className="font-mono text-base font-bold">{hold.has ? formatMMSS(hold.seconds) : '--:--'}</span>{' '}
            — hãy hoàn tất thanh toán trước khi hết hạn.
          </div>
        ) : (
          <div className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">Giữ chỗ đã hết hạn.</div>
        )}
      </Card>

      {actionError && (
        <Alert kind="error">
          <div className="space-y-3">
            <p>{actionError.message}</p>
            {actionError.code === 'INSUFFICIENT_BALANCE' && (
              <Button onClick={() => navigate('/wallet')}>Đến trang nạp tiền</Button>
            )}
            {actionError.code === 'HOLD_EXPIRED' && (
              <Button onClick={() => navigate('/')}>Về trang tìm phòng</Button>
            )}
          </div>
        </Alert>
      )}

      {holdExpired ? (
        <Card className="p-8 text-center">
          <p className="text-sm text-slate-600">Thời hạn giữ chỗ đã kết thúc, booking này sẽ tự động chuyển sang trạng thái EXPIRED.</p>
          <Button className="mt-4" onClick={() => navigate('/')}>Quay lại tìm phòng</Button>
        </Card>
      ) : !isOtpSent ? (
        <Card className="p-5 text-center">
          <p className="text-sm text-slate-600">Bước tiếp theo: chúng tôi sẽ gửi mã OTP 6 chữ số vào email của bạn để xác nhận thanh toán {formatVND(booking.totalAmount)}.</p>
          <Button className="mt-4 w-full" onClick={sendOtp} disabled={busy}>
            {busy ? 'Đang gửi...' : 'Gửi mã OTP'}
          </Button>
        </Card>
      ) : (
        <Card className="p-5">
          <div className="mb-4 text-sm">
            <p className="text-slate-600">
              Mã OTP đã gửi tới <span className="font-medium">{sentTo || 'email của bạn'}</span>
              {otpExpiresAt && otpLeft.has && !otpLeft.expired && (
                <> · hiệu lực còn <span className="font-mono font-bold">{formatMMSS(otpLeft.seconds)}</span></>
              )}
              {otpExpiresAt && otpLeft.has && otpLeft.expired && <span className="text-red-600"> · mã đã hết hiệu lực</span>}
            </p>
          </div>
          <form onSubmit={submitOtp} className="space-y-4" noValidate>
            <div>
              <label htmlFor="otp" className="mb-1 block text-sm font-medium text-slate-700">Nhập mã OTP (6 chữ số)</label>
              <input
                id="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                className="block w-full rounded-lg border border-slate-300 px-4 py-3 text-center font-mono text-2xl tracking-[0.5em] outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
                placeholder="••••••"
              />
            </div>
            <Button type="submit" className="w-full" disabled={otp.length !== 6 || busy}>
              {busy ? 'Đang xác nhận...' : 'Xác nhận thanh toán'}
            </Button>
          </form>
          <div className="mt-3 text-center">
            {resendAllowedAt > Date.now() ? (
              <span className="text-sm text-slate-400">
                Gửi lại mã sau <span className="font-mono">{resendLeft.has ? formatMMSS(resendLeft.seconds) : '00:30'}</span>
              </span>
            ) : (
              <button type="button" onClick={sendOtp} disabled={busy} className="text-sm text-primary-600 hover:underline disabled:opacity-50">
                Gửi lại mã OTP
              </button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
