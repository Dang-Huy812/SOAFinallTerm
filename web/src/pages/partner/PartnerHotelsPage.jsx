import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Input, Modal, Spinner, StatusBadge } from '../../components/ui.jsx';

// Trang "Khách sạn của tôi" cho PARTNER: danh sách khách sạn, huy hiệu trạng thái,
// lý do từ chối nếu REJECTED, form đăng ký mới và sửa thông tin (REJECTED -> PENDING).
export default function PartnerHotelsPage() {
  const [hotels, setHotels] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Modal thêm/sửa khách sạn
  const [modalOpen, setModalOpen] = useState(false);
  const [editingHotel, setEditingHotel] = useState(null); // null = tạo mới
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
            ? `Đã cập nhật khách sạn "${body.name}". Khách sạn đã chuyển về trạng thái PENDING chờ admin duyệt lại.`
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
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Khách sạn của tôi</h1>
          <p className="mt-1 text-sm text-slate-500">Quản lý danh sách khách sạn và theo dõi trạng thái duyệt</p>
        </div>
        <Button onClick={openCreateModal}>+ Đăng ký khách sạn mới</Button>
      </div>

      {notice && (
        <div className="mb-4">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <ErrorState error={error} onRetry={load} />
        </div>
      )}

      {loading && <Spinner label="Đang tải danh sách khách sạn..." />}

      {!loading && hotels && hotels.length === 0 && (
        <Card className="p-10 text-center text-sm text-slate-500">
          Bạn chưa có khách sạn nào. Bấm <b>"+ Đăng ký khách sạn mới"</b> để bắt đầu.
        </Card>
      )}

      {!loading && hotels && hotels.length > 0 && (
        <div className="space-y-4">
          {hotels.map((h) => (
            <Card key={h.id} className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-3">
                    <h2 className="text-lg font-semibold text-slate-800">{h.name}</h2>
                    <StatusBadge value={h.status} />
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    {h.city} · {h.address}
                  </p>
                  {h.description && <p className="mt-2 text-sm text-slate-600">{h.description}</p>}

                  {/* Lý do từ chối nếu REJECTED */}
                  {h.status === 'REJECTED' && (
                    <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                      <p className="font-semibold">Lý do từ chối:</p>
                      <p className="mt-0.5">{h.rejectReason || 'Không có lý do cụ thể.'}</p>
                      <p className="mt-1 text-xs text-red-600">
                        * Sau khi bạn sửa lại thông tin, khách sạn sẽ tự động chuyển về trạng thái <b>PENDING</b> để admin xem xét duyệt lại.
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="secondary" onClick={() => openEditModal(h)}>
                    Sửa thông tin
                  </Button>
                  <Link to={`/partner/hotels/${h.id}/room-types`}>
                    <Button variant="secondary">Quản lý loại phòng</Button>
                  </Link>
                  <Link to={`/partner/hotels/${h.id}/bookings`}>
                    <Button>Booking của khách sạn</Button>
                  </Link>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Modal đăng ký / sửa khách sạn */}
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
            <label htmlFor="hDesc" className="mb-1 block text-sm font-medium text-slate-700">
              Mô tả khách sạn (tuỳ chọn)
            </label>
            <textarea
              id="hDesc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Tiện nghi, vị trí, điểm nổi bật..."
              maxLength={2000}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500"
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
