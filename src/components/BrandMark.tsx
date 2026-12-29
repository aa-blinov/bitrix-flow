import { cn } from '@/lib/utils';

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect width="64" height="64" rx="15" fill="#1d2021" />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="13.5"
        stroke="#ebdbb2"
        strokeOpacity="0.16"
        strokeWidth="1.5"
      />
      <rect x="13" y="14" width="10" height="36" rx="3" fill="#fbf1c7" />
      <rect x="27" y="14" width="10" height="26" rx="3" fill="#83a598" />
      <rect x="41" y="14" width="10" height="16" rx="3" fill="#fabd2f" />
    </svg>
  );
}
