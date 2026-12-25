// ---------- Seafood weighed piece by piece ----------
// Optional, per stock item (`by_piece`): each whole fish or cut is weighed when it comes in and kept on its own. At
// the till the cashier taps the piece instead of typing the scale's reading. The stock itself is still kept in grams
// or kilos: a piece's weight comes in as a delivery and goes out through the dish's per-kg recipe like any other
// weighed sale, so balances, the RS / IN / OUT sheet and the reports need nothing special. The price isn't touched:
// RaiRock's cashier types the final price of each portion.
const MAX_PIECE_GRAMS = 50_000;
export const isMass = (unit) => ['g', 'kg'].includes(unit);

export function initPieces(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stock_pieces (
      id                INTEGER PRIMARY KEY,
      inventory_item_id INTEGER NOT NULL REFERENCES inventory_items(id),
      grams             INTEGER NOT NULL,
      status            TEXT    NOT NULL DEFAULT 'in_stock', -- in_stock | sold | wasted | removed
      added_at          TEXT    NOT NULL,
      added_by          TEXT,
      order_id          INTEGER,                             -- the order and line it was sold on
      line_id           INTEGER,
      closed_at         TEXT,
      closed_by         TEXT,
      note              TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_stock_pieces_item ON stock_pieces(inventory_item_id, status);
    CREATE INDEX IF NOT EXISTS idx_stock_pieces_order ON stock_pieces(order_id);
  `);
}

export function stockPieces({ app, db, requireRole, replay, version, move, item, resultItem, fail, announceStock }) {
  const open = (itemId) => db.prepare("SELECT id, grams, added_at, added_by FROM stock_pieces WHERE inventory_item_id = ? AND status = 'in_stock' ORDER BY grams, id").all(itemId);
  const inStock = (id) => db.prepare("SELECT * FROM stock_pieces WHERE id = ? AND status = 'in_stock'").get(id);
  const close = (req, id, status, extra = {}) => db.prepare('UPDATE stock_pieces SET status = ?, order_id = ?, line_id = ?, closed_at = ?, closed_by = ?, note = ? WHERE id = ?')
    .run(status, extra.orderId ?? null, extra.lineId ?? null, new Date().toISOString(), req.staff?.name ?? req.role, extra.note ?? null, id);
  // The by-piece stock a weighed dish sells from: linked per kg in its recipe.
  const stockFor = (menuId) => db.prepare(
    `SELECT i.* FROM menu_recipes r JOIN inventory_items i ON i.id = r.inventory_item_id
      WHERE r.menu_item_id = ? AND r.basis = 'kg' AND r.qty > 0 AND i.active = 1 AND i.by_piece = 1 ORDER BY i.id LIMIT 1`).get(menuId) ?? null;
  const byPiece = (id) => {
    const row = item(Number(id));
    if (!row?.active || !row.by_piece) fail('That item isn’t weighed piece by piece', 404);
    return row;
  };
  const inUnit = (row, grams) => (row.unit === 'kg' ? grams / 1000 : grams);

  app.get('/api/inventory/:id/pieces', (req, res) => {
    const row = byPiece(req.params.id);
    res.json({ item: resultItem(row), pieces: open(row.id) });
  });
  app.get('/api/menu-pieces/:menuId', requireRole('pos', 'waiter'), (req, res) => {
    const stock = stockFor(Number(req.params.menuId));
    res.json({ stock: stock && { id: stock.id, name: stock.name }, pieces: stock ? open(stock.id) : [] });
  });

  // One weight per piece, in whole grams. `alreadyCounted` records pieces that are part of the balance already, so
  // the first time an item is weighed piece by piece its stock isn't added twice.
  app.post('/api/inventory/:id/pieces', (req, res) => {
    let before;
    const response = replay(req, `pieces:${req.params.id}`, () => {
      const row = byPiece(req.params.id), { weights, alreadyCounted = false } = req.body;
      version(row, req.body.expectedVersion);
      if (!Array.isArray(weights) || !weights.length || weights.length > 100) fail('Enter how many pieces there are and weigh each one');
      const bad = weights.findIndex((g) => !Number.isInteger(g) || g < 1 || g > MAX_PIECE_GRAMS);
      if (bad >= 0) fail(`Piece ${bad + 1}: enter its weight in whole grams (1–${MAX_PIECE_GRAMS.toLocaleString('en-PH')})`);
      const now = new Date().toISOString(), add = db.prepare('INSERT INTO stock_pieces (inventory_item_id, grams, added_at, added_by) VALUES (?, ?, ?, ?)');
      for (const g of weights) add.run(row.id, g, now, req.staff?.name ?? req.role);
      const total = weights.reduce((n, g) => n + g, 0);
      const text = `${weights.length} piece${weights.length === 1 ? '' : 's'}: ${weights.map((g) => `${g} g`).join(', ')}`.slice(0, 190);
      before = alreadyCounted === true ? move(req, row.id, 0, 'edited', `Weighed ${text}`) : move(req, row.id, inUnit(row, total), 'received', text);
      return { item: resultItem(item(row.id)), pieces: open(row.id) };
    });
    if (before) announceStock(req, before, item(response.item.id));
    res.locals.codeDetail = response.item.name;
    res.status(201).json(response);
  });

  // A piece that won't be sold leaves with a reason: as waste, or as a count correction when it was never there.
  app.post('/api/inventory/pieces/:pieceId/remove', (req, res) => {
    let before;
    const response = replay(req, `piece-remove:${req.params.pieceId}`, () => {
      const piece = inStock(Number(req.params.pieceId));
      if (!piece) fail('That piece is no longer in stock', 409);
      const reason = typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 120) : '';
      if (!reason) fail('Say why the piece is taken out');
      const row = item(piece.inventory_item_id), amount = inUnit(row, piece.grams), miscount = req.body.miscount === true;
      close(req, piece.id, 'removed', { note: reason });
      before = move(req, row.id, -amount, miscount ? 'count' : 'waste', `${piece.grams} g piece: ${reason}`, { waste: miscount ? 0 : amount });
      return { item: resultItem(item(row.id)), pieces: open(row.id) };
    });
    if (before) announceStock(req, before, item(response.item.id));
    res.locals.codeDetail = response.item.name;
    res.json(response);
  });

  return {
    summary: (itemId) => db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(grams), 0) AS grams FROM stock_pieces WHERE inventory_item_id = ? AND status = 'in_stock'").get(itemId),
    // The piece the till picked for a new line. `taken` holds the pieces already on this order.
    pick(menuItem, pieceId, qty, taken) {
      const stock = stockFor(menuItem.id), piece = stock && Number.isInteger(pieceId) ? inStock(pieceId) : null;
      if (!piece || piece.inventory_item_id !== stock.id || taken.has(piece.id)) throw new Error('That piece was already sold or taken out. Pick another, or type the weight.');
      if (qty !== 1) throw new Error('Each piece is its own line. Add another piece instead.');
      taken.add(piece.id);
      return piece;
    },
    // Inside the order's transaction: the pieces on its lines leave. A removed line's piece comes back only when its
    // stock did (see `unprepared` in inventory-service.js); otherwise it was cooked and is gone.
    settle(req, orderId, lines, returned) {
      for (const piece of db.prepare("SELECT * FROM stock_pieces WHERE order_id = ? AND status = 'sold'").all(orderId)) {
        if (lines.some((l) => l.id === piece.line_id)) continue;
        if (returned(piece.line_id, piece.inventory_item_id)) db.prepare("UPDATE stock_pieces SET status = 'in_stock', order_id = NULL, line_id = NULL, closed_at = NULL, closed_by = NULL, note = NULL WHERE id = ?").run(piece.id);
        else close(req, piece.id, 'wasted', { orderId, lineId: piece.line_id, note: 'Already prepared when the order was changed' });
      }
      for (const l of lines) if (l.piece_id != null && inStock(l.piece_id)) close(req, l.piece_id, 'sold', { orderId, lineId: l.id });
    },
    // On the house: there is no order to point at, and a piece sold while the request waited is left alone.
    giveAway(req, pieceId, note) {
      if (pieceId != null && inStock(pieceId)) close(req, pieceId, 'sold', { note });
    },
  };
}
