import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, Input, Spinner } from '../../components/ui.jsx';
import { calcNights, formatDate, formatVND, isValidPhone, validateStay } from '../../utils/format.js';

// Trang đặt phòng: form thông tin người ở + tóm tắt tiền. Nút "Xác nhận đặt
// phòng" chỉ bật khi dữ liệu đầy đủ và hợp lệ. Lỗi 409 ROOM_UNAVAILABLE hiển
// thị "Phòng vừa hết" kèm nút quay lại chọn ngày khác.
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
  const nameError = !guestName.trim() ? 'Vui lòng nhập tên người ở' : guestName.trim().length > 100 ? 'Tên tối đa 100 ký tự' : '';
  const phoneError = !isValidPhone(guestPhone.trim()) ? 'SĐT gồm 9-11 chữ số' : '';

  const soldOut = room && stayError === null && room.available === 0;
  const canSubmit =
    !stayError && !guestsError && !nameError && !phoneError && room && !soldOut && !submitting && !prefilling;

  async function handleSubmit(e) {
    e.preventDefault();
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
        <Link to={`/hotels/${hotelId}`} className="text-sm text-primary-600 hover:underline">← Về khách sạn</Link>
      </div>
    );
  }

  return (
    <div>
      <Link to={`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}&guests=${guests}`} className="mb-4 inline-block text-sm text-primary-600 hover:underline">
        ← Về danh sách phòng
      </Link>
      <h1 className="mb-1 text-xl font-bold text-slate-800">Đặt phòng</h1>
      <p className="mb-5 text-sm text-slate-500">
        {hotel.name} · {room.name}
      </p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Form thông tin */}
        <Card className="p-5 lg:col-span-2">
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
              />
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={forMyself}
                onChange={(e) => setForMyself(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600"
              />
              Đặt cho chính tôi (điền sẵn từ hồ sơ)
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Tên người ở"
                id="bName"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="VD: Nguyễn Văn A"
                error={nameError}
                disabled={prefilling}
              />
              <Input
                label="Số điện thoại người ở"
                id="bPhone"
                value={guestPhone}
                onChange={(e) => setGuestPhone(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="VD: 0901234567"
                error={phoneError}
                disabled={prefilling}
              />
            </div>

            {formError && <Alert kind="error">{formError}</Alert>}

            {roomGone && (
              <Alert kind="error">
                <div className="space-y-3">
                  <p className="font-medium">Phòng vừa hết. Vui lòng chọn ngày khác hoặc loại phòng khác.</p>
                  <Link to={`/hotels/${hotelId}?checkIn=${checkIn}&checkOut=${checkOut}&guests=${guests}`}>
                    <Button variant="secondary">Quay lại chọn ngày khác</Button>
                  </Link>
                </div>
              </Alert>
            )}

            {soldOut && !roomGone && (
              <Alert kind="error">Loại phòng này đã hết cho ngày đã chọn. Hãy quay lại chọn ngày khác.</Alert>
            )}

            <Button type="submit" className="w-full sm:w-auto" disabled={!canSubmit}>
              {submitting ? 'Đang tạo giữ chỗ...' : 'Xác nhận đặt phòng'}
            </Button>
          </form>
        </Card>

        {/* Tóm tắt đơn */}
        <Card className="h-fit p-5">
          <h2 className="mb-3 text-base font-semibold text-slate-800">Tóm tắt</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Nhận phòng</dt><dd>{formatDate(checkIn)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Trả phòng</dt><dd>{formatDate(checkOut)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Số đêm</dt><dd>{nights} đêm</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Giá mỗi đêm</dt><dd>{formatVND(room.pricePerNight)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Sức chứa</dt><dd>{room.capacity} người</dd></div>
            <div className="mt-2 flex justify-between border-t border-slate-200 pt-3 text-base font-bold">
              <dt>Tổng tiền</dt>
              <dd className="text-primary-600">{formatVND(total)}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-slate-400">
            Sau khi đặt, chỗ được giữ trong 10 phút. Bạn cần nhập OTP và thanh toán toàn bộ bằng số dư ví trong thời gian này.
          </p>
        </Card>
      </div>
    </div>
  );
}
