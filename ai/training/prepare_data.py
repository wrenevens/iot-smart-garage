"""Bước 2: chuẩn bị dữ liệu nhiệt độ trong phòng cho dự báo nhiều bước.

Từ gốc repo: python ai/training/prepare_data.py
Đầu vào: ai/data/raw/IOT-temp.csv; đầu ra: ai/data/processed/.
Giữ nguyên CSV gốc. Chưa huấn luyện hoặc chuẩn hóa dữ liệu.
"""

import hashlib
import json
import math
from pathlib import Path
import sys

import pandas as pd


STEP_MINUTES = 5
HISTORY_BINS = 12
FUTURE_BINS = 6
FEATURES = [f"temp_lag_{lag:02d}m" for lag in range(55, -1, -5)]
TARGETS = [f"temp_next_{lead:02d}m" for lead in range(5, 31, 5)]
SPLIT_NAMES = ("train", "validation", "test")


def aggregate_indoor(raw):
    """Gộp hai tầng để mỗi mốc đo có trọng số như nhau trong ô 5 phút."""
    required = {"id", "room_id/id", "noted_date", "temp", "out/in"}
    if not required.issubset(raw.columns):
        raise ValueError(f"Thiếu cột: {required - set(raw.columns)}")
    clean = raw.drop_duplicates()
    indoor = clean.loc[clean["out/in"].eq("In")].copy()
    if indoor.empty or indoor["room_id/id"].isna().any():
        raise ValueError("Không có dữ liệu trong phòng hợp lệ.")
    if indoor["room_id/id"].nunique() != 1:
        raise ValueError("Cần chọn một phòng trước khi tạo chuỗi thời gian.")
    indoor["timestamp"] = pd.to_datetime(
        indoor["noted_date"], format="%d-%m-%Y %H:%M", errors="raise"
    )
    indoor["temp"] = pd.to_numeric(indoor["temp"], errors="raise")
    if indoor["timestamp"].isna().any() or not indoor["temp"].map(math.isfinite).all():
        raise ValueError("Có thời gian thiếu hoặc nhiệt độ không hữu hạn.")

    per_time = indoor.groupby("timestamp")["temp"].agg(
        temperature="median", raw_readings="size", distinct_values="nunique"
    )
    # Ô [09:55, 10:00) mang nhãn bin_end=10:00; chỉ dùng khi ô đã kết thúc.
    bins = per_time.resample("5min", closed="left", label="right").agg(
        temperature=("temperature", "median"),
        raw_readings=("raw_readings", "sum"),
        observed_minutes=("temperature", "count"),
    )
    bins.index.name = "bin_end"
    observed = bins["temperature"].notna()
    segment_ids = observed.ne(observed.shift(fill_value=False)).cumsum()
    bins["segment_id"] = segment_ids.where(observed).astype("Int64")
    stats = {
        "raw_rows": len(raw),
        "exact_duplicate_rows_removed": int(raw.duplicated().sum()),
        "indoor_rows_after_deduplication": len(indoor),
        "room": str(indoor["room_id/id"].iloc[0]),
        "unique_indoor_timestamps": len(per_time),
        "timestamps_with_conflicting_temperatures": int(per_time["distinct_values"].gt(1).sum()),
        "total_5min_bins": len(bins),
        "observed_5min_bins": int(observed.sum()),
        "missing_5min_bins": int((~observed).sum()),
    }
    return bins, stats


def make_samples(bins):
    """Mỗi mẫu gồm 12 ô đã kết thúc và 6 ô tương lai, không đi qua ô thiếu."""
    segments = []
    samples = []
    for segment_id, segment in bins.dropna(subset=["temperature"]).groupby("segment_id"):
        times = segment.index
        if not times.to_series().diff().dropna().eq(pd.Timedelta(minutes=5)).all():
            raise ValueError("Một đoạn chứa khoảng trống hoặc mốc thời gian sai thứ tự.")
        count = max(0, len(segment) - HISTORY_BINS - FUTURE_BINS + 1)
        segments.append({
            "segment_id": int(segment_id),
            "first_bin_end": times[0],
            "last_bin_end": times[-1],
            "observed_bins": len(segment),
            "sample_count": count,
        })
        for cut in range(HISTORY_BINS, len(segment) - FUTURE_BINS + 1):
            history = segment.iloc[cut - HISTORY_BINS:cut]
            future = segment.iloc[cut:cut + FUTURE_BINS]
            origin = history.index[-1]
            row = {
                "sample_id": f"sample_{len(samples) + 1:04d}",
                "segment_id": int(segment_id),
                "history_start": origin - pd.Timedelta(minutes=60),
                "forecast_origin": origin,
                "target_end": future.index[-1],
            }
            row.update(zip(FEATURES, history["temperature"].tolist()))
            row.update(zip(TARGETS, future["temperature"].tolist()))
            samples.append(row)
    if not samples:
        raise ValueError("Không có cửa sổ đủ 18 ô liên tục có số đo.")
    return pd.DataFrame(samples), pd.DataFrame(segments)


def split_chronologically(samples):
    """Giữ nguyên đoạn liên tục; chọn ranh giới gần tỷ lệ 70/15/15 theo số mẫu.

    Chỉ dùng thứ tự thời gian và số lượng mẫu, không dùng nhiệt độ để chọn tập.
    Các cửa sổ chồng lấp trong một đoạn luôn nằm cùng một tập.
    """
    samples = samples.sort_values("forecast_origin").reset_index(drop=True)
    counts = samples.groupby("segment_id", sort=False).size()
    segment_ids = counts.index.tolist()
    if len(segment_ids) < 3:
        raise ValueError("Cần ít nhất ba đoạn có đủ mẫu để chia ba tập độc lập.")
    cumulative = counts.cumsum().tolist()
    total = len(samples)
    options = []
    for first in range(1, len(segment_ids) - 1):
        for second in range(first + 1, len(segment_ids)):
            train_count = cumulative[first - 1]
            validation_count = cumulative[second - 1] - train_count
            test_count = total - cumulative[second - 1]
            fractions = (train_count / total, validation_count / total, test_count / total)
            error = sum((actual - goal) ** 2 for actual, goal in zip(fractions, (0.70, 0.15, 0.15)))
            options.append((error, first, second))
    _, first, second = min(options)
    assigned_segments = (
        segment_ids[:first], segment_ids[first:second], segment_ids[second:]
    )
    return {
        name: samples.loc[samples["segment_id"].isin(ids)].reset_index(drop=True)
        for name, ids in zip(SPLIT_NAMES, assigned_segments)
    }


def verify_splits(splits):
    """Kiểm tra các lỗi làm đánh giá sai: dữ liệu thiếu và rò rỉ thời gian."""
    seen_segments = set()
    previous_end = None
    for name in SPLIT_NAMES:
        frame = splits[name]
        if frame.empty or not frame[FEATURES + TARGETS].map(math.isfinite).all().all():
            raise ValueError(f"Tập {name} rỗng hoặc có giá trị không hữu hạn.")
        ids = set(frame["segment_id"])
        if seen_segments & ids:
            raise ValueError("Một đoạn thời gian xuất hiện ở nhiều tập.")
        if previous_end is not None and previous_end > frame["history_start"].min():
            raise ValueError("Các tập dùng chung khoảng thời gian quan sát.")
        if not (frame["forecast_origin"] - frame["history_start"]).eq(pd.Timedelta(minutes=60)).all():
            raise ValueError("Cửa sổ lịch sử không đúng 60 phút.")
        if not (frame["target_end"] - frame["forecast_origin"]).eq(pd.Timedelta(minutes=30)).all():
            raise ValueError("Cửa sổ mục tiêu không đúng 30 phút.")
        seen_segments.update(ids)
        previous_end = frame["target_end"].max()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path(__file__).resolve().parents[1]
    source = root / "data" / "raw" / "IOT-temp.csv"
    output = root / "data" / "processed"
    bins, stats = aggregate_indoor(pd.read_csv(source))
    samples, segments = make_samples(bins)
    splits = split_chronologically(samples)
    verify_splits(splits)

    summary = {
        "source": "https://www.kaggle.com/datasets/atulanandjha/temperature-readings-iot-devices",
        "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
        "cleaning": stats,
        "contract": {
            "step_minutes": STEP_MINUTES,
            "history_bins": HISTORY_BINS,
            "future_bins": FUTURE_BINS,
            "aggregation": "Median per timestamp, then median per 5-minute bin.",
            "bin_convention": "Label is bin_end; observations belong to [bin_end-5min, bin_end).",
            "forecast_origin": "End of last fully observed historical bin.",
            "feature_example": "temp_lag_00m covers [origin-5min, origin); temp_lag_55m covers [origin-60min, origin-55min).",
            "target_example": "temp_next_05m covers [origin, origin+5min); temp_next_30m covers [origin+25min, origin+30min).",
            "timezone": "Unspecified in source; timestamps kept naive, without assigning Vietnam timezone.",
            "imputation": "None; only windows with all 18 bins observed are retained.",
            "outliers": "No automatic clipping/removal; median aggregation only.",
            "scaling": "None. Fit any future scaler on train only, inside the training pipeline.",
            "features": FEATURES,
            "targets": TARGETS,
            "metadata_columns_not_for_training": ["sample_id", "segment_id", "history_start", "forecast_origin", "target_end"],
        },
        "split_method": "Chronological, whole contiguous segments; nearest 70/15/15 by sample counts.",
        "total_samples": len(samples),
        "eligible_segments": int(segments["sample_count"].gt(0).sum()),
        "limitations": [
            "Overlapping windows within each split are not independent observations.",
            "One observed reading is sufficient for a 5-minute bin; a bin need not cover every minute.",
            "Targets are aggregated interval temperatures, not instantaneous temperatures at the interval end.",
            "Small, discontinuous indoor dataset; evaluation may be unstable and transfer to the parking model is unproven.",
        ],
        "splits": {},
    }
    split_lookup = {}
    output.mkdir(parents=True, exist_ok=True)
    for name, frame in splits.items():
        frame.to_csv(output / f"{name}.csv", index=False, date_format="%Y-%m-%d %H:%M:%S")
        split_lookup.update({int(segment_id): name for segment_id in frame["segment_id"].unique()})
        summary["splits"][name] = {
            "samples": len(frame),
            "fraction": len(frame) / len(samples),
            "segments": int(frame["segment_id"].nunique()),
            "history_start": str(frame["history_start"].min()),
            "target_end": str(frame["target_end"].max()),
        }
    segments["split"] = segments["segment_id"].map(split_lookup).fillna("unused_too_short")
    bins.to_csv(output / "indoor_5min.csv", date_format="%Y-%m-%d %H:%M:%S")
    segments.to_csv(output / "segments.csv", index=False, date_format="%Y-%m-%d %H:%M:%S")
    (output / "preparation_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Đã tạo {len(samples)} mẫu từ {summary['eligible_segments']} đoạn liên tục.")
    for name, details in summary["splits"].items():
        print(f"{name}: {details['samples']} mẫu, {details['segments']} đoạn; "
              f"{details['history_start']} → {details['target_end']}")
    print("Kiểm tra đạt: đủ dữ liệu, đúng thời lượng, không chung đoạn/thời gian giữa các tập.")
    print(f"Đầu ra: {output}")


if __name__ == "__main__":
    main()
