import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, Input, Modal, Spinner } from '../../components/ui.jsx';
import { formatVND } from '../../utils/format.js';

// Trang quản lý loại phòng của khách sạn cho PARTNER: thêm mới và sửa loại phòng.
export default function PartnerRoomTypesPage() {
  const { hotelId } = useParams();

  const [hotel, setHotel] = useState(null);
  const [rooms, setRooms] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Modal thêm/sửa loại phòng
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState(null); // null = thêm mới
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState('2');
  const [pricePerNight, setPricePerNight] = useState('500000');
  const [totalRooms, setTotalRooms] = useState('5');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hData, rData] = await Promise.all([
        api.getHotel(hotelId),
        api.getRoomTypes(hotelId),
      ]);
      setHotel(hData);
      setRooms(rData.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [hotelId]);

  useEffect(() => {
    load();
  }, [load]);

  function openCreateModal() {
    setEditingRoom(null);
    setName('');
    setCapacity('2');
    setPricePerNight('500000');
    setTotalRooms('5');
    setDescription('');
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(r) {
    setEditingRoom(r);
    setName(r.name || '');
    setCapacity(String(r.capacity || 2));
    setPricePerNight(String(r.pricePerNight || 0));
    setTotalRooms(String(r.totalRooms || 0));
    setDescription(r.description || '');
    setFormError('');
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    const cap = parseInt(capacity, 10);
    const price = parseInt(pricePerNight, 10);
    const roomsCount = parseInt(totalRooms, 10);

    if (!name.trim()) {
      setFormError('Vui lòng nhập tên loại phòng');
      return;
    }
    if (!Number.isInteger(cap) || cap < 1 || cap > 10) {
      setFormError('Sức chứa phải từ 1 đến 10 người');
      return;
    }
    if (!Number.isInteger(price) || price <= 0) {
      setFormError('Giá mỗi đêm phải là số nguyên dương');
      return;
    }
    if (!Number.isInteger(roomsCount) || roomsCount < 0 || roomsCount > 1000) {
      setFormError('Tổng số phòng phải từ 0 đến 1000');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      const body = {
        name: name.trim(),
        capacity: cap,
        pricePerNight: price,
        totalRooms: roomsCount,
        description: description.trim(),
      };
      if (editingRoom) {
        await api.updatePartnerRoomType(editingRoom.id, body);
        setNotice(`Đã cập nhật loại phòng "${body.name}".`);
      } else {
        await api.createPartnerRoomType(hotelId, body);
        setNotice(`Đã thêm loại phòng "${body.name}" thành công.`);
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading && !hotel) return <Spinner label="Đang tải thông tin khách sạn và phòng..." />;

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
          <h1 className="text-xl font-bold text-slate-800">Loại phòng: {hotel?.name}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {hotel?.city} · {hotel?.address}
          </p>
        </div>
        <Button onClick={openCreateModal}>+ Thêm loại phòng mới</Button>
      </div>

      {notice && (
        <div className="mb-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Alert kind="error">{error}</Alert>
        </div>
      )}

      {loading && <Spinner label="Đang cập nhật danh sách phòng..." />}

      {!loading && rooms && rooms.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Khách sạn chưa có loại phòng nào. Bấm <b>"+ Thêm loại phòng mới"</b> để thêm.
        </Card>
      )}

      {!loading && rooms && rooms.length > 0 && (
        <div className="space-y-4">
          {rooms.map((r) => (
            <Card key={r.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="flex-1">
                <h3 className="text-base font-semibold text-slate-800">{r.name}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
                  <span>Sức chứa: <b>{r.capacity} người</b></span>
                  <span>Tổng số phòng: <b>{r.totalRooms} phòng</b></span>
                  <span>
                    Giá mỗi đêm: <b className="text-primary-600">{formatVND(r.pricePerNight)}</b>
                  </span>
                </div>
                {r.description && <p className="mt-2 text-sm text-slate-600">{r.description}</p>}
              </div>
              <Button variant="secondary" onClick={() => openEditModal(r)}>
                Sửa loại phòng
              </Button>
            </Card>
          ))}
        </div>
      )}

      {/* Modal Thêm / Sửa loại phòng */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingRoom ? `Sửa loại phòng: ${editingRoom.name}` : 'Thêm loại phòng mới'}
      >
        <form onSubmit={handleSave} className="space-y-4" noValidate>
          {formError && <Alert kind="error">{formError}</Alert>}
          <Input
            label="Tên loại phòng *"
            id="rtName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="VD: Phòng Deluxe Hướng Biển"
            maxLength={200}
            required
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Sức chứa (1-10 người) *"
              id="rtCapacity"
              type="number"
              min="1"
              max="10"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              required
            />
            <Input
              label="Tổng số phòng (0-1000) *"
              id="rtTotal"
              type="number"
              min="0"
              max="1000"
              value={totalRooms}
              onChange={(e) => setTotalRooms(e.target.value)}
              required
            />
            <Input
              label="Giá mỗi đêm (VND) *"
              id="rtPrice"
              type="number"
              step="10000"
              min="1000"
              value={pricePerNight}
              onChange={(e) => setPricePerNight(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="rtDesc" className="mb-1 block text-sm font-medium text-slate-700">
              Mô tả loại phòng (tuỳ chọn)
            </label>
            <textarea
              id="rtDesc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Giường đơn, ban công, bồn tắm, minibar..."
              maxLength={2000}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setModalOpen(false)} disabled={saving}>
              Huỷ
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Đang lưu...' : editingRoom ? 'Lưu thay đổi' : 'Thêm loại phòng'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
