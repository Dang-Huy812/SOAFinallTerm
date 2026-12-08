import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  Spinner,
  StatusBadge,
} from '../../components/ui.jsx';
import { formatDate, formatDateTime, formatVND, refundInfo } from '../../utils/format.js';

const STATUS_OPTIONS = [
  ['', 'Tất cả'],
  ['HOLD', 'Đang giữ chỗ'],
  ['OTP_SENT', 'Chờ nhập OTP'],
  ['CONFIRMED', 'Đã xác nhận'],
  ['CANCELLED', 'Đã huỷ'],
  ['EXPIRED', 'Hết hạn'],
  ['FAILED', 'Thất bại'],
];

function holdStillValid(b) {
  return b.holdExpiresAt && new Date(b.holdExpiresAt).getTime() > Date.now();
}

export default function MyBookingsPage() {
  const [filter, setFilter] = useState('');
  const [bookings, setBookings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [cancelTarget, setCancelTarget] = useState(null);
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
      setCancelError(err.message);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text sm:text-3xl">Booking của tôi</h1>
        <p className="mt-1 text-sm text-muted">Theo dõi các đơn đặt phòng, tiếp tục thanh toán hoặc huỷ theo chính sách.</p>
      </div>

      {/* Tab lọc cuộn ngang */}
      <div
        role="tablist"
        aria-label="Lọc theo trạng thái booking"
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {STATUS_OPTIONS.map(([value, label]) => {
          const active = filter === value;
          return (
            <button
              key={value || 'all'}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(value)}
              className={`shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                active
                  ? 'bg-primary text-white shadow-soft'
                  : 'border border-primary/15 bg-surface text-muted hover:bg-primary-soft/60 hover:text-text'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <ErrorState error={error} onRetry={load} />}

      {loading && <Spinner label="Đang tải danh sách booking..." />}

      {!loading && bookings && bookings.length === 0 && (
        <EmptyState
          title="Chưa có booking nào"
          description={
            filter
              ? 'Không có đơn đặt phòng nào ở trạng thái đã chọn.'
              : 'Bạn chưa thực hiện đặt phòng nào. Hãy bắt đầu tìm điểm dừng chân phù hợp.'
          }
          actionLabel={filter ? 'Xem tất cả' : 'Tìm phòng ngay'}
          onAction={filter ? () => setFilter('') : undefined}
          actionTo={filter ? undefined : '/'}
        />
      )}

      {!loading && bookings && bookings.length > 0 && (
        <div className="space-y-4">
          {bookings.map((b) => {
            const canContinue = ['HOLD', 'OTP_SENT'].includes(b.status) && holdStillValid(b);
            return (
              <Card key={b.id} className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-bold text-muted">#{b.id}</span>
                    <StatusBadge value={b.status} />
                  </div>
                  <h2 className="text-lg font-bold text-text">{b.hotelName}</h2>
                  <p className="text-sm text-text/85">
                    {b.roomTypeName} · {b.guests} khách · {b.guestName}
                  </p>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
                    <span>
                      {formatDate(b.checkIn)} → {formatDate(b.checkOut)} ({b.nights} đêm)
                    </span>
                    <span>Đặt lúc {formatDateTime(b.createdAt)}</span>
                  </div>
                </div>

                <div className="flex flex-row items-center justify-between gap-4 border-t border-primary/10 pt-4 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                  <span className="text-xl font-bold text-primary">{formatVND(b.totalAmount)}</span>

                  <div className="flex flex-wrap gap-2">
                    {canContinue && (
                      <Button variant="primary" to={`/bookings/${b.id}/pay`} className="!px-4 !py-2 !text-xs">
                        Tiếp tục thanh toán
                      </Button>
                    )}
                    {b.status === 'CONFIRMED' && (
                      <Button
                        variant="danger"
                        className="!px-4 !py-2 !text-xs"
                        onClick={() => {
                          setCancelTarget(b);
                          setCancelError('');
                        }}
                      >
                        Huỷ đặt phòng
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(cancelTarget)}
        onClose={() => !cancelling && setCancelTarget(null)}
        title={cancelTarget ? `Huỷ booking #${cancelTarget.id}?` : ''}
      >
        {cancelTarget && (
          <div className="space-y-4">
            <p className="text-sm text-muted">
              <strong className="font-semibold text-text">{cancelTarget.hotelName}</strong> ·{' '}
              {formatDate(cancelTarget.checkIn)} → {formatDate(cancelTarget.checkOut)}
            </p>

            {(() => {
              const r = refundInfo(cancelTarget.checkIn, cancelTarget.totalAmount);
              return r.hoursLeft <= 0 ? (
                <Alert kind="error">
                  Đã quá mốc 14:00 ngày nhận phòng ({formatDate(cancelTarget.checkIn)}), không thể huỷ theo chính sách.
                </Alert>
              ) : (
                <div className="rounded-input border border-primary/20 bg-primary-soft/60 p-4 text-sm text-text">
                  <p className="font-bold">Chính sách hoàn tiền:</p>
                  <ul className="mt-1.5 list-inside list-disc space-y-1 text-muted">
                    <li>
                      Còn ≥ 48 giờ đến 14:00 ngày nhận phòng: hoàn <b className="text-text">100%</b>.
                    </li>
                    <li>
                      Ít hơn 48 giờ: hoàn <b className="text-text">50%</b>.
                    </li>
                  </ul>
                  <p className="mt-3 border-t border-primary/15 pt-2.5">
                    Đơn này còn <b>{Math.floor(r.hoursLeft)} giờ</b> đến mốc → dự kiến hoàn{' '}
                    <b className="text-success">
                      {r.percent}% = {formatVND(r.amount)}
                    </b>
                    .
                  </p>
                </div>
              );
            })()}

            {cancelError && <Alert kind="error">{cancelError}</Alert>}

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                Đóng
              </Button>
              <Button variant="danger" onClick={confirmCancel} disabled={cancelling}>
                {cancelling ? 'Đang huỷ...' : 'Xác nhận huỷ'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
