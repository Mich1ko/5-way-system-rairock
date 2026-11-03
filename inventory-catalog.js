// Transcribed from the supplied Rai-Rock paper inventory sheets: the kitchen
// book ("Rai-Rock Kitchen Inventory") and the bar book ("Rai-Rock Inventory
// Bar"). Categories and their order follow the paper. No balances or recipe
// quantities were supplied; these are setup suggestions, not stock.
export const stockBooks = {
  Kitchen: {
    Beef: ['Beef Larocca', 'Bulalo', 'Tapa', 'Patty', 'Beef Rendang', 'Pastel de Lengue', 'Pepper Steak'],
    Goat: ['Papait', 'Kaldereta', 'Feet Halang2x', 'Ulo'],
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
};

// Categories renamed to match the paper wording; existing stock is moved over.
export const renamedStockCategories = { Sizzling: 'Sizzling Seafoods' };
