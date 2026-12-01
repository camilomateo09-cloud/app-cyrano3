"""v3: qué controles de calidad lleva cada producto, según su familia.

La familia son las letras iniciales del código Cyrano (LAC041 → LAC). La tabla
`insumos/controles_calidad.csv` dice, para cada familia, qué puntos aplican
(1 = aplica, 0 = no). La fila «*» vale para familias que no están en la tabla.
Cyrano puede cambiar la tabla sin tocar el código; se vuelve a leer si cambia.

Regla (decisión de Mateo, 01-dic): lo que aplica es obligatorio.
- Para dejar un lote «aprobado», hay que marcar todos los puntos que aplican.
- Si aplica la temperatura, la lectura (°C) es obligatoria en cualquier estado.
- Lo que no aplica no se muestra.
"""

from __future__ import annotations

import csv
import os
import re
from pathlib import Path
from typing import Any

from backend.database import INSUMOS_DIR

# punto del checklist → (columna del CSV, campo del ingreso, nombre que ve el operador)
PUNTOS = {
    "empaque": ("empaque", "empaque_ok", "Empaque OK"),
    "sin_humedad": ("sin_humedad", "sin_humedad", "Sin humedad"),
    "temperatura": ("temperatura", "temperatura_ok", "Temperatura OK"),
    "aspecto_olor": ("aspecto_olor", "aspecto_olor_ok", "Aspecto / olor OK"),
    "documentacion": ("documentacion", "documentacion_proveedor_ok", "Documentación proveedor OK"),
}
_cache: dict[str, Any] = {"mtime": None, "tabla": None}


def _ruta() -> Path:
    return Path(os.getenv("CYRANO_CONTROLES_CSV") or INSUMOS_DIR / "controles_calidad.csv")


def tabla() -> dict[str, Any]:
    """{'familias': {FAM: {'grupo': str, 'puntos': [..]}}, 'defecto': {...}, 'nombres': {...}}"""
    ruta = _ruta()
    try:
        mtime = ruta.stat().st_mtime
    except OSError:
        mtime = None
    if _cache["tabla"] is not None and _cache["mtime"] == mtime:
        return _cache["tabla"]
    familias: dict[str, dict[str, Any]] = {}
    if mtime is not None:
        with ruta.open(encoding="utf-8-sig", newline="") as handle:
            for fila in csv.DictReader(handle):
                familia = (fila.get("familia") or "").strip().upper()
                if not familia:
                    continue
                puntos = [p for p, (col, _, _) in PUNTOS.items() if str(fila.get(col, "0")).strip() in ("1", "si", "sí", "x")]
                familias[familia] = {"grupo": (fila.get("grupo") or "").strip(), "puntos": puntos}
    defecto = familias.pop("*", {"grupo": "Sin clasificar", "puntos": []})
    resultado = {"familias": familias, "defecto": defecto, "nombres": {p: v[2] for p, v in PUNTOS.items()}}
    _cache.update(mtime=mtime, tabla=resultado)
    return resultado


def familia_de(codigo: str | None) -> str:
    m = re.match(r"[A-Za-z]+", codigo or "")
    return m.group(0).upper() if m else ""


def controles_de(codigo: str | None) -> dict[str, Any]:
    t = tabla()
    fam = familia_de(codigo)
    datos = t["familias"].get(fam, t["defecto"])
    return {"familia": fam, "grupo": datos["grupo"], "puntos": list(datos["puntos"])}


def validar_controles(item: Any, codigo: str, estado_qc: str) -> None:
    """Lanza ValueError con un mensaje claro si falta algo de lo que aplica."""
    c = controles_de(codigo)
    if "temperatura" in c["puntos"] and item.temperatura_recepcion is None:
        raise ValueError(f"Este producto ({c['grupo'].lower()}) lleva temperatura: escribe la temperatura de recepción en °C")
    if estado_qc == "aprobado":
        faltan = [PUNTOS[p][2] for p in c["puntos"] if not getattr(item, PUNTOS[p][1], False)]
        if faltan:
            raise ValueError("Para aprobar, marca los controles de este producto: " + ", ".join(faltan)
                             + ". Si algo no está bien, déjalo en cuarentena o recházalo.")
