import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Modal, Spinner, StatusBadge } from '../../components/ui.jsx';
import { formatDateTime } from '../../utils/format.js';

const STATUS_FILTERS = [
  ['PENDING', 'Chờ duyệt (PENDING)'],
  ['APPROVED', 'Đã duyệt (APPROVED)'],
  ['REJECTED', 'Đã từ chối (REJECTED)'],
  ['SUSPENDED', 'Đã khoá (SUSPENDED)'],
  ['', 'Tất cả'],
];

// Trang duyệt khách sạn cho ADMIN: lọc theo trạng thái (mặc định PENDING);
// các nút Duyệt, Từ chối (hộp thoại bắt buộc lý do), Khoá, Mở khoá chỉ hiện
// khi chuyển trạng thái đó hợp lệ theo hợp đồng; xử lý 409 INVALID_STATUS_TRANSITION.
export default function AdminHotelsPage() {
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [hotels, setHotels] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Hộp thoại từ chối
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getAdminHotels(statusFilter || undefined);
      setHotels(data.items || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleStatusChange(hotel, newStatus, reason) {
    setActing(true);
    setError('');
    setNotice('');
    try {
      const updated = await api.updateHotelStatus(hotel.id, {
        status: newStatus,
        rejectReason: reason,
      });
      setNotice(`Đã chuyển khách sạn #${updated.id} ("${updated.name}") sang trạng thái ${updated.status}.`);
      setRejectTarget(null);
      setRejectReason('');
      load();
    } catch (err) {
      if (err.code === 'INVALID_STATUS_TRANSITION') {
        setError(`Trạng thái khách sạn #${hotel.id} đã thay đổi bởi thao tác khác. Danh sách vừa được cập nhật lại.`);
        setRejectTarget(null);
        load();
      } else {
        setError(err.message);
      }
    } finally {
      setActing(false);
    }
  }

  function submitReject(e) {
    e.preventDefault();
    if (!rejectReason.trim()) {
      setRejectError('Vui lòng nhập lý do từ chối (bắt buộc).');
      return;
    }
    setRejectError('');
    handleStatusChange(rejectTarget, 'REJECTED', rejectReason.trim());
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800">Duyệt khách sạn</h1>
          <p className="mt-1 text-sm text-slate-500">Xem xét và phê duyệt các khách sạn do đối tác đăng ký</p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="hFilter" className="text-sm font-medium text-slate-700">Lọc theo:</label>
          <select
            id="hFilter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-primary-500"
          >
            {STATUS_FILTERS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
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
          Không có khách sạn nào ở trạng thái này.
        </Card>
      )}

      {!loading && hotels && hotels.length > 0 && (
        <div className="space-y-4">
          {hotels.map((h) => {
            // Theo hợp đồng:
            // PENDING -> APPROVED | REJECTED
            // APPROVED -> SUSPENDED
            // SUSPENDED -> APPROVED
            const canApprove = h.status === 'PENDING' || h.status === 'SUSPENDED';
            const canReject = h.status === 'PENDING';
            const canSuspend = h.status === 'APPROVED';

            return (
              <Card key={h.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3">
                      <h2 className="text-lg font-semibold text-slate-800">#{h.id} - {h.name}</h2>
                      <StatusBadge value={h.status} />
                    </div>
                    <p className="mt-1 text-sm text-slate-500">
                      {h.city} · {h.address}
                    </p>
                    {h.description && <p className="mt-2 text-sm text-slate-600">{h.description}</p>}
                    <p className="mt-2 text-xs text-slate-400">
                      Chủ sở hữu ID: #{h.ownerId} · Tạo lúc {formatDateTime(h.createdAt)}
                    </p>

                    {h.status === 'REJECTED' && h.rejectReason && (
                      <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                        <span className="font-semibold">Lý do từ chối:</span> {h.rejectReason}
                      </div>
                    )}
                  </div>

                  {/* Nút hành động theo trạng thái hợp lệ */}
                  <div className="flex flex-wrap items-center gap-2">
                    {canApprove && (
                      <Button
                        onClick={() => handleStatusChange(h, 'APPROVED')}
                        disabled={acting}
                        className="!bg-emerald-600 hover:!bg-emerald-700"
                      >
                        {h.status === 'SUSPENDED' ? 'Mở khoá' : 'Duyệt (APPROVED)'}
                      </Button>
                    )}
                    {canReject && (
                      <Button
                        variant="danger"
                        onClick={() => {
                          setRejectTarget(h);
                          setRejectReason('');
                          setRejectError('');
                        }}
                        disabled={acting}
                      >
                        Từ chối (REJECTED)
                      </Button>
                    )}
                    {canSuspend && (
                      <Button
                        variant="secondary"
                        onClick={() => handleStatusChange(h, 'SUSPENDED')}
                        disabled={acting}
                        className="!border-amber-400 !text-amber-800 hover:!bg-amber-50"
                      >
                        Khoá (SUSPENDED)
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Hộp thoại từ chối khách sạn (bắt buộc nhập lý do) */}
      <Modal
        isOpen={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={`Từ chối khách sạn #${rejectTarget?.id} ("${rejectTarget?.name}")`}
      >
        <form onSubmit={submitReject} className="space-y-4" noValidate>
          {rejectError && <Alert kind="error">{rejectError}</Alert>}
          <p className="text-sm text-slate-600">
            Vui lòng nêu rõ lý do từ chối để đối tác biết và khắc phục thông tin:
          </p>
          <div>
            <label htmlFor="rReason" className="mb-1 block text-sm font-medium text-slate-700">
              Lý do từ chối *
            </label>
            <textarea
              id="rReason"
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="VD: Thiếu giấy phép kinh doanh khách sạn / Địa chỉ không hợp lệ..."
              maxLength={500}
              required
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={() => setRejectTarget(null)} disabled={acting}>
              Huỷ
            </Button>
            <Button variant="danger" type="submit" disabled={acting}>
              {acting ? 'Đang xử lý...' : 'Xác nhận từ chối'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
