"""Recipe Box: Flask + SQLite, set up the same way as the dance notes app.

Run:  python3 app.py   then open http://127.0.0.1:8123
On Railway, set RECIPE_DB (e.g. /data/recipes.db) and APP_PASSWORD. See DEPLOY.md.
"""
import hmac
import io
import json
import os
import secrets
import sqlite3
import tempfile
import time
from datetime import date, timedelta

from flask import Flask, g, jsonify, redirect, request, send_file, send_from_directory, session

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# .strip(): a space pasted into a Railway variable would otherwise put the database off the volume
DB_PATH = os.environ.get("RECIPE_DB", "").strip() or os.path.join(BASE_DIR, "recipes.db")
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
ON_RAILWAY = bool(os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_PROJECT_ID"))


def on_mount(path):
    """True if path is on a mounted disk (a Railway volume), not the app's throwaway filesystem."""
    p = os.path.dirname(os.path.abspath(path))
    while p != os.path.dirname(p):
        if os.path.ismount(p):
            return True
        p = os.path.dirname(p)
    return False


def storage_problem():
    """On Railway, say why recipes would be lost on the next redeploy; empty if the database is safe."""
    if not ON_RAILWAY:
        return ""   # running on your Mac
    mount = os.environ.get("RAILWAY_VOLUME_MOUNT_PATH", "").strip()
    db = os.path.abspath(DB_PATH)
    if not os.environ.get("RECIPE_DB", "").strip():
        return "The RECIPE_DB variable isn't set on this service, so recipes are lost on every redeploy."
    if mount and not db.startswith(os.path.abspath(mount).rstrip("/") + "/"):
        return f"RECIPE_DB is '{DB_PATH}', but the volume is mounted at '{mount}', so recipes are lost on every redeploy."
    if not mount and not on_mount(db):
        return "No volume is attached to this service, so recipes are lost on every redeploy."
    return ""


app = Flask(__name__, static_folder="static", static_url_path="")
app.config.update(
    MAX_CONTENT_LENGTH=50 * 1024 * 1024,   # room for importing thousands of recipes at once
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=ON_RAILWAY,
    PERMANENT_SESSION_LIFETIME=timedelta(days=90),
)

# One table, one row per recipe. Lists (tags, ingredient groups, steps) are stored as JSON text.
# `date` is the ORIGINAL note date ("2020", "2020-03" or "2020-03-14"); created_at/updated_at
# are the app's own timestamps in milliseconds.
SCHEMA = """
CREATE TABLE IF NOT EXISTS recipes (
    id                TEXT PRIMARY KEY,
    title             TEXT NOT NULL,
    date              TEXT NOT NULL DEFAULT '',
    category          TEXT NOT NULL DEFAULT 'Uncategorized',
    tags              TEXT NOT NULL DEFAULT '[]',
    ingredient_groups TEXT NOT NULL DEFAULT '[]',
    steps             TEXT NOT NULL DEFAULT '[]',
    notes             TEXT NOT NULL DEFAULT '',
    raw               TEXT NOT NULL DEFAULT '',
    source            TEXT NOT NULL DEFAULT '',
    favorite          INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS recipes_date ON recipes(date);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
"""

COLS = ["id", "title", "date", "category", "tags", "ingredient_groups", "steps",
        "notes", "raw", "source", "favorite", "created_at", "updated_at"]
JSON_COLS = {"tags", "ingredient_groups", "steps"}
UPSERT = (f"INSERT INTO recipes ({', '.join(COLS)}) VALUES ({', '.join('?' * len(COLS))}) "
          "ON CONFLICT(id) DO UPDATE SET "
          + ", ".join(f"{c} = excluded.{c}" for c in COLS if c not in ("id", "created_at")))


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


@app.errorhandler(ApiError)
def api_error(e):
    return jsonify(error=str(e)), e.status


# ---------------------------------------------------------------- database

def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def clean(r):
    """Turn a recipe from the browser into a row, refusing anything malformed."""
    if not isinstance(r, dict):
        raise ApiError("Each recipe must be an object.")
    rid = str(r.get("id") or "").strip()
    if not rid or len(rid) > 100:
        raise ApiError("Each recipe needs an id.")

    def text(key):
        v = r.get(key)
        return "" if v is None else str(v)

    def str_list(v):
        return [str(x) for x in v] if isinstance(v, list) else []

    def ms(v):
        try:
            return int(v)
        except (TypeError, ValueError):
            return int(time.time() * 1000)

    groups = [{"name": str(gr.get("name") or ""), "items": str_list(gr.get("items"))}
              for gr in (r.get("ingredientGroups") or []) if isinstance(gr, dict)]
    return {
        "id": rid,
        "title": text("title").strip() or "Untitled",
        "date": text("date").strip(),
        "category": text("category").strip() or "Uncategorized",
        "tags": str_list(r.get("tags")),
        "ingredient_groups": groups,
        "steps": str_list(r.get("steps")),
        "notes": text("notes"),
        "raw": text("raw"),
        "source": text("source"),
        "favorite": 1 if r.get("favorite") else 0,
        "created_at": ms(r.get("createdAt")),
        "updated_at": ms(r.get("updatedAt")),
    }


def save(db, recipes):
    db.executemany(UPSERT, [tuple(json.dumps(row[c]) if c in JSON_COLS else row[c] for c in COLS)
                            for row in (clean(r) for r in recipes)])
    db.commit()


def to_json(row):
    return {
        "id": row["id"], "title": row["title"], "date": row["date"], "category": row["category"],
        "tags": json.loads(row["tags"]), "ingredientGroups": json.loads(row["ingredient_groups"]),
        "steps": json.loads(row["steps"]), "notes": row["notes"], "raw": row["raw"],
        "source": row["source"], "favorite": bool(row["favorite"]),
        "createdAt": row["created_at"], "updatedAt": row["updated_at"],
    }


def init_db():
    os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)
    db = sqlite3.connect(DB_PATH)
    db.row_factory = sqlite3.Row
    try:
        db.executescript(SCHEMA)
        # the three sample recipes, only the very first time
        if not db.execute("SELECT 1 FROM meta WHERE key = 'seeded'").fetchone():
            with open(os.path.join(BASE_DIR, "seed-recipes.json")) as f:
                save(db, json.load(f))
            db.execute("INSERT INTO meta (key, value) VALUES ('seeded', datetime('now'))")
        # key that signs login cookies, kept in the database so logins survive restarts
        row = db.execute("SELECT value FROM meta WHERE key = 'secret_key'").fetchone()
        key = row["value"] if row else secrets.token_hex(32)
        if not row:
            db.execute("INSERT INTO meta (key, value) VALUES ('secret_key', ?)", (key,))
        app.secret_key = os.environ.get("SECRET_KEY") or key
        db.commit()
    finally:
        db.close()


# ---------------------------------------------------------------- password

def logged_in():
    return not APP_PASSWORD or session.get("ok") is True


@app.before_request
def require_login():
    if logged_in() or request.endpoint in ("login", "static", "health"):
        return None
    if request.path.startswith("/api/"):
        return jsonify(error="Please sign in again"), 401
    return redirect("/login")


LOGIN_PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Recipe Box</title>
<link rel="stylesheet" href="/styles.css"></head><body class="login-page">
<form method="post" class="login-card"><h1>Recipe Box</h1>
<label for="pw">Password</label><input id="pw" name="password" type="password" autofocus required>
{error}<button class="btn primary wide">Sign in</button></form></body></html>"""


@app.route("/login", methods=["GET", "POST"])
def login():
    if not APP_PASSWORD:
        return redirect("/")
    error = ""
    if request.method == "POST":
        if hmac.compare_digest(request.form.get("password", ""), APP_PASSWORD):
            session.permanent = True
            session["ok"] = True
            return redirect("/")
        error = '<p class="error">Wrong password.</p>'
    return LOGIN_PAGE.format(error=error)


@app.get("/logout")
def logout():
    session.clear()
    return redirect("/login")


# ---------------------------------------------------------------- recipes

@app.get("/api/recipes")
def all_recipes():
    rows = get_db().execute("SELECT * FROM recipes ORDER BY title")
    return jsonify(recipes=[to_json(r) for r in rows], password=bool(APP_PASSWORD),
                   storage_warning=storage_problem())


@app.put("/api/recipes/<rid>")
def put_recipe(rid):
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or str(body.get("id")) != rid:
        raise ApiError("Recipe id doesn't match the address.")
    db = get_db()
    save(db, [body])
    return jsonify(to_json(db.execute("SELECT * FROM recipes WHERE id = ?", (rid,)).fetchone()))


@app.post("/api/recipes/bulk")
def put_many():
    """Add or replace many recipes at once (JSON import, the stress test, and later the notes import)."""
    body = request.get_json(silent=True)
    recipes = body.get("recipes") if isinstance(body, dict) else body
    if not isinstance(recipes, list):
        raise ApiError("Expected a list of recipes.")
    save(get_db(), recipes)
    return jsonify(saved=len(recipes))


@app.delete("/api/recipes/<rid>")
def delete_recipe(rid):
    db = get_db()
    db.execute("DELETE FROM recipes WHERE id = ?", (rid,))
    db.commit()
    return "", 204


@app.post("/api/recipes/delete")
def delete_many():
    body = request.get_json(silent=True)
    ids = body.get("ids") if isinstance(body, dict) else None
    if not isinstance(ids, list):
        raise ApiError("Expected a list of ids.")
    db = get_db()
    db.executemany("DELETE FROM recipes WHERE id = ?", [(str(i),) for i in ids])
    db.commit()
    return jsonify(deleted=len(ids))


# ---------------------------------------------------------------- backup and pages

@app.get("/backup")
def backup():
    """Download a copy of the whole database."""
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "recipes.db")
        dest = sqlite3.connect(path)
        get_db().backup(dest)
        dest.close()
        with open(path, "rb") as f:
            data = f.read()
    return send_file(io.BytesIO(data), as_attachment=True, mimetype="application/x-sqlite3",
                     download_name=f"recipes-{date.today().isoformat()}.db")


@app.get("/health")
def health():
    return "ok"


@app.get("/")
def index():
    return send_from_directory(os.path.join(BASE_DIR, "static"), "index.html")


init_db()
print(f"Database: {os.path.abspath(DB_PATH)}" + (f"  WARNING: {storage_problem()}" if storage_problem() else ""), flush=True)

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 8123)), debug=True)
