import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Card, Spinner, StatusBadge } from '../../components/ui.jsx';
import { formatDate, formatDateTime, formatVND } from '../../utils/format.js';

const STATUS_OPTIONS = [
  ['', 'Tất cả'],
  ['HOLD', 'Đang giữ chỗ'],
  ['OTP_SENT', 'Chờ nhập OTP'],
  ['CONFIRMED', 'Đã xác nhận'],
  ['CANCELLED', 'Đã huỷ'],
  ['EXPIRED', 'Đã hết hạn'],
  ['FAILED', 'Thất bại'],
];

// Trang "Booking của khách sạn" cho PARTNER: danh sách booking lọc theo trạng thái.
export default function PartnerBookingsPage() {
  const { hotelId } = useParams();

  const [hotel, setHotel] = useState(null);
  const [filter, setFilter] = useState('');
  const [bookings, setBookings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hData, bData] = await Promise.all([
        api.getHotel(hotelId),
        api.getPartnerHotelBookings(hotelId, filter || undefined),
      ]);
      setHotel(hData);
      setBookings(bData.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [hotelId, filter]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !hotel) return <Spinner label="Đang tải danh sách booking của khách sạn..." />;

  if (error && !hotel) {
    return (
      <div className="space-y-4">
        <Alert kind="error">{error}</Alert>
        <Link to="/partner/hotels" className="text-sm text-primary-600 hover:underline">
          ← Về danh sách khách sạn của tôi
        </Link>
      </div>
    );
  }

  return (
    <div>
      <Link to="/partner/hotels" className="mb-4 inline-block text-sm text-primary-600 hover:underline">
        ← Về danh sách khách sạn của tôi
      </Link>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Booking của khách sạn: {hotel?.name}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {hotel?.city} · {hotel?.address}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="bStatus" className="text-sm text-slate-600">Trạng thái:</label>
          <select
            id="bStatus"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary-500"
          >
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <Alert kind="error">{error}</Alert>
        </div>
      )}

      {loading && <Spinner label="Đang cập nhật danh sách booking..." />}

      {!loading && bookings && bookings.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Không có booking nào phù hợp với bộ lọc.
        </Card>
      )}

      {!loading && bookings && bookings.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-semibold">Mã đơn</th>
                  <th className="px-4 py-3 font-semibold">Loại phòng</th>
                  <th className="px-4 py-3 font-semibold">Khách hàng</th>
                  <th className="px-4 py-3 font-semibold">Thời gian lưu trú</th>
                  <th className="px-4 py-3 font-semibold">Số tiền</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 font-semibold">Ngày tạo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bookings.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-medium text-slate-800">#{b.id}</td>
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
