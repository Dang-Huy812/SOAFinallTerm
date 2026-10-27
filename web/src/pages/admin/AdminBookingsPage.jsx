import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Alert, Button, Card, Input, Spinner, StatusBadge } from '../../components/ui.jsx';
import { formatDate, formatDateTime, formatVND } from '../../utils/format.js';

const STATUS_OPTIONS = [
  ['', 'Tất cả trạng thái'],
  ['HOLD', 'Đang giữ chỗ (HOLD)'],
  ['OTP_SENT', 'Chờ nhập OTP (OTP_SENT)'],
  ['CONFIRMED', 'Đã xác nhận (CONFIRMED)'],
  ['CANCELLED', 'Đã huỷ (CANCELLED)'],
  ['EXPIRED', 'Đã hết hạn (EXPIRED)'],
  ['FAILED', 'Thất bại (FAILED)'],
];

// Trang quản lý tất cả booking của ADMIN: lọc theo trạng thái và mã khách sạn (hotelId).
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
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-bold text-slate-800">Tất cả booking trong hệ thống</h1>
        <p className="mt-1 text-sm text-slate-500">
          Theo dõi toàn bộ đơn đặt phòng trên toàn hệ thống, lọc theo trạng thái và khách sạn
        </p>
      </div>

      {/* Form bộ lọc */}
      <Card className="mb-6 p-4">
        <form onSubmit={handleFilterSubmit} className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-56">
            <label htmlFor="adStatus" className="mb-1 block text-sm font-medium text-slate-700">
              Trạng thái
            </label>
            <select
              id="adStatus"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary-500"
            >
              {STATUS_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          <div className="w-full sm:w-48">
            <Input
              label="Mã khách sạn (hotelId)"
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

      {error && (
        <div className="mb-4">
          <Alert kind="error">{error}</Alert>
        </div>
      )}

      {loading && <Spinner label="Đang tải danh sách booking..." />}

      {!loading && bookings && bookings.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Không tìm thấy booking nào phù hợp với bộ lọc hiện tại.
        </Card>
      )}

      {!loading && bookings && bookings.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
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
              <tbody className="divide-y divide-slate-100">
                {bookings.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-medium text-slate-800">#{b.id}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{b.hotelName}</p>
                      <p className="text-xs text-slate-400">ID #{b.hotelId}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{b.roomTypeName}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{b.guestName}</p>
                      <p className="text-xs text-slate-500">{b.guestPhone} · {b.guests} khách</p>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      <p>{formatDate(b.checkIn)} → {formatDate(b.checkOut)}</p>
                      <p className="text-xs text-slate-400">({b.nights} đêm)</p>
                    </td>
                    <td className="px-4 py-3 font-semibold text-primary-600">
                      {formatVND(b.totalAmount)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge value={b.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(b.createdAt)}
                    </td>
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
