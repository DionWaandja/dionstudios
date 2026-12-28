import type { CSSProperties } from 'react';

export type IconName =
  | 'studio'
  | 'sparkles'
  | 'film'
  | 'settings'
  | 'upload'
  | 'trash'
  | 'play'
  | 'pause'
  | 'restart'
  | 'download'
  | 'close'
  | 'check'
  | 'chevronUp'
  | 'chevronDown'
  | 'chevronLeft'
  | 'chevronRight'
  | 'music'
  | 'mic'
  | 'plus'
  | 'copy'
  | 'arrowRight'
  | 'image'
  | 'camera'
  | 'clock'
  | 'lock'
  | 'external'
  | 'alert'
  | 'layers'
  | 'text'
  | 'sliders'
  | 'stop'
  | 'refresh'
  | 'eye'
  | 'eyeOff';

interface IconProps {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}

export function Icon({ name, size = 18, strokeWidth = 1.7, className, style }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    style,
    'aria-hidden': true,
  };
  switch (name) {
    case 'studio':
      return (
        <svg {...common}>
          <path d="M4 7h16v13H4z" />
          <path d="M4 7l2-3h12l2 3" />
          <path d="M8 11l8 4-8 4v-8z" />
        </svg>
      );
    case 'sparkles':
      return (
        <svg {...common}>
          <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z" />
          <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
          <path d="M5 14l.6 1.6L7.2 16l-1.6.6L5 18.2l-.6-1.6L2.8 16l1.6-.4L5 14z" />
        </svg>
      );
    case 'film':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h7M15 18h5" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="8" cy="12" r="2" />
          <circle cx="13" cy="18" r="2" />
        </svg>
      );
    case 'upload':
      return (
        <svg {...common}>
          <path d="M12 16V4M7 9l5-5 5 5" />
          <path d="M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
          <path d="M10 11v5M14 11v5" />
        </svg>
      );
    case 'play':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <path d="M8 5.2v13.6a1 1 0 001.53.85l11-6.8a1 1 0 000-1.7l-11-6.8A1 1 0 008 5.2z" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="6" y="4.5" width="4.2" height="15" rx="1.2" />
          <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2" />
        </svg>
      );
    case 'restart':
      return (
        <svg {...common}>
          <path d="M4 5v5h5" />
          <path d="M5.3 15a8 8 0 101.4-8.2L4 10" />
        </svg>
      );
    case 'download':
      return (
        <svg {...common}>
          <path d="M12 4v11M7 10l5 5 5-5" />
          <path d="M4 19h16" />
        </svg>
      );
    case 'close':
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="M4.5 12.5l5 5L19.5 6.5" />
        </svg>
      );
    case 'chevronUp':
      return (
        <svg {...common}>
          <path d="M6 15l6-6 6 6" />
        </svg>
      );
    case 'chevronDown':
      return (
        <svg {...common}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      );
    case 'chevronLeft':
      return (
        <svg {...common}>
          <path d="M15 6l-6 6 6 6" />
        </svg>
      );
    case 'chevronRight':
      return (
        <svg {...common}>
          <path d="M9 6l6 6-6 6" />
        </svg>
      );
    case 'music':
      return (
        <svg {...common}>
          <path d="M9 18V6l10-2v12" />
          <circle cx="6.5" cy="18" r="2.5" />
          <circle cx="16.5" cy="16" r="2.5" />
        </svg>
      );
    case 'mic':
      return (
        <svg {...common}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0014 0M12 18v3M9 21h6" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'copy':
      return (
        <svg {...common}>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" />
        </svg>
      );
    case 'arrowRight':
      return (
        <svg {...common}>
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      );
    case 'image':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="8.5" cy="9.5" r="1.6" />
          <path d="M21 16l-5-5-6 6-3-3-4 4" />
        </svg>
      );
    case 'camera':
      return (
        <svg {...common}>
          <path d="M4 7h11a2 2 0 012 2v8H4z" />
          <path d="M17 10l4-2v10l-4-2" />
          <circle cx="9" cy="9" r="2" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3.2 2" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="10" width="14" height="10" rx="2" />
          <path d="M8 10V7a4 4 0 018 0v3M12 14v2.5" />
        </svg>
      );
    case 'external':
      return (
        <svg {...common}>
          <path d="M14 4h6v6M20 4l-9 9" />
          <path d="M18 14v4a2 2 0 01-2 2H6a2 2 0 01-2-2V8a2 2 0 012-2h4" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...common}>
          <path d="M12 3.5l9.5 16.5h-19L12 3.5z" />
          <path d="M12 9.5v4.5M12 17.2v.2" />
        </svg>
      );
    case 'layers':
      return (
        <svg {...common}>
          <path d="M12 3l9 5-9 5-9-5 9-5z" />
          <path d="M3 12l9 5 9-5M3 16l9 5 9-5" />
        </svg>
      );
    case 'text':
      return (
        <svg {...common}>
          <path d="M5 6V4h14v2M12 4v16M8.5 20h7" />
        </svg>
      );
    case 'sliders':
      return (
        <svg {...common}>
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </svg>
      );
    case 'stop':
      return (
        <svg {...common} fill="currentColor" stroke="none">
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
      );
    case 'refresh':
      return (
        <svg {...common}>
          <path d="M20 5v5h-5M4 19v-5h5" />
          <path d="M5.5 9a7.5 7.5 0 0112.6-2.8L20 10M4 14l1.9 3.8A7.5 7.5 0 0018.5 15" />
        </svg>
      );
    case 'eye':
      return (
        <svg {...common}>
          <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case 'eyeOff':
      return (
        <svg {...common}>
          <path d="M3 3l18 18M10.6 6A9.8 9.8 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-3.2 3.9M6.4 7.6A16 16 0 002.5 12S6 18.5 12 18.5c1.3 0 2.5-.3 3.6-.7" />
        </svg>
      );
    default:
      return null;
  }
}

export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="brand-mark-svg">
      <circle cx="24" cy="24" r="21" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
      <circle cx="24" cy="24" r="16.5" fill="none" stroke="currentColor" strokeWidth="0.8" opacity="0.32" />
      <path d="M24 3v5M24 40v5M3 24h5M40 24h5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.8" />
      <text x="24" y="31" textAnchor="middle" fontFamily="'Cormorant Garamond', Georgia, serif" fontWeight="600" fontSize="23" fill="currentColor">
        D
      </text>
    </svg>
  );
}
