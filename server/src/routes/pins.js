// Articles épinglés en tête de la grille de la caisse (contrat 0.23).
//
// Le responsable choisit, magasin par magasin, les articles à montrer avant tous les autres (pain du jour, produit
// mis en avant…). Les caisses du magasin les reçoivent à la synchronisation (pinned_at dans GET /api/products).
// Permission catalog.pin. En ligne seulement.
//
// Épingles personnelles (contrat 0.32) : chaque caissier choisit et range SES articles en tête de sa grille, magasin
// par magasin, sans droit particulier. Tant qu'il n'a rien choisi, sa grille montre les épingles du magasin ci-dessus.
import { publicProduct, requireStore } from '../core.js';
import { all, get, nowIso, run, stampNow, tx } from '../db.js';
import { requireCan } from '../permissions.js';
import { fail } from '../validate.js';

/** Articles épinglés au plus par magasin : au-delà, plus rien n'est vraiment « en tête ». */
export const MAX_PINS = 24;

/**
 * Liste d'épingles personnelles reçue de la caisse : identifiants d'articles dans l'ordre voulu, sans doublon,
 * MAX_PINS au plus ; erreur 400 si elle est illisible. Les articles inconnus ou désactivés sont retirés sans erreur
 * (la liste a pu être faite hors ligne, avant qu'un article soit désactivé).
 */
export function cleanPinList(db, ids) {
  if (!Array.isArray(ids) || ids.length > MAX_PINS || !ids.every((id) => typeof id === 'string' && id !== '' && id.length <= 64)) {
    fail(400, 'INVALID_DATA', `product_ids : liste de ${MAX_PINS} identifiants d’articles au plus`);
  }
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const active = new Set(all(db, `SELECT id FROM products WHERE active = 1 AND id IN (${unique.map(() => '?').join(',')})`, ...unique)
    .map((r) => r.id));
  return unique.filter((id) => active.has(id));
}

/** Épingles personnelles d'un caissier dans un magasin : `product_ids` null s'il n'a encore rien choisi. */
export function userPins(db, userId, storeId) {
  const row = get(db, 'SELECT product_ids, updated_at FROM user_pins WHERE user_id = ? AND store_id = ?', userId, storeId);
  return { store_id: storeId, product_ids: row ? JSON.parse(row.product_ids) : null, updated_at: row?.updated_at ?? null };
}

/** Routes de la caisse : PUT /api/products/{id}/pin { store_id, pinned } ; GET et PUT /api/pins (épingles personnelles). */
export function pinPosRoutes(r, db) {
  r.get('/pins', (req, res) => {
    const storeId = String(req.query.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    res.json(userPins(db, req.user.id, storeId));
  });

  r.put('/pins', (req, res) => {
    const b = req.body ?? {};
    const storeId = String(b.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    requireStore(req, storeId);
    const ids = cleanPinList(db, b.product_ids);
    run(db, `INSERT INTO user_pins (user_id, store_id, product_ids, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id, store_id) DO UPDATE SET product_ids = excluded.product_ids, updated_at = excluded.updated_at`,
    req.user.id, storeId, JSON.stringify(ids), nowIso());
    res.json(userPins(db, req.user.id, storeId));
  });

  r.put('/products/:id/pin', (req, res) => {
    const b = req.body ?? {};
    const storeId = String(b.store_id ?? '');
    if (!storeId) fail(400, 'STORE_REQUIRED', 'store_id est obligatoire');
    if (typeof b.pinned !== 'boolean') fail(400, 'INVALID_DATA', 'pinned : true ou false');
    requireStore(req, storeId);
    requireCan(db, req, 'catalog.pin', { storeId, message: 'Épinglage des articles non autorisé' });
    const p = get(db, 'SELECT id FROM products WHERE id = ? AND active = 1', req.params.id);
    if (!p) fail(404, 'NOT_FOUND', 'Article introuvable');
    tx(db, () => {
      const pinned = get(db, 'SELECT 1 AS x FROM product_pins WHERE product_id = ? AND store_id = ?', p.id, storeId);
      if (b.pinned && !pinned) {
        const count = get(db, `SELECT COUNT(*) AS n FROM product_pins pin JOIN products p ON p.id = pin.product_id
          WHERE pin.store_id = ? AND p.active = 1`, storeId).n;
        if (count >= MAX_PINS) fail(409, 'PIN_LIMIT', `${MAX_PINS} articles épinglés au plus : détachez-en un d’abord`);
        run(db, 'INSERT INTO product_pins (product_id, store_id, pinned_at, pinned_by) VALUES (?, ?, ?, ?)', p.id, storeId, nowIso(), req.user.id);
      } else if (!b.pinned && pinned) {
        run(db, 'DELETE FROM product_pins WHERE product_id = ? AND store_id = ?', p.id, storeId);
      } else return; // déjà dans cet état : rien à changer
      // Les autres caisses du magasin le reçoivent à leur prochaine synchronisation (updated_since).
      run(db, 'UPDATE products SET updated_at = ? WHERE id = ?', stampNow(), p.id);
    });
    const row = get(db, `SELECT p.*, s.quantity AS stock, pin.pinned_at FROM products p
      LEFT JOIN stock s ON s.product_id = p.id AND s.store_id = ?
      LEFT JOIN product_pins pin ON pin.product_id = p.id AND pin.store_id = ? WHERE p.id = ?`, storeId, storeId, p.id);
    res.json(publicProduct(row));
  });
}
