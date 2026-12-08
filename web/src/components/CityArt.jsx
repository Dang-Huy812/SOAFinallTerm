// Tranh minh hoạ SVG kiểu phẳng, nhiều màu tươi sáng.
// Chọn tranh theo thành phố và biến thể nhẹ theo hotelId để các thẻ không giống hệt nhau.

function normalizeCity(city) {
  if (!city) return '';
  return city
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function detectCityTheme(city) {
  const norm = normalizeCity(city);
  if (norm.includes('da nang')) return 'danang';
  if (norm.includes('ha noi')) return 'hanoi';
  if (norm.includes('ho chi minh') || norm.includes('sai gon') || norm === 'hcm' || norm === 'tphcm') {
    return 'hcm';
  }
  return 'generic';
}

export default function CityArt({ city = '', hotelId = 0, className = '' }) {
  const theme = detectCityTheme(city);
  const seed = Math.abs(Number(hotelId) || 0);
  const sunShift = (seed % 3) * 20 - 20;
  const altColor = seed % 2 === 1;

  return (
    <div
      className={`relative overflow-hidden rounded-card bg-primary-soft ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 400 240"
        className="h-full w-full object-cover"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id={`sky-${seed}-${theme}`} x1="0" y1="0" x2="400" y2="240" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#E0F2FE" />
            <stop offset="100%" stopColor="#CCFBF1" />
          </linearGradient>
        </defs>

        <rect width="400" height="240" fill={`url(#sky-${seed}-${theme})`} />

        {/* Mây trắng bồng bềnh */}
        <g fill="#FFFFFF" fillOpacity="0.9">
          <rect x={44 + (seed % 2) * 14} y="34" width="64" height="20" rx="10" />
          <circle cx={64 + (seed % 2) * 14} cy="34" r="13" />
          <circle cx={86 + (seed % 2) * 14} cy="36" r="10" />
          <rect x={260 - (seed % 2) * 16} y="52" width="54" height="16" rx="8" />
          <circle cx={280 - (seed % 2) * 16} cy="52" r="10" />
        </g>

        {theme === 'danang' && (
          <g>
            {/* Mặt trời vàng nắng */}
            <circle cx={310 + sunShift} cy="62" r="24" fill="#FFC94A" />
            <circle cx={310 + sunShift} cy="62" r="32" fill="#FFC94A" fillOpacity="0.25" />

            {/* Núi ven biển */}
            <path d="M0 164 L76 102 L148 148 L224 94 L306 150 L400 116 L400 170 L0 170 Z" fill={altColor ? '#0EA5E9' : '#14B8A6'} fillOpacity="0.35" />
            <path d="M52 164 L132 114 L204 164 Z" fill="#0369A1" fillOpacity="0.28" />

            {/* Biển xanh và sóng */}
            <rect x="0" y="162" width="400" height="78" fill="#0369A1" />
            <path d="M0 182 Q 45 172, 90 182 T 180 182 T 270 182 T 360 182 T 420 182" stroke="#7DD3FC" strokeWidth="3" strokeLinecap="round" />
            <path d="M0 204 Q 50 194, 100 204 T 200 204 T 300 204 T 400 204" stroke="#E0F2FE" strokeWidth="2.5" strokeLinecap="round" strokeOpacity="0.7" />

            {/* Cánh buồm cam san hô */}
            <path d={seed % 2 === 0 ? 'M118 164 L132 132 L146 164 Z' : 'M246 164 L260 132 L274 164 Z'} fill="#FF7A59" />
          </g>
        )}

        {theme === 'hanoi' && (
          <g>
            <circle cx={102 + sunShift} cy="58" r="22" fill="#FFC94A" />

            {/* Cây xanh tán tròn */}
            <circle cx="316" cy="126" r="38" fill="#047857" fillOpacity="0.85" />
            <circle cx="348" cy="140" r="26" fill="#10B981" fillOpacity="0.85" />
            <rect x="314" y="156" width="8" height="46" rx="4" fill="#12263A" fillOpacity="0.7" />

            {/* Phố mái ngói */}
            <rect x="34" y="144" width="88" height="62" rx="4" fill="#FFFFFF" />
            <path d="M26 146 L78 112 L130 146 Z" fill="#FF7A59" />
            <rect x="66" y="168" width="24" height="38" rx="3" fill="#E0F2FE" />

            <rect x="132" y="128" width="106" height="78" rx="4" fill="#FEF3C7" />
            <path d="M124 130 L185 94 L246 130 Z" fill={altColor ? '#0369A1' : '#FF7A59'} />
            <rect x="152" y="148" width="24" height="24" rx="4" fill="#0369A1" fillOpacity="0.8" />
            <rect x="192" y="148" width="24" height="24" rx="4" fill="#0369A1" fillOpacity="0.8" />
            <rect x="172" y="180" width="26" height="26" rx="3" fill="#12263A" fillOpacity="0.8" />

            {/* Mặt đường / hồ */}
            <rect x="0" y="204" width="400" height="36" fill="#0369A1" fillOpacity="0.18" />
          </g>
        )}

        {theme === 'hcm' && (
          <g>
            <circle cx={312 + sunShift} cy="56" r="22" fill="#FFC94A" />

            {/* Toà nhà hiện đại */}
            <rect x="40" y="114" width="42" height="72" rx="6" fill="#FFFFFF" />
            <rect x="92" y="84" width="48" height="102" rx="6" fill="#0EA5E9" fillOpacity="0.85" />
            <rect x="150" y="58" width="40" height="128" rx="6" fill="#0369A1" />
            <rect x="200" y="96" width="52" height="90" rx="6" fill={altColor ? '#FF7A59' : '#14B8A6'} fillOpacity="0.85" />
            <rect x="262" y="118" width="44" height="68" rx="6" fill="#FFFFFF" />
            <rect x="316" y="106" width="44" height="80" rx="6" fill="#0EA5E9" fillOpacity="0.55" />

            {/* Cửa sổ sáng */}
            <rect x="104" y="100" width="24" height="6" rx="3" fill="#E0F2FE" />
            <rect x="104" y="116" width="24" height="6" rx="3" fill="#E0F2FE" />
            <rect x="160" y="76" width="20" height="6" rx="3" fill="#FFC94A" />
            <rect x="160" y="92" width="20" height="6" rx="3" fill="#FFC94A" />

            {/* Dòng sông */}
            <rect x="0" y="182" width="400" height="58" fill="#0369A1" />
            <path d="M24 202 Q 110 192, 196 202 T 376 202" stroke="#BAE6FD" strokeWidth="3" strokeLinecap="round" />
          </g>
        )}

        {theme === 'generic' && (
          <g>
            <circle cx={200 + sunShift} cy="72" r="26" fill="#FFC94A" />
            <path d="M0 176 Q 100 132, 200 162 T 400 144 L400 240 L0 240 Z" fill="#14B8A6" fillOpacity="0.35" />
            <path d="M0 194 Q 120 156, 240 184 T 400 172 L400 240 L0 240 Z" fill="#0369A1" fillOpacity="0.85" />
            {/* Mái nghỉ dưỡng nhỏ */}
            <rect x="156" y="136" width="88" height="44" rx="8" fill="#FFFFFF" />
            <path d="M144 140 L200 104 L256 140 Z" fill={altColor ? '#FF7A59' : '#0369A1'} />
            <rect x="188" y="152" width="24" height="28" rx="4" fill="#FFC94A" />
          </g>
        )}
      </svg>
    </div>
  );
}
