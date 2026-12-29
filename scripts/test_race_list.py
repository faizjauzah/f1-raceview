import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import requests

import export_race_data as export


def session(key, circuit, day, country="Monaco", cancelled=False):
    return {
        "session_key": key,
        "meeting_key": key,
        "year": 2026,
        "circuit_short_name": circuit,
        "country_name": country,
        "date_start": f"2026-06-{day:02}T13:00:00+00:00",
        "date_end": f"2026-06-{day:02}T15:00:00+00:00",
        "is_cancelled": cancelled,
    }


SESSIONS = [session(1, "Sakhir", 1, cancelled=True), session(2, "Monza", 2), session(3, "Monte Carlo", 3)]
MEETINGS = [{"meeting_key": 2, "meeting_name": "Italian Grand Prix"}, {"meeting_key": 3, "meeting_name": "Monaco Grand Prix"}]


class RaceListTest(unittest.TestCase):
    """Runs main() over a calendar of three races, with export_race replaced."""

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.out = Path(folder.name)

    def run_main(self, outcomes):
        def fake_export(client, sessions, meetings, query, year):
            outcome = outcomes[query]
            if isinstance(outcome, BaseException):
                raise outcome
            entry = export.race_entry(export.pick_race(sessions, meetings, query))
            meta = {**entry, "totalLaps": 1, "file": f"{entry['id']}.json"}
            return {"meta": meta, "overtakes": [], "pits": [], "stewards": [], "fastestLaps": []}

        def fake_get(self, path, params):
            return SESSIONS if path == "/v1/sessions" else MEETINGS

        argv = ["export", "--year", "2026", "--races", "all", "--missing", "--out", str(self.out)]
        with (
            mock.patch.object(export, "export_race", fake_export),
            mock.patch.object(export.OpenF1Client, "get", fake_get),
            mock.patch.object(export, "log"),
            mock.patch.object(sys, "argv", argv),
        ):
            export.main()

    def listed(self):
        races = json.loads((self.out / "races.json").read_text())
        return {race["id"]: (race["round"], race.get("noReplay")) for race in races}

    def test_a_race_with_incomplete_source_data_is_listed_without_a_replay(self):
        self.run_main({"Monza": None, "Monte Carlo": export.SourceGap("positions-early", "")})
        self.assertEqual(
            self.listed(), {"monza-2026": (1, None), "monte-carlo-2026": (2, "positions-early")}
        )

    def test_it_is_retried_and_gets_its_replay(self):
        self.run_main({"Monza": None, "Monte Carlo": export.SourceGap("positions-early", "")})
        self.run_main({"Monte Carlo": None})
        self.assertEqual(self.listed(), {"monza-2026": (1, None), "monte-carlo-2026": (2, None)})

    def test_another_failure_is_reported_after_the_other_races_are_written(self):
        with self.assertRaisesRegex(SystemExit, "Monza"):
            self.run_main({"Monza": RuntimeError("timeout"), "Monte Carlo": None})
        self.assertEqual(self.listed(), {"monte-carlo-2026": (2, None)})


class RaceEntryTest(unittest.TestCase):
    def test_the_bahrain_grand_prix_at_sepang_is_corrected(self):
        sepang = session(11731, "Kuala Lumpur", 4, country="Bahrain")
        meetings = {11731: {"meeting_name": "Bahrain Grand Prix"}}
        entry = export.race_entry(export.pick_race([sepang], meetings, "Kuala Lumpur"))
        self.assertEqual(entry["name"], "Bahrain Grand Prix in Malaysia")
        self.assertEqual(entry["country"], "Malaysia")
        self.assertEqual(entry["id"], "kuala-lumpur-2026")


class ClientTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        patch = mock.patch.object(export, "CACHE_DIR", Path(folder.name))
        patch.start()
        self.addCleanup(patch.stop)

    def client(self, answer, status=200, fresh=False):
        response = requests.Response()
        response.status_code = status
        response._content = json.dumps(answer).encode()
        client = export.OpenF1Client(fresh=fresh)
        client.session = mock.Mock(get=mock.Mock(return_value=response))
        return client

    def test_a_retry_does_not_use_the_answers_of_an_earlier_run(self):
        self.client(["old"]).get("/v1/laps", {})
        self.assertEqual(self.client(["new"]).get("/v1/laps", {}), ["old"])
        retry = self.client(["new"], fresh=True)
        self.assertEqual(retry.get("/v1/laps", {}), ["new"])
        retry.get("/v1/laps", {})
        self.assertEqual(retry.session.get.call_count, 1)

    def test_no_rows_is_not_an_error_but_another_404_is(self):
        empty = self.client({"detail": "No results found."}, status=404)
        self.assertEqual(empty.get("/v1/laps", {}), [])
        with self.assertRaises(requests.HTTPError):
            self.client({"detail": "Not Found"}, status=404).get("/v1/laps", {})


if __name__ == "__main__":
    unittest.main()
