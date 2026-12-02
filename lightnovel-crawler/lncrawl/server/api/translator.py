"""Admin-only gate for the translator/audio dashboard.

The dashboard is served by lncrawl itself (`server/dashboard`), not by an
embedded engine. The SPA opens `/admin/translator`, which iframes
`/api/translator/#token=…`; the dashboard reads that fragment and sends the
token as a Bearer header to the admin APIs, which are gated independently.
The HTML shell and its static files are public; every data route is not.
"""

import logging
from typing import Optional

from starlette.requests import Request
from starlette.responses import Response
from starlette.types import ASGIApp, Receive, Scope, Send

from ...dao.user import UserRole
from ...exceptions import ServerError, ServerErrors
from ..security import authenticate, basic_auth, bearer_auth

logger = logging.getLogger(__name__)

# GET paths served without auth: the app shell, its static bundle, and the
# Swagger/ReDoc docs (which render like lncrawl's, Authorize button included).
_PUBLIC_GET_PATHS = frozenset(
    {
        "/",
        "/docs",
        "/redoc",
        "/docs/oauth2-redirect",
        "/openapi.json",
    }
)


def _mount_relative_path(scope: Scope) -> str:
    """Starlette keeps the full path in scope and the mount prefix in root_path."""
    full_path: str = scope.get("path") or "/"
    root_path: str = scope.get("root_path") or ""
    if full_path.startswith(root_path):
        return full_path[len(root_path) :] or "/"
    return full_path


def _is_public(path: str, method: str) -> bool:
    """Static assets are loaded by the browser, which cannot send a header; the
    docs render like lncrawl's (Authorize button). Everything else is a gated API."""
    if method != "GET":
        return False
    return path.startswith("/static/") or path in _PUBLIC_GET_PATHS


async def _authorize(request: Request) -> Optional[Response]:
    try:
        basic = await basic_auth(request)
        bearer = await bearer_auth(request)
        user = authenticate(basic, bearer, [UserRole.ADMIN])
        if user.role != UserRole.ADMIN:
            raise ServerErrors.forbidden
    except ServerError as err:
        return err.to_response()
    except Exception:
        logger.exception("Translator dashboard authorization failed")
        return ServerErrors.forbidden.to_response()
    return None


class TranslatorDashboard:
    def __init__(self) -> None:
        self._app: Optional[ASGIApp] = None

    @property
    def app(self) -> ASGIApp:
        if self._app is None:
            from ..dashboard import create_dashboard_app

            self._app = create_dashboard_app()
        return self._app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = _mount_relative_path(scope)
        method: str = scope.get("method", "GET")

        if not _is_public(path, method):
            error = await _authorize(Request(scope, receive))
            if error is not None:
                await error(scope, receive, send)
                return

        await self.app(scope, receive, send)
