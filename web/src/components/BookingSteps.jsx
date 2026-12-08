// Chỉ báo 3 bước đặt phòng: Thông tin -> OTP -> Hoàn tất
const STEPS = [
  { num: 1, label: 'Thông tin' },
  { num: 2, label: 'OTP & Thanh toán' },
  { num: 3, label: 'Hoàn tất' },
];

export default function BookingSteps({ currentStep = 1 }) {
  return (
    <nav aria-label="Tiến trình đặt phòng" className="mb-6 border-b border-ink/15 pb-4">
      <ol className="flex flex-wrap items-center gap-3 sm:gap-6">
        {STEPS.map((step, idx) => {
          const isDone = step.num < currentStep;
          const isActive = step.num === currentStep;
          return (
            <li key={step.num} className="flex items-center gap-2.5">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-[2px] border text-xs font-semibold ${
                  isActive
                    ? 'border-lacquer bg-lacquer text-ivory'
                    : isDone
                      ? 'border-jade bg-jade text-ivory'
                      : 'border-ink/20 bg-ivory text-ash'
                }`}
              >
                {isDone ? '✓' : step.num}
              </span>
              <span
                className={`text-xs font-semibold uppercase tracking-[0.12em] ${
                  isActive ? 'text-ink' : isDone ? 'text-jade' : 'text-ash'
                }`}
              >
                {step.label}
              </span>
              {idx < STEPS.length - 1 && (
                <span aria-hidden="true" className="ml-1 hidden h-px w-8 bg-ink/20 sm:inline-block" />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
