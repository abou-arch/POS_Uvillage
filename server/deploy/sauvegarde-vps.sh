#!/usr/bin/env bash
# Sauvegarde nocturne du VPS (POS + BreakLine en Docker), lancée par uvillage-sauvegarde.timer (3 h 30, heure du Maroc).
#   - POS : copie cohérente et vérifiée de la base SQLite (scripts/backup.js, VACUUM INTO) dans pos-data/backups ;
#   - BreakLine : pg_dump de PostgreSQL et archive des images, dans /opt/uvillage/backups/breakline ;
#   - BreakLine : purge des vieilles notifications (purge_old_data) ;
#   - copies de plus de KEEP_DAYS jours effacées.
# Une copie sur le VPS ne protège pas d'une perte du VPS : récupérer aussi /opt/uvillage/backups et
# /opt/uvillage/pos-data/backups ailleurs (scp depuis un PC du magasin). Voir docs/DEPLOIEMENT_VPS.md.
set -uo pipefail
KEEP_DAYS="${KEEP_DAYS:-14}"
BL_DIR=/opt/uvillage/backups/breakline
STAMP=$(date -u +%Y-%m-%dT%H-%M-%SZ)
status=0

echo "POS : base"
docker exec pos-uvillage node --disable-warning=ExperimentalWarning scripts/backup.js || status=1

if docker ps --format '{{.Names}}' | grep -qx breakline-db; then
  mkdir -p "$BL_DIR" && chmod 700 "$BL_DIR"
  echo "BreakLine : base PostgreSQL"
  if docker exec breakline-db pg_dump -U breakline -d breakline -Fc > "$BL_DIR/breakline-$STAMP.dump.part" \
     && [ -s "$BL_DIR/breakline-$STAMP.dump.part" ] \
     && docker exec -i breakline-db pg_restore --list < "$BL_DIR/breakline-$STAMP.dump.part" > /dev/null; then
    mv "$BL_DIR/breakline-$STAMP.dump.part" "$BL_DIR/breakline-$STAMP.dump"
    echo "  $BL_DIR/breakline-$STAMP.dump ($(du -h "$BL_DIR/breakline-$STAMP.dump" | cut -f1), lisible)"
  else
    rm -f "$BL_DIR/breakline-$STAMP.dump.part"; echo "  échec du pg_dump" >&2; status=1
  fi
  echo "BreakLine : images"
  tar -czf "$BL_DIR/media-$STAMP.tar.gz" -C /opt/uvillage breakline-media || status=1
  echo "BreakLine : purge des vieilles données"
  docker exec breakline-backend python manage.py purge_old_data || status=1
  find "$BL_DIR" -type f \( -name 'breakline-*.dump' -o -name 'media-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete
fi

exit $status
