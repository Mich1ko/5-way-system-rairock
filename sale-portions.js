// The manually entered price is the final price of ONE portion, not a kg rate.
export function isPortionPriced(menuItem) {
  return menuItem.price_cents === 0;
}

export function portionDetails(menuItem, input, previous = null) {
  const openPrice = isPortionPriced(menuItem);
  // Fixed-price items ignore client overrides. Existing receipts retain their
  // original price and portion details, including sales made before this rule.
  const manual = openPrice || previous?.manual_price === 1;
  const price = openPrice ? (input.unitPriceCents !== undefined ? input.unitPriceCents : previous?.unit_price_cents) : (previous?.unit_price_cents ?? menuItem.price_cents);
  if (!Number.isSafeInteger(price) || price <= 0 || price > 1_000_000) {
    throw new Error('Enter a portion price between ₱0.01 and ₱10,000');
  }
  const weight = openPrice && input.weightValue !== undefined ? input.weightValue : previous?.weight_value ?? null;
  const unit = openPrice && input.weightUnit !== undefined ? input.weightUnit : previous?.weight_unit ?? null;
  // A new by-weight line must carry its weight: that weight is what leaves
  // stock. Lines saved before this rule keep their blank weight when edited.
  if (openPrice && weight === null && unit === null && (!previous || previous.weight_value != null)) {
    throw new Error('Enter the weight and choose g or kg');
  }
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

export function portionGrams(value, unit) {
  return Math.round(value * (unit === 'kg' ? 1000 : 1) * 1000) / 1000;
}

// Outside what one order normally weighs: usually a g / kg mix-up.
export function unusualWeight(grams) {
  return grams < 50 || grams > 5000;
}
