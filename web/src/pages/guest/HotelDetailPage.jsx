import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import CityArt from '../../components/CityArt.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Spinner,
} from '../../components/ui.jsx';
import { calcNights, formatVND, validateStay } from '../../utils/format.js';

// Trang chi tiết khách sạn: tách ngày đang nhập khỏi ngày đã áp dụng để khi
// đổi ô ngày không tự động gọi API lại và không thay cả trang bằng spinner.
export default function HotelDetailPage() {
  const { hotelId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialIn = searchParams.get('checkIn') || '';
  const initialOut = searchParams.get('checkOut') || '';
  const initialGuests = searchParams.get('guests') || '2';

  // Ngày đang nhập trên form
  const [draftCheckIn, setDraftCheckIn] = useState(initialIn);
  const [draftCheckOut, setDraftCheckOut] = useState(initialOut);
  const [draftGuests, setDraftGuests] = useState(initialGuests);
  const [dateFormError, setDateFormError] = useState('');

  // Ngày đã áp dụng để truy vấn phòng trống
  const [appliedCheckIn, setAppliedCheckIn] = useState(initialIn);
  const [appliedCheckOut, setAppliedCheckOut] = useState(initialOut);
  const [appliedGuests, setAppliedGuests] = useState(initialGuests);

  const [hotel, setHotel] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [error, setError] = useState('');

  const appliedDatesValid = !validateStay(appliedCheckIn, appliedCheckOut);
  const draftDatesValid = !validateStay(draftCheckIn, draftCheckOut);

  const loadInitial = useCallback(async () => {
    setInitialLoading(true);
    setError('');
    try {
      const h = await api.getHotel(hotelId);
      setHotel(h);
      const hasDates = appliedCheckIn && appliedCheckOut && !validateStay(appliedCheckIn, appliedCheckOut);
      const rt = await api.getRoomTypes(hotelId, hasDates ? { checkIn: appliedCheckIn, checkOut: appliedCheckOut } : {});
      setRooms(rt.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setInitialLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotelId]);

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  async function refreshRooms(cIn, cOut, g) {
    setRoomsLoading(true);
    setError('');
    try {
      const rt = await api.getRoomTypes(hotelId, { checkIn: cIn, checkOut: cOut });
      setRooms(rt.items || []);
      setAppliedCheckIn(cIn);
      setAppliedCheckOut(cOut);
      setAppliedGuests(g);
      setSearchParams({ checkIn: cIn, checkOut: cOut, guests: g }, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setRoomsLoading(false);
    }
  }

  function applyDates(e) {
    e.preventDefault();
    const stayError = validateStay(draftCheckIn, draftCheckOut);
    if (stayError) {
      setDateFormError(stayError);
      return;
    }
    if (!draftGuests || Number(draftGuests) < 1) {
      setDateFormError('Số khách phải từ 1 trở lên');
      return;
    }
    setDateFormError('');
    refreshRooms(draftCheckIn, draftCheckOut, String(Number(draftGuests)));
  }

  function backToSearchUrl() {
    if (appliedDatesValid) {
      const p = new URLSearchParams({
        checkIn: appliedCheckIn,
        checkOut: appliedCheckOut,
        guests: appliedGuests || '2',
      });
      return `/?${p.toString()}`;
    }
    return '/';
  }

  function bookQuery(roomTypeId) {
    const p = new URLSearchParams({
      checkIn: appliedCheckIn,
      checkOut: appliedCheckOut,
      guests: appliedGuests || '2',
    });
    return `/hotels/${hotelId}/book/${roomTypeId}?${p.toString()}`;
  }

  if (initialLoading) return <Spinner label="Đang tải thông tin khách sạn..." />;

  if (error && !hotel) {
    return (
      <div className="space-y-4">
        <ErrorState error={error} onRetry={loadInitial} />
        <Button variant="link" to={backToSearchUrl()}>
          ← Về trang tìm phòng
        </Button>
      </div>
    );
  }

  const nights = appliedDatesValid ? calcNights(appliedCheckIn, appliedCheckOut) : 0;

  return (
    <div className="animate-editorial-in space-y-8">
      <div>
        <Button variant="link" to={backToSearchUrl()} className="text-xs uppercase tracking-[0.14em]">
          ← Về trang tìm phòng
        </Button>
      </div>

      {/* Tranh khổ rộng + tiêu đề lớn kiểu tạp chí */}
      <section className="grid grid-cols-1 gap-6 border border-ink/15 bg-ivory p-5 sm:p-8 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <CityArt city={hotel.city} hotelId={hotel.id} variant="wide" className="h-56 w-full sm:h-72" />
        </div>
        <div className="flex flex-col justify-between lg:col-span-6">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
              {hotel.city}
            </span>
            <h1 className="mt-2 font-serif text-3xl font-semibold leading-tight text-ink sm:text-4xl">
              {hotel.name}
            </h1>
            <p className="mt-2 text-sm text-ash">{hotel.address}</p>
            {hotel.description && (
              <p className="mt-4 border-t border-ink/10 pt-4 text-sm leading-relaxed text-ink/85">
                {hotel.description}
              </p>
            )}
          </div>
          <div className="mt-6 flex items-center justify-between border-t border-ink/15 pt-4 text-xs text-ash">
            <span>{rooms.length} hạng phòng</span>
            {appliedDatesValid && (
              <span className="font-medium text-jade">
                Đang xem giá cho {nights} đêm · {Number(appliedGuests) || 1} khách
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Thanh chọn ngày */}
      <Card className="p-5 sm:p-6">
        <form onSubmit={applyDates} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" noValidate>
          <Input
            label="Ngày nhận phòng"
            id="dCheckIn"
            type="date"
            value={draftCheckIn}
            onChange={(e) => setDraftCheckIn(e.target.value)}
          />
          <Input
            label="Ngày trả phòng"
            id="dCheckOut"
            type="date"
            value={draftCheckOut}
            onChange={(e) => setDraftCheckOut(e.target.value)}
          />
          <Input
            label="Số khách"
            id="dGuests"
            type="number"
            min="1"
            max="10"
            value={draftGuests}
            onChange={(e) => setDraftGuests(e.target.value)}
          />
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={roomsLoading}>
              {roomsLoading ? 'Đang kiểm tra...' : 'Tìm phòng trống'}
            </Button>
          </div>
        </form>
        {dateFormError && <p className="mt-3 text-xs text-lacquer">{dateFormError}</p>}
        {!dateFormError && draftDatesValid && (
          <p className="mt-3 text-xs text-ash">
            Khoảng chọn: {calcNights(draftCheckIn, draftCheckOut)} đêm · {Number(draftGuests) || 0} khách
            {(draftCheckIn !== appliedCheckIn || draftCheckOut !== appliedCheckOut) && (
              <span className="ml-2 text-lacquer">· Bấm “Tìm phòng trống” để cập nhật số phòng.</span>
            )}
          </p>
        )}
        {!draftDatesValid && (
          <p className="mt-3 text-xs text-ash">
            Chọn ngày hợp lệ (không quá khứ, trả sau nhận, tối đa 30 đêm) và bấm “Tìm phòng trống” để xem số phòng trống và đặt phòng.
          </p>
        )}
      </Card>

      {error && (
        <ErrorState
          error={error}
          onRetry={() =>
            appliedDatesValid
              ? refreshRooms(appliedCheckIn, appliedCheckOut, appliedGuests)
              : loadInitial()
          }
        />
      )}

      {/* Danh sách loại phòng kiểu thực đơn */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between border-b border-ink/15 pb-3">
          <h2 className="font-serif text-2xl font-semibold text-ink">Các loại phòng</h2>
          {roomsLoading && <span className="text-xs text-ash">Đang cập nhật phòng trống...</span>}
        </div>

        {rooms.length === 0 ? (
          <EmptyState
            city={hotel.city}
            title="Khách sạn chưa có loại phòng nào"
            description="Vui lòng quay lại trang tìm phòng để chọn khách sạn khác."
            actionLabel="Về trang tìm phòng"
            actionTo={backToSearchUrl()}
          />
        ) : (
          <div className={`divide-y divide-ink/15 border border-ink/15 bg-ivory ${roomsLoading ? 'opacity-60' : ''}`}>
            {rooms.map((rt) => {
              const soldOut = appliedDatesValid && rt.available === 0;
              const canBook = appliedDatesValid && !soldOut && !roomsLoading;
              const totalStayPrice = appliedDatesValid ? rt.pricePerNight * nights : null;

              return (
                <div
                  key={rt.id}
                  className={`flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6 ${
                    soldOut ? 'opacity-50' : ''
                  }`}
                >
                  <div className="flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="font-serif text-xl font-semibold text-ink">{rt.name}</h3>
                      {appliedDatesValid && (
                        <span
                          className={`rounded-[2px] border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider ${
                            soldOut
                              ? 'border-lacquer/40 bg-lacquer-soft text-lacquer-dark'
                              : 'border-jade/40 bg-jade-soft text-jade-dark'
                          }`}
                        >
                          {soldOut ? 'Hết phòng' : `Còn ${rt.available} phòng trống`}
                        </span>
                      )}
                    </div>

                    <p className="text-xs uppercase tracking-[0.12em] text-ash">
                      Tối đa {rt.capacity} khách · Khách sạn có {rt.totalRooms} phòng loại này
                    </p>

                    {rt.description && (
                      <p className="max-w-2xl text-sm leading-relaxed text-ink/85">{rt.description}</p>
                    )}
                  </div>

                  <div className="flex flex-col items-start gap-3 border-t border-ink/10 pt-4 sm:items-end sm:border-t-0 sm:pt-0">
                    <div className="sm:text-right">
                      <div>
                        <span className="font-serif text-xl font-semibold text-lacquer">
                          {formatVND(rt.pricePerNight)}
                        </span>
                        <span className="text-xs text-ash"> /đêm</span>
                      </div>
                      {totalStayPrice !== null && (
                        <p className="mt-0.5 text-xs font-medium text-ink">
                          Tổng {nights} đêm: <span className="font-semibold">{formatVND(totalStayPrice)}</span>
                        </p>
                      )}
                    </div>

                    {canBook ? (
                      <Button variant="primary" to={bookQuery(rt.id)}>
                        Đặt phòng
                      </Button>
                    ) : (
                      <Button
                        disabled
                        title={appliedDatesValid ? 'Hết phòng' : 'Cần chọn ngày và bấm Tìm phòng trống trước'}
                      >
                        {appliedDatesValid ? 'Hết phòng' : 'Chọn ngày để đặt'}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
