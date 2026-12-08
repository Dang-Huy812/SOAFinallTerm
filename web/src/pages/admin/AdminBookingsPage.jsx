import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Spinner,
  StatusBadge,
} from '../../components/ui.jsx';
import { formatDate, formatDateTime, formatVND } from '../../utils/format.js';

const STATUS_OPTIONS = [
  ['', 'Tất cả trạng thái'],
  ['HOLD', 'Đang giữ chỗ'],
  ['OTP_SENT', 'Chờ nhập OTP'],
  ['CONFIRMED', 'Đã xác nhận'],
  ['CANCELLED', 'Đã huỷ'],
  ['EXPIRED', 'Hết hạn'],
  ['FAILED', 'Thất bại'],
];

export default function AdminBookingsPage() {
  const [status, setStatus] = useState('');
  const [hotelIdInput, setHotelIdInput] = useState('');
  const [appliedHotelId, setAppliedHotelId] = useState('');

  const [bookings, setBookings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getAdminBookings({
        status: status || undefined,
        hotelId: appliedHotelId ? Number(appliedHotelId) : undefined,
      });
      setBookings(data.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [status, appliedHotelId]);

  useEffect(() => {
    load();
  }, [load]);

  function handleFilterSubmit(e) {
    e.preventDefault();
    setAppliedHotelId(hotelIdInput.trim());
  }

  function handleReset() {
    setStatus('');
    setHotelIdInput('');
    setAppliedHotelId('');
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-text">Tất cả booking</h1>
        <p className="mt-1 text-sm text-muted">
          Theo dõi toàn bộ đơn đặt phòng trong hệ thống, lọc theo trạng thái và mã khách sạn.
        </p>
      </div>

      <Card className="p-4">
        <form onSubmit={handleFilterSubmit} className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-56">
            <label htmlFor="adStatus" className="mb-1.5 block text-xs font-semibold text-muted">
              Trạng thái
            </label>
            <select
              id="adStatus"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="block w-full rounded-input border border-primary/20 bg-surface px-3.5 py-2.5 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              {STATUS_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          <div className="w-full sm:w-48">
            <Input
              label="Mã khách sạn"
              id="adHotelId"
              type="number"
              placeholder="VD: 1"
              value={hotelIdInput}
              onChange={(e) => setHotelIdInput(e.target.value)}
            />
          </div>

          <div className="flex gap-2">
            <Button type="submit">Lọc</Button>
            {(status || appliedHotelId) && (
              <Button type="button" variant="secondary" onClick={handleReset}>
                Xoá bộ lọc
              </Button>
            )}
          </div>
        </form>
      </Card>

      {error && <ErrorState error={error} onRetry={load} />}
      {loading && <Spinner label="Đang tải danh sách booking..." />}

      {!loading && bookings && bookings.length === 0 && (
        <EmptyState
          title="Không tìm thấy booking nào"
          description="Không có đơn đặt phòng nào khớp với bộ lọc hiện tại."
          actionLabel={status || appliedHotelId ? 'Xoá bộ lọc' : undefined}
          onAction={status || appliedHotelId ? handleReset : undefined}
        />
      )}

      {!loading && bookings && bookings.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-primary/15 bg-primary-soft/50 text-xs uppercase text-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Mã đơn</th>
                  <th className="px-4 py-3 font-semibold">Khách sạn</th>
                  <th className="px-4 py-3 font-semibold">Loại phòng</th>
                  <th className="px-4 py-3 font-semibold">Khách hàng</th>
                  <th className="px-4 py-3 font-semibold">Lưu trú</th>
                  <th className="px-4 py-3 font-semibold">Tổng tiền</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 font-semibold">Tạo lúc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-primary/10">
                {bookings.map((b) => (
                  <tr key={b.id} className="hover:bg-background/70">
                    <td className="px-4 py-3 font-mono font-semibold text-text">#{b.id}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-text">{b.hotelName}</p>
                      <p className="text-xs text-muted">ID #{b.hotelId}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-text">{b.roomTypeName}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-text">{b.guestName}</p>
                      <p className="text-xs text-muted">{b.guestPhone} · {b.guests} khách</p>
                    </td>
                    <td className="px-4 py-3 text-text">
                      <p>{formatDate(b.checkIn)} → {formatDate(b.checkOut)}</p>
                      <p className="text-xs text-muted">({b.nights} đêm)</p>
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-primary">
                      {formatVND(b.totalAmount)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={b.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{formatDateTime(b.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
