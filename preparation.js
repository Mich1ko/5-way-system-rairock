// Preparation destination is separate from the till that took payment.
export const PREP_STATIONS = ['kitchen', 'barista'];
const drinks = /\b(beverages?|(?:soft\s*)?drinks?|juices?|coffee|tea|frappes?|smoothies?|(?:milk\s*)?shakes?|cocktails?|mocktails?|wines?|beers?|liquor|whiske?y|spirits|sodas?|water|refreshments?|coolers?)\b/i;
const food = /\b(seafood|chicken|kambing|beef|pork|breakfast|salads?|vegetarian|snacks?|desserts?|cakes?|pastries|appetizers?|pasta|noodles|rice|squid|tuna|shrimps?|pompano|dory|steaks?)\b/i;
const drinkName = /\b(juice|coffee|espresso|cappuccino|latte|frappe|iced tea|hot tea|milk tea|milkshakes?|(?:fruit\s*)?shakes?|smoothie|lemonade|cocktail|mocktail|coke|sprite|pepsi|cola|soda|bottled water|mineral water|beer)\b/i;
export function preparationStation(item) {
  if (['kitchen', 'barista', 'none'].includes(item.prep_station)) return item.prep_station;
  if (drinks.test(item.category ?? '') || !food.test(item.category ?? '') && drinkName.test(item.name ?? '')) return 'barista';
  return item.sends_to_kitchen === 0 ? 'none' : 'kitchen';
}
export const stationItems = (order, station) => (order.items ?? []).filter(i => i.qty > 0 && preparationStation(i) === station);
export const completionField = station => `${station}_completed_at`;
export const versionField = station => `${station}_prep_version`;
export const ticketRevisionField = station => `${station}_ticket_revision`;
export const stationOpen = (order, station) => ['paid', 'open'].includes(order.status) &&
  !order[completionField(station)] && stationItems(order, station).length > 0;
