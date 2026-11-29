"""HTTP routes for Quill. Mounted by main.py."""
from __future__ import annotations

import asyncio
import json
import time
from collections import defaultdict, deque

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import StreamingResponse

import quill_agent as qa
import quill_firebase as fb
import quill_tools as qt

router = APIRouter(prefix="/api/quill")

RATE_WINDOW = 600  # seconds
RATE_LIMIT = 30    # messages per window per user (or per IP when signed out)
_recent: dict[str, deque] = defaultdict(deque)
_busy: set[str] = set()


def _limit(key: str) -> None:
    now = time.time()
    q = _recent[key]
    while q and q[0] < now - RATE_WINDOW:
        q.popleft()
    if len(q) >= RATE_LIMIT:
        raise HTTPException(429, "You're sending messages too quickly. Try again in a few minutes.")
    q.append(now)


async def _user(authorization: str | None) -> fb.User | None:
    try:
        return await fb.user_from_header(authorization)
    except fb.AuthError as e:
        raise HTTPException(401, str(e)) from e


@router.get("/status")
async def status():
    provider = qa.active_provider()
    if qa.dev_mock_enabled():
        mode = "dev-mock"
    elif provider:
        mode = "live"
    else:
        mode = "unconfigured"
    return {"mode": mode, "configured": provider is not None,
            "model": qa.MODEL if mode == "live" else None,
            "message": None if provider else "Quill isn't configured on this server: set ANTHROPIC_API_KEY for the backend."}


@router.post("/chat")
async def chat(request: Request, authorization: str | None = Header(None)):
    provider = qa.active_provider()
    if not provider:
        raise HTTPException(503, "Quill isn't configured on this server: set ANTHROPIC_API_KEY for the backend.")
    user = await _user(authorization)
    try:
        body = await request.json()
    except json.JSONDecodeError as e:
        raise HTTPException(400, "Body must be JSON.") from e
    text = body.get("message")
    if not isinstance(text, str) or not text.strip():
        raise HTTPException(400, "message is required.")
    if len(text) > 4000:
        raise HTTPException(400, "That message is too long (4,000 characters max).")
    if len(json.dumps(body.get("history", []))) > 600_000:
        raise HTTPException(413, "This conversation is too long. Start a new one.")
    key = user.uid if user else f"ip:{request.client.host if request.client else 'unknown'}"
    _limit(key)
    if key in _busy:
        raise HTTPException(409, "Quill is still answering your previous message.")

    history = qa.sanitize_history(body.get("history"))
    page = qa.clean_page_context(body.get("page_context"))
    events = [str(e)[:500] for e in (body.get("app_events") or [])[:10] if isinstance(e, str)]

    queue: asyncio.Queue = asyncio.Queue()

    async def emit(event: dict) -> None:
        await queue.put(event)

    async def work() -> None:
        try:
            new_history = await asyncio.wait_for(
                qa.run_turn(provider, history, text.strip(), page, events, user, emit), timeout=180
            )
            await queue.put({"type": "done", "history": new_history})
        except asyncio.TimeoutError:
            await queue.put({"type": "error", "message": "Quill took too long and stopped. Any change already shown as done was made."})
        except asyncio.CancelledError:
            raise
        except Exception as e:  # provider/API errors: never pretend success
            await queue.put({"type": "error", "message": _friendly(e)})
        finally:
            await queue.put(None)

    async def stream():
        _busy.add(key)
        task = asyncio.create_task(work())
        try:
            while True:
                event = await queue.get()
                if event is None:
                    break
                yield event
        finally:
            # Client disconnected (Stop) or finished: cancel any remaining model calls and tools.
            task.cancel()
            _busy.discard(key)

    return StreamingResponse(qa.sse(stream()), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _friendly(e: Exception) -> str:
    try:
        import anthropic
    except ImportError:  # pragma: no cover
        anthropic = None
    if anthropic:
        if isinstance(e, anthropic.AuthenticationError):
            return "Quill's API key was rejected. Check ANTHROPIC_API_KEY on the server."
        if isinstance(e, anthropic.RateLimitError):
            return "Quill is over its usage limit right now. Try again shortly."
        if isinstance(e, anthropic.APIStatusError):
            return f"The model service returned an error ({e.status_code}). Try again."
        if isinstance(e, anthropic.APIConnectionError):
            return "Couldn't reach the model service. Try again."
    return "Something went wrong while answering. Nothing further was changed."


@router.post("/confirm")
async def confirm(request: Request, authorization: str | None = Header(None)):
    """The user pressed Confirm on a card. The token binds the operation, the bills and the account."""
    user = await _user(authorization)
    if not user:
        raise HTTPException(401, "Log in to change your tracking.")
    body = await request.json()
    try:
        data = qt.read_confirmation(str(body.get("token", "")), user.uid)
    except qt.ToolError as e:
        raise HTTPException(400, e.message) from e
    results = await qt.execute_follow_change(user, data["op"], data["ids"])
    return {"card": qt.action_card(data["op"], results)}


@router.post("/undo")
async def undo(request: Request, authorization: str | None = Header(None)):
    """The user pressed Undo (or another direct button) on an action card."""
    user = await _user(authorization)
    if not user:
        raise HTTPException(401, "Log in to change your tracking.")
    body = await request.json()
    op = body.get("op")
    ids = body.get("bill_ids")
    if op not in ("follow", "unfollow") or not isinstance(ids, list) or not 1 <= len(ids) <= 20:
        raise HTTPException(400, "Invalid undo request.")
    results = await qt.execute_follow_change(user, op, [str(i) for i in ids])
    return {"card": qt.action_card(op, results)}
