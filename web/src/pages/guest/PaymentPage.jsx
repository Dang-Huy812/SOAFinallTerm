import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import BookingSteps from '../../components/BookingSteps.jsx';
import { Alert, Button, Card, Spinner, getStatusLabel } from '../../components/ui.jsx';
import useCountdown, { formatMMSS } from '../../hooks/useCountdown.js';
import { formatDate, formatVND } from '../../utils/format.js';

const HOLD_TOTAL_SECONDS = 600;

function HoldTimerRing({ seconds, has, expired }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const safeSeconds = has ? Math.max(0, seconds) : HOLD_TOTAL_SECONDS;
  const ratio = expired ? 0 : Math.min(1, safeSeconds / HOLD_TOTAL_SECONDS);
  const offset = c * (1 - ratio);
  const isUrgent = expired || (has && safeSeconds < 120);

  return (
    <div className="flex items-center gap-4">
      <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
        <svg viewBox="0 0 100 100" className="h-24 w-24 -rotate-90" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke="#E0F2FE"
            strokeWidth="6"
          />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={isUrgent ? '#C81E4A' : '#0369A1'}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            className="transition-[stroke-dashoffset,stroke] duration-500"
          />
        </svg>
        <span
          className={`absolute font-mono text-lg font-bold ${
            isUrgent ? 'text-danger' : 'text-primary'
          }`}
        >
          {expired ? '00:00' : has ? formatMMSS(safeSeconds) : '--:--'}
        </span>
      </div>

      <div className="text-sm">
        <p className="text-xs font-bold uppercase tracking-wider text-muted">
          Thời hạn giữ chỗ
        </p>
        {expired ? (
          <p className="mt-1 font-semibold text-danger">Giữ chỗ đã hết hạn.</p>
        ) : (
          <p className={`mt-1 leading-relaxed ${isUrgent ? 'font-semibold text-danger' : 'text-text'}`}>
            {isUrgent
              ? 'Còn dưới 2 phút — vui lòng hoàn tất thanh toán ngay.'
              : 'Hãy nhập mã OTP và thanh toán trước khi đồng hồ về 00:00.'}
          </p>
        )}
      </div>
    </div>
  );
}

export default function PaymentPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();

  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [phase, setPhase] = useState('idle');
  const [otp, setOtp] = useState('');
  const [otpFocused, setOtpFocused] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState(null);
  const [resendAllowedAt, setResendAllowedAt] = useState(0);
  const [actionError, setActionError] = useState(null);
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
  const holdGone = hold.has && hold.expired;
  const otpLeft = useCountdown(otpExpiresAt);
  const resendLeft = useCountdown(resendAllowedAt || null);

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
        <Button variant="link" to="/bookings">
          ← Về booking của tôi
        </Button>
      </div>
    );
  }

  if (phase === 'success' && result) {
    return (
      <div className="animate-fade-in mx-auto max-w-xl">
        <BookingSteps currentStep={3} />

        <Card className="overflow-hidden shadow-soft-lg">
          <div className="flex flex-wrap items-start justify-between gap-4 bg-gradient-to-r from-[#E0F2FE] to-[#CCFBF1] px-6 py-6 sm:px-8">
            <div>
              <span className="inline-block rounded-full bg-success px-3 py-1 text-xs font-bold text-white">
                Đã xác nhận
              </span>
              <h1 className="mt-2 text-2xl font-bold text-text sm:text-3xl">
                Đặt phòng thành công!
              </h1>
              <p className="mt-1 text-sm text-muted">
                Email xác nhận đã được gửi tới hộp thư của bạn.
              </p>
            </div>
          </div>

          <dl className="space-y-3 px-6 py-6 text-sm sm:px-8">
            <div className="flex justify-between">
              <dt className="text-muted">Mã đặt phòng</dt>
              <dd className="font-mono font-bold text-text">#{result.booking.id}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Khách sạn</dt>
              <dd className="font-semibold text-text">{result.booking.hotelName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Loại phòng</dt>
              <dd className="text-text">{result.booking.roomTypeName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Thời gian</dt>
              <dd className="text-text">
                {formatDate(result.booking.checkIn)} → {formatDate(result.booking.checkOut)} ({result.booking.nights} đêm)
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Người ở</dt>
              <dd className="text-text">{result.booking.guestName}</dd>
            </div>
          </dl>

          <div className="border-t border-primary/10 bg-background/60 px-6 py-6 sm:px-8">
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-semibold text-muted">Tổng tiền đã trả</span>
              <span className="text-2xl font-bold text-primary">
                {formatVND(result.booking.totalAmount)}
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between text-sm">
              <span className="text-muted">Số dư ví còn lại</span>
              <span className="font-bold text-success">{formatVND(result.payment.balanceAfter)}</span>
            </div>

            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <Button variant="secondary" to="/bookings">
                Booking của tôi
              </Button>
              <Button variant="primary" to="/">
                Tìm phòng tiếp
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  if (booking.status === 'CONFIRMED') {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-bold text-text">
          Booking #{booking.id} đã được xác nhận và thanh toán.
        </h1>
        <div className="mt-5">
          <Button variant="primary" to="/bookings">
            Xem booking của tôi
          </Button>
        </div>
      </Card>
    );
  }
  if (['CANCELLED', 'EXPIRED', 'FAILED'].includes(booking.status)) {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-bold text-text">
          Booking #{booking.id} đã ở trạng thái “{getStatusLabel(booking.status)}”, không thể thanh toán.
        </h1>
        <div className="mt-5">
          <Button variant="primary" to="/">
            Về trang tìm phòng
          </Button>
        </div>
      </Card>
    );
  }

  const isOtpSent = phase === 'sent' || booking.status === 'OTP_SENT';
  const activeBoxIndex = Math.min(otp.length, 5);

  return (
    <div className="animate-fade-in mx-auto max-w-2xl space-y-6">
      <div>
        <Button variant="link" to="/bookings">
          ← Về booking của tôi
        </Button>
      </div>

      <BookingSteps currentStep={2} />

      <div>
        <h1 className="text-2xl font-bold text-text sm:text-3xl">
          Thanh toán booking #{booking.id}
        </h1>
      </div>

      {/* Đồng hồ giữ chỗ SVG + tóm tắt đơn */}
      <Card className="p-6">
        <div className="border-b border-primary/10 pb-5">
          <HoldTimerRing seconds={hold.seconds} has={hold.has} expired={holdExpired} />
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold text-muted">Khách sạn</dt>
            <dd className="mt-0.5 font-semibold text-text">{booking.hotelName}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted">Loại phòng</dt>
            <dd className="mt-0.5 text-text">{booking.roomTypeName}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted">Thời gian</dt>
            <dd className="mt-0.5 text-text">
              {formatDate(booking.checkIn)} → {formatDate(booking.checkOut)}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted">Người lưu trú</dt>
            <dd className="mt-0.5 text-text">
              {booking.guestName} · {booking.guestPhone}
            </dd>
          </div>
        </dl>

        <div className="mt-5 flex items-baseline justify-between border-t border-primary/10 pt-4">
          <span className="text-sm font-semibold text-muted">Tổng thanh toán bằng ví</span>
          <span className="text-2xl font-bold text-primary">
            {formatVND(booking.totalAmount)}
          </span>
        </div>
      </Card>

      {actionError && (
        <Alert kind="error">
          <div className="space-y-3">
            <p>{actionError.message}</p>
            {actionError.code === 'INSUFFICIENT_BALANCE' && (
              <Button variant="primary" onClick={() => navigate('/wallet')}>
                Đến trang nạp tiền
              </Button>
            )}
            {actionError.code === 'HOLD_EXPIRED' && (
              <Button variant="secondary" onClick={() => navigate('/')}>
                Về trang tìm phòng
              </Button>
            )}
          </div>
        </Alert>
      )}

      {holdExpired ? (
        <Card className="p-8 text-center">
          <p className="text-sm text-muted">
            Thời hạn giữ chỗ đã kết thúc, booking này sẽ tự động chuyển sang trạng thái hết hạn.
          </p>
          <Button className="mt-5" onClick={() => navigate('/')}>
            Quay lại tìm phòng
          </Button>
        </Card>
      ) : !isOtpSent ? (
        <Card className="p-6 text-center sm:p-8">
          <h2 className="text-xl font-bold text-text">Xác thực qua email</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
            Chúng tôi sẽ gửi mã OTP 6 chữ số vào email của bạn để xác nhận thanh toán{' '}
            <span className="font-bold text-text">{formatVND(booking.totalAmount)}</span>.
          </p>
          <Button className="mt-6 w-full sm:w-auto" onClick={sendOtp} disabled={busy}>
            {busy ? 'Đang gửi...' : 'Gửi mã OTP'}
          </Button>
        </Card>
      ) : (
        <Card className="p-6 sm:p-8">
          <div className="mb-5 text-sm">
            <h2 className="text-xl font-bold text-text">Nhập mã OTP (6 chữ số)</h2>
            <p className="mt-1 text-muted">
              Mã OTP đã gửi tới <span className="font-semibold text-text">{sentTo || 'email của bạn'}</span>
              {otpExpiresAt && otpLeft.has && !otpLeft.expired && (
                <>
                  {' '}
                  · hiệu lực còn <span className="font-mono font-bold text-primary">{formatMMSS(otpLeft.seconds)}</span>
                </>
              )}
              {otpExpiresAt && otpLeft.has && otpLeft.expired && (
                <span className="font-semibold text-danger"> · mã đã hết hiệu lực</span>
              )}
            </p>
          </div>

          <form onSubmit={submitOtp} className="space-y-5" noValidate>
            <div>
              <label htmlFor="otp" className="mb-2 block text-xs font-semibold text-muted">
                Mã xác thực 6 chữ số (có thể dán trực tiếp)
              </label>

              {/* 6 ô hiển thị nằm dưới MỘT thẻ input thật */}
              <div className="relative mx-auto max-w-sm">
                <div className="grid grid-cols-6 gap-2 sm:gap-3" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5].map((idx) => {
                    const char = otp[idx] || '';
                    const isCurrent = otpFocused && idx === activeBoxIndex;
                    return (
                      <div
                        key={idx}
                        className={`flex h-14 items-center justify-center rounded-input border font-mono text-2xl font-bold transition-colors ${
                          isCurrent
                            ? 'border-primary bg-surface ring-2 ring-primary/25'
                            : char
                              ? 'border-primary/60 bg-surface text-text'
                              : 'border-primary/20 bg-background text-muted'
                        }`}
                      >
                        {char || (isCurrent ? <span className="h-6 w-0.5 animate-pulse bg-primary" /> : '')}
                      </div>
                    );
                  })}
                </div>
                <input
                  id="otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otp}
                  onFocus={() => setOtpFocused(true)}
                  onBlur={() => setOtpFocused(false)}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                  aria-label="Nhập mã OTP 6 chữ số"
                  className="absolute inset-0 h-full w-full cursor-text opacity-0"
                />
              </div>
            </div>

            <Button type="submit" className="w-full" disabled={otp.length !== 6 || busy}>
              {busy ? 'Đang xác nhận...' : 'Xác nhận thanh toán'}
            </Button>
          </form>

          <div className="mt-4 text-center">
            {resendAllowedAt > Date.now() ? (
              <span className="text-xs text-muted">
                Gửi lại mã sau <span className="font-mono font-semibold">{resendLeft.has ? formatMMSS(resendLeft.seconds) : '00:30'}</span>
              </span>
            ) : (
              <Button type="button" variant="link" onClick={sendOtp} disabled={busy} className="text-xs">
                Gửi lại mã OTP
              </Button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
