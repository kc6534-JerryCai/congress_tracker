"""Pure unit tests for tracking_activity; no emulator or network needed.

Run from the repository root: python -m unittest discover -s backend
"""

import unittest

from tracking_activity import bill_activity, member_activity


class BillActivityTest(unittest.TestCase):
    def test_subject_is_the_bill_title_and_not_compared(self):
        activity = bill_activity({
            "title": "Anti-CBDC Surveillance State Act",
            "updateDate": "2026-09-19T23:27:02Z",
            "latestAction": {"text": "Passed House", "actionDate": "2025-07-17"},
        })
        self.assertEqual(activity.subject, "Anti-CBDC Surveillance State Act")
        self.assertNotIn("subject", " ".join(activity.follow_fields()).lower())


class MemberActivityTest(unittest.TestCase):
    def test_newest_measure_wins_and_carries_its_title(self):
        activity = member_activity({"sponsoredLegislation": [
            {"type": "HR", "number": "1", "congress": 119, "title": "Older Act",
             "introducedDate": "2026-01-01", "latestAction": {"text": "Introduced", "actionDate": "2026-01-01"}},
            {"type": "HR", "number": "2", "congress": 119, "title": "Newer Act",
             "introducedDate": "2026-02-01", "latestAction": {"text": "Reported", "actionDate": "2026-03-01"}},
            {"number": "7", "congress": 119},  # an amendment: no type, skipped
        ]})
        self.assertEqual(activity.activity_id, "119-hr-2")
        self.assertEqual(activity.subject, "Newer Act")
        self.assertEqual(activity.action, "HR 2 · Reported")

    def test_no_measures(self):
        self.assertEqual(member_activity({}).subject, "")


if __name__ == "__main__":
    unittest.main()
