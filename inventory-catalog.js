// Transcribed from the supplied Rai-Rock paper inventory sheets: the kitchen
// book ("Rai-Rock Kitchen Inventory"), the bar book ("Rai-Rock Inventory
// Bar") and the ingredients book ("Rai-Rock Kitchen Ingredients Inventory").
// Categories and their order follow the paper. No balances or recipe
// quantities are taken from the paper; these are setup suggestions, not stock.
export const stockBooks = {
  Kitchen: {
    Beef: ['Beef Larocca', 'Bulalo', 'Tapa', 'Patty', 'Beef Rendang', 'Pastel de Lengue', 'Pepper Steak'],
    Goat: ['Papait', 'Kaldereta', 'Feet Halang2x', 'Ulo', 'Goat Kilawin'],
    Chicken: ['F-Chicken (M)', 'F-Chicken (VM)', 'Grilled Chicken', 'Chicken Lollipop', 'C-Orange BBQ', 'Chicken Strips', 'Cheezy Crispy F. Chicken', 'Chicken Wings', 'Chicken Neck', 'Chicken Butt', 'Chicken Liver', 'Chicken Breast', 'Chicharock / Chicken Skin', 'Chicken Bones', 'Chicken for Subak', 'Trimmings / Chicken Sisig', 'Native Chicken'],
    Pig: ['Pork Sisig', 'B-Back Ribs'],
    'Sizzling Seafoods': ['Sizzling Pusit', 'Sizzling Mixed Seafoods', 'Sizzling Gambas', "Fishermen’s Friend", 'Seafood Sisig', 'Bangus', 'Calamari', 'Crab', 'Shell / Kinhason', 'French Fries', 'Crabstick'],
    'Seafoods Product': ['Panga', 'Tunabelly', 'Buntot', 'Creamdory', 'Bagaybay', 'Bihod', 'Shashimi', 'Shrimps', 'Lapu (Ulo)', 'Lapu (Unod)', 'Pusit', 'Pompano', 'Kitong', 'Fish for Kinilaw'],
    Breakfast: ['Corn Silog', 'Mixed Seafood in Curry', 'Fried Tunabelly'],
    'Noodles / Pasta': ['Pancit Canton', 'Fresh Pancit', 'Bihon', 'Sotanghon', 'Spaghetti Pasta', 'Fettuccine'],
  },
  Bar: {
    Drinks: ['Pineapple Sweetened', 'Pineapple Fiber & Rich', 'Del Monte Four Season', 'Coke Can', 'Coke Zero', 'Pineapple Heart Smart', 'Coke Bot', 'Sprite Bot', 'H2O'],
    Beers: ['SML', 'Pilsen', 'RH Grandy', 'RH 500 mL', 'Stallion', 'SM Apple', 'Sprite Can', 'Cali'],
    'Liquor / Wine': ['Mojitos Gold Tequila', 'Jose Cuervo Special', 'Fundador 1L', 'Fundador 75cl', 'Black Label 1L', 'Absolute 750 mL', 'Carlo Rossi (Sangria)', 'Carlo Rossi (California)', 'Tanduay Jr', 'Emperador Light Jr', 'Emperador Jr'],
  },
  // "Sotanghon" is also a Noodles / Pasta row; stock names must be unique.
  Ingredients: {
    Groceries: ['Nestle Cream', 'Evaporated', 'Condensada', 'Peanuts', 'Butter', 'Peanut Butter', 'Eden Cheeze', 'Mayonise', 'Egg', 'Corn Flakes', 'Bread Crumbs', 'Potato Chips', 'Ceasar Dressing', 'Century Tuna', 'Corn Beef', 'Vienna Sausage', 'Nestea Ice Tea', 'Tropicana Twister Pulp', 'Oatmeal', 'Daves Canton', 'Sotanghon (Grocery)'],
    'Groceries Ingredients': ['Pancake Syrup', 'Hershy Syrup', 'Buko Pandan', 'Pickle Chips', 'Pickle Relish', 'Pineapple Chunks', 'Mustard', 'Pitted Olive Green', 'Young Corn', 'Corn Kernel', 'Rice Wine', 'Olive Oil', 'Mushroom', 'Sesami Oil', 'Kamote Flour', 'All-Purpose Flour', 'Cornstarch', 'Margarine'],
    'Groceries Spices': ['Chinese Five Spice', 'Curry Powder', 'Turmeric Powder', 'Cayenne Powder', 'Oregano Powder', 'Garlic Powder', 'Onion Powder', 'Cloves Powder', 'Cumin Seeds', 'Basil Leaves', 'Nut Meg', 'Black Pepper Ground', 'Black Pepper Whole', 'F.Chicken Seasoning', 'White Pepper', 'Bay Leaves', 'Chicken Stock', 'Beef Stock', 'Sinigang Mix', 'Kare2x Mix', 'Carbonara Mix', "Chicken' n Corn", 'Ginataang Gulay', 'Cream of Mushroom'],
    'Groceries for Sauce': ['Kikkoman Soy Sauce', 'Rufina Patis', 'Knorr Liquid Seasoning', 'Ketchop', 'HT Vinegar', 'Toyo', 'Hot Sauce', 'Tomato Sauce', 'Ketchop Delmonte Bot', 'A1 Steak Sauce', 'Spaghetti Sauce', 'Osyter Sauce', 'Lea & Perrins', 'Holsen Sauce'],
    'Others for Kitchen': ['Rice for Customer', 'Rice for Staff', 'Trash Bag', 'Transparent', 'Axion Paste', 'Tide Powder', 'Downy', 'Baygon', 'Lysol', 'Hypo'],
    'Suka-Rai': ['Suka-Rai', 'Hot Rock / Hot Sauce'],
  },
};

// Rows the paper records in grams (four-digit balances such as 4,615).
const gramRows = new Set(['Tunabelly', 'Bagaybay', 'Bihod', 'Shrimps', 'Lapu (Unod)', 'Rice for Staff']);
// A starting unit for a paper row. Staff confirm it when they set the row up,
// because a stock unit cannot be changed once it has history.
export function suggestedUnit(category, name) {
  if (gramRows.has(name)) return 'g';
  const book = Object.keys(stockBooks).find(b => stockBooks[b][category]);
  if (book === 'Bar') return 'bottles';
  if (book === 'Kitchen' && category !== 'Seafoods Product') return 'portions';
  return 'pcs';
}

// Categories renamed to match the paper wording; existing stock is moved over.
export const renamedStockCategories = { Sizzling: 'Sizzling Seafoods' };
