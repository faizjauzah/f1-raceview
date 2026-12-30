import unittest

from export_race_data import read_gmt_offset


class GmtOffsetTest(unittest.TestCase):
    def test_a_circuit_east_of_greenwich_is_ahead(self):
        self.assertEqual(read_gmt_offset("08:00:00"), 28800)

    def test_a_circuit_west_of_greenwich_is_behind(self):
        self.assertEqual(read_gmt_offset("-08:00:00"), -28800)

    def test_minutes_count_in_the_direction_of_the_sign(self):
        self.assertEqual(read_gmt_offset("05:30:00"), 19800)
        self.assertEqual(read_gmt_offset("-03:30:00"), -12600)

    def test_greenwich_itself_is_an_offset(self):
        self.assertEqual(read_gmt_offset("00:00:00"), 0)

    def test_a_missing_or_unreadable_offset_is_refused(self):
        for value in (None, "", "Europe/London", "8"):
            with self.subTest(value), self.assertRaisesRegex(RuntimeError, "GMT offset"):
                read_gmt_offset(value)


if __name__ == "__main__":
    unittest.main()
