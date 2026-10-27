import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Input, Spinner } from '../../components/ui.jsx';
import { calcNights, formatVND, validateStay } from '../../utils/format.js';

// Trang chi tiết khách sạn: thông tin + danh sách loại phòng. Khi đã chọn ngày,
// mỗi loại phòng hiển thị số phòng còn trống (available); hết phòng thì làm mờ
// và khoá nút đặt.
export default function HotelDetailPage() {
  const { hotelId } = useParams();
  const [searchParams] = useSearchParams();

  const [hotel, setHotel] = useState(null);
  const [rooms, setRooms] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Ngày đang áp dụng cho truy vấn phòng trống (từ URL khi đến từ trang tìm kiếm)
  const [checkIn, setCheckIn] = useState(searchParams.get('checkIn') || '');
  const [checkOut, setCheckOut] = useState(searchParams.get('checkOut') || '');
  const [guests, setGuests] = useState(searchParams.get('guests') || '2');

  const datesValid = !validateStay(checkIn, checkOut);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const h = await api.getHotel(hotelId);
      setHotel(h);
      const hasDates = checkIn && checkOut && !validateStay(checkIn, checkOut);
      const rt = await api.getRoomTypes(hotelId, hasDates ? { checkIn, checkOut } : {});
      setRooms(rt.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotelId, checkIn, checkOut]);

  useEffect(() => {
    load();
  }, [load]);

  // Nút "Tìm phòng trống": cập nhật URL để refresh dữ liệu theo ngày mới
  function applyDates(e) {
    e.preventDefault();
    const stayError = validateStay(checkIn, checkOut);
    if (stayError) {
      setError(stayError);
      return;
    }
    setError('');
    load();
  }

  function bookQuery(roomTypeId) {
    const p = new URLSearchParams({ checkIn, checkOut, guests });
    return `/hotels/${hotelId}/book/${roomTypeId}?${p.toString()}`;
  }

  if (loading) return <Spinner label="Đang tải khách sạn..." />;
  if (error && !hotel) {
    return (
      <div className="space-y-4">
        <ErrorState error={error} onRetry={load} />
        <Link to="/" className="text-sm text-primary-600 hover:underline">← Về trang tìm phòng</Link>
      </div>
    );
  }

  return (
    <div>
      <Link to="/" className="mb-4 inline-block text-sm text-primary-600 hover:underline">
        ← Về trang tìm phòng
      </Link>
      <h1 className="text-xl font-bold text-slate-800">{hotel.name}</h1>
      <p className="mt-1 text-sm text-slate-500">
        {hotel.city} · {hotel.address}
      </p>
      {hotel.description && <p className="mt-3 text-sm text-slate-600">{hotel.description}</p>}

      {/* Chọn ngày để xem phòng trống */}
      <Card className="my-5 p-5">
        <form onSubmit={applyDates} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" noValidate>
          <Input label="Ngày nhận phòng" id="dCheckIn" type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          <Input label="Ngày trả phòng" id="dCheckOut" type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          <Input label="Số khách" id="dGuests" type="number" min="1" max="10" value={guests} onChange={(e) => setGuests(e.target.value)} />
          <div className="flex items-end">
            <Button type="submit" className="w-full">Tìm phòng trống</Button>
          </div>
        </form>
        {datesValid && (
          <p className="mt-3 text-sm text-slate-500">
            {calcNights(checkIn, checkOut)} đêm · {Number(guests) || 0} khách
          </p>
        )}
        {!datesValid && (
          <p className="mt-3 text-sm text-amber-600">Chọn ngày hợp lệ (không quá khứ, trả sau nhận, tối đa 30 đêm) để xem phòng trống và đặt phòng.</p>
        )}
      </Card>

      {error && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={load} />
        </div>
      )}

      <h2 className="mb-3 text-lg font-semibold text-slate-800">Các loại phòng</h2>
      {rooms.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">Khách sạn chưa có loại phòng nào.</Card>
      ) : (
        <div className="space-y-4">
          {rooms.map((rt) => {
            const soldOut = datesValid && rt.available === 0;
            const canBook = datesValid && !soldOut;
            return (
              <Card key={rt.id} className={`flex flex-col gap-3 p-5 sm:flex-row sm:items-center ${soldOut ? 'opacity-50' : ''}`}>
                <div className="flex-1">
                  <h3 className="text-base font-semibold text-slate-800">{rt.name}</h3>
                  <p className="mt-1 text-sm text-slate-500">Tối đa {rt.capacity} khách · Còn {rt.totalRooms} phòng tổng cộng</p>
                  {rt.description && <p className="mt-1 text-sm text-slate-600">{rt.description}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="font-semibold text-primary-600">{formatVND(rt.pricePerNight)}/đêm</span>
                    {datesValid && (
                      <span className={soldOut ? 'font-medium text-red-600' : 'text-green-700'}>
                        {soldOut ? 'Hết phòng' : `Còn ${rt.available} phòng trống`}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-stretch gap-1 sm:items-end">
                  {canBook ? (
                    <Link to={bookQuery(rt.id)}>
                      <Button>Đặt phòng</Button>
                    </Link>
                  ) : (
                    <Button disabled title={datesValid ? 'Hết phòng' : 'Cần chọn ngày trước'}>
                      {datesValid ? 'Hết phòng' : 'Đặt phòng'}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
