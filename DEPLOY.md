# Deploying to Railway

The app and its database both live on Railway, so everyone who signs in sees the same recipes.
The database is the SQLite file `recipes.db`, kept on a Railway **volume** (a disk that survives
restarts and redeploys). One shared password keeps the app private.

The service already exists (it was first deployed as a static site from the Dockerfile).
The Dockerfile is gone now, so on the next push Railway sees `requirements.txt` and
`railway.json` and runs the Flask app with gunicorn instead. Nothing to change for that.

## 1. Add the volume (where the database lives)

1. In the project canvas, right-click the service (or press ⌘K) → **Add Volume**.
2. Set the mount path to `/data`.

## 2. Set the password and database location

Open the service → **Variables** → **New Variable**, and add:

| Name           | Value                                   |
|----------------|-----------------------------------------|
| `APP_PASSWORD` | the password you'll give your friend    |
| `RECIPE_DB`    | `/data/recipes.db`                      |

Railway redeploys automatically after you change variables. Without `RECIPE_DB` on the
volume, recipes would be wiped on every redeploy, so don't skip this.

If the database isn't on the volume, the app shows a red **Not saved for good** banner at the
top of every page saying what's wrong, and the deploy log's first line says `WARNING`.
To be sure, add a test recipe, click **Redeploy**, and check it's still there.

## 3. Push the code

Commit and push to `main`; Railway redeploys on its own. The address stays the same.

The first start adds the three sample recipes. The `recipes.db` on your Mac is never
uploaded (it's in `.gitignore`), so local test recipes stay local.

## Updating the app later

Commit and push to GitHub; Railway redeploys on its own. The data on `/data` is kept.

## Backups

Open **Data → Download backup** now and then. It saves a copy of the whole database
(`recipes-YYYY-MM-DD.db`).

## Running it on your Mac

```bash
cd ~/Desktop/apps/recipe_app && python3 app.py
```

Then open http://127.0.0.1:8123. With no `APP_PASSWORD` set locally, there's no sign-in.
