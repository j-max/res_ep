"""Railway's default start command looks for main:app, so point it at the real app."""
from app import app  # noqa: F401
