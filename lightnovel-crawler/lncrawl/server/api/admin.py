from typing import List

from fastapi import APIRouter, Body

from ...context import ctx
from ...utils.proxy_tools import ProxyExit
from ..models import (
    ConfigSection,
    ConfigUpdateRequest,
    ProxyItem,
)

# The root router
router = APIRouter()


@router.post("/update-sources", summary="Update sources from the repository")
async def update() -> int:
    return ctx.admin.update_sources()


@router.post("/soft-restart", summary="Reload application context and restart the scheduler")
def soft_restart() -> None:
    ctx.admin.soft_restart()


@router.get("/runner/status", summary="Get runner status")
def status() -> bool:
    return bool(ctx.scheduler.running)


@router.get("/proxies", summary="List configured proxies and what each is doing")
def list_proxies() -> List[ProxyItem]:
    return [ProxyItem(**item) for item in ctx.scraper.proxies()]


@router.put("/proxies", summary="Replace the configured proxies")
def set_proxies(body: List[ProxyExit] = Body()) -> List[ProxyItem]:
    return [ProxyItem(**item) for item in ctx.scraper.set_proxies(body)]


@router.post("/runner/start", summary="Start the runner")
def start() -> bool:
    ctx.scheduler.start()
    return True


@router.post("/runner/stop", summary="Stops the runner")
def stop() -> bool:
    ctx.scheduler.stop()
    return True


@router.get(
    "/configs",
    summary="List application configs",
)
def list_configs() -> List[ConfigSection]:
    return ctx.admin.config_sections()


@router.patch(
    "/configs",
    summary="Update application configs",
)
def patch_configs(
    body: List[ConfigUpdateRequest] = Body(...),
) -> None:
    ctx.admin.update_config(body)
