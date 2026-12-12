// Articles épinglés en tête de la grille de la caisse (contrat 0.23).
//
// Le responsable choisit, magasin par magasin, les articles à montrer avant tous les autres (pain du jour, produit
// mis en avant…). Les caisses du magasin les reçoivent à la synchronisation (pinned_at dans GET /api/products).
// Permission catalog.pin. En ligne seulement.
//
// Épingles personnelles (contrat 0.32) : chaque caissier choisit et range SES articles en tête de sa grille, magasin
// par magasin, sans droit particulier ; et ses catégories en tête de la rangée de tuiles (0.33). Tant qu'il n'a rien choisi, sa grille montre les épingles du magasin ci-dessus.
import { publicProduct, requireStore } from '../core.js';
import { all, get, nowIso, run, stampNow, tx } from '../db.js';
import { requireCan } from '../permissions.js';
import { fail } from '../validate.js';

/** Articles épinglés au plus par magasin : au-delà, plus rien n'est vraiment « en tête ». */
export const MAX_PINS = 24;

/** Catégories épinglées au plus par caissier : la rangée de tuiles reste lisible. */
export const MAX_CATEGORY_PINS = 12;

/**
 * Liste d'épingles personnelles reçue de la caisse : identifiants dans l'ordre voulu, sans doublon, `max` au plus ;
 * `null` : rien choisi. Erreur 400 si elle est illisible. Les identifiants inconnus (ou articles désactivés) sont
 * retirés sans erreur : la liste a pu être faite hors ligne.
 */
function cleanList(db, ids, { max, label, known }) {
  if (ids === null) return null;
  if (!Array.isArray(ids) || ids.length > max || !ids.every((id) => typeof id === 'string' && id !== '' && id.length <= 64)) {
    fail(400, 'INVALID_DATA', `${label} : liste de ${max} identifiants au plus, ou null`);
  }
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const found = new Set(all(db, `${known} IN (${unique.map(() => '?').join(',')})`, ...unique).map((r) => r.id));
  return unique.filter((id) => found.has(id));
}

export const cleanPinList = (db, ids) =>
  cleanList(db, ids, { max: MAX_PINS, label: 'product_ids', known: 'SELECT id FROM products WHERE active = 1 AND id' });
export const cleanCategoryPinList = (db, ids) =>
  cleanList(db, ids, { max: MAX_CATEGORY_PINS, label: 'category_ids', known: 'SELECT id FROM categories WHERE id' });

/** Listes enregistrées d'un compte dans un magasin : chacune null tant qu'il n'a rien choisi. */
function ownPins(db, userId, storeId) {
  const row = get(db, 'SELECT product_ids, category_ids, updated_at FROM user_pins WHERE user_id = ? AND store_id = ?', userId, storeId);
  return {
    product_ids: row ? JSON.parse(row.product_ids) : null,
    category_ids: row?.category_ids ? JSON.parse(row.category_ids) : null,
    updated_at: row?.updated_at ?? null,
  };
}

/**
 * Épingles d'un caissier dans un magasin (0.32, 0.33). Une liste qu'il n'a pas encore choisie est prise au compte
 * modèle du magasin (0.34, réglé au back-office) : `defaults` dit lesquelles viennent de ce modèle. Rien chez le
 * modèle non plus : null (la caisse montre alors les épingles du magasin, 0.23).
 */
export function userPins(db, userId, storeId) {
  const own = ownPins(db, userId, storeId);
  const modelId = get(db, 'SELECT pins_model_user FROM stores WHERE id = ?', storeId)?.pins_model_user ?? null;
  const model = modelId && modelId !== userId && (own.product_ids === null || own.category_ids === null)
    ? ownPins(db, modelId, storeId) : { product_ids: null, category_ids: null };
  const fromModel = { product_ids: own.product_ids === null && model.product_ids !== null, category_ids: own.category_ids === null && model.category_ids !== null };
  return {
    store_id: storeId,
    product_ids: fromModel.product_ids ? model.product_ids : own.product_ids,
    category_ids: fromModel.category_ids ? model.category_ids : own.category_ids,
    defaults: fromModel,
    updated_at: own.updated_at,
  };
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
    // Chaque liste est facultative : absente, celle déjà enregistrée reste (0.33 ajoute category_ids).
    const current = ownPins(db, req.user.id, storeId);
    const products = 'product_ids' in b ? cleanPinList(db, b.product_ids) : current.product_ids;
    const categories = 'category_ids' in b ? cleanCategoryPinList(db, b.category_ids) : current.category_ids;
    run(db, `INSERT INTO user_pins (user_id, store_id, product_ids, category_ids, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (user_id, store_id) DO UPDATE SET product_ids = excluded.product_ids, category_ids = excluded.category_ids,
        updated_at = excluded.updated_at`,
    req.user.id, storeId, JSON.stringify(products), JSON.stringify(categories), nowIso());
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
