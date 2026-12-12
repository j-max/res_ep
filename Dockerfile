# Serves the static app with Caddy. Railway builds this automatically when it
# finds a Dockerfile at the repo root, and tells the app which port to use via $PORT.
FROM caddy:2.8.4-alpine

# Copy only the files the app needs, so nothing else in the repo is published.
COPY index.html app.js db.js parser.js styles.css seed-recipes.json /srv/

EXPOSE 8080
CMD caddy file-server --root /srv --listen :${PORT:-8080}
