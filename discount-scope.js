export function eligibleQuantity(value, qty) {
  if (value == null) return null;
  if (!Number.isInteger(value) || value < 0 || value > qty) throw new Error('Discount quantity must be between zero and the item quantity');
  return value;
}
