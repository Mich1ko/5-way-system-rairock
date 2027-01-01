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

// The stock each weighed menu group is cut from. Lapu has two rows on the paper (head and meat), so staff choose.
export const weighedStock = {
  'Pusit / Squid (By Weight)': 'Pusit', 'Tuna Buntot (By Weight)': 'Buntot', 'Tuna Panga (By Weight)': 'Panga', 'Tuna Belly (By Weight)': 'Tunabelly',
  'Bagaybay (By Weight)': 'Bagaybay', 'Kitong (By Weight)': 'Kitong', 'Shrimps (By Weight)': 'Shrimps', 'Bihod (By Weight)': 'Bihod',
  'Pompano (By Weight)': 'Pompano', 'Creamy Dory (By Weight)': 'Creamdory',
};

// Dishes and bottles the paper lists under the same name: [menu category, menu item, paper row]. One sold takes one out.
// Doubtful ones are left for staff: glasses and shots, Fundador 70 cl (the paper says 75cl), San Mig Lemon.
export const paperLinks = [
  ['Beef', 'Bulalo', 'Bulalo'], ['Beef', 'Beef La Rocca', 'Beef Larocca'], ['Beef', 'Beef Rendang', 'Beef Rendang'], ['Beef', 'Beef Tapa', 'Tapa'],
  ['Beef', 'Beef Pepper Steak (Sliced) (V.M)', 'Pepper Steak'], ['Appetizers', 'Sizzling Pastel de Lengua', 'Pastel de Lengue'],
  ['Kambing', 'Kambing Kaldereta', 'Kaldereta'], ['Kambing', 'Kambing Papait', 'Papait'],
  ['Chicken', 'Rai Rock Fried Chicken (Medium)', 'F-Chicken (M)'], ['Chicken', 'Fried Chicken (2pcs) (V.M)', 'F-Chicken (VM)'],
  ['Chicken', 'Grilled Chicken (V.M)', 'Grilled Chicken'], ['Chicken', 'Chicken Lollipop', 'Chicken Lollipop'], ['Chicken', 'Chicken Orange BBQ (V.M)', 'C-Orange BBQ'],
  ['Chicken', 'Spicy Chicken Strips', 'Chicken Strips'], ['Chicken', 'Cheezy Crispy Fried Chicken', 'Cheezy Crispy F. Chicken'], ['Chicken', 'Chicharock', 'Chicharock / Chicken Skin'],
  ['Appetizers', 'Sizzling Pork Sisig', 'Pork Sisig'], ['Appetizers', 'Baby-Back Ribs (with 1 Cup Rice)', 'B-Back Ribs'],
  ['Rai Rock Sizzling Specials', 'Sizzling Pusit', 'Sizzling Pusit'], ['Rai Rock Sizzling Specials', 'Sizzling Gambas', 'Sizzling Gambas'],
  ['Rai Rock Sizzling Specials', 'Sizzling Mixed Seafood', 'Sizzling Mixed Seafoods'],
  ['Seafood', "Fisherman's Friend", 'Fishermen’s Friend'], ['Seafood', 'Seafood Sisig', 'Seafood Sisig'], ['Seafood', 'Calamari', 'Calamari'],
  ['Snacks / Kids Menu', 'French Fries', 'French Fries'],
  ['Breakfast (8–10 AM)', 'Cornsilog', 'Corn Silog'], ['Breakfast (8–10 AM)', 'Fried Tuna Belly with Egg', 'Fried Tunabelly'],
  ['Pasta, Noodles & Rice', 'Pancit Canton', 'Pancit Canton'], ['Pasta, Noodles & Rice', 'Bihon Guisado', 'Bihon'], ['Pasta, Noodles & Rice', 'Sotanghon Guisado', 'Sotanghon'],
  ['Pasta, Noodles & Rice', 'Spaghetti', 'Spaghetti Pasta'], ['Pasta, Noodles & Rice', 'Fettuccine (in Carbonara Sauce)', 'Fettuccine'],
  ['Beers', 'San Mig Light', 'SML'], ['Beers', 'San Mig Pilsen', 'Pilsen'], ['Beers', 'San Mig Apple', 'SM Apple'], ['Beers', 'Cali Pineapple', 'Cali'],
  ['Beers', 'Red Horse 500 ml', 'RH 500 mL'], ['Beers', 'Red Horse Stallion', 'Stallion'], ['Beers', 'Red Horse Grande', 'RH Grandy'],
  ['Liquor / Wine', 'Mojitos Gold Teq (Bottle)', 'Mojitos Gold Tequila'], ['Liquor / Wine', 'Tequila J.C Special (Bottle)', 'Jose Cuervo Special'],
  ['Liquor / Wine', 'Fundador 1 L (Bottle)', 'Fundador 1L'], ['Liquor / Wine', 'Black Label (Bottle)', 'Black Label 1L'], ['Liquor / Wine', 'Absolut 750 ml (Bottle)', 'Absolute 750 mL'],
  ['Liquor / Wine', 'Carlo Rossi (Sangria)', 'Carlo Rossi (Sangria)'], ['Liquor / Wine', 'Carlo Rossi (Calif)', 'Carlo Rossi (California)'],
  ['Liquor / Wine', 'Tanduay Jr', 'Tanduay Jr'], ['Liquor / Wine', 'Emperador Light Jr', 'Emperador Light Jr'], ['Liquor / Wine', 'Emperador Jr', 'Emperador Jr'],
];

// Rows the paper records in grams (four-digit balances such as 4,615).
// Everything else sold by weight must be kept in grams too, or a sale's weight has nothing to come off.
const gramRows = new Set(['Lapu (Unod)', 'Lapu (Ulo)', 'Rice for Staff', ...Object.values(weighedStock)]);
const supplyRows = new Set(['Trash Bag', 'Transparent', 'Axion Paste', 'Tide Powder', 'Downy', 'Baygon', 'Lysol', 'Hypo']);
// A starting unit for a paper row. Staff confirm it when they set the row up,
// because a stock unit cannot be changed once it has history.
export function suggestedUnit(category, name) {
  if (gramRows.has(name)) return 'g';
  const book = Object.keys(stockBooks).find(b => stockBooks[b][category]);
  if (book === 'Bar') return / Can$/.test(name) ? 'cans' : 'bottles';
  if (book === 'Kitchen' && category !== 'Seafoods Product') return 'portions';
  return 'pcs';
}

// Bought, prepped in the kitchen, or a supply: a starting choice like the unit.
export function suggestedKind(category, name) {
  return supplyRows.has(name) ? 'supply' : suggestedUnit(category, name) === 'portions' ? 'portion' : 'ingredient';
}

// Categories renamed to match the paper wording; existing stock is moved over.
export const renamedStockCategories = { Sizzling: 'Sizzling Seafoods' };
