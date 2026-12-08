import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import {
  Alert,
  Button,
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

// Lịch sử booking của GUEST: lọc theo trạng thái dạng tab cuộn ngang,
// mỗi booking là một cuống vé, hộp thoại huỷ dùng Modal chung.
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
    <div className="animate-editorial-in space-y-6">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
          Hành trình của tôi
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-ink">Booking của tôi</h1>
      </div>

      {/* Lọc trạng thái dạng tab cuộn ngang */}
      <div
        role="tablist"
        aria-label="Lọc theo trạng thái booking"
        className="flex gap-1 overflow-x-auto border-b border-ink/15 pb-px"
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
              className={`shrink-0 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer ${
                active
                  ? 'border-lacquer text-ink'
                  : 'border-transparent text-ash hover:text-ink'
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
              <article
                key={b.id}
                className="flex flex-col border border-ink/20 bg-ivory md:flex-row"
              >
                {/* Phần thông tin chính của cuống vé */}
                <div className="flex-1 p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs uppercase tracking-wider text-ash">
                      Mã vé #{b.id}
                    </span>
                    <StatusBadge value={b.status} />
                  </div>
                  <h2 className="mt-2 font-serif text-xl font-semibold text-ink">
                    {b.hotelName}
                  </h2>
                  <p className="mt-1 text-sm text-ink/85">
                    {b.roomTypeName} · {b.guests} khách · {b.guestName}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-ash">
                    <span>
                      Lưu trú: <strong className="font-medium text-ink">{formatDate(b.checkIn)} → {formatDate(b.checkOut)}</strong> ({b.nights} đêm)
                    </span>
                    <span>Đặt lúc {formatDateTime(b.createdAt)}</span>
                  </div>
                </div>

                {/* Đường răng cưa ngăn cuống vé */}
                <div className="border-t border-dashed border-ink/25 md:border-l md:border-t-0" />

                {/* Phần tổng tiền & thao tác */}
                <div className="flex flex-row items-center justify-between gap-4 bg-paper/45 p-5 sm:p-6 md:w-64 md:flex-col md:items-end md:justify-center">
                  <div className="md:text-right">
                    <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-ash">
                      Tổng tiền
                    </span>
                    <span className="font-serif text-xl font-semibold text-lacquer">
                      {formatVND(b.totalAmount)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {canContinue && (
                      <Button variant="primary" to={`/bookings/${b.id}/pay`} className="!px-3.5 !py-2 !text-xs">
                        Tiếp tục thanh toán
                      </Button>
                    )}
                    {b.status === 'CONFIRMED' && (
                      <Button
                        variant="secondary"
                        className="!border-lacquer/40 !px-3.5 !py-2 !text-xs !text-lacquer-dark hover:!bg-lacquer-soft"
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
              </article>
            );
          })}
        </div>
      )}

      {/* Hộp thoại huỷ dùng chung Modal (Escape + giữ focus) */}
      <Modal
        isOpen={Boolean(cancelTarget)}
        onClose={() => !cancelling && setCancelTarget(null)}
        title={cancelTarget ? `Huỷ booking #${cancelTarget.id}?` : ''}
      >
        {cancelTarget && (
          <div className="space-y-4">
            <p className="text-sm text-ash">
              <strong className="font-medium text-ink">{cancelTarget.hotelName}</strong> ·{' '}
              {formatDate(cancelTarget.checkIn)} → {formatDate(cancelTarget.checkOut)}
            </p>

            {(() => {
              const r = refundInfo(cancelTarget.checkIn, cancelTarget.totalAmount);
              return r.hoursLeft <= 0 ? (
                <Alert kind="error">
                  Đã quá mốc 14:00 ngày nhận phòng ({formatDate(cancelTarget.checkIn)}), không thể huỷ theo chính sách.
                </Alert>
              ) : (
                <div className="border border-jade/30 bg-jade-soft p-4 text-sm text-jade-dark">
                  <p className="font-semibold">Chính sách hoàn tiền:</p>
                  <ul className="mt-1.5 list-inside list-disc space-y-1">
                    <li>
                      Còn ≥ 48 giờ đến 14:00 ngày nhận phòng: hoàn <b>100%</b>.
                    </li>
                    <li>
                      Ít hơn 48 giờ: hoàn <b>50%</b>.
                    </li>
                  </ul>
                  <p className="mt-3 border-t border-jade/20 pt-2.5">
                    Đơn này còn <b>{Math.floor(r.hoursLeft)} giờ</b> đến mốc → dự kiến hoàn{' '}
                    <b>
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
