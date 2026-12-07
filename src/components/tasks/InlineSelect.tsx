'use client';

import { SelectField } from '@/components/monos/SelectField';
import { cn } from '@/lib/utils';

export default function InlineSelect({
  label,
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  const current = options.some((option) => option.value === value)
    ? options
    : [{ value, label }, ...options];
  return (
    <SelectField
      size="sm"
      variant="underline"
      aria-label={`${ariaLabel}: ${label}`}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
      options={current}
      className={cn(
        'w-full min-w-0 [&_select]:border-transparent [&_select]:hover:border-line',
        className,
      )}
    />
  );
}
