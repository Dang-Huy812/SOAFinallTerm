import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Spinner, StatusBadge } from '../../components/ui.jsx';
import { formatDate, formatDateTime, formatVND, refundInfo } from '../../utils/format.js';

const STATUS_OPTIONS = [
  ['', 'Tất cả'],
  ['HOLD', 'Đang giữ chỗ'],
  ['OTP_SENT', 'Chờ nhập OTP'],
  ['CONFIRMED', 'Đã xác nhận'],
  ['CANCELLED', 'Đã huỷ'],
  ['EXPIRED', 'Đã hết hạn'],
  ['FAILED', 'Thất bại'],
];

function holdStillValid(b) {
  return b.holdExpiresAt && new Date(b.holdExpiresAt).getTime() > Date.now();
}

// Lịch sử booking của GUEST: lọc theo trạng thái, huỷ (nêu rõ mức hoàn tiền
// dự kiến), tiếp tục thanh toán với booking HOLD/OTP_SENT còn hạn.
export default function MyBookingsPage() {
  const [filter, setFilter] = useState('');
  const [bookings, setBookings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [cancelTarget, setCancelTarget] = useState(null); // booking đang định huỷ
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getBookings(filter || undefined);
      setBookings(data.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  async function confirmCancel() {
    if (!cancelTarget) return;
    setCancelling(true);
    setCancelError('');
    try {
      const d = await api.cancelBooking(cancelTarget.id);
      setNotice(`Đã huỷ booking #${d.booking.id}. Hoàn lại ${formatVND(d.refund.amount)} (${d.refund.percent}%).`);
      setCancelTarget(null);
      load();
    } catch (err) {
      // CANCEL_NOT_ALLOWED: đã quá mốc 14:00 ngày nhận phòng
      setCancelError(err.message);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-800">Booking của tôi</h1>
        <select
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary-500"
        >
          {STATUS_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </div>

      {notice && (
        <div className="mb-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={load} />
        </div>
      )}

      {loading && <Spinner label="Đang tải booking..." />}

      {!loading && bookings && bookings.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Bạn chưa có booking nào. <Link to="/" className="text-primary-600 hover:underline">Tìm phòng ngay</Link>.
        </Card>
      )}

      {!loading && bookings && bookings.length > 0 && (
        <div className="space-y-4">
          {bookings.map((b) => {
            const canContinue = ['HOLD', 'OTP_SENT'].includes(b.status) && holdStillValid(b);
            return (
              <Card key={b.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-800">{b.hotelName}</h2>
                      <StatusBadge value={b.status} />
                    </div>
                    <p className="mt-1 text-sm text-slate-500">{b.roomTypeName} · {b.guests} khách · {b.guestName}</p>
                    <p className="mt-1 text-sm text-slate-500">
                      {formatDate(b.checkIn)} → {formatDate(b.checkOut)} ({b.nights} đêm)
                    </p>
                    <p className="mt-1 text-xs text-slate-400">Tạo lúc {formatDateTime(b.createdAt)} · Mã #{b.id}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className="text-base font-bold text-primary-600">{formatVND(b.totalAmount)}</span>
                    <div className="flex gap-2">
                      {canContinue && (
                        <Link to={`/bookings/${b.id}/pay`}>
                          <Button>Tiếp tục thanh toán</Button>
                        </Link>
                      )}
                      {b.status === 'CONFIRMED' && (
                        <Button variant="danger" onClick={() => { setCancelTarget(b); setCancelError(''); }}>
                          Huỷ
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Hộp thoại xác nhận huỷ, nêu rõ mức hoàn tiền dự kiến theo chính sách */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4" role="dialog" aria-modal="true">
          <Card className="w-full max-w-md p-6">
            <h2 className="text-lg font-bold text-slate-800">Huỷ booking #{cancelTarget.id}?</h2>
            <p className="mt-2 text-sm text-slate-600">
              {cancelTarget.hotelName} · {formatDate(cancelTarget.checkIn)} → {formatDate(cancelTarget.checkOut)}
            </p>
            {(() => {
              const r = refundInfo(cancelTarget.checkIn, cancelTarget.totalAmount);
              return r.hoursLeft <= 0 ? (
                <Alert kind="error">
                  Đã quá mốc 14:00 ngày nhận phòng ({formatDate(cancelTarget.checkIn)}), không thể huỷ theo chính sách.
                </Alert>
              ) : (
                <div className="mt-4 rounded-lg bg-primary-50 p-4 text-sm text-primary-700">
                  Chính sách hoàn tiền:
                  <ul className="mt-1 list-inside list-disc space-y-1">
                    <li>
                      Còn ≥ 48 giờ đến 14:00 ngày nhận phòng: hoàn <b>100%</b>.
                    </li>
                    <li>
                      Ít hơn 48 giờ: hoàn <b>50%</b>.
                    </li>
                  </ul>
                  <p className="mt-2">
                    Đơn này còn <b>{Math.floor(r.hoursLeft)} giờ</b> đến mốc → dự kiến hoàn{' '}
                    <b>
                      {r.percent}% = {formatVND(r.amount)}
                    </b>
                    .
                  </p>
                </div>
              );
            })()}
            {cancelError && (
              <div className="mt-3">
                <Alert kind="error">{cancelError}</Alert>
              </div>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                Đóng
              </Button>
              <Button variant="danger" onClick={confirmCancel} disabled={cancelling}>
                {cancelling ? 'Đang huỷ...' : 'Xác nhận huỷ'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
