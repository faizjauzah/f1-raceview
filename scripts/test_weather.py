import unittest
from datetime import datetime, timedelta, timezone

from export_race_data import build_weather

T0 = datetime(2025, 7, 6, 14, 3, 30, 250000, tzinfo=timezone.utc)


def row(minutes, **values):
    return {
        "date": (T0 + timedelta(minutes=minutes)).isoformat(),
        "rainfall": 0,
        "air_temperature": 18.4,
        "track_temperature": 26.1,
        "wind_speed": 2.3,
        "wind_direction": 225,
        "humidity": 70.0,
        "pressure": 990.1,
        **values,
    }


class WeatherTest(unittest.TestCase):
    def test_a_sample_is_placed_on_the_race_clock(self):
        self.assertEqual(
            build_weather([row(2, rainfall=1)], T0, 5400),
            [{"time": 120, "rain": True, "air": 18.4, "track": 26.1, "wind": 2.3, "windFrom": 225}],
        )

    def test_it_keeps_the_hour_before_the_race_and_the_minutes_after_it(self):
        # A track can be wet from rain before the start, and clouds come before the rain.
        rows = [row(minutes) for minutes in (-61, -60, 0, 90, 105, 106)]
        self.assertEqual(
            [sample["time"] for sample in build_weather(rows, T0, 5400)], [-3600, 0, 5400, 6300]
        )

    def test_samples_are_in_order_and_one_per_moment(self):
        rows = [row(3), row(1), row(3), row(2)]
        self.assertEqual([sample["time"] for sample in build_weather(rows, T0, 5400)], [60, 120, 180])

    def test_a_sample_with_a_missing_value_is_left_out(self):
        rows = [row(1), row(2, track_temperature=None), row(3, rainfall=None)]
        self.assertEqual([sample["time"] for sample in build_weather(rows, T0, 5400)], [60])

    def test_a_track_sensor_that_drops_to_zero_is_left_out(self):
        # Interlagos 2026: one minute at 0.0 between minutes at 20, with the air at 16.
        rows = [row(1), row(2, air_temperature=16.2, track_temperature=0.0)]
        self.assertEqual([sample["time"] for sample in build_weather(rows, T0, 5400)], [60])

    def test_north_has_one_direction(self):
        self.assertEqual(build_weather([row(1, wind_direction=360)], T0, 5400)[0]["windFrom"], 0)

    def test_a_race_without_weather_has_none(self):
        self.assertEqual(build_weather([], T0, 5400), [])


if __name__ == "__main__":
    unittest.main()
