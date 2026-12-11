import { PLATFORM_LABELS, type Platform } from '@shared/types';

export function PlatformBadge({ platform }: { platform: Platform }) {
  return (
    <span className={`platform-tag platform-${platform}`}>
      {PLATFORM_LABELS[platform]}
    </span>
  );
}

export function formatYuan(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? `¥${value}` : `¥${value.toFixed(2)}`;
}
