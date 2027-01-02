// ---------- The paper sheets' items, loaded once ----------
// Every row of the three paper books becomes a stock item, so staff only have to count. Nothing is guessed about how
// much there is: each starts at 0 and says "Not counted" until the first count. A dish is linked only when the paper
// has that same dish or bottle; recipe amounts (grams of beef per Tapa) are still entered by staff.
import { paperLinks, stockBooks, suggestedKind, suggestedUnit, weighedStock } from './inventory-catalog.js';

const VERSION = '2027-01-01';

// Runs once per database. Names that were ever in the inventory, removed ones included, are left exactly as they are,
// and so is every dish whose stock links were already set.
export function seedPaperStock(db) {
  if (process.env.PAPER_STOCK === 'off' || db.prepare("SELECT 1 FROM settings WHERE key='paper_stock_version'").get()) return null;
  const at = new Date().toISOString(), created = new Map();
  let linked = 0;
  db.exec('SAVEPOINT paper_stock');
  try {
    const known = db.prepare('SELECT 1 FROM inventory_items WHERE lower(name)=lower(?)');
    const add = db.prepare("INSERT INTO inventory_items(name,unit,quantity,threshold,category,created_at,updated_at,updated_by,kind) VALUES(?,?,0,0,?,?,?,'Paper sheets',?)");
    const baseline = db.prepare('INSERT INTO inventory_baselines VALUES(?,0,(SELECT COALESCE(MAX(id),0) FROM inventory_log))');
    for (const book of Object.values(stockBooks)) for (const [category, names] of Object.entries(book)) for (const name of names) {
      if (known.get(name)) continue;
      const id = Number(add.run(name, suggestedUnit(category, name), category, at, at, suggestedKind(category, name)).lastInsertRowid);
      baseline.run(id); // no history line: nothing moved, and 182 of them would bury what staff record
      created.set(name, id);
    }
    const link = (dishes, name, qty, basis, mode) => {
      const stock = created.get(name);
      if (!stock) return; // set up by staff already: theirs to link
      for (const dish of dishes) {
        if (dish.stock_mode !== 'review' || db.prepare('SELECT 1 FROM menu_recipes WHERE menu_item_id=?').get(dish.id)) continue;
        db.prepare('INSERT INTO menu_recipes(menu_item_id,inventory_item_id,qty,basis) VALUES(?,?,?,?)').run(dish.id, stock, qty, basis);
        db.prepare('UPDATE menu_items SET stock_mode=?,recipe_version=recipe_version+1 WHERE id=?').run(mode, dish.id);
        linked++;
      }
    };
    const onMenu = "SELECT id,stock_mode FROM menu_items WHERE active=1 AND status='approved' AND category=?";
    // Sold by weight: what the scale says comes off the fish.
    for (const [category, name] of Object.entries(weighedStock)) link(db.prepare(`${onMenu} AND pricing_mode='weight'`).all(category), name, 1000, 'kg', 'recipe');
    for (const [category, dish, name] of paperLinks) link(db.prepare(`${onMenu} AND name=?`).all(category, dish), name, 1, 'portion', ['Beers', 'Liquor / Wine'].includes(category) ? 'packaged' : 'recipe');
    db.prepare("INSERT INTO settings(key,value) VALUES('paper_stock_version',?)").run(VERSION);
    db.exec('RELEASE paper_stock');
  } catch (e) {
    // The till must still open. Nothing was changed, and the next start tries again.
    db.exec('ROLLBACK TO paper_stock; RELEASE paper_stock');
    console.error('The paper stock sheets could not be loaded:', e);
    return null;
  }
  return { created: created.size, linked };
}
