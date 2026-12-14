// Article épuisé pour l'instant (contrat 0.37) : pain du jour et autres articles à stock non suivi.
//
// Le vendeur ne compte pas ces articles : il signale seulement, d'un toucher à la caisse, qu'il n'en reste plus.
// L'article redevient disponible TOUT SEUL après la durée du magasin (20 min par défaut), le temps qu'arrive la
// fournée suivante : personne n'a à penser à le « rallumer ». Un nouveau toucher prolonge, « De retour » l'efface.
// BreakLine reçoit l'heure de retour par le miroir (sold_out_until) et refuse la commande jusque-là.
import { activeUntil, publicProduct, requireStore } from './core.js';
import { get, run, stampNow, tx } from './db.js';
import { fail } from './validate.js';

export { activeUntil };

export const SOLD_OUT_DEFAULT_MINUTES = 20;
export const SOLD_OUT_MIN_MINUTES = 5;
export const SOLD_OUT_MAX_MINUTES = 240;

/** Durée d'épuisement d'un magasin, en minutes (colonne stores.sold_out_minutes ; illisible : 20). */
export function soldOutMinutesOf(store) {
  const m = store?.sold_out_minutes;
  return Number.isInteger(m) && m >= SOLD_OUT_MIN_MINUTES && m <= SOLD_OUT_MAX_MINUTES ? m : SOLD_OUT_DEFAULT_MINUTES;
}

/** Durée reçue du back-office : entier de 5 à 240, sinon null (refusé). */
export function soldOutMinutesField(value) {
  return Number.isInteger(value) && value >= SOLD_OUT_MIN_MINUTES && value <= SOLD_OUT_MAX_MINUTES ? value : null;
}

/** Route de la caisse : PUT /api/products/{id}/sold-out { store_id, sold_out } (tout vendeur connecté). */
export function soldOutPosRoutes(r, db) {
  r.put('/products/:id/sold-out', (req, res) => {
    const b = req.body ?? {};
    const storeId = String(b.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    if (typeof b.sold_out !== 'boolean') fail(400, 'INVALID_DATA', 'sold_out : true ou false');
    requireStore(req, storeId);
    const store = get(db, 'SELECT * FROM stores WHERE id = ?', storeId);
    if (!store) fail(404, 'NOT_FOUND', 'Magasin introuvable');
    const p = get(db, 'SELECT id, stock_tracked FROM products WHERE id = ? AND active = 1', req.params.id);
    if (!p) fail(404, 'NOT_FOUND', 'Article introuvable');
    // Un article compté passe en rupture de lui-même à 0 : « épuisé » ne sert qu'aux articles non comptés.
    if (p.stock_tracked !== 0) fail(422, 'STOCK_TRACKED', 'Article au stock compté : sa rupture se voit toute seule');
    tx(db, () => {
      if (b.sold_out) {
        // Toujours à partir de maintenant : un second toucher prolonge d'une durée complète.
        const until = new Date(Date.now() + soldOutMinutesOf(store) * 60_000).toISOString();
        run(db, `INSERT INTO product_sold_out (product_id, store_id, until, set_by, set_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (product_id, store_id) DO UPDATE SET until = excluded.until, set_by = excluded.set_by, set_at = excluded.set_at`,
        p.id, storeId, until, req.user.id, new Date().toISOString());
      } else {
        run(db, 'DELETE FROM product_sold_out WHERE product_id = ? AND store_id = ?', p.id, storeId);
      }
      // Les autres caisses le reçoivent à leur synchro (updated_since), BreakLine par le miroir (article modifié).
      run(db, 'UPDATE products SET updated_at = ? WHERE id = ?', stampNow(), p.id);
    });
    const row = get(db, `SELECT p.*, s.quantity AS stock, pin.pinned_at, so.until AS sold_out_until FROM products p
      LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
      LEFT JOIN product_pins pin ON pin.product_id = p.id AND pin.store_id = ?
      LEFT JOIN product_sold_out so ON so.product_id = p.id AND so.store_id = ? WHERE p.id = ?`, storeId, storeId, storeId, p.id);
    res.json(publicProduct(row));
  });
}
