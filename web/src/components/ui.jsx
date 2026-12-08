import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import CityArt from './CityArt.jsx';

// Bộ thành phần giao diện dùng chung theo phong cách Tạp chí lữ hành Đông Dương.

export function Button({
  children,
  variant = 'primary',
  to,
  className = '',
  type = 'button',
  ...props
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-[2px] px-4 py-2.5 text-sm font-medium tracking-wide transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-45';
  const variants = {
    primary: 'border border-lacquer bg-lacquer text-ivory hover:bg-lacquer-dark hover:border-lacquer-dark',
    secondary: 'border border-ink/25 bg-ivory text-ink hover:border-ink/60 hover:bg-paper',
    danger: 'border border-lacquer-dark bg-lacquer-dark text-ivory hover:bg-ink hover:border-ink',
    ghost: 'border border-transparent bg-transparent text-ink hover:bg-ink/5',
    link: 'border-none bg-transparent px-0 py-0 text-lacquer hover:text-lacquer-dark underline-offset-4 hover:underline',
  };

  const cls = `${base} ${variants[variant] || variants.primary} ${className}`;

  if (to) {
    return (
      <Link to={to} className={cls} {...props}>
        {children}
      </Link>
    );
  }

  return (
    <button type={type} className={cls} {...props}>
      {children}
    </button>
  );
}

export function Input({
  label,
  id,
  error,
  showError = false,
  className = '',
  onBlur,
  ...props
}) {
  const [touched, setTouched] = useState(false);
  const visibleError = (touched || showError) && error ? error : '';
  const errorId = id ? `${id}-error` : undefined;

  function handleBlur(e) {
    setTouched(true);
    if (onBlur) onBlur(e);
  }

  return (
    <div className={className}>
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-ash"
        >
          {label}
        </label>
      )}
      <input
        id={id}
        onBlur={handleBlur}
        aria-invalid={visibleError ? 'true' : undefined}
        aria-describedby={visibleError && errorId ? errorId : undefined}
        className={`block w-full rounded-[2px] border bg-ivory px-3 py-2.5 text-sm text-ink placeholder:text-ash/60 outline-none transition-colors focus:border-ink focus:ring-1 focus:ring-ink disabled:bg-paper/70 disabled:text-ash ${
          visibleError ? 'border-lacquer' : 'border-ink/25'
        }`}
        {...props}
      />
      {visibleError && (
        <p id={errorId} className="mt-1.5 text-xs text-lacquer">
          {visibleError}
        </p>
      )}
    </div>
  );
}

export function Card({ children, className = '' }) {
  return (
    <div className={`rounded-[2px] border border-ink/15 bg-ivory ${className}`}>
      {children}
    </div>
  );
}

export function Alert({ kind = 'error', children, className = '' }) {
  if (!children) return null;
  const styles = {
    error: 'border-lacquer/40 bg-lacquer-soft text-lacquer-dark',
    success: 'border-jade/40 bg-jade-soft text-jade-dark',
    info: 'border-brass/50 bg-brass-soft/60 text-ink',
  };
  return (
    <div
      role="alert"
      className={`rounded-[2px] border px-4 py-3 text-sm leading-relaxed ${styles[kind] || styles.error} ${className}`}
    >
      {children}
    </div>
  );
}

// Khối thông báo lỗi thân thiện kèm nút thử lại khi mất mạng hoặc gặp 503
export function ErrorState({ error, onRetry, className = '' }) {
  if (!error) return null;
  const msg = typeof error === 'string' ? error : error.message || 'Đã xảy ra lỗi.';
  return (
    <div className={className}>
      <Alert kind="error">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span>{msg}</span>
          {onRetry && (
            <Button
              type="button"
              variant="secondary"
              className="self-start !px-3 !py-1.5 !text-xs sm:self-auto shrink-0"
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
    <div className="flex items-center justify-center gap-3 py-12 text-sm text-ash">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink/20 border-t-lacquer" />
      <span>{label}</span>
    </div>
  );
}

export function SkeletonCard({ featured = false }) {
  return (
    <div
      className={`animate-pulse rounded-[2px] border border-ink/10 bg-ivory p-5 ${
        featured ? 'grid grid-cols-1 gap-5 md:grid-cols-12' : 'flex flex-col gap-4'
      }`}
    >
      <div className={featured ? 'h-56 bg-paper md:col-span-5' : 'h-44 bg-paper'} />
      <div className={featured ? 'flex flex-col justify-between space-y-4 md:col-span-7' : 'space-y-3'}>
        <div className="space-y-2.5">
          <div className="h-3 w-24 bg-paper" />
          <div className="h-6 w-3/4 bg-paper" />
          <div className="h-4 w-1/2 bg-paper" />
          <div className="h-10 w-full bg-paper" />
        </div>
        <div className="flex items-center justify-between border-t border-ink/10 pt-3">
          <div className="h-5 w-28 bg-paper" />
          <div className="h-9 w-24 bg-paper" />
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ title, description, city = '', actionLabel, actionTo, onAction }) {
  return (
    <Card className="px-6 py-12 text-center">
      <div className="mx-auto mb-5 w-44">
        <CityArt city={city} hotelId={1} className="h-28 w-full" />
      </div>
      {title && <h2 className="font-serif text-xl font-semibold text-ink">{title}</h2>}
      {description && <p className="mx-auto mt-2 max-w-md text-sm text-ash">{description}</p>}
      {(actionLabel && (actionTo || onAction)) && (
        <div className="mt-6">
          {actionTo ? (
            <Button variant="secondary" to={actionTo}>
              {actionLabel}
            </Button>
          ) : (
            <Button variant="secondary" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

// Nhãn trạng thái tiếng Việt (giữ nguyên giá trị gốc cho logic)
export const STATUS_LABELS = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
  SUSPENDED: 'Tạm khoá',
  HOLD: 'Đang giữ chỗ',
  OTP_SENT: 'Chờ nhập OTP',
  CONFIRMED: 'Đã xác nhận',
  CANCELLED: 'Đã huỷ',
  EXPIRED: 'Hết hạn',
  FAILED: 'Thất bại',
};

export function getStatusLabel(value) {
  return STATUS_LABELS[value] || value;
}

const STATUS_STYLES = {
  PENDING: 'border-brass/50 bg-brass-soft/60 text-ink',
  APPROVED: 'border-jade/40 bg-jade-soft text-jade-dark',
  REJECTED: 'border-lacquer/40 bg-lacquer-soft text-lacquer-dark',
  SUSPENDED: 'border-ink/25 bg-paper text-ash',
  HOLD: 'border-brass/50 bg-brass-soft/60 text-ink',
  OTP_SENT: 'border-brass/60 bg-ivory text-ink',
  CONFIRMED: 'border-jade/40 bg-jade-soft text-jade-dark',
  CANCELLED: 'border-ink/20 bg-paper text-ash',
  EXPIRED: 'border-ink/20 bg-paper text-ash',
  FAILED: 'border-lacquer/40 bg-lacquer-soft text-lacquer-dark',
};

export function StatusBadge({ value }) {
  const style = STATUS_STYLES[value] || 'border-ink/20 bg-paper text-ash';
  return (
    <span
      className={`inline-block rounded-[2px] border px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wider ${style}`}
    >
      {getStatusLabel(value)}
    </span>
  );
}

// Hộp thoại dùng chung: đóng bằng Escape, giữ focus bên trong
export function Modal({ isOpen, onClose, title, children }) {
  const dialogRef = useRef(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const prevFocused = document.activeElement;
    const dialogEl = dialogRef.current;

    // Đưa focus vào nút hoặc phần tử tương tác đầu tiên trong modal
    if (dialogEl) {
      const target =
        dialogEl.querySelector('input:not([disabled]), textarea:not([disabled]), select:not([disabled])') ||
        dialogEl.querySelector('button') ||
        dialogEl;
      target.focus();
    }

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogEl) {
        const focusable = Array.from(
          dialogEl.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (prevFocused && typeof prevFocused.focus === 'function') {
        prevFocused.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[2px] border border-ink/25 bg-ivory p-6 outline-none"
      >
        <div className="mb-4 flex items-center justify-between border-b border-ink/15 pb-3">
          <h2 id="modal-title" className="font-serif text-xl font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="rounded-[2px] px-2 py-1 text-base text-ash transition-colors hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
