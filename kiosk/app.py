"""FastAPI application: API routes, bag images and the static frontend."""

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from kiosk.config import load_config, now_local
from kiosk.db import open_db
from kiosk.routes import beans, brews, core, jar, media

PLACEHOLDER = "<!doctype html><title>Coffee kiosk</title><p>The kiosk page is not built.</p>"
ROOT_FILES = ["manifest.webmanifest", "apple-touch-icon.png"]


def create_app() -> FastAPI:
    cfg = load_config()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        cfg.images_dir.mkdir(parents=True, exist_ok=True)
        app.state.db = await open_db(cfg.db_path, now_local(cfg.tz))
        try:
            yield
        finally:
            await app.state.db.close()

    app = FastAPI(title="Coffee kiosk", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.cfg = cfg

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        first = exc.errors()[0] if exc.errors() else {}
        field = ".".join(str(p) for p in first.get("loc", []) if p not in ("body", "query", "path"))
        message = first.get("msg", "Invalid request")
        return JSONResponse({"detail": f"{field}: {message}" if field else message}, status_code=422)

    for module in (core, beans, brews, jar, media):
        app.include_router(module.router)

    cfg.images_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/images", StaticFiles(directory=cfg.images_dir), name="images")

    static = cfg.static_dir
    if static.is_dir():
        app.mount("/static", StaticFiles(directory=static), name="static")

    @app.get("/", include_in_schema=False)
    async def index():
        page = static / "index.html"
        if page.is_file():
            return FileResponse(page, headers={"Cache-Control": "no-cache"})
        return HTMLResponse(PLACEHOLDER)

    for name in ROOT_FILES:
        app.add_api_route(f"/{name}", _root_file(static, name), include_in_schema=False)

    return app


def _root_file(static, name):
    async def serve():
        path = static / name
        if not path.is_file():
            return JSONResponse({"detail": "Not found"}, status_code=404)
        return FileResponse(path)

    return serve


def main() -> None:
    import uvicorn

    cfg = load_config()
    uvicorn.run(create_app(), host=cfg.host, port=cfg.port, proxy_headers=True, log_level="info")


def __getattr__(name):
    # `uvicorn kiosk.app:app` builds the app on first access, so importing create_app reads no env.
    if name == "app":
        globals()["app"] = create_app()
        return globals()["app"]
    raise AttributeError(name)
