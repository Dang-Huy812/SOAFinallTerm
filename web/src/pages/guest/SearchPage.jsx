import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import CityArt from '../../components/CityArt.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  SkeletonCard,
} from '../../components/ui.jsx';
import { calcNights, formatVND, validateStay } from '../../utils/format.js';

const QUICK_CITIES = ['Hà Nội', 'Đà Nẵng', 'TP. Hồ Chí Minh'];

// Trang tìm phòng: hero gradient trời và biển, thanh tìm kiếm lớn nổi bật nhất,
// kết quả dạng lưới thẻ đều, giá rõ ràng. Lưu điều kiện tìm vào URL query.
export default function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const [city, setCity] = useState(searchParams.get('city') || '');
  const [checkIn, setCheckIn] = useState(searchParams.get('checkIn') || '');
  const [checkOut, setCheckOut] = useState(searchParams.get('checkOut') || '');
  const [guests, setGuests] = useState(searchParams.get('guests') || '2');

  const [hotels, setHotels] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const runSearch = useCallback(async ({ qCity, qCheckIn, qCheckOut, qGuests }) => {
    setError('');
    setLoading(true);
    try {
      const data = await api.listHotels({
        city: qCity.trim(),
        checkIn: qCheckIn,
        checkOut: qCheckOut,
        guests: Number(qGuests),
      });
      setHotels(data.items || []);
    } catch (err) {
      setHotels(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const qCity = searchParams.get('city') || '';
    const qIn = searchParams.get('checkIn') || '';
    const qOut = searchParams.get('checkOut') || '';
    const qGuests = searchParams.get('guests') || '2';

    setCity(qCity);
    setCheckIn(qIn);
    setCheckOut(qOut);
    setGuests(qGuests);

    if (qIn && qOut && !validateStay(qIn, qOut) && Number(qGuests) >= 1) {
      runSearch({ qCity, qCheckIn: qIn, qCheckOut: qOut, qGuests });
    }
  }, [searchParams, runSearch]);

  const stayError = validateStay(checkIn, checkOut);
  const guestsError = !guests || Number(guests) < 1 ? 'Số khách phải từ 1 trở lên' : '';

  function handleSearch(e) {
    e.preventDefault();
    setSubmitted(true);
    setError('');
    if (stayError) {
      setError(stayError);
      return;
    }
    if (guestsError) {
      setError(guestsError);
      return;
    }

    const nextParams = new URLSearchParams();
    if (city.trim()) nextParams.set('city', city.trim());
    nextParams.set('checkIn', checkIn);
    nextParams.set('checkOut', checkOut);
    nextParams.set('guests', String(Number(guests)));
    setSearchParams(nextParams);
  }

  function handleRetry() {
    if (!stayError && !guestsError) {
      runSearch({ qCity: city, qCheckIn: checkIn, qCheckOut: checkOut, qGuests: guests });
    }
  }

  function detailQuery() {
    const p = new URLSearchParams({ checkIn, checkOut, guests });
    return `?${p.toString()}`;
  }

  const validDates = checkIn && checkOut && !stayError;
  const nightsCount = validDates ? calcNights(checkIn, checkOut) : 0;

  return (
    <div className="animate-fade-in space-y-8">
      {/* Hero sáng gradient trời và biển */}
      <section className="relative">
        <div className="grid grid-cols-1 items-center gap-8 rounded-card bg-gradient-to-br from-[#E0F2FE] to-[#CCFBF1] px-6 pb-16 pt-8 shadow-soft sm:px-10 sm:pt-10 lg:grid-cols-12 lg:pb-20">
          <div className="space-y-3 lg:col-span-7">
            <span className="inline-block rounded-full bg-sun px-3.5 py-1 text-xs font-bold text-text">
              Tìm phòng nhanh chóng
            </span>
            <h1 className="text-3xl font-bold leading-tight text-text sm:text-4xl lg:text-5xl">
              Tìm điểm dừng chân cho kỳ nghỉ của bạn
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-muted sm:text-base">
              Nhập thành phố, chọn ngày nhận – trả phòng và số khách để xem ngay các khách sạn còn phòng trống.
            </p>
          </div>
          <div className="lg:col-span-5">
            <CityArt city={city || 'Đà Nẵng'} hotelId={3} className="mx-auto h-48 w-full max-w-sm shadow-soft sm:h-52" />
          </div>
        </div>

        {/* Thanh tìm kiếm lớn nổi bật nhất */}
        <Card className="relative z-10 mx-auto -mt-12 max-w-5xl border-primary/15 p-5 shadow-soft-lg sm:p-6">
          <form onSubmit={handleSearch} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12" noValidate>
            <div className="lg:col-span-4">
              <Input
                label="Thành phố"
                id="city"
                placeholder="VD: Đà Nẵng"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            </div>
            <div className="lg:col-span-3">
              <Input
                label="Ngày nhận phòng"
                id="checkIn"
                type="date"
                value={checkIn}
                onChange={(e) => setCheckIn(e.target.value)}
              />
            </div>
            <div className="lg:col-span-3">
              <Input
                label="Ngày trả phòng"
                id="checkOut"
                type="date"
                value={checkOut}
                onChange={(e) => setCheckOut(e.target.value)}
              />
            </div>
            <div className="lg:col-span-2">
              <Input
                label="Số khách"
                id="guests"
                type="number"
                min="1"
                max="10"
                value={guests}
                onChange={(e) => setGuests(e.target.value)}
                error={guestsError}
                showError={submitted}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-primary/10 pt-3 sm:col-span-2 lg:col-span-12">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-muted">Gợi ý nhanh:</span>
                {QUICK_CITIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCity(c)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      city === c
                        ? 'bg-accent text-text'
                        : 'bg-primary-soft/70 text-text hover:bg-primary-soft'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              <div className="flex w-full flex-wrap items-center justify-between gap-4 sm:w-auto sm:justify-end">
                {validDates && (
                  <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success">
                    {nightsCount} đêm · {Number(guests) || 0} khách
                  </span>
                )}
                <Button type="submit" className="w-full sm:w-auto" disabled={loading}>
                  {loading ? 'Đang tìm...' : 'Tìm khách sạn'}
                </Button>
              </div>
            </div>
          </form>
        </Card>
      </section>

      {error && (
        <ErrorState error={error} onRetry={hotels === null && validDates ? handleRetry : undefined} />
      )}

      {loading && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Đang tìm khách sạn">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      )}

      {!loading && hotels !== null && hotels.length === 0 && (
        <EmptyState
          city={city}
          title="Không tìm thấy khách sạn phù hợp"
          description="Hãy thử đổi thành phố khác hoặc chọn một khoảng ngày lưu trú khác."
        />
      )}

      {/* Lưới thẻ đều, giá rõ ràng */}
      {!loading && hotels !== null && hotels.length > 0 && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-2xl font-bold text-text">Khách sạn phù hợp</h2>
            <span className="rounded-full bg-primary-soft px-3.5 py-1 text-xs font-semibold text-primary">
              {hotels.length} kết quả
            </span>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {hotels.map((h) => (
              <Card key={h.id} hover className="flex flex-col overflow-hidden p-5">
                <CityArt city={h.city} hotelId={h.id} className="h-44 w-full" />

                <div className="mt-4 flex-1">
                  <span className="inline-block rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-text">
                    {h.city}
                  </span>
                  <h3 className="mt-2 text-lg font-bold text-text">{h.name}</h3>
                  <p className="mt-1 text-sm text-muted">{h.address}</p>
                  {h.description && (
                    <p className="mt-2 line-clamp-2 text-sm text-muted">{h.description}</p>
                  )}
                </div>

                <div className="mt-5 flex items-center justify-between gap-3 border-t border-primary/10 pt-4">
                  <div>
                    <span className="block text-xs text-muted">Giá từ</span>
                    <span className="text-lg font-bold text-primary">
                      {formatVND(h.fromPrice)}
                    </span>
                    <span className="text-xs text-muted">/đêm</span>
                  </div>
                  <Button variant="primary" to={`/hotels/${h.id}${detailQuery()}`}>
                    Xem phòng
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {!loading && hotels === null && !error && (
        <EmptyState
          city="Đà Nẵng"
          title="Sẵn sàng cho chuyến đi mới"
          description="Chọn ngày nhận, ngày trả phòng và bấm “Tìm khách sạn” để xem các lựa chọn đang mở đón khách."
        />
      )}
    </div>
  );
}
