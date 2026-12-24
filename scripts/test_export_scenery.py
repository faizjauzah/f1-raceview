import unittest

import numpy as np

from export_scenery import build_buildings, build_pit, building_height, densify, fit, inside, seat_heights

SQUARE = np.array([[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], dtype=float)
ROAD = densify(np.array([[-5000, 0], [5000, 0]], dtype=float), 50)


class SceneryTest(unittest.TestCase):
    def test_a_clearing_in_a_wood_has_no_trees(self):
        clearing = SQUARE * 0.2 + 40
        points = np.array([[10, 10], [50, 50], [150, 50]], dtype=float)
        self.assertEqual(inside(points, [SQUARE, clearing]).tolist(), [True, False, False])

    def test_the_pit_lane_is_the_usual_way_in_and_its_boxes_are_where_cars_stop(self):
        # In at 20 m/s from the track, three seconds stopped at 2 km along, and out again.
        x = [*range(-2000, 2001, 200), 2000, 2000, 2000, *range(2200, 8001, 200)]
        side = [0 if at < 600 or at > 3400 else 150 for at in x]
        races = [
            {
                "drivers": [{"code": "ANT", "x": x, "y": [y + wrong for y in side], "z": [7] * len(x)}],
                "pits": [{"driver": "ANT", "raceTime": 28, "laneDuration": 8}],
            }
            for wrong in (0, 0, 0, 0, 0, 5000)
        ]
        pit = build_pit(races, ROAD)
        for index in pit["boxes"]:
            x, y, z = pit["lane"][index]
            self.assertEqual(z, 7)
            self.assertAlmostEqual(x, 2000, delta=100)
            self.assertEqual(y, 150)
        for x, y, _ in (pit["lane"][0], pit["lane"][-1]):
            self.assertLess(y, 60)
            self.assertTrue(300 < x < 700 or 3300 < x < 3700, x)
        self.assertIsNone(build_pit(races[2:], ROAD))

    def test_seats_rise_away_from_the_track(self):
        self.assertEqual(seat_heights(SQUARE[:-1] + [0, 400], ROAD).tolist(), [0, 0, 1, 1])

    def test_fit_finds_where_the_track_lies_on_the_map(self):
        track = np.array([[0, 0], [9000, 0], [6000, 5000], [1000, 7000], [0, 0]], dtype=float)
        shift, error = fit(track, densify(track, 150) + [700, -400])
        self.assertLess(error, 100)
        self.assertLess(np.hypot(*(shift - [700, -400])), 100)

    def test_in_a_street_grid_the_mapped_circuit_decides_where_the_track_is(self):
        streets = [np.array([[at, -9000], [at, 9000]], dtype=float) for at in range(-9000, 9001, 1000)]
        grid = np.vstack([densify(street[:, axes], 150) for street in streets for axes in ([0, 1], [1, 0])])
        corners = [[0, 0], [4000, 0], [4000, 2000], [1000, 2000], [1000, 3000], [0, 3000], [0, 0]]
        track = np.array(corners, dtype=float)
        self.assertGreater(np.hypot(*(fit(track, grid)[0] - [3000, -2000])), 900)
        shift, error = fit(track, grid, densify(track, 150) + [3000, -2000])
        self.assertLess(error, 100)
        self.assertLess(np.hypot(*(shift - [3000, -2000])), 100)

    def test_building_heights_come_from_the_map_when_it_has_them(self):
        self.assertEqual(building_height({"height": "24.5 m", "building:levels": "3"}), 24.5)
        self.assertAlmostEqual(building_height({"height": "100'"}), 30.48)
        self.assertAlmostEqual(building_height({"building:levels": "10"}), 33)
        self.assertEqual(building_height({"height": "tall", "building": "yes"}), 7)
        self.assertEqual(building_height({"building": "stadium"}), 30)

    def test_only_buildings_beside_the_track_are_kept(self):
        def building(x, y, size=200, **tags):
            corners = np.array([[0, 0], [size / 2, 3], [size, 0], [size, size], [0, size], [0, 0]]) + [x, y]
            return {"tags": {"building": "yes", **tags}, "geometry": corners.tolist()}

        stand = np.array([[2000, 200], [2400, 200], [2400, 500], [2000, 500], [2000, 200]], dtype=float)
        found = [
            building(0, 300, height="50"),
            building(500, -100),  # over the road
            building(900, 300, size=50),  # a shed
            building(1200, 300, building="grandstand"),
            building(2100, 250),  # part of a grandstand
            building(0, 5000),  # too far away
            building(0, 5000, height="120"),  # part of the skyline
        ]
        kept = build_buildings(found, lambda nodes: np.array(nodes), ROAD, [stand])
        self.assertEqual([building["height"] for building in kept], [50, 120])
        self.assertEqual(kept[0]["outline"], [[0, 300], [200, 300], [200, 500], [0, 500]])


if __name__ == "__main__":
    unittest.main()
