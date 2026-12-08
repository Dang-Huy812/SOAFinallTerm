import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../api.js';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Spinner,
} from '../../components/ui.jsx';
import { formatVND } from '../../utils/format.js';

export default function PartnerRoomTypesPage() {
  const { hotelId } = useParams();

  const [hotel, setHotel] = useState(null);
  const [rooms, setRooms] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState(null);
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
        <Button variant="link" to="/partner/hotels">
          ← Về danh sách khách sạn của tôi
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">Loại phòng: {hotel?.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {hotel?.city} · {hotel?.address}
          </p>
        </div>
        <Button onClick={openCreateModal}>+ Thêm loại phòng mới</Button>
      </div>

      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <ErrorState error={error} onRetry={load} />}

      {loading && <Spinner label="Đang cập nhật danh sách phòng..." />}

      {!loading && rooms && rooms.length === 0 && (
        <EmptyState
          city={hotel?.city}
          title="Chưa có loại phòng nào"
          description="Thêm loại phòng đầu tiên để khách có thể tìm kiếm và đặt phòng."
          actionLabel="+ Thêm loại phòng mới"
          onAction={openCreateModal}
        />
      )}

      {!loading && rooms && rooms.length > 0 && (
        <div className="space-y-3">
          {rooms.map((r) => (
            <Card key={r.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-bold text-text">{r.name}</h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
                  <span>Sức chứa: <b className="text-text">{r.capacity} người</b></span>
                  <span>Tổng số phòng: <b className="text-text">{r.totalRooms} phòng</b></span>
                  <span>
                    Giá mỗi đêm: <b className="text-primary">{formatVND(r.pricePerNight)}</b>
                  </span>
                </div>
                {r.description && <p className="mt-2 text-sm text-text/85">{r.description}</p>}
              </div>
              <Button variant="secondary" className="!px-3.5 !py-1.5 !text-xs" onClick={() => openEditModal(r)}>
                Sửa loại phòng
              </Button>
            </Card>
          ))}
        </div>
      )}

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
              label="Sức chứa (1-10) *"
              id="rtCapacity"
              type="number"
              min="1"
              max="10"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              required
            />
            <Input
              label="Tổng số phòng *"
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
            <label htmlFor="rtDesc" className="mb-1.5 block text-xs font-semibold text-muted">
              Mô tả loại phòng (tuỳ chọn)
            </label>
            <textarea
              id="rtDesc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Giường, hướng nhìn, bố trí..."
              maxLength={2000}
              className="block w-full rounded-input border border-primary/20 bg-surface px-3.5 py-2.5 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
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
