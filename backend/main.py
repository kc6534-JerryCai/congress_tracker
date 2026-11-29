import asyncio
from collections import Counter
import os
from typing import Optional

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

import re

import bill_index
import congress_client as cc
from tracking_activity import member_activity

app = FastAPI(title="Congress Tracker API")

# Sites allowed to call this API from the browser. Local dev uses the Vite proxy, so only the
# deployed frontend needs listing: set ALLOWED_ORIGINS (comma-separated) on the host, e.g.
# "https://capitol-ledger.netlify.app".
ALLOWED_ORIGINS = ["http://localhost:5173"] + [
    origin.strip().rstrip("/") for origin in os.getenv("ALLOWED_ORIGINS", "").split(",") if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.exception_handler(httpx.HTTPStatusError)
async def upstream_error(_, exc: httpx.HTTPStatusError):
    return JSONResponse(
        status_code=exc.response.status_code,
        content={"detail": f"Congress API error: {exc.response.status_code}"},
    )


# URL slugs congress.gov uses for each bill type.
CONGRESS_GOV_SLUGS = {
    "hr": "house-bill", "s": "senate-bill",
    "hres": "house-resolution", "sres": "senate-resolution",
    "hjres": "house-joint-resolution", "sjres": "senate-joint-resolution",
    "hconres": "house-concurrent-resolution", "sconres": "senate-concurrent-resolution",
}


def classify_bill_status(bill: dict) -> str:
    """Classify a bill into a human-readable status based on its latest action text."""
    text = ((bill.get("latestAction") or {}).get("text") or "").strip()
    t = text.lower()

    if "became public law" in t or "became law" in t:
        return "Became Law"
    if "presented to president" in t or "signed by" in t:
        return "To President"
    if "passed" in t and "house" in t and "senate" in t:
        return "Passed Both"
    if "passed senate" in t or "passed the senate" in t:
        return "Passed Senate"
    if (
        "passed house" in t
        or "passed the house" in t
        or "agreed to in house" in t
        or "on passage passed" in t
    ):
        return "Passed House"
    if re.search(r"referred to", t):
        return "In Committee"
    return "Introduced"


def _bill_summary(b: dict) -> dict:
    return {
        "congress": b.get("congress"),
        "type": (b.get("type") or "").lower(),
        "number": b.get("number"),
        "title": b.get("title") or b.get("latestTitle"),
        "introducedDate": b.get("introducedDate"),
        "updateDate": b.get("updateDate"),
        "originChamber": b.get("originChamber"),
        "latestAction": b.get("latestAction"),
        "status": classify_bill_status(b),
    }


def _normalize_iso_datetime(value: Optional[str], end_of_day: bool = False) -> Optional[str]:
    """Convert YYYY-MM-DD to the UTC ISO-8601 format expected by Congress.gov."""
    if not value:
        return None
    v = value.strip()
    if len(v) == 10:
        return f"{v}T23:59:59Z" if end_of_day else f"{v}T00:00:00Z"
    return v


# ---------- Bills ----------

@app.get("/api/bills")
async def list_bills(
    q: Optional[str] = None,
    type: Optional[str] = Query(None, description="hr, s, hjres, sjres, hres, sres, hconres, sconres"),
    status: Optional[str] = Query(None, description="Became Law, Passed Both, Passed Senate, Passed House, To President, In Committee, Introduced"),
    fromDateTime: Optional[str] = Query(None, description="Filter bills updated on or after this date (YYYY-MM-DD or ISO-8601)"),
    toDateTime: Optional[str] = Query(None, description="Filter bills updated on or before this date (YYYY-MM-DD or ISO-8601)"),
    offset: int = 0,
    limit: int = Query(20, le=100),
):
    path = f"/bill/{cc.CURRENT_CONGRESS}" + (f"/{type.lower()}" if type else "")

    extra: dict = {}
    from_iso = _normalize_iso_datetime(fromDateTime, end_of_day=False)
    to_iso = _normalize_iso_datetime(toDateTime, end_of_day=True)
    if from_iso:
        extra["fromDateTime"] = from_iso
    if to_iso:
        extra["toDateTime"] = to_iso

    if not q and not status:
        data = await cc.get(
            path,
            offset=offset,
            limit=limit,
            sort="updateDate desc",
            **extra,
        )
        bills = [_bill_summary(b) for b in data["bills"]]
        bill_index.upsert_bills(bills)
        return {
            "count": data["pagination"]["count"],
            "bills": await _with_sponsors(bills),
        }

    # Fetch up to 250 matching bills from Congress.gov and also index them locally.
    data = await cc.get(path, limit=250, sort="updateDate desc", **extra)
    api_summaries = [_bill_summary(b) for b in data["bills"]]
    bill_index.upsert_bills(api_summaries)

    words = q.lower().split() if q else []
    matches = [
        b
        for b in api_summaries
        if (not words or all(w in (b.get("title") or "").lower() for w in words))
        and (not status or b["status"] == status)
    ]

    # Merge with locally indexed SQLite bills for keyword searches beyond the latest 250.
    if q:
        indexed = bill_index.search_bills(
            q=q,
            bill_type=type,
            status=status,
            from_date=fromDateTime,
            to_date=toDateTime,
        )
        seen = {(b["congress"], b["type"], str(b["number"])) for b in api_summaries}
        for b in indexed:
            key = (b["congress"], b["type"], str(b["number"]))
            if key not in seen:
                seen.add(key)
                matches.append(b)
        matches.sort(key=lambda b: b.get("updateDate") or "", reverse=True)

    total_indexed = bill_index.indexed_count()
    notes = []
    if q:
        notes.append(f"Keyword search covers the 250 most recent API results plus {total_indexed:,} locally indexed bills.")
    if status:
        notes.append(f"Status '{status}' is classified from each bill's latest action.")

    return {
        "count": len(matches),
        "bills": await _with_sponsors(matches[offset : offset + limit]),
        "note": " ".join(notes) if notes else None,
    }


@app.get("/api/bills/batch")
async def bills_batch(ids: str = Query(..., description="Comma-separated bill ids like 119-hr-1,119-s-5 (max 50)")):
    """A fixed set of bills, e.g. a Quill search result that the list filters can't express."""
    keys = []
    for raw in ids.split(",")[:50]:
        m = re.fullmatch(r"(\d{2,3})-([a-z]+)-(\d{1,5})", raw.strip().lower())
        if m and m.group(2) in CONGRESS_GOV_SLUGS and (m.group(1), m.group(2), m.group(3)) not in keys:
            keys.append((m.group(1), m.group(2), m.group(3)))
    details = await asyncio.gather(*(cc.get(f"/bill/{c}/{t}/{n}") for c, t, n in keys), return_exceptions=True)
    bills = [_bill_summary(d["bill"]) for d in details if not isinstance(d, Exception)]
    return {"count": len(bills), "bills": await _with_sponsors(bills), "missing": len(keys) - len(bills)}


async def _with_sponsors(bills: list[dict]) -> list[dict]:
    """Attach each bill's sponsor (name, party, photo). The list endpoint omits sponsors, so this
    fetches each bill's detail (cached) and matches photos from the current-member roster."""
    details, members = await asyncio.gather(
        asyncio.gather(
            *(cc.get(f"/bill/{b['congress']}/{b['type']}/{b['number']}") for b in bills),
            return_exceptions=True,
        ),
        _all_current_members(),
    )
    photos = {m["bioguideId"]: (m.get("depiction") or {}).get("imageUrl") for m in members}

    for bill, detail in zip(bills, details):
        sponsors = [] if isinstance(detail, Exception) else detail["bill"].get("sponsors", [])
        s = sponsors[0] if sponsors else None
        bill["sponsor"] = s and {
            "bioguideId": s.get("bioguideId"),
            "name": s.get("fullName"),
            "party": s.get("party"),
            "imageUrl": photos.get(s.get("bioguideId")),
        }
    return bills


def _congress_gov_url(congress: int, bill_type: str, number) -> str:
    slug = CONGRESS_GOV_SLUGS.get(bill_type.lower(), "house-bill")
    return f"https://www.congress.gov/bill/{congress}th-congress/{slug}/{number}"


# Tab name -> key in the bill detail response that holds its {"count": n}.
BILL_SECTIONS = {
    "summary": "summaries",
    "text": "textVersions",
    "actions": "actions",
    "titles": "titles",
    "amendments": "amendments",
    "cosponsors": "cosponsors",
    "committees": "committees",
    "related": "relatedBills",
}


@app.get("/api/bills/{congress}/{bill_type}/{number}")
async def bill_detail(congress: int, bill_type: str, number: str):
    detail, members = await asyncio.gather(
        cc.get(f"/bill/{congress}/{bill_type.lower()}/{number}"), _all_current_members()
    )
    bill = detail["bill"]
    photos = {m["bioguideId"]: (m.get("depiction") or {}).get("imageUrl") for m in members}
    return {
        **_bill_summary(bill),
        "policyArea": (bill.get("policyArea") or {}).get("name"),
        "sponsors": [{**s, "imageUrl": photos.get(s.get("bioguideId"))} for s in bill.get("sponsors", [])],
        "counts": {tab: (bill.get(key) or {}).get("count", 0) for tab, key in BILL_SECTIONS.items()},
        "congressGovUrl": _congress_gov_url(congress, bill_type, number),
    }


AMENDMENT_SLUGS = {"SAMDT": "senate-amendment", "HAMDT": "house-amendment", "SUAMDT": "senate-amendment"}


@app.get("/api/bills/{congress}/{bill_type}/{number}/{section}")
async def bill_section(congress: int, bill_type: str, number: str, section: str, version: int = 0):
    path = f"/bill/{congress}/{bill_type.lower()}/{number}"

    if section == "summary":
        items = (await cc.get(path + "/summaries", limit=250)).get("summaries", [])
        # Oldest first from the API; show newest first.
        items = [
            {"version": s.get("actionDesc"), "date": s.get("actionDate"), "html": s.get("text")}
            for s in reversed(items)
        ]
        return {"count": len(items), "items": items}

    if section == "text":
        versions = (await cc.get(path + "/text")).get("textVersions", [])
        items = [
            {
                "type": v.get("type"),
                "date": (v.get("date") or "")[:10] or None,
                "formats": {f["type"]: f["url"] for f in v.get("formats", [])},
            }
            for v in versions
        ]
        content = None
        if items and 0 <= version < len(items) and "Formatted Text" in items[version]["formats"]:
            content = await cc.get_bill_text(items[version]["formats"]["Formatted Text"])
        return {"count": len(items), "items": items, "version": version, "content": content}

    if section == "actions":
        raw = (await cc.get(path + "/actions", limit=250)).get("actions", [])
        # The House/Senate and the Library of Congress often record the same action twice.
        seen, items = set(), []
        for a in raw:
            key = (a.get("actionDate"), a.get("text"))
            if key in seen:
                continue
            seen.add(key)
            items.append({
                "date": a.get("actionDate"),
                "text": a.get("text"),
                "chamber": (a.get("sourceSystem") or {}).get("name"),
            })
        return {"count": len(items), "items": items}

    if section == "titles":
        items = [
            {"title": t.get("title"), "type": t.get("titleType"), "version": t.get("billTextVersionName")}
            for t in (await cc.get(path + "/titles", limit=250)).get("titles", [])
        ]
        return {"count": len(items), "items": items}

    if section == "amendments":
        data = await cc.get(path + "/amendments", limit=250)
        items = [
            {
                "label": f"{'S.Amdt.' if a.get('type', '').startswith('S') else 'H.Amdt.'} {a.get('number')}",
                "updateDate": (a.get("updateDate") or "")[:10],
                "url": f"https://www.congress.gov/amendment/{congress}th-congress/"
                f"{AMENDMENT_SLUGS.get(a.get('type'), 'house-amendment')}/{a.get('number')}",
            }
            for a in data.get("amendments", [])
        ]
        return {"count": data.get("pagination", {}).get("count", len(items)), "items": items}

    if section == "cosponsors":
        data = await cc.get(path + "/cosponsors", limit=250)
        items = [
            {
                "bioguideId": c.get("bioguideId"),
                "name": c.get("fullName"),
                "date": c.get("sponsorshipDate"),
                "original": c.get("isOriginalCosponsor"),
                "withdrawn": c.get("sponsorshipWithdrawnDate"),
            }
            for c in data.get("cosponsors", [])
        ]
        return {"count": data.get("pagination", {}).get("count", len(items)), "items": items}

    if section == "committees":
        def activities(c):
            return [{"name": a.get("name"), "date": (a.get("date") or "")[:10]} for a in c.get("activities", [])]

        items = [
            {
                "name": c.get("name"),
                "chamber": c.get("chamber"),
                "activities": activities(c),
                "subcommittees": [
                    {"name": s.get("name"), "activities": activities(s)} for s in c.get("subcommittees", [])
                ],
            }
            for c in (await cc.get(path + "/committees")).get("committees", [])
        ]
        return {"count": len(items), "items": items}

    if section == "related":
        items = [
            {
                **_bill_summary(r),
                "relationship": ", ".join(
                    d.get("type", "") for d in r.get("relationshipDetails", []) if d.get("type")
                ),
            }
            for r in (await cc.get(path + "/relatedbills", limit=250)).get("relatedBills", [])
        ]
        return {"count": len(items), "items": items}

    raise HTTPException(404, f"Unknown section '{section}'")


# ---------- Members ----------

async def _all_current_members() -> list[dict]:
    first = await cc.get("/member", ttl=3600, currentMember="true", limit=250)
    members = list(first["members"])
    total = first["pagination"]["count"]
    rest = await asyncio.gather(
        *(cc.get("/member", ttl=3600, currentMember="true", limit=250, offset=o) for o in range(250, total, 250))
    )
    for page in rest:
        members.extend(page["members"])
    return members


def _member_summary(m: dict) -> dict:
    terms = (m.get("terms") or {}).get("item", [])
    chamber = terms[-1]["chamber"] if terms else None
    return {
        "bioguideId": m["bioguideId"],
        "name": m.get("name"),
        "party": m.get("partyName"),
        "state": m.get("state"),
        "district": m.get("district"),
        "chamber": "Senate" if chamber == "Senate" else "House",
        "imageUrl": (m.get("depiction") or {}).get("imageUrl"),
    }


@app.get("/api/members")
async def list_members(
    q: Optional[str] = None,
    state: Optional[str] = None,
    party: Optional[str] = None,
    chamber: Optional[str] = Query(None, description="House or Senate"),
):
    members = [_member_summary(m) for m in await _all_current_members()]
    if q:
        members = [m for m in members if q.lower() in (m["name"] or "").lower()]
    if state:
        members = [m for m in members if m["state"] == state]
    if party:
        members = [m for m in members if m["party"] == party]
    if chamber:
        members = [m for m in members if m["chamber"] == chamber]
    members.sort(key=lambda m: m["name"] or "")
    return {"count": len(members), "members": members}


@app.get("/api/members/{bioguide_id}")
async def member_detail(bioguide_id: str):
    try:
        detail, sponsored, cosponsored = await asyncio.gather(
            cc.get(f"/member/{bioguide_id}"),
            cc.get(f"/member/{bioguide_id}/sponsored-legislation", limit=20),
            cc.get(f"/member/{bioguide_id}/cosponsored-legislation", limit=20),
        )
    except httpx.HTTPStatusError as e:
        if e.response.status_code == 404:
            raise HTTPException(404, "Member not found")
        raise
    m = detail["member"]
    terms = m.get("terms", [])
    return {
        "bioguideId": m["bioguideId"],
        "name": m.get("directOrderName"),
        "party": (m.get("partyHistory") or [{}])[-1].get("partyName"),
        "state": m.get("state"),
        "district": m.get("district"),
        "birthYear": m.get("birthYear"),
        "imageUrl": (m.get("depiction") or {}).get("imageUrl"),
        "website": m.get("officialWebsiteUrl"),
        "terms": [
            {"chamber": t.get("chamber"), "congress": t.get("congress"),
             "startYear": t.get("startYear"), "endYear": t.get("endYear")}
            for t in terms
        ],
        "sponsoredCount": (m.get("sponsoredLegislation") or {}).get("count", 0),
        "cosponsoredCount": (m.get("cosponsoredLegislation") or {}).get("count", 0),
        "trackingActivity": member_activity(sponsored).follow_fields(),
        # Amendments show up here without a bill type/title; keep only bills.
        "sponsoredBills": [
            _bill_summary(b) for b in sponsored.get("sponsoredLegislation", []) if b.get("type")
        ],
        "cosponsoredBills": [
            _bill_summary(b) for b in cosponsored.get("cosponsoredLegislation", []) if b.get("type")
        ],
    }


# ---------- Votes ----------

@app.get("/api/members/{bioguide_id}/votes")
async def member_votes(bioguide_id: str, limit: int = Query(15, le=30)):
    """Fetch recent House roll-call votes for a member via Congress.gov v3 /house-vote endpoints."""
    try:
        detail = await cc.get(f"/member/{bioguide_id}")
    except httpx.HTTPStatusError as e:
        if e.response.status_code == 404:
            raise HTTPException(404, "Member not found")
        raise

    m = detail["member"]
    terms = m.get("terms", [])
    latest_term = terms[-1] if terms else {}
    chamber = latest_term.get("chamber", "")

    if "Senate" in chamber:
        return {
            "chamber": "Senate",
            "supported": False,
            "votes": [],
            "note": "Congress.gov API v3 currently provides House roll-call votes only; Senate roll-call votes are published on senate.gov.",
        }

    congress = latest_term.get("congress") or cc.CURRENT_CONGRESS
    raw_votes = []
    used_session = 1
    for session in (2, 1):
        try:
            # The list ignores `sort` and puts the newest votes last, so read the tail of it.
            head = await cc.get(f"/house-vote/{congress}/{session}", limit=1)
            total = (head.get("pagination") or {}).get("count") or 0
            if not total:
                continue
            data = await cc.get(f"/house-vote/{congress}/{session}", limit=limit, offset=max(total - limit, 0))
            items = data.get("houseRollCallVotes") or []
            if items:
                raw_votes = sorted(items, key=lambda v: v.get("rollCallNumber") or 0, reverse=True)
                used_session = session
                break
        except httpx.HTTPStatusError:
            continue

    if not raw_votes:
        return {
            "chamber": "House",
            "supported": True,
            "congress": congress,
            "votes": [],
            "note": f"No House roll-call votes returned for the {congress}th Congress.",
        }

    async def fetch_vote_record(v: dict) -> Optional[dict]:
        roll = v.get("rollCallNumber") or v.get("voteNumber")
        if roll is None:
            return None
        try:
            members_data = await cc.get(
                f"/house-vote/{congress}/{used_session}/{roll}/members",
                ttl=3600,
                limit=500,
            )
        except httpx.HTTPStatusError:
            return None
        # Congress.gov nests the list: {"houseRollCallVoteMemberVotes": {"voteQuestion": ..., "results": [...]}}
        detail = members_data.get("houseRollCallVoteMemberVotes") or members_data
        member_votes_list = detail.get("results") or []
        match = next(
            (mv for mv in member_votes_list if (mv.get("bioguideID") or mv.get("bioguideId")) == bioguide_id),
            None,
        )
        leg_type = (v.get("legislationType") or detail.get("legislationType") or "").lower()
        leg_num = v.get("legislationNumber") or detail.get("legislationNumber")
        return {
            "congress": congress,
            "session": used_session,
            "rollNumber": roll,
            "date": (v.get("startDate") or v.get("updateDate") or "")[:10],
            "question": detail.get("voteQuestion") or v.get("voteQuestion") or v.get("voteType") or "Roll Call Vote",
            "result": v.get("result") or "",
            "position": (match or {}).get("votePosition") or (match or {}).get("voteCast") or "Not Recorded",
            "legislationType": leg_type or None,
            "legislationNumber": leg_num or None,
            "url": v.get("sourceDataURL") or None,
        }

    records = await asyncio.gather(*(fetch_vote_record(v) for v in raw_votes))
    votes = [r for r in records if r is not None]
    return {
        "chamber": "House",
        "supported": True,
        "congress": congress,
        "session": used_session,
        "votes": votes,
    }


# ---------- Stats ----------

@app.get("/api/stats/bills")
async def bill_stats():
    """Aggregate stats for the 250 most recently updated bills: by month, status, and policy area."""
    data = await cc.get(f"/bill/{cc.CURRENT_CONGRESS}", limit=250, sort="updateDate desc")
    bills = [_bill_summary(b) for b in data.get("bills", [])]
    bill_index.upsert_bills(bills)

    by_month: Counter = Counter()
    by_status: Counter = Counter()
    by_type: Counter = Counter()

    for b in bills:
        intro = b.get("introducedDate") or ""
        if len(intro) >= 7:
            by_month[intro[:7]] += 1
        by_status[b["status"]] += 1
        if b.get("type"):
            by_type[b["type"].upper()] += 1

    # Sample up to 40 bills for policyArea (detail endpoint is cached in memory).
    details = await asyncio.gather(
        *(cc.get(f"/bill/{b['congress']}/{b['type']}/{b['number']}") for b in bills[:40]),
        return_exceptions=True,
    )
    by_policy: Counter = Counter()
    for d in details:
        if isinstance(d, Exception):
            continue
        area = ((d.get("bill") or {}).get("policyArea") or {}).get("name")
        if area:
            by_policy[area] += 1

    return {
        "total": len(bills),
        "byMonth": dict(sorted(by_month.items())),
        "byStatus": dict(by_status),
        "byPolicyArea": dict(by_policy.most_common(12)),
        "byType": dict(by_type.most_common()),
    }


@app.get("/api/members/{bioguide_id}/stats")
async def member_stats(bioguide_id: str):
    """Stats for a specific member's sponsored bills: counts by status."""
    try:
        sponsored = await cc.get(f"/member/{bioguide_id}/sponsored-legislation", limit=250)
    except httpx.HTTPStatusError as e:
        if e.response.status_code == 404:
            raise HTTPException(404, "Member not found")
        raise

    by_status: dict[str, int] = {}
    for b in sponsored.get("sponsoredLegislation", []):
        if not b.get("type"):
            continue  # Skip amendments.
        status = classify_bill_status(b)
        by_status[status] = by_status.get(status, 0) + 1

    return {"sponsoredByStatus": by_status}


@app.get("/api/health")
async def health():
    return {"ok": True}


# Quill (the site assistant). Imported last: its tools reuse the functions above.
import quill_api  # noqa: E402

app.include_router(quill_api.router)
