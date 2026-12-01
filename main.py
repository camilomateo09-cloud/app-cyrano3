"""Punto de entrada para Railway (v3).

Railway detecta FastAPI y arranca con «uvicorn main:app --host 0.0.0.0 --port $PORT»,
así que basta con exponer aquí la app que vive en backend/main.py.
La base se guarda en el disco (volumen) del servicio: ver backend/database.py.
"""

from backend.main import app  # noqa: F401
