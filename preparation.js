// Preparation destination is separate from the till that took payment.
// Only the kitchen has a preparation screen. Drinks (beer, liquor, juice, coffee...) are
// served straight from the bar by the waiter, so they never go to the kitchen.
export const PREP_STATIONS = ['kitchen'];
const drinks = /\b(beverages?|(?:soft\s*)?drinks?|juices?|coffee|tea|frappes?|smoothies?|(?:milk\s*)?shakes?|cocktails?|mocktails?|wines?|beers?|liquor|whiske?y|spirits|sodas?|water|refreshments?|coolers?)\b/i;
const food = /\b(seafood|chicken|kambing|beef|pork|breakfast|salads?|vegetarian|snacks?|desserts?|cakes?|pastries|appetizers?|pasta|noodles|rice|squid|tuna|shrimps?|pompano|dory|steaks?)\b/i;
const drinkName = /\b(juice|coffee|espresso|cappuccino|latte|frappe|iced tea|hot tea|milk tea|milkshakes?|(?:fruit\s*)?shakes?|smoothie|lemonade|cocktail|mocktail|coke|sprite|pepsi|cola|soda|bottled water|mineral water|beer)\b/i;
// A drink by its category or name. "barista" is the retired drinks station of older menus and sales.
export const isDrink = item => item.prep_station === 'barista' || drinks.test(item.category ?? '') || !food.test(item.category ?? '') && drinkName.test(item.name ?? '');
export function preparationStation(item) {
  if (item.prep_station === 'kitchen' || item.prep_station === 'none') return item.prep_station;
  if (isDrink(item)) return 'none';
  return item.sends_to_kitchen === 0 ? 'none' : 'kitchen';
}
export const stationItems = (order, station) => (order.items ?? []).filter(i => i.qty > 0 && preparationStation(i) === station);
export const completionField = station => `${station}_completed_at`;
export const versionField = station => `${station}_prep_version`;
export const ticketRevisionField = station => `${station}_ticket_revision`;
// What a ticket says at its top. `till_slip` is the ticket the till printed itself while no kitchen screen was
// connected (counted from 1): printed again once the screen or the laptop is back, it says so, and nobody cooks it twice.
export const slipBanner = (order, station) => {
  const revision = order[ticketRevisionField(station)] ?? 0;
  if (order.till_slip === revision + 1) return 'COPY, PRINTED AT TILL';
  return revision ? 'ORDER CHANGED' : undefined;
};
export const stationOpen = (order, station) => ['paid', 'open'].includes(order.status) &&
  !order[completionField(station)] && stationItems(order, station).length > 0;
