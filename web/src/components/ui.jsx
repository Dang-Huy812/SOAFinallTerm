import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import CityArt from './CityArt.jsx';

// Bộ thành phần giao diện dùng chung với hệ token sáng, bo góc mềm và bóng ngả xanh.

export function Button({
  children,
  variant = 'primary',
  to,
  className = '',
  type = 'button',
  ...props
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-45';
  const variants = {
    primary: 'bg-primary text-white shadow-soft hover:bg-primary-dark',
    secondary: 'border border-primary/25 bg-surface text-text hover:border-primary/50 hover:bg-primary-soft/60',
    danger: 'bg-danger text-white shadow-soft hover:bg-danger-dark',
    ghost: 'bg-transparent text-text hover:bg-primary-soft/60',
    link: 'rounded-lg bg-transparent px-0 py-0 font-medium text-primary hover:text-primary-dark underline-offset-4 hover:underline',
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
        <label htmlFor={id} className="mb-1.5 block text-xs font-semibold text-muted">
          {label}
        </label>
      )}
      <input
        id={id}
        onBlur={handleBlur}
        aria-invalid={visibleError ? 'true' : undefined}
        aria-describedby={visibleError && errorId ? errorId : undefined}
        className={`block w-full rounded-input border bg-surface px-3.5 py-2.5 text-sm text-text placeholder:text-muted/60 outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:bg-background disabled:text-muted ${
          visibleError ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-primary/20'
        }`}
        {...props}
      />
      {visibleError && (
        <p id={errorId} className="mt-1.5 text-xs font-medium text-danger">
          {visibleError}
        </p>
      )}
    </div>
  );
}

export function Card({ children, className = '', hover = false }) {
  return (
    <div
      className={`rounded-card border border-primary/10 bg-surface shadow-soft ${
        hover ? 'transition-all duration-200 hover:-translate-y-1 hover:shadow-soft-lg' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function Alert({ kind = 'error', children, className = '' }) {
  if (!children) return null;
  const styles = {
    error: 'border-danger/25 bg-danger-soft text-danger-dark',
    success: 'border-success/25 bg-success-soft text-success',
    info: 'border-primary/20 bg-primary-soft text-text',
  };
  return (
    <div
      role="alert"
      className={`rounded-card border px-4 py-3 text-sm leading-relaxed ${styles[kind] || styles.error} ${className}`}
    >
      {children}
    </div>
  );
}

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
              className="self-start !px-3.5 !py-1.5 !text-xs sm:self-auto shrink-0"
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
    <div className="flex items-center justify-center gap-3 py-12 text-sm text-muted">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
      <span>{label}</span>
    </div>
  );
}

export function SkeletonCard() {
  return (
    <Card className="animate-pulse p-5">
      <div className="h-44 rounded-input bg-primary-soft/60" />
      <div className="mt-4 space-y-3">
        <div className="h-4 w-20 rounded-full bg-primary-soft/80" />
        <div className="h-6 w-3/4 rounded-lg bg-primary-soft/70" />
        <div className="h-4 w-1/2 rounded-lg bg-primary-soft/50" />
        <div className="flex items-center justify-between pt-3">
          <div className="h-5 w-24 rounded-lg bg-primary-soft/70" />
          <div className="h-9 w-24 rounded-full bg-primary-soft/80" />
        </div>
      </div>
    </Card>
  );
}

export function EmptyState({ title, description, city = '', actionLabel, actionTo, onAction }) {
  return (
    <Card className="px-6 py-12 text-center">
      <div className="mx-auto mb-5 w-48">
        <CityArt city={city} hotelId={1} className="h-28 w-full" />
      </div>
      {title && <h2 className="text-xl font-bold text-text">{title}</h2>}
      {description && <p className="mx-auto mt-2 max-w-md text-sm text-muted">{description}</p>}
      {(actionLabel && (actionTo || onAction)) && (
        <div className="mt-6">
          {actionTo ? (
            <Button variant="primary" to={actionTo}>
              {actionLabel}
            </Button>
          ) : (
            <Button variant="primary" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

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
  PENDING: 'bg-sun text-text',
  APPROVED: 'bg-success-soft text-success',
  REJECTED: 'bg-danger-soft text-danger',
  SUSPENDED: 'bg-background text-muted border border-primary/15',
  HOLD: 'bg-sun text-text',
  OTP_SENT: 'bg-accent-soft text-text',
  CONFIRMED: 'bg-success-soft text-success',
  CANCELLED: 'bg-background text-muted border border-primary/15',
  EXPIRED: 'bg-background text-muted border border-primary/15',
  FAILED: 'bg-danger-soft text-danger',
};

export function StatusBadge({ value }) {
  const style = STATUS_STYLES[value] || 'bg-background text-muted';
  return (
    <span className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${style}`}>
      {getStatusLabel(value)}
    </span>
  );
}

export function Modal({ isOpen, onClose, title, children }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevFocused = document.activeElement;
    const dialogEl = dialogRef.current;

    if (dialogEl) {
      const focusable = dialogEl.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length > 0) focusable[0].focus();
      else dialogEl.focus();
    }

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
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
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/50 px-4 py-6 backdrop-blur-xs"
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
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-card border border-primary/15 bg-surface p-6 shadow-soft-lg outline-none"
      >
        <div className="mb-4 flex items-center justify-between border-b border-primary/10 pb-3">
          <h2 id="modal-title" className="text-lg font-bold text-text">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="rounded-full px-2.5 py-1 text-base text-muted transition-colors hover:bg-primary-soft hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
