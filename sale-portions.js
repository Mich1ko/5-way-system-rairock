// A dish sold by weight is weighed for each order. With a price on the menu, that price is the rate for 100 g and the
// portion is worked out from the weight; at ₱0 the final price of ONE portion is typed in.
export function isPortionPriced(menuItem) {
  return menuItem.pricing_mode === 'weight' || menuItem.price_cents === 0;
}

export function weightRate(menuItem) {
  return menuItem.pricing_mode === 'weight' && menuItem.price_cents > 0 ? menuItem.price_cents : null;
}

export function ratePrice(rate, weightValue, weightUnit) {
  return Math.round(rate * portionGrams(weightValue, weightUnit) / 100);
}

export function portionDetails(menuItem, input, previous = null) {
  const openPrice = isPortionPriced(menuItem);
  // Fixed-price items ignore client overrides. Existing receipts retain their
  // original price and portion details, including sales made before this rule.
  const manual = openPrice || previous?.manual_price === 1;
  const rate = weightRate(menuItem);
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
  // A saved line keeps its price until its weight changes, whatever the menu's rate is by then.
  const same = previous && previous.weight_value === weight && previous.weight_unit === unit;
  const price = rate !== null ? (same || weight === null ? previous?.unit_price_cents : ratePrice(rate, weight, unit))
    : openPrice ? (input.unitPriceCents !== undefined ? input.unitPriceCents : previous?.unit_price_cents) : (previous?.unit_price_cents ?? menuItem.price_cents);
  if (!Number.isSafeInteger(price) || price <= 0 || price > (rate !== null ? 10_000_000 : 1_000_000)) {
    throw new Error('Enter a portion price between ₱0.01 and ₱10,000');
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
