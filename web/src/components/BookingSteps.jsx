// Chỉ báo 3 bước đặt phòng nhiều màu: Thông tin -> OTP -> Hoàn tất
const STEPS = [
  { num: 1, label: 'Thông tin', activeClass: 'bg-primary text-white', textClass: 'text-primary' },
  { num: 2, label: 'OTP & Thanh toán', activeClass: 'bg-sun text-text', textClass: 'text-text' },
  { num: 3, label: 'Hoàn tất', activeClass: 'bg-success text-white', textClass: 'text-success' },
];

export default function BookingSteps({ currentStep = 1 }) {
  return (
    <nav aria-label="Tiến trình đặt phòng" className="mb-6 rounded-card border border-primary/10 bg-surface p-4 shadow-soft">
      <ol className="flex flex-wrap items-center gap-3 sm:gap-6">
        {STEPS.map((step, idx) => {
          const isDone = step.num < currentStep;
          const isActive = step.num === currentStep;
          return (
            <li key={step.num} className="flex items-center gap-2.5">
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                  isDone
                    ? 'bg-success text-white'
                    : isActive
                      ? step.activeClass
                      : 'bg-primary-soft text-muted'
                }`}
              >
                {isDone ? '✓' : step.num}
              </span>
              <span
                className={`text-sm font-semibold ${
                  isDone ? 'text-success' : isActive ? step.textClass : 'text-muted'
                }`}
              >
                {step.label}
              </span>
              {idx < STEPS.length - 1 && (
                <span
                  aria-hidden="true"
                  className={`ml-1 hidden h-0.5 w-8 rounded-full sm:inline-block ${
                    isDone ? 'bg-success' : 'bg-primary-soft'
                  }`}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
