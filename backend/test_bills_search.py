import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import bill_index
from main import classify_bill_status


class ClassifyBillStatusTests(unittest.TestCase):
    def test_became_law(self):
        self.assertEqual(
            classify_bill_status({"latestAction": {"text": "Became Public Law No: 119-12."}}),
            "Became Law",
        )

    def test_to_president(self):
        self.assertEqual(
            classify_bill_status({"latestAction": {"text": "Presented to President."}}),
            "To President",
        )

    def test_passed_house(self):
        self.assertEqual(
            classify_bill_status({"latestAction": {"text": "On passage Passed by recorded vote: 220 - 205."}}),
            "Passed House",
        )

    def test_passed_senate(self):
        self.assertEqual(
            classify_bill_status({"latestAction": {"text": "Passed Senate without amendment by Unanimous Consent."}}),
            "Passed Senate",
        )

    def test_in_committee(self):
        self.assertEqual(
            classify_bill_status({"latestAction": {"text": "Referred to the House Committee on Ways and Means."}}),
            "In Committee",
        )

    def test_introduced_fallback(self):
        self.assertEqual(
            classify_bill_status({"latestAction": {"text": "Sponsor introductory remarks on measure."}}),
            "Introduced",
        )
        self.assertEqual(classify_bill_status({}), "Introduced")


class BillIndexTests(unittest.TestCase):
    def test_upsert_and_search(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "test_bills.db"
            with patch.object(bill_index, "DB_PATH", db_path):
                bill_index.upsert_bills([
                    {
                        "congress": 119,
                        "type": "hr",
                        "number": "101",
                        "title": "Clean Energy Innovation Act",
                        "introducedDate": "2025-02-01",
                        "updateDate": "2025-03-10",
                        "originChamber": "House",
                        "latestAction": {"actionDate": "2025-03-10", "text": "Referred to the Committee on Energy."},
                        "status": "In Committee",
                    },
                    {
                        "congress": 119,
                        "type": "s",
                        "number": "55",
                        "title": "Veterans Housing Support Act",
                        "introducedDate": "2025-01-15",
                        "updateDate": "2025-02-20",
                        "originChamber": "Senate",
                        "latestAction": {"actionDate": "2025-02-20", "text": "Passed Senate."},
                        "status": "Passed Senate",
                    },
                ])
                self.assertEqual(bill_index.indexed_count(), 2)
                hits = bill_index.search_bills(q="energy", status="In Committee")
                self.assertEqual(len(hits), 1)
                self.assertEqual(hits[0]["number"], "101")


if __name__ == "__main__":
    unittest.main()
