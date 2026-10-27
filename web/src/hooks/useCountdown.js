import { useEffect, useState } from 'react';

// Đếm ngược tới một mốc thời gian (ISO hoặc epoch ms). Trả về:
//   has      – đã có mốc hợp lệ chưa (false khi chưa truyền target)
//   seconds  – số giây còn lại (chỉ có nghĩa khi has=true)
//   expired  – đã quá mốc (chỉ true khi has=true)
// Cập nhật mỗi giây. Tách `has` khỏi `expired` để tránh nhịp render đầu tiên
// (khi dữ liệu chưa tải) bị hiểu nhầm là "đã hết hạn".
export default function useCountdown(target) {
  const compute = () => {
    if (!target) return { seconds: null, expired: false, has: false };
    const t = typeof target === 'number' ? target : new Date(target).getTime();
    if (Number.isNaN(t)) return { seconds: null, expired: false, has: false };
    const seconds = Math.max(0, Math.floor((t - Date.now()) / 1000));
    return { seconds, expired: seconds <= 0, has: true };
  };
  const [state, setState] = useState(compute);

  useEffect(() => {
    setState(compute());
    const timer = setInterval(() => setState(compute()), 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  return state;
}

// Giây -> "mm:ss" cho đồng hồ đếm ngược
export function formatMMSS(totalSeconds) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
