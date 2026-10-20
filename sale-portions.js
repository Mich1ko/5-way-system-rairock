// The manually entered price is the final price of ONE portion, not a kg rate.
export function portionDetails(menuItem, input, previous = null) {
  const manual = input.manualPrice === true || menuItem.pricing_mode === 'weight' || previous?.manual_price === 1;
  const price = manual ? (input.unitPriceCents !== undefined ? input.unitPriceCents : previous?.unit_price_cents) : (previous?.unit_price_cents ?? menuItem.price_cents);
  if (!Number.isSafeInteger(price) || price <= 0 || price > 1_000_000) {
    throw new Error('Enter a portion price between ₱0.01 and ₱10,000');
  }
  const weight = input.weightValue !== undefined ? input.weightValue : previous?.weight_value ?? null;
  const unit = input.weightUnit !== undefined ? input.weightUnit : previous?.weight_unit ?? null;
  if (weight !== null || unit !== null) {
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0 ||
        !['g', 'kg'].includes(unit) || weight * (unit === 'kg' ? 1000 : 1) > 100_000 ||
        Math.abs(weight * 1000 - Math.round(weight * 1000)) > 0.00001) {
      throw new Error('Enter a valid weight in g or kg (up to 100 kg, at most 3 decimal places)');
    }
  }
  return { unit_price_cents: price, weight_value: weight, weight_unit: unit, manual_price: manual ? 1 : 0 };
}

export function portionLabel(line) {
  return `${line.name ?? ''}${line.weight_value != null ? ` (${line.weight_value} ${line.weight_unit})` : ''}`;
}
