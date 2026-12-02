import argparse
import os
import random
import re
import sys
from datetime import datetime, timedelta

import requests
from bson import ObjectId
from dotenv import load_dotenv

from app.database import db

load_dotenv()
CLAVE = os.getenv("TMDB_API_KEY")
REGION = "CO"
BASE_IMG = "https://image.tmdb.org/t/p/w500"
ASEO = 15
PRECIO_BASE = {"2D": 14000, "3D": 18000, "VIP": 28000}
CLASIFICACION_POR_DEFECTO = "+15"  # si TMDB no trae una confiable, se asume la más estricta razonable


# ---------------------------------------------------------------- TMDB
def tmdb(ruta: str, **params) -> dict:
    try:
        r = requests.get(
            f"https://api.themoviedb.org/3{ruta}",
            params={"api_key": CLAVE, "language": "es-ES", **params},
            timeout=15,
        )
        r.raise_for_status()
        return r.json()
    except requests.RequestException as e:
        # No se imprime la excepción completa: su texto incluye la URL con la clave.
        estado = getattr(getattr(e, "response", None), "status_code", "sin respuesta")
        raise SystemExit(f"Error consultando TMDB ({ruta}): {type(e).__name__}, estado {estado}")


def listar(ruta: str, paginas: int) -> dict:
    vistos = {}
    for pagina in range(1, paginas + 1):
        datos = tmdb(ruta, region=REGION, page=pagina)
        for p in datos.get("results", []):
            vistos[p["id"]] = p
        if pagina >= datos.get("total_pages", 1):
            break
    return vistos


def convertir_certificacion(cert, pais: str):
    c = (cert or "").strip().upper()
    if not c:
        return None
    if pais == "US":
        return {"G": "TP", "PG": "+7", "PG-13": "+12", "R": "+15", "NC-17": "+18"}.get(c)
    if c in ("T", "TP", "ALL"):  # Colombia: T, 7, 12, 15, 18
        return "TP"
    m = re.search(r"\d+", c)
    if m:
        n = int(m.group())
        return "TP" if n < 7 else "+7" if n < 12 else "+12" if n < 15 else "+15" if n < 18 else "+18"
    return None


def clasificacion_de(detalles: dict):
    por_pais = {r["iso_3166_1"]: r.get("release_dates", [])
                for r in detalles.get("release_dates", {}).get("results", [])}
    for pais in ("CO", "US"):
        for fecha in por_pais.get(pais, []):
            c = convertir_certificacion(fecha.get("certification"), pais)
            if c:
                return c
    return None


def armar_pelicula(base: dict, estado: str):
    det = tmdb(f"/movie/{base['id']}", append_to_response="release_dates")
    minutos = det.get("runtime") or 0
    titulo = (det.get("title") or base.get("title") or "").strip()[:120]
    if det.get("adult") or not det.get("poster_path") or not 0 < minutos <= 400 or not titulo:
        return None
    clasif = clasificacion_de(det)
    doc = {
        "_id": ObjectId(),
        "titulo": titulo,
        "sinopsis": det.get("overview") or "",
        "duracion_min": minutos,
        "genero": (det.get("genres") or [{"name": "Otros"}])[0]["name"],
        "clasificacion": clasif or CLASIFICACION_POR_DEFECTO,
        "estado": estado,
        "poster_url": BASE_IMG + det["poster_path"],
        "tmdb_id": base["id"],
        "estreno": det.get("release_date") or "",
        "origen": "tmdb",
    }
    if not clasif:
        doc["clasificacion_asumida"] = True
    return doc


# ------------------------------------------------------------- Funciones
def redondear(t: datetime) -> datetime:
    return t + timedelta(minutes=(-t.minute) % 5)


def generar_dia(dia: datetime, sala: dict, conservadas: list, peliculas: list) -> list:
    """Funciones de un día para una sala, esquivando las que ya existen. Es determinista:
    la misma fecha, sala y cartelera producen siempre el mismo horario."""
    rnd = random.Random(f"{dia:%Y%m%d}-{sala['nombre']}")
    ocupadas = [(f["inicio"], f["fin"]) for f in conservadas]
    cursor = dia + timedelta(hours=14, minutes=rnd.choice([0, 15, 30]))
    limite = dia + timedelta(hours=22, minutes=30)
    nuevas = []
    while cursor < limite:
        peli = rnd.choice(peliculas)
        fin = cursor + timedelta(minutes=peli["duracion_min"] + ASEO)
        choque = next((o for o in ocupadas if o[0] < fin and o[1] > cursor), None)
        if choque:
            cursor = redondear(choque[1] + timedelta(minutes=rnd.choice([10, 15, 20])))
            continue
        nuevas.append({
            "_id": ObjectId(),
            "pelicula_id": peli["_id"],
            "sala_id": sala["_id"],
            "inicio": cursor,
            "fin": fin,
            "precio": PRECIO_BASE.get(sala["tipo"], 14000) + (2000 if cursor.weekday() >= 4 else 0),
            "asientos_ocupados": [],
        })
        cursor = redondear(fin + timedelta(minutes=rnd.choice([10, 15, 20])))
    return nuevas


# ------------------------------------------------------------------ Main
def main() -> None:
    ap = argparse.ArgumentParser(description="Sincroniza la cartelera con TMDB")
    ap.add_argument("--dry-run", action="store_true", help="simula, sin escribir nada")
    ap.add_argument("--si", action="store_true", help="no pedir confirmación")
    ap.add_argument("--dias", type=int, default=14, help="días hacia adelante a programar")
    ap.add_argument("--max-cartelera", type=int, default=8, help="tope de películas de TMDB en cartelera")
    ap.add_argument("--max-proximas", type=int, default=4, help="tope de próximos estrenos de TMDB")
    args = ap.parse_args()
    dry = args.dry_run

    if not CLAVE:
        sys.exit("Falta TMDB_API_KEY en el .env")
    print(f"Base de datos: {db.name}" + (" (simulación: no se escribe nada)" if dry else ""))
    if not dry and not args.si and input("Esto agrega películas y funciones. Escribe SI para continuar: ").strip() != "SI":
        sys.exit("Cancelado")

    ahora = datetime.now()
    hoy = ahora.replace(hour=0, minute=0, second=0, microsecond=0)
    hoy_iso = hoy.date().isoformat()

    # --- 1. Qué dice TMDB
    en_cine = listar("/movie/now_playing", 3)
    if not en_cine:
        sys.exit("TMDB no devolvió películas en cartelera. No se cambia nada (puede ser una caída del servicio).")
    ids_cine = set(en_cine)
    prox = {i: p for i, p in listar("/movie/upcoming", 2).items()
            if i not in ids_cine and (p.get("release_date") or "") > hoy_iso}

    gestionadas = {p["tmdb_id"]: p for p in db["peliculas"].find({"tmdb_id": {"$exists": True}})}
    log = []
    contadores = {"nuevas": 0, "cambios": 0}

    def cambiar(pelicula: dict, **campos) -> None:
        pelicula.update(campos)
        contadores["cambios"] += 1
        if not dry:
            db["peliculas"].update_one({"_id": pelicula["_id"]}, {"$set": campos})

    def agregar(base: dict, estado: str) -> bool:
        doc = armar_pelicula(base, estado)
        if not doc:
            log.append(f"  - «{base.get('title')}»: se omite (sin afiche, sin duración válida o para adultos)")
            return False
        repetida = db["peliculas"].find_one({"titulo": {"$regex": f"^{re.escape(doc['titulo'])}$", "$options": "i"}})
        if repetida:
            log.append(f"  = «{doc['titulo']}»: ya existe una película con ese título; se omite")
            return False
        if not dry:
            db["peliculas"].insert_one(doc)
        gestionadas[doc["tmdb_id"]] = doc
        contadores["nuevas"] += 1
        nota = f" (clasificación asumida {doc['clasificacion']}: revísala)" if doc.get("clasificacion_asumida") else ""
        log.append(f"  + «{doc['titulo']}» · {doc['clasificacion']} · {doc['duracion_min']} min · {doc['genero']} → {estado}{nota}")
        return True

    # --- 2. Cambios de estado de las películas gestionadas
    for tid, p in gestionadas.items():
        if tid in ids_cine and p["estado"] != "en_cartelera":
            log.append(f"  ↑ «{p['titulo']}»: {p['estado']} → en_cartelera")
            cambiar(p, estado="en_cartelera")
        elif p["estado"] == "proximamente" and tid not in ids_cine and (p.get("estreno") or "9999") <= hoy_iso:
            log.append(f"  ✕ «{p['titulo']}»: ya debió estrenarse y TMDB no la lista → retirada")
            cambiar(p, estado="retirada")
    for p in list(gestionadas.values()):
        if p.get("clasificacion_asumida"):  # ¿TMDB ya publicó su clasificación?
            clasif = clasificacion_de(tmdb(f"/movie/{p['tmdb_id']}", append_to_response="release_dates"))
            if clasif:
                log.append(f"  ~ «{p['titulo']}»: clasificación confirmada {clasif}")
                cambiar(p, clasificacion=clasif, clasificacion_asumida=False)

    # --- 3. Películas nuevas (con topes, para que la cartelera no cambie de forma brusca)
    vigentes = [p for p in gestionadas.values() if p["estado"] == "en_cartelera" and p["tmdb_id"] in ids_cine]
    espacio = max(0, args.max_cartelera - len(vigentes))
    for base in sorted((p for i, p in en_cine.items() if i not in gestionadas and p.get("poster_path") and not p.get("adult")),
                       key=lambda p: -p.get("popularity", 0)):
        if espacio <= 0:
            break
        if agregar(base, "en_cartelera"):
            espacio -= 1
    espacio = max(0, args.max_proximas - sum(1 for p in gestionadas.values() if p["estado"] == "proximamente"))
    for base in sorted((p for i, p in prox.items() if i not in gestionadas and p.get("poster_path") and not p.get("adult")),
                       key=lambda p: -p.get("popularity", 0)):
        if espacio <= 0:
            break
        if agregar(base, "proximamente"):
            espacio -= 1

    # --- 4. Cartelera programable
    manuales = list(db["peliculas"].find({"estado": "en_cartelera", "tmdb_id": {"$exists": False}}))
    programables = sorted(
        manuales + [p for p in gestionadas.values() if p["estado"] == "en_cartelera" and p["tmdb_id"] in ids_cine],
        key=lambda p: p["titulo"],
    )
    firma = ",".join(sorted(str(p["_id"]) for p in programables))
    previa = (db["configuracion"].find_one({"_id": "cartelera"}) or {}).get("firma")
    reprogramar = firma != previa

    nuevas_funciones, reemplazadas, eliminadas = [], 0, set()
    salas = list(db["salas"].find({}, {"asientos": 0}))
    if not programables or not salas:
        log.append("  ! No hay películas en cartelera o salas: no se programan funciones")
    else:
        desde, hasta = hoy + timedelta(days=1), hoy + timedelta(days=args.dias + 1)
        futuras = list(db["funciones"].find({"inicio": {"$gte": desde, "$lt": hasta}}))
        con_compra = set(db["compras"].distinct("funcion_id", {"funcion_id": {"$in": [f["_id"] for f in futuras]}}))
        por_dia = {}
        for f in futuras:
            por_dia.setdefault((f["sala_id"], f["inicio"].date()), []).append(f)

        for d in range(1, args.dias + 1):
            dia = hoy + timedelta(days=d)
            for sala in salas:
                existentes = por_dia.get((sala["_id"], dia.date()), [])
                if existentes and not reprogramar:
                    continue
                conservar = []
                for f in existentes:
                    if f.get("asientos_ocupados") or f["_id"] in con_compra:
                        conservar.append(f)  # tiene boletas o historial: no se toca
                        continue
                    if not dry and db["funciones"].delete_one({"_id": f["_id"], "asientos_ocupados": []}).deleted_count == 0:
                        conservar.append(f)  # alguien compró justo ahora
                        continue
                    eliminadas.add(f["_id"])
                    reemplazadas += 1
                nuevas_funciones += generar_dia(dia, sala, conservar, programables)
        if nuevas_funciones and not dry:
            db["funciones"].insert_many(nuevas_funciones)

    # --- 5. Retirar las que salieron de cartelera y ya no tienen funciones por dar
    for p in gestionadas.values():
        if p["estado"] == "en_cartelera" and p["tmdb_id"] not in ids_cine:
            quedan = [f for f in db["funciones"].find({"pelicula_id": p["_id"], "inicio": {"$gte": ahora}}, {"_id": 1})
                      if f["_id"] not in eliminadas]
            if quedan:
                log.append(f"  … «{p['titulo']}»: salió de TMDB; sigue hasta terminar sus {len(quedan)} funciones")
            else:
                log.append(f"  ✕ «{p['titulo']}»: salió de TMDB y no tiene funciones → retirada")
                cambiar(p, estado="retirada")

    # --- 6. Guardar estado y resumen
    if not dry:
        db["peliculas"].create_index("tmdb_id", unique=True, sparse=True)
        db["configuracion"].update_one({"_id": "cartelera"}, {"$set": {"firma": firma, "actualizada": ahora}}, upsert=True)
    print("\n".join(log) if log else "  (sin cambios en las películas)")
    print(f"Películas nuevas: {contadores['nuevas']} | cambios de estado o datos: {contadores['cambios']} | "
          f"funciones nuevas: {len(nuevas_funciones)} | funciones reemplazadas: {reemplazadas}"
          + (" | cartelera cambió: se reprogramaron los días sin ventas" if reprogramar else ""))
    if dry:
        print("Simulación terminada: no se escribió nada.")


if __name__ == "__main__":
    main()
