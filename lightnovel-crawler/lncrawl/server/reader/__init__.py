"""In-repo reader pages served at `/read/{slug}` and `/read/{slug}/{serial}`.

PLAN_LLM.md B11. The HTML shell and its assets are public; every data call the
page makes goes to the existing `/api` routes with the browser's stored admin
token, so the APIs stay the only authorization boundary. Both chapter URLs
serve the same shell and the client routes on `location.pathname`.
"""

from pathlib import Path

from starlette.applications import Starlette
from starlette.responses import FileResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

_DIR = Path(__file__).parent
_STATIC = _DIR / "static"


async def _index(request):
    return FileResponse(_DIR / "index.html", headers={"Cache-Control": "no-cache"})


def create_reader_app() -> Starlette:
    return Starlette(
        routes=[
            Route("/", _index),
            Mount("/static", app=StaticFiles(directory=_STATIC), name="static"),
            Route("/{slug}", _index),
            Route("/{slug}/{serial:int}", _index),
        ]
    )
