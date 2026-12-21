import unittest

from export_race_data import data_warnings


def race(points, drivers):
    return {"track": {"points": points}, "drivers": drivers}


def driver(x, speed):
    return {"first": 0, "last": len(x) - 1, "x": x, "y": [0] * len(x), "speed": speed}


LOOP = [[i, i, 0] for i in range(10)]


class DataWarningTest(unittest.TestCase):
    def test_healthy_race_has_no_warning(self):
        self.assertEqual(data_warnings(race(LOOP, [driver(list(range(10)), [200] * 10)])), [])

    def test_stuck_track_steps(self):
        stuck = [[0, 0, z] for z in range(10)]
        self.assertEqual(data_warnings(race(stuck, [])), ["track-shape"])

    def test_car_frozen_while_reporting_speed(self):
        frozen = driver([0, 1, 2, 2, 2, 2, 6, 7, 8, 9], [200] * 10)
        self.assertEqual(data_warnings(race(LOOP, [frozen])), ["car-positions"])

    def test_parked_car_is_not_a_fault(self):
        parked = driver([0, 1, 2, 2, 2, 2, 2, 2, 2, 2], [200, 200, 0, 0, 0, 0, 0, 0, 0, 0])
        self.assertEqual(data_warnings(race(LOOP, [parked])), [])

    def test_driver_without_car_telemetry_is_skipped(self):
        blind = {"first": 0, "last": 9, "x": [0] * 10, "y": [0] * 10}
        self.assertEqual(data_warnings(race(LOOP, [blind])), [])


if __name__ == "__main__":
    unittest.main()
