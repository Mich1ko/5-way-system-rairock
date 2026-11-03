import { rairockDescriptions, GENERAL_NOTE, HOUSE_NOTE } from './rairock-descriptions.js';
// Transcribed from the owner's three distinct menu images (the first image was
// supplied twice). Prices are pesos in this source, converted to cents below.
// Only the explicitly "by weight" section requires weight and a portion price.
const fixed = [
  ['Seafood', `
Pusit, Tuna Belly, Bagaybay with Curry Sauce|589
Sashimi (Tuna)|448
Mixed Seafood in a Platter|419
Fisherman's Friend|438
Seafood Kare Kare|398
Seafood Stew|398
Creamy Dory in Vegetable Soup|398
Blue Marlin Steak (Seasonal) (V.M)|398
Grilled Blue Marlin (Seasonal) (V.M)|398
Fried Tuna (with Egg) (V.M)|398
Seafood Pinakbet|388
Ginataang Gulay with Shrimps|388
Bangus Sisig|378
Boneless Crispy Bangus (V.M)|398
Mixed Seafood Salad|398
Chinese Kinilaw (Tuna/Malasogue)|348
Native Kinilaw (Tuna/Malasogue)|348
Kinilaw Waray (Tuna/Malasogue)|348
Calamari|348
Oriental Fish Curry (V.M)|348
Seafood Sisig|348
Kangkong with Garlic|258`],
  ['Kambing', `
Sinigang Ulo & Feet sa Kanding|638
Kambing Kaldereta|568
Adobong Kambing|568
Kambing Papait|438
Goat Halang Halang|298`],
  ['Chicken', `
Native Chicken Tinola|488
Native Chicken Adobo|488
Rai Rock Chicken Special (Teriyaki)|419
Chinese Fried Chicken|419
Cheezy Crispy Fried Chicken|429
Rai Rock Fried Chicken (Medium)|398
Rai Rock Fried Chicken (Full)|798
Chicken Lollipop|378
Chicharock|378
Chicken Breast N Corn|378
Fried Chicken (2pcs) (V.M)|378
Chicken Orange BBQ (V.M)|378
Spicy Chicken Strips|378
Chicken Halang-Halang|378
Chicken Sisig|378
Grilled Chicken (V.M)|388`],
  ['Beef', `
Bulalo|588
Beef Pepper Steak (Sliced) (V.M)|398
Beef La Rocca|388
Beef Steak|388
Spicy Beef Broccoli|388
Beef Brisket|388
Beef Rendang|368
Beef Tapa|368
Beef Salpicao|368
Burger Steak (Only Beef Patty) (V.M)|318`],
  ['Breakfast (8–10 AM)', `
Tapsilog|248
Cornsilog|248
Fried Tuna Belly with Egg|248`],
  ['Salads / Vegetarian', `
Vegetable Salad|288
Potato Salad|288
Chopsuey|368
Spicy Chicken Ceasar Salad|298
Nilagang Okra with Mangga at Bagoong|268
Vegetarian Sisig|298
Vegetable Manchurian|298
Mushroom Cheese Sandwich|198
Seasonal Vegetables in Creamy Sauce|228
Cheezy Fried Vegetables|298`],
  ['Snacks / Kids Menu', `
Mountain Burger|368
Rai Rock Pancakes|288
Inj Beef Burger (w/ Fries)|279
Cheeseburger|198
Clubhouse|238
French Fries|149
Cheezy French Fries|179
Onion Rings|198
Hot Tuna Melt|228
Chicken Shawarma Fries|278`],
  ['Dessert', `
Rai Rock Tropical Salad|299
Overload Buko Pandan|299
Mango a la Mode|299
Rai Rock Ice Cream|299`],
  ['Rai Rock Sizzling Specials', `
Sizzling Pusit|459
Sizzling Gambas|459
Sizzling Bagaybay|499
Sizzling Mixed Seafood|413
Hot and Spicy Sizzling Chicken|399
Sizzling Tenderloin Tips|399
Sizzling Bulalo|589`],
  ['Pasta, Noodles & Rice', `
Pasta de Calamari|298
Shrimp Pasta (w/ Olive Oil, Garlic, and Mushroom)|288
Fettuccine (in Carbonara Sauce)|288
Spaghetti|212
Pancit Guisado|349
Sotanghon Guisado|369
Bihon Guisado|348
Lomi|338
Rice Noodles|350
Pancit Canton|338
Yang Chow Rice|288
Vegetable Fried Rice|268
Garlic Rice|249
Palapa Fried Rice with Bagoong|299
Plain Rice (Platter)|150
1 Cup Rice|70`],
  ['Beers', `
San Mig Light|80
San Mig Pilsen|70
Red Horse 500 ml|95
Red Horse Stallion|73
Red Horse Grande|193
Cali Pineapple|86
San Mig Lemon|80
San Mig Apple|80`],
  ['Liquor / Wine', `
Mojitos Gold Teq (Bottle)|518
Mojitos Gold Teq (3 Shots)|68
Tequila J.C Special (Bottle)|2300
Tequila J.C Special (1 Shot)|158
Fundador 1 L (Bottle)|1108
Fundador (1 Glass)|88
Fundador 70 cl (Bottle)|780
Chivas Regal (Bottle)|4084
Chivas Regal (1 Glass)|245
Absolut 750 ml (Bottle)|1400
Absolut (1 Shot)|128
Black Label (Bottle)|3500
Black Label (1 Glass)|268
Carlo Rossi (Sangria)|453
Carlo Rossi (Calif)|453
Tanduay Jr|163
Emperador Light Jr|178
Emperador Jr|178`],
  ['Appetizers', `
Sizzling Pork Sisig|218
Baby-Back Ribs (with 1 Cup Rice)|268
Sizzling Pastel de Lengua|268`],
];

const weighed = [
  ['Pusit / Squid', `
Adobong Pusit
Adobong Pusit (with Ata)
Grilled Pusit`],
  ['Tuna Buntot', `
Crispy Buntot
Grilled Buntot
Sweet and Sour Buntot
Tinolang Buntot`],
  ['Tuna Panga', `
Grilled Panga
Deep Fried Panga
Traditional Grilled Panga`],
  ['Tuna Belly', `
Grilled Tuna Belly
Deep Fried Tuna Belly
Tuna Belly Adobo
Tuna Belly in Curry Sauce
Traditional Grilled Tuna Belly`],
  ['Bagaybay', `
Adobong Bagaybay`],
  ['Kitong', `
Grilled Kitong
Deep Fried Kitong
Tinolang Kitong
Butterfly Kitong con Ala Pobre`],
  ['Shrimps', `
Garlic Shrimps with Salted Eggs
Deep Fried Shrimps
Sinigang Shrimps
Shrimps in Mushroom and Butter Sauce
Camaron Rebosado
Healthy Steamed Shrimps`],
  ['Lapu', `
Tinola Lapu
Sinigang Lapu
Deep Fried Lapu
Sweet and Sour Lapu`],
  ['Bihod', `
Iligan Express (Bihod with Gata - Spicy)
Adobong Bihod (Pinauga)
Adobong Bihod (with Sauce)`],
  ['Pompano', `
Grilled Pompano
Deep Fried Pompano
Tinolang Pompano
Adobong Pompano
Steamed Pompano`],
  ['Creamy Dory', `
Pinaputok na Creamy Dory
Creamy Dory Steak
Creamy Dory Fillet
Steamed Creamy Dory`],
];

const pulutan = [
  ['Leeg Ng Manok Kebab', 'Marinated chicken neck grilled to perfection.'],
  ['Spicy Chicken Lamang Loob', 'Sisig made from the innards of native chicken.'],
  ['Hot Chicken Wings', 'Chicken wings in a spicy sour sauce.'],
  ['Hot Manchow Soup with Chicken Feet', 'Slow-cooked Chinese-style soup with crispy noodles.'],
  ['Grilled Isol Kebab', 'Chicken butt grilled in a secret house sauce.'],
];

export const rairockMenu = [
  ...fixed.flatMap(([category, rows]) => rows.trim().split('\n').map(row => {
    const [name, price] = row.split('|');
    return { name, category, priceCents: Number(price) * 100, pricingMode: 'fixed',
      sendsToKitchen: ['Beers', 'Liquor / Wine'].includes(category) ? 0 : 1 };
  })),
  ...weighed.flatMap(([group, rows]) => rows.trim().split('\n').map(name => ({
    name, category: `${group} (By Weight)`, priceCents: 0,
    pricingMode: 'weight', sendsToKitchen: 1,
  }))),
  ...pulutan.map(([name, description]) => ({ name, description, category: 'Pulutan',
    priceCents: 19900, pricingMode: 'fixed', sendsToKitchen: 1,
    descriptionNote: 'From the supplied Pulutan menu. Subject to availability.' })),
].map(item => {
  // The "i" description on the POS; the supplied Pulutan descriptions are kept as written.
  if (item.description) return item;
  const [description, house] = rairockDescriptions[item.name] ?? [];
  return description ? { ...item, description, descriptionNote: house ? HOUSE_NOTE : GENERAL_NOTE } : item;
});

// Additive, one-time import: preserve staff additions, IDs, prices and availability.
export function seedRairockMenu(db) {
  const version = 'rairock-2026-10-photos-v3-pulutan';
  if (db.prepare('SELECT value FROM settings WHERE key = ?').get('rairock_menu_version')?.value === version) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Split the printed Lemon/Apple choice while preserving the existing ID.
    db.prepare(`UPDATE menu_items SET name = 'San Mig Lemon'
      WHERE name = 'San Mig Lemon/Apple' AND category = 'Beers'
      AND NOT EXISTS (SELECT 1 FROM menu_items WHERE name = 'San Mig Lemon' AND category = 'Beers')`).run();
    const exists = db.prepare('SELECT id FROM menu_items WHERE name = ? COLLATE NOCASE AND category = ? COLLATE NOCASE');
    const insert = db.prepare('INSERT INTO menu_items (name, category, price_cents, pricing_mode, sends_to_kitchen) VALUES (?, ?, ?, ?, ?)');
    for (const item of rairockMenu) {
      if (!exists.get(item.name, item.category)) insert.run(item.name, item.category, item.priceCents, item.pricingMode, item.sendsToKitchen);
    }
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('rairock_menu_version', version);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
