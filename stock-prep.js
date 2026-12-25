// ---------- Portions the kitchen preps, and linking the dishes sold by weight ----------
// A portion (say Tapa) is a stock item the kitchen makes ahead. Recording "Prepped 12" adds 12 portions and takes out
// what 12 of them use. An ingredient whose amount isn't entered yet (0) stays linked and takes nothing out.
import { isMass } from './stock-pieces.js';

export function initPrep(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS prep_recipes (
    portion_id    INTEGER NOT NULL REFERENCES inventory_items(id),
    ingredient_id INTEGER NOT NULL REFERENCES inventory_items(id),
    qty           REAL    NOT NULL, -- what one portion uses, in the ingredient's unit
    PRIMARY KEY (portion_id, ingredient_id));`);
}

export function stockPrep({ app, db, replay, version, move, item, resultItem, fail, validQty, qty, storeBroadcast, logActivity }) {
  const changed = () => storeBroadcast(['inventory', 'admin', 'pos']).emit('inventory.updated', {});
  app.get('/api/inventory/prep', (req, res) => res.json(db.prepare(
    `SELECT p.portion_id, p.ingredient_id, p.qty, i.name, i.unit FROM prep_recipes p JOIN inventory_items i ON i.id = p.ingredient_id
      WHERE i.active = 1 ORDER BY lower(i.name)`).all()));

  app.put('/api/inventory/prep/:portionId', (req, res) => {
    const response = replay(req, `prep:${req.params.portionId}`, () => {
      const portion = item(Number(req.params.portionId)), { ingredients } = req.body;
      if (!portion?.active || portion.kind !== 'portion') fail('Choose a portion the kitchen preps', 404);
      version(portion, req.body.expectedVersion);
      if (!Array.isArray(ingredients) || ingredients.length > 100) fail('Choose the ingredients');
      const seen = new Set();
      for (const r of ingredients) {
        const stock = item(Number(r?.inventoryItemId));
        if (!stock?.active || seen.has(stock.id)) fail('Choose each ingredient once');
        if (stock.kind === 'portion') fail(`${stock.name} is a portion itself. A portion is made from ingredients.`);
        if (!validQty(r.qty)) fail(`Enter how much ${stock.name} one ${portion.name} uses, or leave it blank`);
        seen.add(stock.id);
      }
      db.prepare('DELETE FROM prep_recipes WHERE portion_id = ?').run(portion.id);
      for (const r of ingredients) db.prepare('INSERT INTO prep_recipes VALUES (?, ?, ?)').run(portion.id, Number(r.inventoryItemId), r.qty);
      const uses = ingredients.map((r) => { const s = item(Number(r.inventoryItemId)); return `${r.qty ? `${r.qty} ${s.unit} ` : ''}${s.name}`; }).join(', ');
      move(req, portion.id, 0, 'edited', `Prepping one uses ${uses || 'nothing from stock'}`.slice(0, 200));
      logActivity(req, 'inventory.prep', `Prepping ${portion.name} now uses ${uses || 'nothing from stock'}`);
      return resultItem(item(portion.id));
    });
    res.locals.codeDetail = response.name;
    changed();
    res.json(response);
  });

  // Dishes without a menu price are sold by weight, so what leaves stock must follow the weight: 1 kg on the scale
  // takes 1 kg out. Links every such dish of one menu group that takes no weighed stock yet. Dishes that already do,
  // dishes set as untracked, and any other ingredients a dish uses are left alone.
  app.post('/api/inventory/weighed-links', (req, res) => {
    const response = replay(req, 'weighed-links', () => {
      const { category, inventoryItemId } = req.body, stock = item(Number(inventoryItemId));
      if (!stock?.active) fail('Choose the stock item', 404);
      if (!isMass(stock.unit)) fail(`${stock.name} is counted in ${stock.unit}. A weight can only come off stock kept in g or kg.`);
      const dishes = db.prepare("SELECT * FROM menu_items WHERE active = 1 AND status = 'approved' AND price_cents = 0 AND category = ?").all(String(category ?? ''));
      if (!dishes.length) fail('No dishes are sold by weight in that group', 404);
      const linked = [], skipped = [];
      for (const dish of dishes) {
        const rows = db.prepare('SELECT * FROM menu_recipes WHERE menu_item_id = ?').all(dish.id), same = rows.find((r) => r.inventory_item_id === stock.id);
        if (dish.stock_mode === 'untracked' || rows.some((r) => r.basis === 'kg' && r.qty > 0) || same?.qty > 0) { skipped.push(dish.name); continue; }
        db.prepare("INSERT INTO menu_recipes (menu_item_id, inventory_item_id, qty, basis) VALUES (?, ?, ?, 'kg') ON CONFLICT(menu_item_id, inventory_item_id) DO UPDATE SET qty = excluded.qty, basis = 'kg'")
          .run(dish.id, stock.id, stock.unit === 'g' ? 1000 : 1);
        db.prepare("UPDATE menu_items SET stock_mode = 'recipe', recipe_version = recipe_version + 1 WHERE id = ?").run(dish.id);
        linked.push(dish.name);
      }
      if (linked.length) logActivity(req, 'menu.recipe', `The weight sold of ${linked.join(', ')} now comes out of ${stock.name}`);
      return { linked, skipped, stock: stock.name };
    });
    res.locals.codeDetail = response.stock;
    changed();
    res.json(response);
  });

  return {
    // Inside the stock entry's transaction. Like a sale, prepping is never refused for stock: an ingredient that goes
    // below zero shows "Needs count". Returns the ingredients as they were, to announce afterwards.
    use(req, portion, made) {
      const rows = db.prepare('SELECT p.* FROM prep_recipes p JOIN inventory_items i ON i.id = p.ingredient_id WHERE p.portion_id = ? AND p.qty > 0 AND i.active = 1').all(portion.id);
      return rows.map((r) => move(req, r.ingredient_id, -qty(r.qty * made), 'prep', `Prepped ${qty(made)} ${portion.unit} of ${portion.name}`));
    },
  };
}
