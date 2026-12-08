import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import BookingSteps from '../../components/BookingSteps.jsx';
import { Alert, Button, Card, Input, Spinner } from '../../components/ui.jsx';
import { calcNights, formatDate, formatVND, isValidPhone, validateStay } from '../../utils/format.js';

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
  const [roomGone, setRoomGone] = useState(false);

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
    <div className="animate-fade-in">
      <div className="mb-4">
        <Button variant="link" to={backDetailUrl}>
          ← Về danh sách phòng
        </Button>
      </div>

      <BookingSteps currentStep={1} />

      <div className="mb-6">
        <h1 className="text-2xl font-bold text-text sm:text-3xl">Đặt phòng</h1>
        <p className="mt-1 text-sm text-muted">
          {hotel.name} · {room.name}
        </p>
      </div>

      {/* Tổng tiền nổi bật trên mobile */}
      <Card className="mb-5 flex items-center justify-between bg-primary-soft/60 px-5 py-4 lg:hidden">
        <div>
          <span className="block text-xs font-semibold text-muted">Tổng thanh toán ({nights} đêm)</span>
          <span className="text-xs text-muted">
            {formatDate(checkIn)} → {formatDate(checkOut)}
          </span>
        </div>
        <span className="text-xl font-bold text-primary">{formatVND(total)}</span>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Form thông tin người ở */}
        <Card className="p-5 sm:p-7 lg:col-span-7">
          <h2 className="mb-5 border-b border-primary/10 pb-3 text-lg font-bold text-text">
            Thông tin người lưu trú
          </h2>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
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

            <label className="flex cursor-pointer items-center gap-2.5 rounded-input bg-primary-soft/50 px-4 py-3 text-sm font-medium text-text">
              <input
                type="checkbox"
                checked={forMyself}
                onChange={(e) => setForMyself(e.target.checked)}
                className="h-4 w-4 accent-primary"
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
                  <p className="font-semibold">Phòng vừa hết. Vui lòng chọn ngày khác hoặc loại phòng khác.</p>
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

        {/* Tóm tắt đặt phòng dính khi cuộn */}
        <aside className="lg:col-span-5">
          <div className="lg:sticky lg:top-24">
            <Card className="overflow-hidden">
              <div className="bg-gradient-to-r from-[#E0F2FE] to-[#CCFBF1] px-6 py-4">
                <span className="inline-block rounded-full bg-sun px-2.5 py-0.5 text-xs font-bold text-text">
                  Tóm tắt đặt phòng
                </span>
                <h2 className="mt-2 text-lg font-bold text-text">{hotel.name}</h2>
                <p className="text-sm text-muted">{room.name}</p>
              </div>

              <dl className="space-y-3 px-6 py-5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">Nhận phòng</dt>
                  <dd className="font-semibold text-text">{formatDate(checkIn)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Trả phòng</dt>
                  <dd className="font-semibold text-text">{formatDate(checkOut)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Số đêm</dt>
                  <dd className="font-semibold text-text">{nights} đêm</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Giá mỗi đêm</dt>
                  <dd className="text-text">{formatVND(room.pricePerNight)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">Sức chứa</dt>
                  <dd className="text-text">{room.capacity} người</dd>
                </div>
              </dl>

              <div className="border-t border-primary/10 bg-background/70 px-6 py-5">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-semibold text-muted">Tổng thanh toán</span>
                  <span className="text-2xl font-bold text-primary">{formatVND(total)}</span>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-muted">
                  Sau khi xác nhận, chỗ được giữ trong 10 phút. Bạn cần nhập mã OTP gửi về email và thanh toán toàn bộ bằng số dư ví trong thời gian này.
                </p>
              </div>
            </Card>
          </div>
        </aside>
      </div>
    </div>
  );
}
