"""The translator dashboard served at `/api/translator/`.

The SPA's `/admin/translator` page iframes this. Everything is static; the
dashboard calls the admin APIs with the token from the URL fragment.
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


def create_dashboard_app() -> Starlette:
    return Starlette(
        routes=[
            Route("/", _index),
            Mount("/static", app=StaticFiles(directory=_STATIC), name="static"),
        ]
    )
