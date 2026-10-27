import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Input, Spinner } from '../../components/ui.jsx';
import { calcNights, formatVND, validateStay } from '../../utils/format.js';

// Trang tìm khách sạn: thành phố, ngày nhận/trả, số khách -> danh sách thẻ khách sạn
export default function SearchPage() {
  const [city, setCity] = useState('');
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [guests, setGuests] = useState('2');
  const [hotels, setHotels] = useState(null); // null = chưa tìm
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSearch(e) {
    e.preventDefault();
    setError('');
    const stayError = validateStay(checkIn, checkOut);
    if (stayError) {
      setError(stayError);
      return;
    }
    if (!guests || Number(guests) < 1) {
      setError('Số khách phải từ 1 trở lên');
      return;
    }
    setLoading(true);
    try {
      const data = await api.listHotels({ city: city.trim(), checkIn, checkOut, guests: Number(guests) });
      setHotels(data.items || []);
    } catch (err) {
      setHotels(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // Tham số tìm kiếm hiện tại để mang sang trang chi tiết
  function detailQuery() {
    const p = new URLSearchParams({ checkIn, checkOut, guests });
    return `?${p.toString()}`;
  }

  return (
    <div>
      <h1 className="mb-4 text-xl font-bold text-slate-800">Tìm phòng</h1>
      <Card className="mb-6 p-5">
        <form onSubmit={handleSearch} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5" noValidate>
          <Input label="Thành phố" id="city" placeholder="VD: Đà Nẵng" value={city} onChange={(e) => setCity(e.target.value)} />
          <Input label="Ngày nhận phòng" id="checkIn" type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          <Input label="Ngày trả phòng" id="checkOut" type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          <Input label="Số khách" id="guests" type="number" min="1" max="10" value={guests} onChange={(e) => setGuests(e.target.value)} />
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Đang tìm...' : 'Tìm khách sạn'}
            </Button>
          </div>
        </form>
        {checkIn && checkOut && !validateStay(checkIn, checkOut) && (
          <p className="mt-3 text-sm text-slate-500">
            {calcNights(checkIn, checkOut)} đêm · {Number(guests) || 0} khách
          </p>
        )}
      </Card>

      {error && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={hotels === null ? handleSearch : undefined} />
        </div>
      )}

      {loading && <Spinner label="Đang tìm khách sạn..." />}

      {!loading && hotels !== null && hotels.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Không tìm thấy khách sạn nào phù hợp. Hãy thử thành phố khác hoặc đổi ngày.
        </Card>
      )}

      {!loading && hotels !== null && hotels.length > 0 && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {hotels.map((h) => (
            <Card key={h.id} className="flex flex-col p-5">
              <h2 className="text-base font-semibold text-slate-800">{h.name}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {h.city} · {h.address}
              </p>
              {h.description && <p className="mt-2 line-clamp-2 text-sm text-slate-600">{h.description}</p>}
              <div className="mt-4 flex items-center justify-between">
                <span className="text-sm text-slate-500">
                  Giá từ <span className="font-semibold text-primary-600">{formatVND(h.fromPrice)}</span>/đêm
                </span>
                <Link to={`/hotels/${h.id}${detailQuery()}`}>
                  <Button variant="secondary">Xem phòng</Button>
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}

      {!loading && hotels === null && !error && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Nhập thông tin và bấm "Tìm khách sạn" để bắt đầu.
        </Card>
      )}
    </div>
  );
}
