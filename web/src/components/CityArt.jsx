// Tranh minh hoạ nguyên bản phong cách in mộc Đông Dương (ít màu).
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
  return 'geometric';
}

export default function CityArt({ city = '', hotelId = 0, variant = 'card', className = '' }) {
  const theme = detectCityTheme(city);
  const seed = Math.abs(Number(hotelId) || 0);
  const swapAccent = seed % 2 === 1;
  const sunOffset = (seed % 3) * 18 - 18; // -18, 0, +18
  const primaryAccent = swapAccent ? '#1F4D45' : '#9B2C1F';
  const secondaryAccent = swapAccent ? '#9B2C1F' : '#1F4D45';

  const frameClass =
    variant === 'arch'
      ? 'rounded-t-[999px] rounded-b-[2px] border border-ink/15'
      : 'rounded-[2px] border border-ink/15';

  return (
    <div
      className={`relative overflow-hidden bg-paper ${frameClass} ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 400 260"
        className="h-full w-full object-cover"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Nền giấy dó + khung viền in mộc */}
        <rect width="400" height="260" fill="#F5F0E6" />
        <rect x="10" y="10" width="380" height="240" stroke="#A8813C" strokeWidth="0.75" strokeOpacity="0.55" />

        {theme === 'danang' && (
          <g>
            {/* Mặt trời / trăng trên biển */}
            <circle cx={290 + sunOffset} cy="72" r="26" fill={primaryAccent} fillOpacity="0.88" />
            <circle cx={290 + sunOffset} cy="72" r="34" stroke="#A8813C" strokeWidth="0.8" strokeDasharray="3 3" />

            {/* Dãy núi Ngũ Hành / bán đảo Sơn Trà */}
            <path
              d="M10 170 L82 104 L144 148 L215 92 L288 154 L390 126 L390 175 L10 175 Z"
              fill={secondaryAccent}
              fillOpacity="0.18"
              stroke="#1F1D1A"
              strokeWidth="1.2"
            />
            <path
              d="M65 170 L132 122 L195 162 L262 118 L345 170"
              stroke="#1F1D1A"
              strokeWidth="1"
              strokeOpacity="0.7"
            />

            {/* Sóng biển khắc nét */}
            <path d="M10 188 Q 55 176, 100 188 T 190 188 T 280 188 T 390 188" stroke="#1F1D1A" strokeWidth="1.2" />
            <path d="M10 206 Q 60 194, 110 206 T 210 206 T 310 206 T 390 206" stroke={secondaryAccent} strokeWidth="1.2" />
            <path d="M10 224 Q 50 214, 95 224 T 185 224 T 275 224 T 390 224" stroke="#1F1D1A" strokeWidth="1" strokeOpacity="0.65" />

            {/* Cánh thuyền nhỏ */}
            <path d={seed % 2 === 0 ? 'M118 176 L128 156 L136 176 Z' : 'M236 178 L246 158 L254 178 Z'} fill={primaryAccent} />
          </g>
        )}

        {theme === 'hanoi' && (
          <g>
            {/* Vầng dương phố cổ */}
            <circle cx={112 + sunOffset} cy="74" r="24" fill={primaryAccent} fillOpacity="0.85" />
            <path d="M40 86 Q 90 74, 145 84" stroke="#A8813C" strokeWidth="0.9" />

            {/* Tán cây cổ thụ */}
            <circle cx="310" cy="112" r="42" fill={secondaryAccent} fillOpacity="0.2" stroke="#1F1D1A" strokeWidth="1.1" />
            <circle cx="342" cy="126" r="28" fill={secondaryAccent} fillOpacity="0.18" stroke="#1F1D1A" strokeWidth="1" />
            <path d="M312 150 L312 216 M312 172 L292 154 M312 164 L334 148" stroke="#1F1D1A" strokeWidth="1.4" />

            {/* Mái ngói phố cổ nhấp nhô */}
            <path
              d="M24 216 L24 156 L76 128 L128 156 L128 216 Z"
              fill="#FCFAF5"
              stroke="#1F1D1A"
              strokeWidth="1.3"
            />
            <path d="M18 158 L76 124 L134 158" stroke={primaryAccent} strokeWidth="2.2" />
            <path
              d="M116 216 L116 144 L178 114 L240 144 L240 216 Z"
              fill="#FCFAF5"
              stroke="#1F1D1A"
              strokeWidth="1.3"
            />
            <path d="M110 146 L178 110 L246 146" stroke="#1F1D1A" strokeWidth="2" />
            <rect x="166" y="168" width="24" height="48" stroke="#1F1D1A" strokeWidth="1.1" fill={secondaryAccent} fillOpacity="0.15" />
            <rect x="64" y="176" width="20" height="40" stroke="#1F1D1A" strokeWidth="1.1" />
            <line x1="10" y1="216" x2="390" y2="216" stroke="#1F1D1A" strokeWidth="1.2" />
          </g>
        )}

        {theme === 'hcm' && (
          <g>
            {/* Vầng nắng phương Nam */}
            <circle cx={305 + sunOffset} cy="66" r="22" fill={primaryAccent} fillOpacity="0.85" />

            {/* Đường chân trời đô thị */}
            <rect x="44" y="118" width="38" height="72" fill="#FCFAF5" stroke="#1F1D1A" strokeWidth="1.2" />
            <rect x="90" y="92" width="44" height="98" fill={secondaryAccent} fillOpacity="0.16" stroke="#1F1D1A" strokeWidth="1.2" />
            <rect x="144" y="68" width="34" height="122" fill="#FCFAF5" stroke="#1F1D1A" strokeWidth="1.2" />
            <line x1="161" y1="52" x2="161" y2="68" stroke={primaryAccent} strokeWidth="1.5" />
            <rect x="188" y="106" width="48" height="84" fill="#FCFAF5" stroke="#1F1D1A" strokeWidth="1.2" />
            <rect x="246" y="128" width="36" height="62" fill={secondaryAccent} fillOpacity="0.14" stroke="#1F1D1A" strokeWidth="1.2" />
            <rect x="292" y="114" width="42" height="76" fill="#FCFAF5" stroke="#1F1D1A" strokeWidth="1.2" />

            {/* Cửa sổ nét mảnh */}
            <line x1="102" y1="108" x2="122" y2="108" stroke="#1F1D1A" strokeWidth="0.9" />
            <line x1="102" y1="122" x2="122" y2="122" stroke="#1F1D1A" strokeWidth="0.9" />
            <line x1="154" y1="86" x2="168" y2="86" stroke="#1F1D1A" strokeWidth="0.9" />
            <line x1="154" y1="100" x2="168" y2="100" stroke="#1F1D1A" strokeWidth="0.9" />

            {/* Sông Sài Gòn */}
            <line x1="10" y1="190" x2="390" y2="190" stroke="#1F1D1A" strokeWidth="1.2" />
            <path d="M24 206 Q 110 198, 196 208 T 376 206" stroke={secondaryAccent} strokeWidth="1.2" />
            <path d="M44 224 Q 140 216, 236 226 T 360 222" stroke="#1F1D1A" strokeWidth="1" strokeOpacity="0.65" />
          </g>
        )}

        {theme === 'geometric' && (
          <g>
            {/* Hoạ tiết hình học Đông Dương */}
            <path
              d="M120 230 L120 120 A80 80 0 0 1 280 120 L280 230"
              stroke="#1F1D1A"
              strokeWidth="1.3"
              fill="#FCFAF5"
            />
            <path
              d="M142 230 L142 124 A58 58 0 0 1 258 124 L258 230"
              stroke={secondaryAccent}
              strokeWidth="1"
              fill={secondaryAccent}
              fillOpacity="0.1"
            />
            <circle cx="200" cy={112 + (seed % 2) * 8} r="24" fill={primaryAccent} fillOpacity="0.86" />
            <circle cx="200" cy={112 + (seed % 2) * 8} r="36" stroke="#A8813C" strokeWidth="0.9" strokeDasharray="4 3" />
            <line x1="40" y1="130" x2="104" y2="130" stroke="#A8813C" strokeWidth="1" />
            <line x1="296" y1="130" x2="360" y2="130" stroke="#A8813C" strokeWidth="1" />
            <rect x="60" y="96" width="24" height="68" stroke="#1F1D1A" strokeWidth="0.9" strokeOpacity="0.4" />
            <rect x="316" y="96" width="24" height="68" stroke="#1F1D1A" strokeWidth="0.9" strokeOpacity="0.4" />
            <line x1="10" y1="230" x2="390" y2="230" stroke="#1F1D1A" strokeWidth="1.1" />
          </g>
        )}
      </svg>
    </div>
  );
}
