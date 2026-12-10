// Photos des articles (contrat 0.15, §12), réservées aux responsables comme le reste du back-office.
//   PUT    /api/admin/photos/:key          corps = la photo (image/jpeg, image/png, image/webp) ; key = code-barres ou
//                                          code article, ou le nom du fichier (« 6111245001234.jpg ») ; ?keep=1 : un
//                                          article qui a déjà une photo la garde (status « kept »)
//   DELETE /api/admin/products/:id/photo   retire la photo
// Le back-office réduit chaque photo avant l'envoi (1 000 px, JPEG) ; un import en lot passe par le script
// src/importPhotos.js sur le serveur.
import express, { Router } from 'express';
import { isResponsible } from '../core.js';
import { get } from '../db.js';
import { fail } from '../validate.js';
import { findProduct, MAX_PHOTO_BYTES, removePhoto, savePhoto } from '../photos.js';

export function photoRoutes(db, photos) {
  const r = Router();
  r.use((req, _res, next) => {
    if (!isResponsible(req.user.role)) fail(403, 'FORBIDDEN', 'Back-office réservé aux responsables');
    next();
  });

  const raw = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: MAX_PHOTO_BYTES });
  r.put('/photos/:key', raw, (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) fail(400, 'INVALID_DATA', 'Photo absente (image/jpeg, image/png ou image/webp)');
    const product = findProduct(db, req.params.key);
    if (!product) fail(404, 'PRODUCT_UNKNOWN', `Aucun article avec le code-barres ou le code « ${req.params.key} »`);
    const summary = { product_id: product.id, code: product.code, name: product.name };
    if (req.query.keep === '1' && product.image_url) return res.json({ ...summary, status: 'kept', image_url: product.image_url });
    try {
      const saved = savePhoto(db, photos, product, req.body);
      res.json({ ...summary, ...saved });
    } catch (e) {
      if (e.code === 'NOT_AN_IMAGE' || e.code === 'TOO_LARGE') fail(422, e.code, e.message);
      throw e;
    }
  });

  r.delete('/products/:id/photo', (req, res) => {
    const product = get(db, 'SELECT id, image_url FROM products WHERE id = ?', req.params.id);
    if (!product) fail(404, 'NOT_FOUND', 'Article introuvable');
    removePhoto(db, photos, product);
    res.status(204).end();
  });

  return r;
}
