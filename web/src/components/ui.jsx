// Bộ thành phần giao diện dùng chung để các trang nhất quán về màu sắc, nút,
// thẻ, trạng thái đang tải và thông báo lỗi/thành công.

export function Button({ children, variant = 'primary', className = '', ...props }) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50';
  const variants = {
    primary: 'bg-primary-600 text-white hover:bg-primary-700',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50',
    danger: 'bg-red-600 text-white hover:bg-red-700',
  };
  return (
    <button className={`${base} ${variants[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Input({ label, id, error, className = '', ...props }) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
          {label}
        </label>
      )}
      <input
        id={id}
        className={`block w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary-500 ${
          error ? 'border-red-400' : 'border-slate-300'
        }`}
        {...props}
      />
    </div>
  );
}

export function Card({ children, className = '' }) {
  return <div className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</div>;
}

export function Alert({ kind = 'error', children }) {
  if (!children) return null;
  const styles = {
    error: 'bg-red-50 text-red-700 border-red-200',
    success: 'bg-green-50 text-green-700 border-green-200',
    info: 'bg-primary-50 text-primary-700 border-primary-100',
  };
  return (
    <div role="alert" className={`rounded-lg border px-4 py-3 text-sm ${styles[kind]}`}>
      {children}
    </div>
  );
}

// Khối thông báo lỗi thân thiện kèm nút thử lại khi mất mạng hoặc gặp 503
export function ErrorState({ error, onRetry, className = '' }) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : error.message || 'Đã xảy ra lỗi.';
  return (
    <div className={`space-y-3 ${className}`}>
      <Alert kind="error">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>{msg}</span>
          {onRetry && (
            <Button
              type="button"
              variant="secondary"
              className="!py-1 !px-2.5 !text-xs self-start sm:self-auto shrink-0 !border-red-300 hover:!bg-red-100"
              onClick={onRetry}
            >
              Thử lại
            </Button>
          )}
        </div>
      </Alert>
    </div>
  );
}

export function Spinner({ label = 'Đang tải...' }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-sm text-slate-500">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-primary-600" />
      {label}
    </div>
  );
}

// Nhãn trạng thái khách sạn / booking, màu theo giá trị
const STATUS_STYLES = {
  PENDING: 'bg-amber-100 text-amber-700',
  APPROVED: 'bg-green-100 text-green-700',
  REJECTED: 'bg-red-100 text-red-700',
  SUSPENDED: 'bg-slate-200 text-slate-700',
  HOLD: 'bg-amber-100 text-amber-700',
  OTP_SENT: 'bg-sky-100 text-sky-700',
  CONFIRMED: 'bg-green-100 text-green-700',
  CANCELLED: 'bg-slate-200 text-slate-700',
  EXPIRED: 'bg-slate-200 text-slate-500',
  FAILED: 'bg-red-100 text-red-700',
};

export function StatusBadge({ value }) {
  const style = STATUS_STYLES[value] || 'bg-slate-100 text-slate-600';
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${style}`}>{value}</span>;
}

export function Modal({ isOpen, onClose, title, children }) {
  if (!isOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4"
      role="dialog"
      aria-modal="true"
    >
      <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-lg font-bold text-slate-800">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-lg font-semibold text-slate-400 hover:text-slate-600"
          >
            ✕
          </button>
        </div>
        {children}
      </Card>
    </div>
  );
}

// Định dạng tiền/ngày nằm ở src/utils/format.js (formatVND, formatDate, ...)
