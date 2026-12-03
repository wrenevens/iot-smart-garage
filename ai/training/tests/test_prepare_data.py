"""Các trường hợp nhỏ để phát hiện lệch nhãn và rò rỉ qua khoảng trống."""

import unittest

import pandas as pd

from ai.training.prepare_data import (
    FEATURES, TARGETS, aggregate_indoor, make_samples,
    split_chronologically, verify_splits,
)


def raw_rows(times, temperatures):
    return pd.DataFrame({
        "id": [f"id_{i}" for i in range(len(times))],
        "room_id/id": "Room Admin",
        "noted_date": pd.DatetimeIndex(times).strftime("%d-%m-%Y %H:%M"),
        "temp": temperatures,
        "out/in": "In",
    })


class PreparationTests(unittest.TestCase):
    def test_equal_weight_per_timestamp_and_right_bin_boundary(self):
        raw = raw_rows(
            ["2020-01-01 10:00", "2020-01-01 10:00", "2020-01-01 10:01", "2020-01-01 10:05"],
            [10, 10, 30, 50],
        )
        bins, _ = aggregate_indoor(raw)
        self.assertEqual(bins.loc["2020-01-01 10:05", "temperature"], 20)
        self.assertEqual(bins.loc["2020-01-01 10:10", "temperature"], 50)

    def test_future_labels_are_strictly_after_the_last_input(self):
        raw = raw_rows(pd.date_range("2020-01-01", periods=20, freq="5min"), range(20))
        samples, _ = make_samples(aggregate_indoor(raw)[0])
        self.assertEqual(len(samples), 3)
        first = samples.iloc[0]
        self.assertEqual(first[FEATURES].tolist(), list(range(12)))
        self.assertEqual(first[TARGETS].tolist(), list(range(12, 18)))
        self.assertEqual(first["forecast_origin"], pd.Timestamp("2020-01-01 01:00"))
        self.assertEqual(first["target_end"], pd.Timestamp("2020-01-01 01:30"))

    def test_missing_bin_never_becomes_a_label_or_a_bridge(self):
        times = pd.date_range("2020-01-01", periods=36, freq="5min")
        keep = [i for i in range(36) if i != 17]
        bins, _ = aggregate_indoor(raw_rows(times[keep], keep))
        samples, _ = make_samples(bins)
        self.assertEqual(int(bins["temperature"].isna().sum()), 1)
        self.assertEqual(len(samples), 1)
        self.assertEqual(samples.iloc[0][FEATURES].tolist(), list(range(18, 30)))
        self.assertEqual(samples.iloc[0][TARGETS].tolist(), list(range(30, 36)))

    def test_split_keeps_overlapping_windows_in_the_same_set(self):
        times = pd.DatetimeIndex([
            time
            for day in range(1, 6)
            for time in pd.date_range(f"2020-01-{day:02d}", periods=25, freq="5min")
        ])
        samples, _ = make_samples(aggregate_indoor(raw_rows(times, range(len(times))))[0])
        splits = split_chronologically(samples)
        verify_splits(splits)
        assignment = pd.concat([frame.assign(split=name) for name, frame in splits.items()])
        self.assertTrue(assignment.groupby("segment_id")["split"].nunique().eq(1).all())
        self.assertEqual(sum(len(frame) for frame in splits.values()), len(samples))

    def test_validation_rejects_shared_segments(self):
        times = pd.date_range("2020-01-01", periods=20, freq="5min")
        samples, _ = make_samples(aggregate_indoor(raw_rows(times, range(20)))[0])
        with self.assertRaises(ValueError):
            verify_splits({name: samples.copy() for name in ("train", "validation", "test")})


if __name__ == "__main__":
    unittest.main()
