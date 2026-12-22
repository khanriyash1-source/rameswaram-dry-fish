export function formatPaise(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '₹0';
  const fractionDigits = Math.abs(value) % 100 === 0 ? 0 : 2;
  return `₹${(value / 100).toLocaleString('en-IN', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: 2,
  })}`;
}
