import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../api.js';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Spinner,
  StatusBadge,
} from '../../components/ui.jsx';
import { formatDate, formatDateTime, formatVND } from '../../utils/format.js';

const STATUS_OPTIONS = [
  ['', 'Tất cả'],
  ['HOLD', 'Đang giữ chỗ'],
  ['OTP_SENT', 'Chờ nhập OTP'],
  ['CONFIRMED', 'Đã xác nhận'],
  ['CANCELLED', 'Đã huỷ'],
  ['EXPIRED', 'Hết hạn'],
  ['FAILED', 'Thất bại'],
];

// Trang "Booking của khách sạn" cho PARTNER.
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
        <ErrorState error={error} onRetry={load} />
        <Button variant="link" to="/partner/hotels">
          ← Về danh sách khách sạn của tôi
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <Button variant="link" to="/partner/hotels" className="text-xs uppercase tracking-[0.14em]">
          ← Về danh sách khách sạn của tôi
        </Button>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-ink/15 pb-4">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-ink">Booking: {hotel?.name}</h1>
          <p className="mt-1 text-sm text-ash">
            {hotel?.city} · {hotel?.address}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="bStatus" className="text-xs font-semibold uppercase tracking-wider text-ash">
            Trạng thái:
          </label>
          <select
            id="bStatus"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-[2px] border border-ink/25 bg-ivory px-3 py-2 text-sm text-ink outline-none focus:border-ink"
          >
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorState error={error} onRetry={load} />}
      {loading && <Spinner label="Đang cập nhật danh sách booking..." />}

      {!loading && bookings && bookings.length === 0 && (
        <EmptyState
          city={hotel?.city}
          title="Không có booking nào"
          description="Không có đơn đặt phòng nào phù hợp với bộ lọc hiện tại."
        />
      )}

      {!loading && bookings && bookings.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ink/20 bg-paper/70 text-[11px] uppercase tracking-[0.12em] text-ash">
                <tr>
                  <th className="px-4 py-3 font-semibold">Mã đơn</th>
                  <th className="px-4 py-3 font-semibold">Loại phòng</th>
                  <th className="px-4 py-3 font-semibold">Khách hàng</th>
                  <th className="px-4 py-3 font-semibold">Lưu trú</th>
                  <th className="px-4 py-3 font-semibold">Số tiền</th>
                  <th className="px-4 py-3 font-semibold">Trạng thái</th>
                  <th className="px-4 py-3 font-semibold">Ngày tạo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/10">
                {bookings.map((b) => (
                  <tr key={b.id} className="hover:bg-paper/45">
                    <td className="px-4 py-3 font-mono font-medium text-ink">#{b.id}</td>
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
