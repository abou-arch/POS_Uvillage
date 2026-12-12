# POS Uvillage en un conteneur : API + caisse (/caisse/) + back-office (/admin/), base SQLite dans un volume.
# Construit et lancé par server/deploy/compose.yaml (VPS Hostinger, derrière Traefik). Voir server/docs/DEPLOIEMENT_VPS.md.

# 1. Caisse et back-office, avec une API relative (/api) : ils marchent à n'importe quelle adresse.
FROM node:24-bookworm-slim AS apps
WORKDIR /src
COPY pos-caisse/package.json pos-caisse/package-lock.json pos-caisse/
RUN npm --prefix pos-caisse ci
COPY back-office/package.json back-office/package-lock.json back-office/
RUN npm --prefix back-office ci
COPY pos-caisse pos-caisse
COPY back-office back-office
RUN npm --prefix pos-caisse run build:tunnel && npm --prefix back-office run build:tunnel
# Versions brotli et gzip de chaque fichier, faites une fois ici : le serveur les envoie sans rien calculer.
COPY server/package.json server/
COPY server/src/precompress.js server/src/
RUN node server/src/precompress.js pos-caisse/dist back-office/dist

# 2. Serveur.
FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4100 \
    SERVE_APPS=1 \
    DB_PATH=data/pos.db \
    TZ=Africa/Casablanca
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN npm --prefix server ci --omit=dev && npm cache clean --force
COPY server/src server/src
COPY server/scripts server/scripts
# Le serveur réutilise les calculs de la caisse (totaux, codes-barres) et ses données de démonstration.
COPY pos-caisse/src/lib/*.js pos-caisse/src/lib/
COPY pos-caisse/mock-api pos-caisse/mock-api
COPY --from=apps /src/pos-caisse/dist pos-caisse/dist
COPY --from=apps /src/back-office/dist back-office/dist
RUN mkdir -p server/data && chown node:node server/data
USER node
WORKDIR /app/server
VOLUME /app/server/data
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://127.0.0.1:4100/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
