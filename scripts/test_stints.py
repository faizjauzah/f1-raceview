import unittest
from datetime import datetime, timedelta, timezone

from export_race_data import build_pit_stops, build_stints, build_tyre_arrays, match_tyres

T0 = datetime(2025, 1, 1, tzinfo=timezone.utc)
LAP = 100
LANE = 20


def race(laps):
    """Lap arrays of a race where car 1 starts a lap every 100 seconds."""
    return {1: [min(laps, t // LAP + 1) for t in range(laps * LAP + 1)]}


def feed(*rows):
    """Stints feed rows from (first lap, last lap, compound, tyre age)."""
    return [
        {"driver_number": 1, "stint_number": i, "lap_start": first, "lap_end": last,
         "compound": compound, "tyre_age_at_start": age}
        for i, (first, last, compound, age) in enumerate(rows, start=1)
    ]


def visit(lap, feed_lap=None, lane=LANE, exit_after_line=10):
    """A visit entered at the end of a lap, with the line crossed in the pit lane."""
    exit_time = lap * LAP + exit_after_line
    return {"driver_number": 1, "lap_number": feed_lap or lap, "lane_duration": lane,
            "date": (T0 + timedelta(seconds=exit_time)).isoformat()}


def stints(rows, pits, laps):
    """The stints as (first lap, last lap, compound code, fitted, tyre age)."""
    built = build_stints(match_tyres(rows, pits, T0, race(laps)), race(laps))[1]
    return [(s["firstLap"], s["lastLap"], s["tyre"], s["fitted"], s["tyreAge"]) for s in built]


MELBOURNE_VER = feed(
    (1, 1, "INTERMEDIATE", 0), (2, 2, "INTERMEDIATE", 2), (3, 3, "INTERMEDIATE", 3),
    (4, 33, "INTERMEDIATE", 4), (34, 45, "MEDIUM", 0), (46, 57, "INTERMEDIATE", 0),
)
MELBOURNE_VER_PITS = [visit(2), visit(3), visit(4), visit(34), visit(46)]


class StintTest(unittest.TestCase):
    def test_the_same_set_through_the_pit_lane_is_one_stint(self):
        # Melbourne 2025, Verstappen: the field followed the safety car through the pit lane.
        self.assertEqual(
            stints(MELBOURNE_VER, MELBOURNE_VER_PITS, 57),
            [(1, 34, 4, 0, 0), (35, 46, 2, 3410, 0), (47, 57, 4, 4610, 0)],
        )

    def test_a_set_is_fitted_at_the_pit_stop_and_not_on_the_lap_of_the_feed(self):
        # Miami 2025, Verstappen: he stopped on lap 26 and the feed says 33.
        rows = feed((1, 32, "MEDIUM", 0), (33, 57, "HARD", 0))
        self.assertEqual(
            stints(rows, [visit(26)], 57), [(1, 26, 2, 0, 0), (27, 57, 3, 2610, 0)]
        )

    def test_changes_and_stops_that_would_swap_their_order_are_not_paired(self):
        # Kuala Lumpur 2026: a change on lap 2 without a stop, and a late visit without a change.
        rows = feed((1, 1, "INTERMEDIATE", 0), (2, 9, "SOFT", 0), (10, 55, "HARD", 3))
        self.assertEqual(
            stints(rows, [visit(9), visit(43)], 55),
            [(1, 1, 4, 0, 0), (2, 9, 1, 100, 0), (10, 55, 3, 910, 3)],
        )

    def test_a_change_without_a_pit_stop_happens_on_the_lap_of_the_feed(self):
        # Melbourne 2026, Norris: only the first of his two changes has a pit stop.
        rows = feed((1, 10, "MEDIUM", 0), (11, 33, "HARD", 0), (34, 58, "MEDIUM", 0))
        self.assertEqual(
            stints(rows, [visit(11, feed_lap=46)], 58),
            [(1, 11, 2, 0, 0), (12, 33, 3, 1110, 0), (34, 58, 2, 3300, 0)],
        )

    def test_a_stop_one_lap_after_the_lap_of_the_feed_still_belongs_to_the_change(self):
        # Melbourne 2026, Verstappen: he stopped on lap 19, the feed says 18, and his
        # second change has no pit stop.
        rows = feed((1, 17, "HARD", 0), (18, 40, "MEDIUM", 0), (41, 58, "HARD", 0))
        self.assertEqual(
            stints(rows, [visit(19)], 58),
            [(1, 19, 3, 0, 0), (20, 40, 2, 1910, 0), (41, 58, 3, 4000, 0)],
        )

    def test_a_visit_goes_to_the_change_on_the_lap_after_it(self):
        # Kuala Lumpur 2026, Piastri: a change on lap 1 without a stop, then one on lap 2.
        rows = feed((1, 1, "MEDIUM", 0), (2, 2, "INTERMEDIATE", 0), (3, 9, "HARD", 0))
        self.assertEqual(
            stints(rows, [visit(2)], 9),
            [(1, 1, 2, 0, 0), (2, 2, 4, 100, 0), (3, 9, 3, 210, 0)],
        )

    def test_a_change_under_a_red_flag(self):
        # Monza 2026: the field waited in the pit lane for half an hour. Lap 4 starts at
        # the line in the pit lane, before the wait or after it.
        rows = feed((1, 3, "SOFT", 0), (4, 6, "MEDIUM", 0))
        for line in (310, 2140):
            laps = [1] * 100 + [2] * 100 + [3] * (line - 200) + [4] * (2240 - line) + [5] * 100 + [6]
            pit = visit(3, lane=1840, exit_after_line=1845)
            [_, after] = build_stints(match_tyres(rows, [pit], T0, {1: laps}), {1: laps})[1]
            self.assertEqual((after["firstLap"], after["fitted"]), (4, 2145))

    def test_the_lap_of_a_change_belongs_to_the_set_that_did_most_of_it(self):
        # The pit exit is before the line: the old set did nearly all of lap 5.
        rows = feed((1, 5, "SOFT", 0), (6, 9, "HARD", 0))
        self.assertEqual(
            stints(rows, [visit(5, exit_after_line=-5)], 9),
            [(1, 5, 1, 0, 0), (6, 9, 3, 495, 0)],
        )

    def test_a_new_set_of_the_same_compound_is_a_new_stint(self):
        rows = feed((1, 20, "HARD", 0), (21, 40, "HARD", 3))
        self.assertEqual(
            stints(rows, [visit(20)], 40), [(1, 20, 3, 0, 0), (21, 40, 3, 2010, 3)]
        )

    def test_a_feed_stint_that_ends_before_it_starts_is_dropped(self):
        # Monaco 2024: the tyres of the aborted start.
        rows = feed((1, 0, "MEDIUM", 0), (1, 78, "HARD", 0))
        self.assertEqual(stints(rows, [], 78), [(1, 78, 3, 0, 0)])

    def test_a_dropped_feed_stint_on_the_same_set_still_takes_its_visit(self):
        # Melbourne 2025, Bortoleto: his lap 4 visit was behind the safety car, and he
        # changed to mediums on lap 33.
        rows = feed(
            (1, 1, "INTERMEDIATE", 0), (2, 2, "INTERMEDIATE", 2), (3, 2, "INTERMEDIATE", 2),
            (3, 3, "INTERMEDIATE", 3), (4, 3, "INTERMEDIATE", 3), (4, 43, "MEDIUM", 0),
            (44, 46, "INTERMEDIATE", 0),
        )
        pits = [visit(2), visit(3), visit(4), visit(33), visit(44)]
        self.assertEqual(
            stints(rows, pits, 46),
            [(1, 33, 4, 0, 0), (34, 44, 2, 3310, 0), (45, 46, 4, 4410, 0)],
        )
        self.assertEqual([same for *_, same in stops(rows, pits, 46)], [True] * 3 + [False] * 2)

    def test_a_set_that_did_less_than_half_of_the_first_lap_has_no_stint(self):
        rows = feed((1, 1, "MEDIUM", 0), (2, 30, "HARD", 0))
        self.assertEqual(
            stints(rows, [visit(0, exit_after_line=30)], 30), [(1, 30, 3, 0, 0)]
        )

    def test_stints_stop_at_the_last_lap_of_the_driver(self):
        # A lapped car: the feed goes on after the winner's flag.
        rows = feed((1, 20, "HARD", 0), (21, 50, "SOFT", 0), (51, 51, "HARD", 0))
        self.assertEqual(
            stints(rows, [visit(20)], 49), [(1, 20, 3, 0, 0), (21, 49, 1, 2010, 0)]
        )

    def test_an_unknown_compound_stays_unknown(self):
        rows = feed((1, 3, "SOFT", 0), (4, 5, "UNKNOWN", None))
        self.assertEqual(
            stints(rows, [visit(3)], 5), [(1, 3, 1, 0, 0), (4, 5, 0, 310, None)]
        )

    def test_a_driver_without_stints_has_an_empty_list(self):
        self.assertEqual(stints([], [], 1), [])


def stops(rows, pits, laps):
    """The pit stops as (lap, compound before, compound after, same set)."""
    duration = laps * LAP
    location = {1: {axis: [0] * (duration + 1) for axis in "xyz"}}
    tyres = match_tyres(rows, pits, T0, race(laps))
    built = build_pit_stops(tyres, {1: "VER"}, location, duration)
    return [(s["lap"], s["compoundFrom"], s["compoundTo"], s["sameSet"]) for s in built]


class PitStopTyreTest(unittest.TestCase):
    def test_compounds_are_those_that_came_off_and_went_on(self):
        # Melbourne 2025, Verstappen: laps 2-4 behind the safety car, then two tyre changes.
        inter = ("INTERMEDIATE", "INTERMEDIATE", True)
        self.assertEqual(
            stops(MELBOURNE_VER, MELBOURNE_VER_PITS, 57),
            [
                (2, *inter),
                (3, *inter),
                (4, *inter),
                (34, "INTERMEDIATE", "MEDIUM", False),
                (46, "MEDIUM", "INTERMEDIATE", False),
            ],
        )

    def test_the_lap_is_the_one_in_the_frames_at_the_pit_entry(self):
        # Melbourne 2026, Norris: the feed puts his lap 11 stop on lap 46.
        rows = feed((1, 10, "MEDIUM", 0), (11, 33, "HARD", 0), (34, 58, "MEDIUM", 0))
        self.assertEqual(
            stops(rows, [visit(11, feed_lap=46)], 58), [(11, "MEDIUM", "HARD", False)]
        )

    def test_a_new_set_of_the_same_compound_is_not_the_same_set(self):
        rows = feed((1, 20, "HARD", 0), (21, 40, "HARD", 0))
        self.assertEqual(stops(rows, [visit(20)], 40), [(20, "HARD", "HARD", False)])

    def test_a_visit_that_matches_nothing_has_unknown_compounds(self):
        rows = feed((1, 20, "HARD", 0), (21, 40, "SOFT", 0))
        self.assertEqual(
            stops(rows, [visit(20), visit(30)], 40),
            [(20, "HARD", "SOFT", False), (30, None, None, None)],
        )

    def test_the_same_set_one_lap_after_the_lap_of_the_feed(self):
        # Melbourne 2026, Bottas.
        rows = feed((1, 11, "HARD", 0), (12, 16, "HARD", 12))
        self.assertEqual(stops(rows, [visit(13)], 16), [(13, "HARD", "HARD", True)])

    def test_a_late_visit_goes_to_a_change_before_the_same_set(self):
        rows = feed((1, 11, "HARD", 0), (12, 13, "HARD", 12), (14, 20, "SOFT", 0))
        self.assertEqual(stops(rows, [visit(13)], 20), [(13, "HARD", "SOFT", False)])

    def test_an_unknown_compound_is_null(self):
        rows = feed((1, 3, "SOFT", 0), (4, 5, "UNKNOWN", 0))
        self.assertEqual(stops(rows, [visit(3)], 5), [(3, "SOFT", None, False)])


class TyreFrameTest(unittest.TestCase):
    def test_the_tyre_changes_at_the_moment_the_set_is_fitted(self):
        fitted = [{"tyre": 1, "fitted": 0.0}, {"tyre": 3, "fitted": 2.4}, {"tyre": 2, "fitted": 4.0}]
        self.assertEqual(
            build_tyre_arrays({1: fitted, 44: []}, 5),
            {1: [1, 1, 1, 3, 2, 2], 44: [0, 0, 0, 0, 0, 0]},
        )


if __name__ == "__main__":
    unittest.main()
