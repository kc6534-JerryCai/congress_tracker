"""Who is asking, and their Firestore data — always as that user.

The browser sends its Firebase ID token. We verify it here and take the uid from the
verified token, never from the model or the request body. Reads and writes of the
user's follows go through the Firestore REST API *with the user's own token*, so the
same security rules that guard the website guard Quill: one user can never reach
another user's data, even if our code had a bug.
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import time
from dataclasses import dataclass
from typing import Any

import httpx

PROJECT_ID = os.getenv("FIREBASE_PROJECT_ID") or os.getenv("VITE_FIREBASE_PROJECT_ID") or "capitol-ledger-6b69c"
AUTH_EMULATOR = os.getenv("FIREBASE_AUTH_EMULATOR_HOST")
FIRESTORE_EMULATOR = os.getenv("FIRESTORE_EMULATOR_HOST")

_FIRESTORE = (
    f"http://{FIRESTORE_EMULATOR}/v1" if FIRESTORE_EMULATOR else "https://firestore.googleapis.com/v1"
)
_DOCS = f"{_FIRESTORE}/projects/{PROJECT_ID}/databases/(default)/documents"
_http = httpx.AsyncClient(timeout=15)


class AuthError(Exception):
    """The request has no valid sign-in."""


class FirestoreError(Exception):
    """A Firestore call failed; the message is safe to show."""


@dataclass(frozen=True)
class User:
    uid: str
    token: str
    name: str = ""


# ---------- ID token verification ----------

_verified: dict[str, tuple[float, dict]] = {}


def _verify_sync(token: str) -> dict:
    if AUTH_EMULATOR:
        # The Auth emulator issues unsigned tokens; only trust them when it's configured.
        import jwt  # PyJWT ships with firebase-admin

        claims = jwt.decode(token, options={"verify_signature": False})
        if claims.get("aud") != PROJECT_ID:
            raise AuthError("Token is for another project")
        return claims

    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token

    claims = id_token.verify_firebase_token(token, google_requests.Request(), audience=PROJECT_ID)
    if not claims or claims.get("iss") != f"https://securetoken.google.com/{PROJECT_ID}":
        raise AuthError("Invalid sign-in token")
    return claims


async def user_from_header(authorization: str | None) -> User | None:
    """Return the signed-in user, None when signed out, or raise AuthError on a bad token."""
    if not authorization:
        return None
    if not authorization.startswith("Bearer "):
        raise AuthError("Malformed Authorization header")
    token = authorization[7:].strip()
    key = hashlib.sha256(token.encode()).hexdigest()
    hit = _verified.get(key)
    if hit and hit[0] > time.time():
        claims = hit[1]
    else:
        try:
            claims = await asyncio.to_thread(_verify_sync, token)
        except AuthError:
            raise
        except Exception as e:  # expired, wrong signature, unreachable cert endpoint
            raise AuthError("Your sign-in expired. Please refresh the page.") from e
        _verified[key] = (min(float(claims.get("exp", 0)), time.time() + 3000), claims)
        if len(_verified) > 2000:
            _verified.clear()
    uid = claims.get("user_id") or claims.get("sub")
    if not uid:
        raise AuthError("Token has no user")
    return User(uid=uid, token=token, name=claims.get("name") or "")


# ---------- Firestore REST (as the user) ----------

def _encode(value: Any) -> dict:
    if value is None:
        return {"nullValue": None}
    if isinstance(value, bool):
        return {"booleanValue": value}
    if isinstance(value, int):
        return {"integerValue": str(value)}
    if isinstance(value, float):
        return {"doubleValue": value}
    if isinstance(value, dict):
        return {"mapValue": {"fields": {k: _encode(v) for k, v in value.items()}}}
    if isinstance(value, list):
        return {"arrayValue": {"values": [_encode(v) for v in value]}}
    return {"stringValue": str(value)}


def _decode(value: dict) -> Any:
    (kind, v), = value.items()
    if kind == "mapValue":
        return {k: _decode(x) for k, x in (v.get("fields") or {}).items()}
    if kind == "arrayValue":
        return [_decode(x) for x in (v.get("values") or [])]
    if kind == "integerValue":
        return int(v)
    return v  # string, boolean, double, timestamp (RFC 3339 string), null


def _doc(raw: dict) -> dict:
    return {"id": raw["name"].rsplit("/", 1)[-1], **{k: _decode(v) for k, v in (raw.get("fields") or {}).items()}}


async def _call(user: User, method: str, url: str, **kwargs) -> httpx.Response:
    try:
        resp = await _http.request(method, url, headers={"Authorization": f"Bearer {user.token}"}, **kwargs)
    except httpx.HTTPError as e:
        raise FirestoreError("Couldn't reach the database.") from e
    if resp.status_code in (401, 403):
        raise FirestoreError("The database refused this request (permission denied).")
    return resp


async def list_docs(user: User, collection: str, order_by: str | None = None, page_size: int = 300) -> list[dict]:
    params: dict[str, Any] = {"pageSize": page_size}
    if order_by:
        params["orderBy"] = order_by
    resp = await _call(user, "GET", f"{_DOCS}/users/{user.uid}/{collection}", params=params)
    if resp.status_code == 404:
        return []
    if resp.status_code >= 400:
        raise FirestoreError(f"Couldn't read your {collection} ({resp.status_code}).")
    return [_doc(d) for d in resp.json().get("documents", [])]


async def get_doc(user: User, path: str) -> dict | None:
    resp = await _call(user, "GET", f"{_DOCS}/users/{user.uid}/{path}")
    if resp.status_code == 404:
        return None
    if resp.status_code >= 400:
        raise FirestoreError(f"Couldn't read {path} ({resp.status_code}).")
    return _doc(resp.json())


async def create_doc(user: User, path: str, fields: dict, server_time_field: str | None = None) -> bool:
    """Create users/{uid}/{path} only if it doesn't exist. Returns False if it already existed."""
    name = f"projects/{PROJECT_ID}/databases/(default)/documents/users/{user.uid}/{path}"
    write: dict[str, Any] = {
        "update": {"name": name, "fields": {k: _encode(v) for k, v in fields.items()}},
        "currentDocument": {"exists": False},
    }
    if server_time_field:
        write["updateTransforms"] = [{"fieldPath": server_time_field, "setToServerValue": "REQUEST_TIME"}]
    resp = await _call(
        user, "POST", f"{_FIRESTORE}/projects/{PROJECT_ID}/databases/(default)/documents:commit",
        json={"writes": [write]},
    )
    if resp.status_code in (400, 409) and ("FAILED_PRECONDITION" in resp.text or "ALREADY_EXISTS" in resp.text):
        return False
    if resp.status_code >= 400:
        raise FirestoreError(f"Couldn't save ({resp.status_code}).")
    return True


async def delete_doc(user: User, path: str) -> bool:
    """Delete users/{uid}/{path} if it exists. Returns False if there was nothing to delete."""
    resp = await _call(user, "DELETE", f"{_DOCS}/users/{user.uid}/{path}", params={"currentDocument.exists": "true"})
    if resp.status_code in (400, 404, 409) and ("FAILED_PRECONDITION" in resp.text or "NOT_FOUND" in resp.text or resp.status_code == 404):
        return False
    if resp.status_code >= 400:
        raise FirestoreError(f"Couldn't delete ({resp.status_code}).")
    return True
