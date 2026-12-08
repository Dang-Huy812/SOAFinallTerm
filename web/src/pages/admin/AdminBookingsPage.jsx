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

// Trang quản lý tất cả booking của ADMIN.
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
      <div className="border-b border-ink/15 pb-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ash">
          Quản trị hệ thống
        </p>
        <h1 className="mt-1 font-serif text-2xl font-semibold text-ink">Tất cả booking</h1>
      </div>

      {/* Bộ lọc gọn */}
      <Card className="p-4">
        <form onSubmit={handleFilterSubmit} className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-56">
            <label
              htmlFor="adStatus"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-ash"
            >
              Trạng thái
            </label>
            <select
              id="adStatus"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="block w-full rounded-[2px] border border-ink/25 bg-ivory px-3 py-2.5 text-sm text-ink outline-none focus:border-ink"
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
              <thead className="border-b border-ink/20 bg-paper/70 text-[11px] uppercase tracking-[0.12em] text-ash">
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
              <tbody className="divide-y divide-ink/10">
                {bookings.map((b) => (
                  <tr key={b.id} className="hover:bg-paper/45">
                    <td className="px-4 py-3 font-mono font-medium text-ink">#{b.id}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{b.hotelName}</p>
                      <p className="text-xs text-ash">ID #{b.hotelId}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-ink">{b.roomTypeName}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink">{b.guestName}</p>
                      <p className="text-xs text-ash">{b.guestPhone} · {b.guests} khách</p>
                    </td>
                    <td className="px-4 py-3 text-ink">
                      <p>{formatDate(b.checkIn)} → {formatDate(b.checkOut)}</p>
                      <p className="text-xs text-ash">({b.nights} đêm)</p>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-lacquer">
                      {formatVND(b.totalAmount)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={b.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-ash">{formatDateTime(b.createdAt)}</td>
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
