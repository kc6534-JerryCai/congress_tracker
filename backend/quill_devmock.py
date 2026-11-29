"""DEVELOPMENT MOCK - not a model. Enabled only with QUILL_DEV_MOCK=1, and the UI labels it.

It lets you click through the Quill UI and exercise the real tools, real data, confirmations
and undo without an API key. Its "reasoning" is a handful of hard-coded phrasings, so it must
never be used as a stand-in for the real provider.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import uuid

BANNER = "*(Development mock — not a real model. Only a few demo phrasings work.)*\n\n"


def _user_text(msg: dict) -> str:
    texts = [b["text"] for b in msg["content"] if b.get("type") == "text"]
    return texts[-1] if texts else ""


def _page(msg: dict) -> dict:
    for b in msg["content"]:
        if b.get("type") == "text" and b["text"].startswith("<page_context>"):
            raw = b["text"].split("<page_context>", 1)[1].split("</page_context>", 1)[0]
            return json.loads(raw).get("page_context") or {}
    return {}


def _tool(name: str, args: dict) -> dict:
    return {"type": "tool_use", "id": "toolu_mock_" + uuid.uuid4().hex[:12], "name": name, "input": args}


class DevMockProvider:
    name = "dev-mock"

    def configured(self) -> bool:
        return True

    async def respond(self, messages: list[dict], emit) -> dict:
        # Find the start of this turn and the tool results gathered in it so far.
        start = max(i for i, m in enumerate(messages) if m["role"] == "user" and any(b.get("type") == "text" for b in m["content"]))
        turn = messages[start:]
        text = _user_text(turn[0]).lower()
        page = _page(turn[0])
        done = [(b, json.loads(r["content"])) for m in turn for b in m["content"] if b.get("type") == "tool_use"
                for mm in turn for r in mm["content"] if r.get("type") == "tool_result" and r.get("tool_use_id") == b["id"]]
        called = [b["name"] for b, _ in done]

        def reply(t: str) -> dict:
            return {"content": [{"type": "text", "text": BANNER + t}], "stop_reason": "end_turn"}

        async def say(t: str) -> dict:
            await emit({"type": "text", "delta": BANNER + t})
            return reply(t)

        def call(name: str, args: dict) -> dict:
            return {"content": [_tool(name, args)], "stop_reason": "tool_use"}

        if "follow" in text and ("second" in text or "2nd" in text):
            if not called:
                prev = [json.loads(r["content"]) for m in messages[:start] for r in m["content"]
                        if r.get("type") == "tool_result" and '"results"' in r.get("content", "")]
                items = prev[-1]["results"] if prev else []
                second = next((x for x in items if x.get("n") == 2), None)
                if not second:
                    return await say("I don't see a list with a second item in this conversation yet.")
                quote = re.search(r"follow[^.?!]*", _user_text(turn[0]), re.I).group(0)
                return call("follow_bill", {"bill_ids": [second["bill_id"]], "user_request_quote": quote})
            b, res = done[-1]
            if b["name"] == "follow_bill" and "open" in text and res.get("executed") and res["results"][0]["ok"]:
                return call("navigate_to_bill", {"bill_id": res["results"][0]["bill_id"]})
            first = done[0][1]
            if not first.get("executed"):
                return await say("I need your confirmation first — press **Confirm** on the card.")
            r = first["results"][0]
            return await say(f"[{r['label']}]({r['path']}): **{r['outcome'].replace('_', ' ')}**.")

        if any(w in text for w in ("find", "search", "bills about")):
            if not called:
                topic = re.search(r"about (.+?)(?: updated| that| which|$)", text)
                args: dict = {"query": (topic.group(1) if topic else text)[:60].strip(" .?")}
                if "become law" in text or "became law" in text:
                    args["exclude_statuses"] = ["Became Law"]
                if "last month" in text:
                    args["updated_from"] = (dt.date.today() - dt.timedelta(days=30)).isoformat()
                return call("search_bills", args)
            res = done[-1][1]
            lines = [f"{x['n']}. [{x['label']}]({x['path']}) — {x['title'][:90]} ({x['status']})" for x in res.get("results", [])]
            return await say(f"{res.get('total_matches', 0)} matches.\n\n" + "\n".join(lines) if lines else "No matching bills.")

        if "explain" in text:
            bill = page.get("bill_id")
            if not bill:
                return await say("Which bill? Open a bill page first.")
            if not called:
                return call("get_bill", {"bill_id": bill})
            res = done[-1][1]
            s = res.get("official_summary")
            return await say(f"**{res.get('label')}** — {res.get('title')}\n\nStatus: {res.get('status_classified')}. "
                             + (f"Official CRS summary ({s['version']}, {s['date']}): {s['text'][:500]}…" if s else "No official summary."))

        if "previous version" in text or "compare" in text:
            bill = page.get("bill_id")
            if not bill:
                return await say("Which bill? Open a bill page first.")
            if "get_bill_versions" not in called:
                return call("get_bill_versions", {"bill_id": bill})
            versions = done[0][1].get("versions", [])
            reads = [res for b, res in done if b["name"] == "get_bill_text"]
            if len(versions) < 2:
                return await say("This bill has only one text version, so there's nothing to compare.")
            order = sorted(versions, key=lambda v: v["date"] or "")
            targets = [order[-2]["index"], order[-1]["index"]]
            if len(reads) < 2:
                return call("get_bill_text", {"bill_id": bill, "version_index": targets[len(reads)], "mode": "outline"})
            a, b2 = reads
            return await say(f"Read both versions: {a['version']['type']} ({a['version']['date']}, {a['section_count']} sections) and "
                             f"{b2['version']['type']} ({b2['version']['date']}, {b2['section_count']} sections).")

        if "tracked" in text or "tracking" in text:
            if not called:
                return call("get_tracking_updates", {"days": 7})
            res = done[-1][1]
            if res.get("error"):
                return await say(res["message"])
            n, live = res["notifications_in_window"], res["bills_with_actions_in_window"]
            return await say(f"Window {res['window']['from']} – {res['window']['to']}: {len(n)} notifications, "
                             f"{len(live)} followed bills with new actions." if n or live else
                             f"No changes in your tracked bills between {res['window']['from']} and {res['window']['to']}.")

        return await say("The development mock only understands the demo requests (find bills about…, explain this bill, "
                         "compare versions, follow the second one, what changed in my tracked bills).")
