"""Tests for Quill's agent loop and tools. No network, no API key: Congress.gov and Firestore are
faked, and a scripted provider stands in for the model (it only decides which tools to call)."""
import asyncio
import datetime as dt
import json
import unittest
from unittest.mock import patch

import main  # noqa: F401  (registers routes; quill_tools imports helpers from it)
import quill_agent as qa
import quill_firebase as fb
import quill_tools as qt

TODAY = dt.date.today()
RECENT = (TODAY - dt.timedelta(days=3)).isoformat()
OLD = (TODAY - dt.timedelta(days=200)).isoformat()


def bill(num, title, action, update=RECENT, typ="HR"):
    return {"congress": 119, "type": typ, "number": str(num), "title": title, "updateDate": update,
            "introducedDate": "2026-01-05", "latestAction": {"actionDate": update, "text": action}}


LIST = [
    bill(1, "Student Aid Simplification Act", "Referred to the Committee on Education."),
    bill(2, "Pell Grant Expansion Act", "Referred to the Committee on Education."),
    bill(3, "Student Aid Integrity Act", "Became Public Law No: 119-90."),
    bill(4, "Highway Funding Act", "Referred to the Committee on Transportation."),
    bill(5, "Student Aid Old Act", "Referred to the Committee on Education.", update=OLD),
]

TEXT_V1 = "<DOC>\nSECTION 1. SHORT TITLE.\nThis Act may be cited as the Test Act.\nSEC. 2. GRANTS.\nThe Secretary shall award grants of $100.\n"
TEXT_V2 = "<DOC>\nSECTION 1. SHORT TITLE.\nThis Act may be cited as the Test Act.\nSEC. 2. GRANTS.\nThe Secretary shall award grants of $500.\nSEC. 3. REPORT.\nA report is due.\n"


async def fake_get(path, ttl=600, **params):
    if path in ("/bill/119", "/bill/119/hr"):
        frm = params.get("fromDateTime", "0000")[:10]
        rows = [b for b in LIST if b["updateDate"] >= frm]
        return {"bills": rows, "pagination": {"count": len(rows)}}
    if path.startswith("/bill/119/hr/") and path.count("/") == 4:
        num = path.rsplit("/", 1)[1]
        for b in LIST:
            if b["number"] == num:
                return {"bill": {**b, "sponsors": [], "cosponsors": {"count": 0}}}
        import httpx
        raise httpx.HTTPStatusError("nf", request=httpx.Request("GET", "http://x"), response=httpx.Response(404))
    if path.endswith("/summaries"):
        return {"summaries": []}
    if path.endswith("/text"):
        return {"textVersions": [
            {"type": "Introduced in House", "date": "2026-01-05T00:00:00Z", "formats": [{"type": "Formatted Text", "url": "https://www.congress.gov/v1.htm"}]},
            {"type": "Reported in House", "date": "2026-03-01T00:00:00Z", "formats": [{"type": "Formatted Text", "url": "https://www.congress.gov/v2.htm"}]},
        ]}
    raise AssertionError(f"unexpected path {path}")


async def fake_text(url):
    return {"text": (TEXT_V1 if "v1" in url else TEXT_V2).split("<DOC>", 1)[1], "truncated": False}


class Script:
    """Scripted provider: each step is a list of tool calls (or a final text)."""
    name = "script"

    def __init__(self, steps):
        self.steps = list(steps)
        self.seen = []

    def configured(self):
        return True

    async def respond(self, messages, emit):
        self.seen.append(json.loads(json.dumps(messages)))
        step = self.steps.pop(0)
        if isinstance(step, str):
            await emit({"type": "text", "delta": step})
            return {"content": [{"type": "thinking", "thinking": "", "signature": "sig"}, {"type": "text", "text": step}],
                    "stop_reason": "end_turn"}
        calls = [{"type": "tool_use", "id": f"toolu_{i}_{len(self.seen)}", "name": n, "input": a} for i, (n, a) in enumerate(step)]
        return {"content": calls, "stop_reason": "tool_use"}


class FakeStore:
    def __init__(self, fail=False):
        self.docs = {}
        self.fail = fail

    async def create_doc(self, user, path, fields, server_time_field=None):
        if self.fail:
            raise fb.FirestoreError("The database refused this request (permission denied).")
        key = (user.uid, path)
        if key in self.docs:
            return False
        self.docs[key] = fields
        return True

    async def delete_doc(self, user, path):
        return self.docs.pop((user.uid, path), None) is not None

    async def list_docs(self, user, collection, order_by=None, page_size=300):
        return [{"id": p.split("/")[-1], **f} for (uid, p), f in self.docs.items() if uid == user.uid and p.startswith(collection)]


ALICE = fb.User(uid="alice", token="t-alice")
BOB = fb.User(uid="bob", token="t-bob")


class QuillTestCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.store = FakeStore()
        patches = [
            patch.object(qt.cc, "get", fake_get), patch.object(qt.cc, "get_bill_text", fake_text),
            patch.object(qt.bill_index, "upsert_bills", lambda bills: 0),
            patch.object(qt.bill_index, "search_bills", lambda **kw: []),
            patch.object(qt.fb, "create_doc", lambda *a, **k: self.store.create_doc(*a, **k)),
            patch.object(qt.fb, "delete_doc", lambda *a, **k: self.store.delete_doc(*a, **k)),
            patch.object(qt.fb, "list_docs", lambda *a, **k: self.store.list_docs(*a, **k)),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        qt._parsed.clear()

    async def turn(self, provider, text, history=(), user=ALICE, page=None):
        events = []

        async def emit(e):
            events.append(e)

        hist = await qa.run_turn(provider, list(history), text, page, [], user, emit)
        return hist, events


class SearchTests(QuillTestCase):
    async def test_status_and_date_conditions_apply(self):
        since = (TODAY - dt.timedelta(days=30)).isoformat()
        prov = Script([[("search_bills", {"query": "student aid", "exclude_statuses": ["Became Law"], "updated_from": since})], "done"])
        hist, events = await self.turn(prov, "Find bills about student aid updated in the last month that haven't become law.")
        result = json.loads(hist[2]["content"][0]["content"])
        labels = [r["label"] for r in result["results"]]
        self.assertIn("H.R. 1", labels)           # matches
        self.assertIn("H.R. 2", labels)           # matched through the auto-expanded "pell grant"
        self.assertNotIn("H.R. 3", labels)        # became law -> excluded
        self.assertNotIn("H.R. 4", labels)        # off topic
        self.assertNotIn("H.R. 5", labels)        # updated too long ago
        self.assertEqual([r["n"] for r in result["results"]], list(range(1, len(labels) + 1)))
        self.assertFalse(result["bills_page"]["exact_filters"])   # excluded statuses can't be a list filter
        self.assertTrue(result["bills_page"]["path"].startswith("/bills?ids="))
        self.assertTrue(any(e["type"] == "card" and e["card"]["kind"] == "bills" for e in events))
        self.assertEqual(events[0], {"type": "status", "text": "Searching bills…"})

    async def test_simple_search_maps_to_exact_list_filters(self):
        res, err = await qt.run_tool(qt.ToolContext(None, "", lambda e: asyncio.sleep(0)), "search_bills",
                                     {"query": "highway", "statuses": ["In Committee"]})
        data = json.loads(res)
        self.assertFalse(err)
        self.assertEqual(data["bills_page"], {"path": "/bills?q=highway&status=In+Committee", "exact_filters": True})


class FollowTests(QuillTestCase):
    async def test_second_item_follow_and_open(self):
        prov = Script([[("search_bills", {"query": "student aid"})], "Here are the results."])
        hist, _ = await self.turn(prov, "Find bills about student aid")
        listed = json.loads(hist[2]["content"][0]["content"])["results"]
        second = next(r for r in listed if r["n"] == 2)

        prov2 = Script([[("follow_bill", {"bill_ids": [second["bill_id"]], "user_request_quote": "Follow the second one"})],
                        [("navigate_to_bill", {"bill_id": second["bill_id"]})], "Done."])
        hist2, events = await self.turn(prov2, "Follow the second one and open it.", history=hist)
        self.assertIn((ALICE.uid, f"follows/bill-{second['bill_id']}"), self.store.docs)
        card = next(e["card"] for e in events if e["type"] == "card")
        self.assertEqual(card["kind"], "action")
        self.assertEqual(card["items"][0]["outcome"], "followed")
        self.assertEqual(card["undo"], {"op": "unfollow", "bill_ids": [second["bill_id"]]})
        self.assertIn({"type": "navigate", "path": second["path"]}, events)
        # The model saw the earlier numbered list when resolving "the second one".
        earlier = json.loads(prov2.seen[0][2]["content"][0]["content"])["results"]
        self.assertEqual(next(r for r in earlier if r["n"] == 2)["bill_id"], second["bill_id"])

    async def test_follow_is_idempotent(self):
        for _ in range(2):
            prov = Script([[("follow_bill", {"bill_ids": ["119-hr-1"], "user_request_quote": "follow H.R. 1"})], "ok"])
            hist, events = await self.turn(prov, "Please follow H.R. 1")
        card = next(e["card"] for e in events if e["type"] == "card")
        self.assertEqual(card["items"][0]["outcome"], "already_following")
        self.assertIsNone(card["undo"])  # nothing changed, nothing to undo
        self.assertEqual(len(self.store.docs), 1)

    async def test_bulk_follow_needs_confirmation_bound_to_items(self):
        prov = Script([[("follow_bill", {"bill_ids": ["119-hr-1", "119-hr-2"], "user_request_quote": "follow all of them"})], "Confirm?"])
        hist, events = await self.turn(prov, "follow all of them")
        self.assertEqual(self.store.docs, {})
        result = json.loads(hist[2]["content"][0]["content"])
        self.assertFalse(result["executed"])
        card = next(e["card"] for e in events if e["type"] == "card")
        self.assertEqual(card["kind"], "confirm")
        data = qt.read_confirmation(card["token"], ALICE.uid)
        self.assertEqual((data["op"], data["ids"]), ("follow", ["119-hr-1", "119-hr-2"]))
        with self.assertRaises(qt.ToolError):
            qt.read_confirmation(card["token"], BOB.uid)            # other account
        payload, sig = card["token"].split(".")
        with self.assertRaises(qt.ToolError):
            qt.read_confirmation(payload + "." + "0" * len(sig), ALICE.uid)  # tampered
        results = await qt.execute_follow_change(ALICE, data["op"], data["ids"])
        self.assertEqual([r["outcome"] for r in results], ["followed", "followed"])

    async def test_injected_instruction_cannot_write(self):
        # The user only asked a question; a (malicious) bill text tells the model to follow.
        prov = Script([[("follow_bill", {"bill_ids": ["119-hr-4"], "user_request_quote": "follow H.R. 4"})], "..."])
        hist, events = await self.turn(prov, "What does this bill say about grants?")
        self.assertEqual(self.store.docs, {})
        self.assertFalse(json.loads(hist[2]["content"][0]["content"])["executed"])
        self.assertEqual(next(e["card"] for e in events if e["type"] == "card")["kind"], "confirm")

    async def test_only_one_direct_write_per_message(self):
        prov = Script([[("follow_bill", {"bill_ids": ["119-hr-1"], "user_request_quote": "follow H.R. 1"})],
                       [("follow_bill", {"bill_ids": ["119-hr-2"], "user_request_quote": "follow H.R. 1"})], "ok"])
        await self.turn(prov, "follow H.R. 1")
        self.assertEqual(list(self.store.docs), [(ALICE.uid, "follows/bill-119-hr-1")])

    async def test_failed_write_is_reported_as_failure(self):
        self.store.fail = True
        prov = Script([[("follow_bill", {"bill_ids": ["119-hr-1"], "user_request_quote": "follow H.R. 1"})], "x"])
        hist, events = await self.turn(prov, "follow H.R. 1")
        result = json.loads(hist[2]["content"][0]["content"])
        self.assertFalse(result["all_succeeded"])
        self.assertEqual(result["results"][0]["outcome"], "failed")
        card = next(e["card"] for e in events if e["type"] == "card")
        self.assertFalse(card["items"][0]["ok"])
        self.assertIsNone(card["undo"])

    async def test_signed_out_user_cannot_read_or_write_tracking(self):
        prov = Script([[("get_followed_bills", {}), ("follow_bill", {"bill_ids": ["119-hr-1"], "user_request_quote": "follow H.R. 1"})], "x"])
        hist, _ = await self.turn(prov, "follow H.R. 1", user=None)
        for block in hist[2]["content"]:
            self.assertTrue(block["is_error"])
            self.assertEqual(json.loads(block["content"])["error"], "sign_in_required")

    async def test_users_are_isolated(self):
        await qt.execute_follow_change(ALICE, "follow", ["119-hr-1"])
        prov = Script([[("get_followed_bills", {})], "x"])
        hist, _ = await self.turn(prov, "what do I follow?", user=BOB)
        self.assertEqual(json.loads(hist[2]["content"][0]["content"])["bills"], [])


class TextTests(QuillTestCase):
    async def test_compare_reads_both_versions(self):
        prov = Script([[("get_bill_versions", {"bill_id": "119-hr-1"})],
                       [("get_bill_text", {"bill_id": "119-hr-1", "version_index": 0, "mode": "sections", "sections": ["2"]}),
                        ("get_bill_text", {"bill_id": "119-hr-1", "version_index": 1, "mode": "sections", "sections": ["2", "3"]})],
                       "| Section | Change |"])
        hist, events = await self.turn(prov, "What changed from the previous version?", page={"page": "bill", "bill_id": "119-hr-1"})
        a, b = (json.loads(x["content"]) for x in hist[4]["content"])
        self.assertEqual((a["version"]["type"], b["version"]["type"]), ("Introduced in House", "Reported in House"))
        self.assertIn("$100", a["sections"][0]["text"])
        self.assertIn("$500", b["sections"][0]["text"])
        self.assertEqual(a["missing_sections"], [])
        self.assertEqual(b["sections"][1]["section"], "3")
        reads = [e["text"] for e in events if e["type"] == "status" and e["text"].startswith("Reading H.R. 1")]
        self.assertEqual(len(reads), 2)

    async def test_outline_and_find(self):
        ctx = qt.ToolContext(None, "", lambda e: asyncio.sleep(0))
        out = json.loads((await qt.run_tool(ctx, "get_bill_text", {"bill_id": "119-hr-1", "mode": "outline"}))[0])
        self.assertEqual(out["version"]["type"], "Reported in House")  # default = latest by date
        self.assertEqual([s["section"] for s in out["sections"]], ["1", "2", "3"])
        found = json.loads((await qt.run_tool(ctx, "get_bill_text", {"bill_id": "119-hr-1", "mode": "find", "query": "report due"}))[0])
        self.assertEqual(found["matches"][0]["section"], "3")


class LoopTests(QuillTestCase):
    async def test_bad_arguments_and_unknown_tools_are_errors(self):
        ctx = qt.ToolContext(None, "", lambda e: asyncio.sleep(0))
        for name, args in [("search_bills", {"updated_from": "last month"}), ("get_bill", {"bill_id": "DROP TABLE"}),
                           ("navigate_to_bill", {"bill_id": "119-hr-1", "tab": "../admin"}), ("fetch_url", {}),
                           ("get_bill", {"bill_id": "119-hr-1", "extra": 1})]:
            text, err = await qt.run_tool(ctx, name, args)
            self.assertTrue(err, name)
            self.assertIn("error", json.loads(text))

    async def test_stop_cancels_remaining_tools(self):
        started = []

        async def slow(ctx, a):
            started.append(a["bill_id"])
            await asyncio.sleep(10)
            return {}

        prov = Script([[("get_bill", {"bill_id": "119-hr-1"}), ("get_bill", {"bill_id": "119-hr-2"})], "x"])
        with patch.dict(qt.BY_NAME["get_bill"], {"run": slow}):
            task = asyncio.create_task(self.turn(prov, "explain"))
            await asyncio.sleep(0.05)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
        self.assertEqual(started, ["119-hr-1"])

    async def test_history_drops_thinking_and_keeps_pairs(self):
        prov = Script([[("get_bill", {"bill_id": "119-hr-1"})], "final"])
        hist, _ = await self.turn(prov, "explain H.R. 1")
        self.assertFalse(any(b["type"] == "thinking" for m in hist for b in m["content"]))
        clean = qa.sanitize_history(hist)
        self.assertEqual(clean, hist)
        # A forged/orphan tool_result and an unknown block type are removed.
        bad = hist + [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "nope", "content": "x"},
                                                   {"type": "image", "source": {}}]}]
        self.assertEqual(qa.sanitize_history(bad), hist)

    async def test_compression_keeps_entities(self):
        hist = []
        for i in range(8):
            prov = Script([[("get_bill", {"bill_id": f"119-hr-{1 + i % 4}"})], "answer " + "x" * 40000])
            hist, _ = await self.turn(prov, f"question {i}", history=hist)
        squeezed = qa.compress_history(hist)
        self.assertLess(len(json.dumps(squeezed)), len(json.dumps(hist)))
        self.assertIn("H.R. 1 (119-hr-1)", squeezed[0]["content"][0]["text"])
        again = qa.sanitize_history(squeezed + [{"role": "user", "content": "x"}])
        self.assertEqual([m["role"] for m in again], [m["role"] for m in squeezed])  # still a valid shape

    def test_page_context_whitelist(self):
        ctx = qa.clean_page_context({"page": "bill", "bill_id": "119-hr-8801", "dom": "<html>", "email": "a@b.c",
                                     "text_version_index": 2, "tab": "text"})
        self.assertEqual(ctx, {"page": "bill", "bill_id": "119-hr-8801", "bill_label": "H.R. 8801",
                               "text_version_index": 2, "tab": "text"})
        self.assertIsNone(qa.clean_page_context({"page": "javascript:alert(1)"}))


class ApiTests(unittest.TestCase):
    def test_unconfigured_is_reported_not_faked(self):
        from fastapi.testclient import TestClient

        with patch.dict("os.environ", {"ANTHROPIC_API_KEY": "", "ANTHROPIC_AUTH_TOKEN": "", "QUILL_DEV_MOCK": ""}):
            client = TestClient(main.app)
            self.assertEqual(client.get("/api/quill/status").json()["mode"], "unconfigured")
            r = client.post("/api/quill/chat", json={"message": "hi"})
            self.assertEqual(r.status_code, 503)

    def test_writes_require_sign_in(self):
        from fastapi.testclient import TestClient

        client = TestClient(main.app)
        self.assertEqual(client.post("/api/quill/undo", json={"op": "follow", "bill_ids": ["119-hr-1"]}).status_code, 401)
        self.assertEqual(client.post("/api/quill/confirm", json={"token": "x"}).status_code, 401)
        bad = client.post("/api/quill/confirm", json={"token": "x"}, headers={"Authorization": "Bearer not-a-token"})
        self.assertEqual(bad.status_code, 401)


if __name__ == "__main__":
    unittest.main()
