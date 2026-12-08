import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Modal,
  Spinner,
  StatusBadge,
  getStatusLabel,
} from '../../components/ui.jsx';
import { formatDateTime } from '../../utils/format.js';

const STATUS_FILTERS = [
  ['PENDING', 'Chờ duyệt'],
  ['APPROVED', 'Đã duyệt'],
  ['REJECTED', 'Đã từ chối'],
  ['SUSPENDED', 'Tạm khoá'],
  ['', 'Tất cả'],
];

export default function AdminHotelsPage() {
  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [hotels, setHotels] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
      setNotice(
        `Đã chuyển khách sạn #${updated.id} ("${updated.name}") sang trạng thái ${getStatusLabel(updated.status)}.`
      );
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">Duyệt khách sạn</h1>
          <p className="mt-1 text-sm text-muted">Xem xét và phê duyệt các hồ sơ khách sạn do đối tác đăng ký.</p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="hFilter" className="text-xs font-semibold text-muted">
            Lọc theo:
          </label>
          <select
            id="hFilter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-input border border-primary/20 bg-surface px-3.5 py-2 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          >
            {STATUS_FILTERS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      </div>

      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <ErrorState error={error} onRetry={load} />}

      {loading && <Spinner label="Đang tải danh sách khách sạn..." />}

      {!loading && hotels && hotels.length === 0 && (
        <EmptyState
          title="Không có khách sạn nào"
          description="Không có hồ sơ khách sạn nào ở trạng thái đang lọc."
        />
      )}

      {!loading && hotels && hotels.length > 0 && (
        <div className="space-y-3">
          {hotels.map((h) => {
            const canApprove = h.status === 'PENDING' || h.status === 'SUSPENDED';
            const canReject = h.status === 'PENDING';
            const canSuspend = h.status === 'APPROVED';

            return (
              <Card key={h.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono text-xs font-bold text-muted">#{h.id}</span>
                      <h2 className="text-lg font-bold text-text">{h.name}</h2>
                      <StatusBadge value={h.status} />
                    </div>
                    <p className="mt-1 text-sm text-muted">
                      {h.city} · {h.address}
                    </p>
                    {h.description && <p className="mt-2 text-sm text-text/85">{h.description}</p>}
                    <p className="mt-2 text-xs text-muted">
                      Chủ sở hữu: #{h.ownerId} · Tạo lúc {formatDateTime(h.createdAt)}
                    </p>

                    {h.status === 'REJECTED' && h.rejectReason && (
                      <div className="mt-3 rounded-input border border-danger/25 bg-danger-soft p-3 text-sm text-danger-dark">
                        <span className="font-semibold">Lý do từ chối:</span> {h.rejectReason}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canApprove && (
                      <Button
                        onClick={() => handleStatusChange(h, 'APPROVED')}
                        disabled={acting}
                        className="!bg-success !px-4 !py-1.5 !text-xs hover:!bg-success/90"
                      >
                        {h.status === 'SUSPENDED' ? 'Mở khoá' : 'Duyệt'}
                      </Button>
                    )}
                    {canReject && (
                      <Button
                        variant="danger"
                        className="!px-4 !py-1.5 !text-xs"
                        onClick={() => {
                          setRejectTarget(h);
                          setRejectReason('');
                          setRejectError('');
                        }}
                        disabled={acting}
                      >
                        Từ chối
                      </Button>
                    )}
                    {canSuspend && (
                      <Button
                        variant="secondary"
                        className="!px-4 !py-1.5 !text-xs"
                        onClick={() => handleStatusChange(h, 'SUSPENDED')}
                        disabled={acting}
                      >
                        Khoá
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={`Từ chối khách sạn #${rejectTarget?.id}`}
      >
        <form onSubmit={submitReject} className="space-y-4" noValidate>
          {rejectError && <Alert kind="error">{rejectError}</Alert>}
          <p className="text-sm text-muted">
            Nêu rõ lý do từ chối khách sạn <strong className="text-text">“{rejectTarget?.name}”</strong> để đối tác biết và khắc phục:
          </p>
          <div>
            <label htmlFor="rReason" className="mb-1.5 block text-xs font-semibold text-muted">
              Lý do từ chối *
            </label>
            <textarea
              id="rReason"
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="VD: Thiếu giấy phép kinh doanh / Địa chỉ không hợp lệ..."
              maxLength={500}
              required
              className="block w-full rounded-input border border-primary/20 bg-surface px-3.5 py-2.5 text-sm text-text outline-none focus:border-danger focus:ring-2 focus:ring-danger/20"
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
