from pathlib import Path
from fastapi import FastAPI
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from app.database import db
from app.routes import peliculas, salas, funciones, auth, compras, reportes, resenas

FRONTEND = Path(__file__).resolve().parent.parent / "frontend"

class EstaticosSinCache(StaticFiles):
    """Obliga al navegador a revisar el archivo en cada visita (responde 304 si no cambió),
    para que un despliegue nuevo no se vea mezclado con CSS o JS viejos guardados en caché."""

    async def get_response(self, path, scope):
        respuesta = await super().get_response(path, scope)
        respuesta.headers["Cache-Control"] = "no-cache"
        return respuesta


app = FastAPI(title="Cine Estelar API", docs_url=None)
app.include_router(auth.router)
app.include_router(peliculas.router)
app.include_router(salas.router)
app.include_router(funciones.router)
app.include_router(compras.router)
app.include_router(reportes.router)
app.include_router(resenas.router)
app.mount("/static", EstaticosSinCache(directory=FRONTEND), name="static")

ESTILO_OSCURO = """
<style>
  body { background: #1b1b1f; }
  .swagger-ui { filter: invert(90%) hue-rotate(180deg); }
  .swagger-ui .microlight { filter: invert(100%) hue-rotate(180deg); }
</style>
"""


@app.get("/docs", include_in_schema=False)
def docs_oscuro():
    pagina = get_swagger_ui_html(
        openapi_url=app.openapi_url,
        title="Cine Estelar API - Documentación",
        swagger_ui_parameters={
            "docExpansion": "none",
            "displayRequestDuration": True,
            "persistAuthorization": True,
            "filter": True,
        },
    )
    html = pagina.body.decode().replace("</head>", ESTILO_OSCURO + "</head>")
    return HTMLResponse(html)


@app.get("/", include_in_schema=False)
def inicio():
    return FileResponse(FRONTEND / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/salud")
def salud():
    db.command("ping")
    return {"base_de_datos": "conectada"}