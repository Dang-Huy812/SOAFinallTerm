import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import BookingSteps from '../../components/BookingSteps.jsx';
import { Alert, Button, Card, Input, Spinner } from '../../components/ui.jsx';
import { calcNights, formatDate, formatVND, isValidPhone, validateStay } from '../../utils/format.js';

// Trang đặt phòng: chỉ báo 3 bước, form thông tin người ở và "Phiếu giữ phòng"
// giống cuống vé dính khi cuộn; trên mobile đưa tổng tiền lên chỗ dễ thấy.
export default function BookingPage() {
  const { hotelId, roomTypeId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const checkIn = searchParams.get('checkIn') || '';
  const checkOut = searchParams.get('checkOut') || '';
  const guestsParam = searchParams.get('guests') || '1';

  const [hotel, setHotel] = useState(null);
  const [room, setRoom] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [guests, setGuests] = useState(guestsParam);
  const [forMyself, setForMyself] = useState(true);
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [prefilling, setPrefilling] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState('');
  const [roomGone, setRoomGone] = useState(false); // 409 ROOM_UNAVAILABLE

  useEffect(() => {
    (async () => {
      try {
        const h = await api.getHotel(hotelId);
        setHotel(h);
        const hasDates = !validateStay(checkIn, checkOut);
        const rt = await api.getRoomTypes(hotelId, hasDates ? { checkIn, checkOut } : {});
        const found = (rt.items || []).find((r) => String(r.id) === String(roomTypeId));
        if (found) setRoom(found);
        else setLoadError('Không tìm thấy loại phòng này trong khách sạn.');
      } catch (err) {
        setLoadError(err.message);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hotelId, roomTypeId]);

  // "Đặt cho chính tôi": tự điền họ tên và SĐT từ hồ sơ GET /users/me
  useEffect(() => {
    if (!forMyself) return;
    let cancelled = false;
    setPrefilling(true);
    api
      .getMe()
      .then((me) => {
        if (cancelled) return;
        setGuestName(me.fullName || '');
        setGuestPhone(me.phone || '');
      })
      .catch((err) => {
        if (!cancelled) setFormError(`Không tải được hồ sơ để điền sẵn: ${err.message}`);
      })
      .finally(() => {
        if (!cancelled) setPrefilling(false);
      });
    return () => {
      cancelled = true;
    };
  }, [forMyself]);

  const stayError = validateStay(checkIn, checkOut);
  const nights = useMemo(() => (stayError ? 0 : calcNights(checkIn, checkOut)), [checkIn, checkOut, stayError]);
  const total = room ? nights * room.pricePerNight : 0;

  const guestsNum = Number(guests);
  const guestsError =
    !guests || Number.isNaN(guestsNum) || guestsNum < 1
      ? 'Số khách phải từ 1 trở lên'
      : room && guestsNum > room.capacity
        ? `Số khách không được vượt sức chứa (${room.capacity} người)`
        : '';
  const nameError = !guestName.trim()
    ? 'Vui lòng nhập tên người ở'
    : guestName.trim().length > 100
      ? 'Tên tối đa 100 ký tự'
      : '';
  const phoneError = !isValidPhone(guestPhone.trim()) ? 'SĐT gồm 9-11 chữ số' : '';

  const soldOut = room && stayError === null && room.available === 0;
  const canSubmit =
    !stayError && !guestsError && !nameError && !phoneError && room && !soldOut && !submitting && !prefilling;

  async function handleSubmit(e) {
    e.preventDefault();
    setSubmitted(true);
    if (!canSubmit) return;
    setFormError('');
    setSubmitting(true);
    try {
      const booking = await api.createBooking({
        roomTypeId: Number(roomTypeId),
        checkIn,
        checkOut,
        guests: guestsNum,
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
      });
      navigate(`/bookings/${booking.id}/pay`);
    } catch (err) {
      if (err.code === 'ROOM_UNAVAILABLE') {
        setRoomGone(true);
      } else {
        setFormError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <Spinner label="Đang tải thông tin phòng..." />;
  if (loadError) {
    return (
      <div className="space-y-4">
        <Alert kind="error">{loadError}</Alert>
        <Button variant="link" to={`/hotels/${hotelId}`}>
          ← Về khách sạn
        </Button>
      </div>
    );
  }

  const backDetailUrl = `/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}&guests=${guests}`;

  return (
    <div className="animate-editorial-in">
      <div className="mb-4">
        <Button variant="link" to={backDetailUrl} className="text-xs uppercase tracking-[0.14em]">
          ← Về danh sách phòng
        </Button>
      </div>

      <BookingSteps currentStep={1} />

      <div className="mb-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
          {hotel.city}
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-ink">Đặt phòng</h1>
        <p className="mt-1 text-sm text-ash">
          {hotel.name} · {room.name}
        </p>
      </div>

      {/* Thanh tổng tiền nổi bật trên mobile */}
      <div className="mb-5 flex items-center justify-between border border-ink/20 bg-ivory px-4 py-3 lg:hidden">
        <div>
          <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-ash">
            Tổng tạm tính ({nights} đêm)
          </span>
          <span className="text-xs text-ash">
            {formatDate(checkIn)} → {formatDate(checkOut)}
          </span>
        </div>
        <span className="font-serif text-xl font-semibold text-lacquer">{formatVND(total)}</span>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Form thông tin người ở */}
        <Card className="p-5 sm:p-7 lg:col-span-7">
          <h2 className="mb-5 border-b border-ink/15 pb-3 font-serif text-xl font-semibold text-ink">
            Thông tin người lưu trú
          </h2>
          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Input label="Ngày nhận phòng" id="bIn" type="date" value={checkIn} disabled />
              <Input label="Ngày trả phòng" id="bOut" type="date" value={checkOut} disabled />
              <Input
                label="Số khách"
                id="bGuests"
                type="number"
                min="1"
                max={room.capacity}
                value={guests}
                onChange={(e) => setGuests(e.target.value)}
                error={guestsError}
                showError={submitted}
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 border border-ink/15 bg-paper/60 px-3.5 py-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={forMyself}
                onChange={(e) => setForMyself(e.target.checked)}
                className="h-4 w-4 accent-lacquer"
              />
              <span>Đặt cho chính tôi (điền sẵn từ hồ sơ)</span>
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Tên người ở"
                id="bName"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="VD: Nguyễn Văn A"
                error={nameError}
                showError={submitted}
                disabled={prefilling}
              />
              <Input
                label="Số điện thoại người ở"
                id="bPhone"
                value={guestPhone}
                onChange={(e) => setGuestPhone(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="VD: 0901234567"
                error={phoneError}
                showError={submitted}
                disabled={prefilling}
              />
            </div>

            {formError && <Alert kind="error">{formError}</Alert>}

            {roomGone && (
              <Alert kind="error">
                <div className="space-y-3">
                  <p className="font-medium">Phòng vừa hết. Vui lòng chọn ngày khác hoặc loại phòng khác.</p>
                  <Button variant="secondary" to={backDetailUrl}>
                    Quay lại chọn ngày khác
                  </Button>
                </div>
              </Alert>
            )}

            {soldOut && !roomGone && (
              <Alert kind="error">Loại phòng này đã hết cho ngày đã chọn. Hãy quay lại chọn ngày khác.</Alert>
            )}

            <div className="pt-2">
              <Button type="submit" className="w-full sm:w-auto" disabled={!canSubmit}>
                {submitting ? 'Đang tạo giữ chỗ...' : 'Xác nhận đặt phòng'}
              </Button>
            </div>
          </form>
        </Card>

        {/* Phiếu giữ phòng giống cuống vé, dính khi cuộn */}
        <aside className="lg:col-span-5">
          <div className="lg:sticky lg:top-24">
            <div className="border border-ink/25 bg-ivory">
              <div className="border-b border-ink/15 bg-paper/70 px-6 py-4">
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-lacquer">
                  Phiếu giữ phòng
                </p>
                <h2 className="mt-1 font-serif text-xl font-semibold text-ink">{hotel.name}</h2>
                <p className="text-xs text-ash">{room.name}</p>
              </div>

              <dl className="space-y-3 px-6 py-5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-ash">Nhận phòng</dt>
                  <dd className="font-medium text-ink">{formatDate(checkIn)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ash">Trả phòng</dt>
                  <dd className="font-medium text-ink">{formatDate(checkOut)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ash">Thời gian lưu trú</dt>
                  <dd className="font-medium text-ink">{nights} đêm</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ash">Giá mỗi đêm</dt>
                  <dd className="text-ink">{formatVND(room.pricePerNight)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ash">Sức chứa</dt>
                  <dd className="text-ink">{room.capacity} người</dd>
                </div>
              </dl>

              {/* Đường răng cưa cuống vé */}
              <div className="relative flex items-center px-2">
                <span className="-ml-4 h-4 w-4 rounded-full border-r border-ink/25 bg-paper" aria-hidden="true" />
                <div className="mx-1 flex-1 border-t border-dashed border-ink/30" />
                <span className="-mr-4 h-4 w-4 rounded-full border-l border-ink/25 bg-paper" aria-hidden="true" />
              </div>

              <div className="px-6 py-5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.14em] text-ash">
                    Tổng thanh toán
                  </span>
                  <span className="font-serif text-2xl font-semibold text-lacquer">
                    {formatVND(total)}
                  </span>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-ash">
                  Sau khi xác nhận, chỗ được giữ trong 10 phút. Bạn cần nhập mã OTP gửi về email và thanh toán toàn bộ bằng số dư ví trong thời gian này.
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
