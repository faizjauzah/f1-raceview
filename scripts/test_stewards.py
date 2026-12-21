import unittest
from datetime import datetime, timedelta, timezone

from export_race_data import build_fastest_laps, build_stewards, parse_steward_message

T0 = datetime(2025, 1, 1, tzinfo=timezone.utc)
DURATION = 300
CODES = {12: "ANT", 16: "LEC", 63: "RUS"}
LAPS = {d: [1 + i // 100 for i in range(DURATION + 1)] for d in CODES}
LOCATION = {d: {k: [d] * (DURATION + 1) for k in "xyz"} for d in CODES}


def message(seconds, text):
    return {"date": (T0 + timedelta(seconds=seconds)).isoformat(), "message": text}


def stewards(*rows):
    return build_stewards(list(rows), T0, DURATION, CODES, LAPS, LOCATION)


class StewardEntriesTest(unittest.TestCase):
    def test_entry_is_placed_at_its_race_time_on_the_first_drivers_car(self):
        [entry] = stewards(message(150.4, "FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 16 (LEC) - SPEEDING IN THE PIT LANE"))
        self.assertEqual(
            (entry["raceTime"], entry["lap"], entry["afterFlag"], entry["x"]),
            (150.4, 2, False, 16),
        )

    def test_decision_after_the_flag_gets_the_last_second(self):
        [entry] = stewards(message(900, "FIA STEWARDS: 10 SECOND TIME PENALTY FOR CAR 63 (RUS) - CAUSING A COLLISION"))
        self.assertEqual((entry["raceTime"], entry["afterFlag"]), (DURATION, True))

    def test_correction_replaces_the_previous_entry_of_its_kind(self):
        entries = stewards(
            message(100, "FIA STEWARDS: TURN 3 INCIDENT INVOLVING CARS 63 (RUS) AND 16 (LEC) UNDER INVESTIGATION - CAUSING A COLLISION"),
            message(160, "CORRECTION:: TURN 3 INCIDENT INVOLVING CARS 12 (ANT) AND 16 (LEC) UNDER INVESTIGATION - CAUSING A COLLISION"),
        )
        self.assertEqual([(e["drivers"], e["raceTime"]) for e in entries], [(["ANT", "LEC"], 160)])

    def test_update_replaces_the_entry_it_updates(self):
        entries = stewards(
            message(50, "FIA STEWARDS: INCIDENT INVOLVING CAR 63 (RUS) UNDER INVESTIGATION - UNSAFE RELEASE"),
            message(100, "FIA STEWARDS: INCIDENT INVOLVING CAR 16 (LEC) UNDER INVESTIGATION - CAUSING A COLLISION"),
            message(120, "FIA STEWARDS: UPDATE: TURN 17 INCIDENT INVOLVING CARS 12 (ANT) AND 16 (LEC) UNDER INVESTIGATION - CAUSING A COLLISION"),
        )
        self.assertEqual([e["drivers"] for e in entries], [["RUS"], ["ANT", "LEC"]])

    def test_correction_never_replaces_an_entry_about_other_drivers(self):
        entries = stewards(
            message(100, "FIA STEWARDS: INCIDENT INVOLVING CAR 63 (RUS) UNDER INVESTIGATION - UNSAFE RELEASE"),
            message(160, "CORRECTION:: INCIDENT INVOLVING CAR 16 (LEC) UNDER INVESTIGATION - CAUSING A COLLISION"),
        )
        self.assertEqual([e["drivers"] for e in entries], [["RUS"], ["LEC"]])

    def test_car_not_in_the_race_is_skipped(self):
        self.assertEqual(stewards(message(100, "FIA STEWARDS: DRIVE THROUGH PENALTY FOR CAR 1 (VER)")), [])


class StewardMessageTest(unittest.TestCase):
    def test_time_penalty_with_reason_and_trailing_clock(self):
        self.assertEqual(
            parse_steward_message(
                "FIA STEWARDS: 5 SECOND TIME PENALTY FOR CAR 23 (ALB) - REJOINING UNSAFELY (14:50:05)"
            ),
            {"kind": "penalty", "drivers": ["ALB"], "penalty": "time", "seconds": 5,
             "reason": "REJOINING UNSAFELY"},
        )

    def test_drive_through_has_no_seconds(self):
        entry = parse_steward_message(
            "FIA STEWARDS: DRIVE THROUGH PENALTY FOR CAR 11 (PER) - FALSE START - OUT OF POSITION (15:03:08)"
        )
        self.assertEqual(
            (entry["penalty"], entry["seconds"], entry["reason"]),
            ("drive-through", None, "FALSE START - OUT OF POSITION"),
        )

    def test_penalty_served_names_the_car(self):
        self.assertEqual(
            parse_steward_message(
                "FIA STEWARDS: PENALTY SERVED - 10 SECOND STOP/GO PENALTY FOR CAR 87 (BEA) - UNSAFE CONDITION"
            ),
            {"kind": "served", "drivers": ["BEA"], "penalty": "stop-go", "seconds": 10,
             "reason": "UNSAFE CONDITION"},
        )

    def test_two_car_incident_is_one_investigation_naming_both(self):
        self.assertEqual(
            parse_steward_message(
                "FIA STEWARDS: TURN 12 INCIDENT INVOLVING CARS 16 (LEC) AND 63 (RUS) UNDER INVESTIGATION - CAUSING A COLLISION"
            ),
            {"kind": "investigation", "drivers": ["LEC", "RUS"], "penalty": None, "seconds": None,
             "reason": "CAUSING A COLLISION"},
        )

    def test_investigation_outcomes(self):
        cases = {
            "FIA STEWARDS: INCIDENT INVOLVING CAR 10 (GAS) REVIEWED NO FURTHER INVESTIGATION - YELLOW FLAG INFRINGEMENT (17:01:36)": "no-further-investigation",
            "FIA STEWARDS: INCIDENT INVOLVING CAR 16 (LEC) NO FURTHER ACTION - YELLOW FLAG INFRINGEMENT (15:58:37)": "no-further-investigation",
            "FIA STEWARDS: PIT ENTRY INCIDENT INVOLVING CAR 44 (HAM) WILL BE INVESTIGATED AFTER THE RACE - YELLOW FLAG INFRINGEMENT": "after-race",
        }
        for message, kind in cases.items():
            self.assertEqual(parse_steward_message(message)["kind"], kind, message)

    def test_incident_without_a_reason(self):
        entry = parse_steward_message(
            "FIA STEWARDS: TURN 1 INCIDENT INVOLVING CARS 55 (SAI) AND 30 (LAW) UNDER INVESTIGATION"
        )
        self.assertEqual((entry["drivers"], entry["reason"]), (["SAI", "LAW"], None))

    def test_three_car_incident_names_every_driver(self):
        entry = parse_steward_message(
            "FIA STEWARDS: TURN 1 INCIDENT INVOLVING CARS 1 (NOR), 10 (GAS) AND 43 (COL) UNDER INVESTIGATION - CAUSING A COLLISION (16:11:31)"
        )
        self.assertEqual(entry["drivers"], ["NOR", "GAS", "COL"])

    def test_correction_and_update_prefixes(self):
        corrected = parse_steward_message(
            "CORRECTION:: TURN 3 INCIDENT INVOLVING CARS 12 (ANT) AND 16 (LEC) UNDER INVESTIGATION - CAUSING A COLLISION"
        )
        self.assertEqual((corrected["kind"], corrected["drivers"]), ("investigation", ["ANT", "LEC"]))
        updated = parse_steward_message(
            "FIA STEWARDS: UPDATE: TURN 17 INCIDENT INVOLVING CARS 30 (LAW) AND 10 (GAS) UNDER INVESTIGATION - CAUSING A COLLISION"
        )
        self.assertEqual(updated["drivers"], ["LAW", "GAS"])

    def test_noise_and_unknown_messages_are_skipped(self):
        for message in (
            "FIA STEWARDS: INCIDENT INVOLVING CAR 4 (NOR) NOTED - FAILING TO FOLLOW RACE DIRECTORS INSTRUCTIONS - MAXIMUM DELTA TIME",
            "FIA STEWARDS: REPRIMAND (DRIVING) FOR CAR 23 (ALB) - STARTING PROCEDURE INFRINGEMENT",
            "FIA STEWARDS: WARNING FOR CAR 5 (BOR) - MOVING UNDER BRAKING (16:19:05)",
            "BLACK AND WHITE FLAG FOR CAR 44 (HAM) - TRACK LIMITS",
            "FIA STEWARDS: LAP 1 TURN 1 INCIDENT REVIEWED NO FURTHER INVESTIGATION",
            "FIA STEWARDS: TIME PENALTY FOR CAR 23 (ALB)",
            # Race director messages carry no stewards' decision.
            "TURN 8 INCIDENT INVOLVING CARS 87 (BEA) AND 30 (LAW) NOTED",
            "INCIDENT INVOLVING CAR 18 (STR) UNDER INVESTIGATION",
        ):
            self.assertIsNone(parse_steward_message(message), message)


def lap(driver, number, end, duration):
    start = T0 + timedelta(seconds=end - (duration or 0))
    return {"driver_number": driver, "lap_number": number, "date_start": start.isoformat(),
            "lap_duration": duration}


class FastestLapTest(unittest.TestCase):
    def test_only_the_moments_the_record_is_beaten(self):
        laps = [
            lap(16, 1, 95, None),
            lap(16, 2, 100, 95.123),
            lap(63, 2, 101, 96.0),
            lap(63, 3, 197, 94.5),
            lap(16, 3, 199, 94.5),
        ]
        self.assertEqual(
            [(e["driver"], e["lap"], e["lapTime"], e["raceTime"]) for e in build_fastest_laps(laps, T0, DURATION, CODES, LOCATION)],
            [("LEC", 2, 95.123, 100), ("RUS", 3, 94.5, 197)],
        )

    def test_a_lap_finished_after_the_flag_gets_the_last_second(self):
        [entry] = build_fastest_laps([lap(12, 3, 360, 90.0)], T0, DURATION, CODES, LOCATION)
        self.assertEqual(entry["raceTime"], DURATION)


if __name__ == "__main__":
    unittest.main()
