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

// Trang tìm khách sạn: lưu điều kiện tìm vào URL query để quay lại không mất kết quả.
export default function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const initialCity = searchParams.get('city') || '';
  const initialCheckIn = searchParams.get('checkIn') || '';
  const initialCheckOut = searchParams.get('checkOut') || '';
  const initialGuests = searchParams.get('guests') || '2';

  const [city, setCity] = useState(initialCity);
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const [guests, setGuests] = useState(initialGuests);

  const [hotels, setHotels] = useState(null); // null = chưa tìm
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

  // Tự động khôi phục kết quả khi URL đã có đủ ngày hợp lệ (VD: quay lại từ trang chi tiết)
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
    <div className="animate-editorial-in space-y-10">
      {/* Hero tạp chí lữ hành */}
      <section className="relative">
        <div className="grid grid-cols-1 items-center gap-8 border border-ink/15 bg-ivory px-6 pb-16 pt-8 sm:px-10 sm:pt-12 lg:grid-cols-12 lg:pb-20">
          <div className="space-y-4 lg:col-span-7">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-lacquer">
              Ấn phẩm lưu trú
            </p>
            <h1 className="font-serif text-3xl font-semibold leading-tight text-ink sm:text-4xl lg:text-5xl">
              Tìm chốn dừng chân cho hành trình sắp tới
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-ash sm:text-base">
              Chọn điểm đến, ngày nhận và trả phòng để xem danh sách khách sạn đang mở đón khách cùng mức giá minh bạch từng đêm.
            </p>
          </div>
          <div className="lg:col-span-5">
            <CityArt city={city || 'Hà Nội'} hotelId={3} variant="arch" className="mx-auto h-48 w-full max-w-sm sm:h-56" />
          </div>
        </div>

        {/* Thanh tìm kiếm nằm ngang chồng lên mép dưới hero */}
        <Card className="relative z-10 mx-auto -mt-10 max-w-5xl border-ink/25 bg-ivory p-5 sm:p-6">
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

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-3 sm:col-span-2 lg:col-span-12">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ash">
                  Gợi ý nhanh:
                </span>
                {QUICK_CITIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCity(c)}
                    className={`rounded-[2px] border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer ${
                      city === c
                        ? 'border-lacquer bg-lacquer-soft text-lacquer-dark font-medium'
                        : 'border-ink/20 bg-paper text-ink hover:border-ink/50'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              <div className="flex w-full flex-wrap items-center justify-between gap-4 sm:w-auto sm:justify-end">
                {validDates && (
                  <span className="text-xs font-medium text-jade">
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

      {/* Trạng thái đang tải: Skeleton */}
      {loading && (
        <div className="space-y-6" aria-busy="true" aria-label="Đang tìm khách sạn">
          <SkeletonCard featured />
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      )}

      {/* Không tìm thấy */}
      {!loading && hotels !== null && hotels.length === 0 && (
        <EmptyState
          city={city}
          title="Chưa tìm thấy khách sạn phù hợp"
          description="Hãy thử đổi tên thành phố hoặc chọn một khoảng ngày lưu trú khác."
        />
      )}

      {/* Kết quả kiểu bài tạp chí: thẻ đầu lớn, các thẻ sau so le */}
      {!loading && hotels !== null && hotels.length > 0 && (
        <section className="space-y-8">
          <div className="flex items-baseline justify-between border-b border-ink/15 pb-3">
            <h2 className="font-serif text-2xl font-semibold text-ink">
              Điểm dừng chân gợi ý
            </h2>
            <span className="text-xs font-medium uppercase tracking-[0.14em] text-ash">
              {hotels.length} khách sạn phù hợp
            </span>
          </div>

          {/* Thẻ đầu tiên nổi bật */}
          {(() => {
            const first = hotels[0];
            return (
              <Card className="grid grid-cols-1 gap-6 p-5 sm:p-7 md:grid-cols-12">
                <div className="md:col-span-5">
                  <CityArt
                    city={first.city}
                    hotelId={first.id}
                    variant="arch"
                    className="h-60 w-full md:h-full md:min-h-[260px]"
                  />
                </div>
                <div className="flex flex-col justify-between md:col-span-7">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
                        {first.city}
                      </span>
                      <span className="font-serif text-3xl font-semibold text-brass/70">01</span>
                    </div>
                    <h3 className="mt-2 font-serif text-2xl font-semibold text-ink sm:text-3xl">
                      {first.name}
                    </h3>
                    <p className="mt-1.5 text-sm text-ash">{first.address}</p>
                    {first.description && (
                      <p className="mt-4 line-clamp-3 text-sm leading-relaxed text-ink/85">
                        {first.description}
                      </p>
                    )}
                  </div>
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-ink/15 pt-4">
                    <div>
                      <span className="block text-[11px] uppercase tracking-[0.14em] text-ash">
                        Giá từ
                      </span>
                      <span className="font-serif text-xl font-semibold text-lacquer">
                        {formatVND(first.fromPrice)}
                      </span>
                      <span className="text-xs text-ash"> /đêm</span>
                    </div>
                    <Button variant="primary" to={`/hotels/${first.id}${detailQuery()}`}>
                      Xem phòng
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })()}

          {/* Các thẻ tiếp theo so le */}
          {hotels.length > 1 && (
            <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
              {hotels.slice(1).map((h, idx) => {
                const num = String(idx + 2).padStart(2, '0');
                const staggerClass = idx % 2 === 1 ? 'md:mt-8' : '';
                return (
                  <Card key={h.id} className={`flex flex-col p-5 sm:p-6 ${staggerClass}`}>
                    <CityArt
                      city={h.city}
                      hotelId={h.id}
                      variant="card"
                      className="h-44 w-full"
                    />
                    <div className="mt-4 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-jade">
                        {h.city}
                      </span>
                      <span className="font-serif text-xl font-semibold text-brass/70">{num}</span>
                    </div>
                    <h3 className="mt-1.5 font-serif text-xl font-semibold text-ink">
                      {h.name}
                    </h3>
                    <p className="mt-1 text-sm text-ash">{h.address}</p>
                    {h.description && (
                      <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-ink/85">
                        {h.description}
                      </p>
                    )}
                    <div className="mt-5 flex items-center justify-between gap-3 border-t border-ink/15 pt-4">
                      <div>
                        <span className="text-xs text-ash">Giá từ </span>
                        <span className="font-serif text-lg font-semibold text-lacquer">
                          {formatVND(h.fromPrice)}
                        </span>
                        <span className="text-xs text-ash">/đêm</span>
                      </div>
                      <Button variant="secondary" to={`/hotels/${h.id}${detailQuery()}`}>
                        Xem phòng
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Trạng thái ban đầu chưa tìm */}
      {!loading && hotels === null && !error && (
        <EmptyState
          city="Đà Nẵng"
          title="Sẵn sàng cho kỳ nghỉ tiếp theo"
          description="Nhập thành phố, chọn ngày nhận – trả phòng và bấm “Tìm khách sạn” để xem các điểm dừng chân đang mở đón khách."
        />
      )}
    </div>
  );
}
