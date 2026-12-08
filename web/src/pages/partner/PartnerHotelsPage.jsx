import { useCallback, useEffect, useState } from 'react';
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
  StatusBadge,
} from '../../components/ui.jsx';

// Trang "Khách sạn của tôi" cho PARTNER: tiết chế, ưu tiên mật độ thông tin và thao tác nhanh.
export default function PartnerHotelsPage() {
  const [hotels, setHotels] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingHotel, setEditingHotel] = useState(null);
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getPartnerHotels();
      setHotels(data.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreateModal() {
    setEditingHotel(null);
    setName('');
    setCity('');
    setAddress('');
    setDescription('');
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(h) {
    setEditingHotel(h);
    setName(h.name || '');
    setCity(h.city || '');
    setAddress(h.address || '');
    setDescription(h.description || '');
    setFormError('');
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!name.trim() || !city.trim() || !address.trim()) {
      setFormError('Vui lòng điền đầy đủ Tên, Thành phố và Địa chỉ');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const body = {
        name: name.trim(),
        city: city.trim(),
        address: address.trim(),
        description: description.trim(),
      };
      if (editingHotel) {
        await api.updatePartnerHotel(editingHotel.id, body);
        setNotice(
          editingHotel.status === 'REJECTED'
            ? `Đã cập nhật khách sạn "${body.name}". Khách sạn đã chuyển về trạng thái Chờ duyệt để admin xem xét lại.`
            : `Đã cập nhật thông tin khách sạn "${body.name}".`
        );
      } else {
        await api.createPartnerHotel(body);
        setNotice(`Đã đăng ký khách sạn "${body.name}" thành công, đang chờ admin duyệt.`);
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-ink/15 pb-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ash">
            Cổng đối tác
          </p>
          <h1 className="mt-1 font-serif text-2xl font-semibold text-ink">Khách sạn của tôi</h1>
        </div>
        <Button onClick={openCreateModal}>+ Đăng ký khách sạn mới</Button>
      </div>

      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <ErrorState error={error} onRetry={load} />}

      {loading && <Spinner label="Đang tải danh sách khách sạn..." />}

      {!loading && hotels && hotels.length === 0 && (
        <EmptyState
          title="Bạn chưa có khách sạn nào"
          description="Đăng ký khách sạn đầu tiên để bắt đầu quản lý loại phòng và nhận đặt phòng."
          actionLabel="+ Đăng ký khách sạn mới"
          onAction={openCreateModal}
        />
      )}

      {!loading && hotels && hotels.length > 0 && (
        <div className="divide-y divide-ink/15 border border-ink/15 bg-ivory">
          {hotels.map((h) => (
            <div key={h.id} className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2 className="font-serif text-lg font-semibold text-ink">{h.name}</h2>
                  <StatusBadge value={h.status} />
                </div>
                <p className="mt-1 text-sm text-ash">
                  {h.city} · {h.address}
                </p>
                {h.description && <p className="mt-2 text-sm text-ink/85">{h.description}</p>}

                {h.status === 'REJECTED' && (
                  <div className="mt-3 border border-lacquer/35 bg-lacquer-soft p-3 text-sm text-lacquer-dark">
                    <p className="font-semibold">Lý do từ chối:</p>
                    <p className="mt-0.5">{h.rejectReason || 'Không có lý do cụ thể.'}</p>
                    <p className="mt-1 text-xs">
                      * Sau khi sửa thông tin, khách sạn sẽ tự động chuyển về trạng thái <b>Chờ duyệt</b>.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" className="!px-3 !py-1.5 !text-xs" onClick={() => openEditModal(h)}>
                  Sửa thông tin
                </Button>
                <Button variant="secondary" className="!px-3 !py-1.5 !text-xs" to={`/partner/hotels/${h.id}/room-types`}>
                  Quản lý loại phòng
                </Button>
                <Button variant="primary" className="!px-3 !py-1.5 !text-xs" to={`/partner/hotels/${h.id}/bookings`}>
                  Booking của khách sạn
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingHotel ? `Sửa khách sạn #${editingHotel.id}` : 'Đăng ký khách sạn mới'}
      >
        <form onSubmit={handleSave} className="space-y-4" noValidate>
          {formError && <Alert kind="error">{formError}</Alert>}
          <Input
            label="Tên khách sạn *"
            id="hName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="VD: Khách Sạn Biển Xanh"
            maxLength={200}
            required
          />
          <Input
            label="Thành phố *"
            id="hCity"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="VD: Đà Nẵng"
            maxLength={200}
            required
          />
          <Input
            label="Địa chỉ chi tiết *"
            id="hAddress"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="VD: 123 Đường Võ Nguyên Giáp, Sơn Trà"
            maxLength={200}
            required
          />
          <div>
            <label
              htmlFor="hDesc"
              className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-ash"
            >
              Mô tả khách sạn (tuỳ chọn)
            </label>
            <textarea
              id="hDesc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Vị trí, điểm nổi bật..."
              maxLength={2000}
              className="block w-full rounded-[2px] border border-ink/25 bg-ivory px-3 py-2 text-sm text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setModalOpen(false)} disabled={saving}>
              Huỷ
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Đang lưu...' : editingHotel ? 'Lưu thay đổi' : 'Đăng ký'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
