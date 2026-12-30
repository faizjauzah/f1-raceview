import unittest
from datetime import datetime, timedelta, timezone

import numpy as np

from export_race_data import STATUS_GREEN, STATUS_SC, build_pit_stops, detect_overtakes, match_tyres

T0 = datetime(2025, 1, 1, tzinfo=timezone.utc)
DURATION = 300
CODES = {1: "VER", 44: "HAM"}
LOCATION = {d: {k: [0] * (DURATION + 1) for k in "xyz"} for d in CODES}
TRACK = {"corners": [{"n": "1", "x": 0, "y": 0}], "points": [[0, 0, 0], [10, 0, 0]]}


def at(seconds):
    return (T0 + timedelta(seconds=seconds)).isoformat()


def positions(*changes):
    """A grid of VER P1 and HAM P2, then (seconds, driver, position) changes."""
    grid = [{"date": at(-10), "driver_number": 1, "position": 1},
            {"date": at(-10), "driver_number": 44, "position": 2}]
    return grid + [{"date": at(t), "driver_number": d, "position": p} for t, d, p in changes]


SWAP = positions((100, 44, 1), (101, 1, 2))


def overtakes(rows=SWAP, pits=(), status=STATUS_GREEN, laps=None):
    return detect_overtakes(
        rows,
        T0,
        DURATION,
        laps or {1: [3] * (DURATION + 1), 44: [3] * (DURATION + 1)},
        LOCATION,
        list(pits),
        [{"start": 0, "status": status, "end": DURATION}],
        TRACK,
        np.array([0.0, 1.0]),
        CODES,
    )


class OvertakeEventTest(unittest.TestCase):
    def test_a_swap_of_places_on_track_is_an_overtake(self):
        [event] = overtakes()
        self.assertEqual(
            (event["overtakingDriver"], event["overtakenDriver"], event["newPosition"]),
            ("HAM", "VER", 1),
        )
        self.assertEqual((event["lap"], event["locationLabel"]), (3, "Turn 1"))

    def test_place_lost_in_the_pit_window_is_not_an_overtake(self):
        # OpenF1 dates the stop at the pit exit; the window reaches back by the lane duration.
        pit = {"driver_number": 1, "date": at(115), "lane_duration": 20}
        self.assertEqual(overtakes(pits=[pit]), [])

    def test_no_overtake_under_a_safety_car(self):
        self.assertEqual(overtakes(status=STATUS_SC), [])

    def test_cars_on_different_laps_do_not_overtake(self):
        laps = {1: [3] * (DURATION + 1), 44: [2] * (DURATION + 1)}
        self.assertEqual(overtakes(laps=laps), [])

    def test_the_passed_driver_must_lose_the_place(self):
        self.assertEqual(overtakes(rows=positions((100, 44, 1), (120, 1, 2))), [])


class PitStopTest(unittest.TestCase):
    STINTS = [
        {"driver_number": 1, "stint_number": 1, "lap_start": 1, "lap_end": 20, "compound": "soft"},
        {"driver_number": 1, "stint_number": 2, "lap_start": 21, "lap_end": 50, "compound": "hard"},
    ]

    def stops(self, *pits):
        # The stops are at the end of lap 20, whatever lap the feed gives them.
        laps = {1: [20] * 190 + [21] * (DURATION - 189)}
        tyres = match_tyres(self.STINTS, list(pits), T0, laps)
        return build_pit_stops(tyres, CODES, LOCATION, DURATION)

    def test_durations_and_compounds(self):
        [stop] = self.stops(
            {"driver_number": 1, "date": at(200), "lap_number": 20,
             "stop_duration": 2.41, "lane_duration": 22.06}
        )
        self.assertEqual((stop["stopDuration"], stop["laneDuration"]), (2.4, 22.1))
        self.assertEqual((stop["compoundFrom"], stop["compoundTo"]), ("SOFT", "HARD"))
        self.assertEqual(stop["raceTime"], 200)

    def test_an_unknown_duration_is_never_replaced_by_the_other(self):
        [stop] = self.stops({"driver_number": 1, "date": at(200), "lap_number": 20,
                             "stop_duration": None, "lane_duration": 22.0})
        self.assertEqual((stop["stopDuration"], stop["laneDuration"]), (None, 22.0))

    def test_older_feeds_give_the_pit_lane_duration_as_pit_duration(self):
        [stop] = self.stops({"driver_number": 1, "date": at(200), "lap_number": 20,
                             "pit_duration": 23.5})
        self.assertEqual((stop["stopDuration"], stop["laneDuration"]), (None, 23.5))

    def test_a_stop_outside_the_race_window_is_left_out(self):
        self.assertEqual(self.stops({"driver_number": 1, "date": at(-30), "lap_number": 1}), [])


if __name__ == "__main__":
    unittest.main()
