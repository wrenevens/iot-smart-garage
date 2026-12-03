"""Buoc 1: khao sat du lieu goc, chua noi suy hay huan luyen mo hinh.

Chay tu thu muc project: python scripts/inspect_dataset.py
"""

from pathlib import Path
import sys

import pandas as pd


def consecutive_lengths(timestamps, frequency):
    """Dem so moc lien tiep; khoang trong se bat dau mot doan moi."""
    times = pd.Series(timestamps.sort_values())
    segment_ids = times.diff().ne(pd.Timedelta(frequency)).cumsum()
    return segment_ids.value_counts()


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path(__file__).resolve().parents[1]
    data = pd.read_csv(root / "data" / "raw" / "IOT-temp.csv")

    print("=== 1. CẤU TRÚC DỮ LIỆU ===")
    print(f"Số dòng: {len(data):,}; số cột: {len(data.columns)}")
    print(data.head().to_string(index=False))
    print("\nKiểu dữ liệu:")
    print(data.dtypes.to_string())
    print("\nSố ô thiếu theo cột:")
    print(data.isna().sum().to_string())
    print(f"Dòng trùng hoàn toàn: {data.duplicated().sum()}")
    print(f"ID bị lặp: {data['id'].duplicated().sum()}")
    print("\nCác phòng:")
    print(data["room_id/id"].value_counts().to_string())

    # Ghi rõ định dạng để không nhầm ngày-tháng với tháng-ngày.
    data["timestamp"] = pd.to_datetime(
        data["noted_date"], format="%d-%m-%Y %H:%M", errors="coerce"
    )
    invalid_dates = data["timestamp"].isna().sum()
    print(f"\nThời gian không đọc được: {invalid_dates}")
    if invalid_dates:
        raise ValueError("Cần kiểm tra thời gian lỗi trước khi phân tích tiếp.")

    # Hai vị trí đo được phân tích riêng, không ghép thành một chuỗi.
    for (room, location), group in data.groupby(["room_id/id", "out/in"]):
        print(f"\n=== 2. NHÓM {room} / {location} ===")
        times = pd.DatetimeIndex(group["timestamp"].unique()).sort_values()
        gaps = times.to_series().diff().dropna().dt.total_seconds() / 60
        print(f"Số dòng: {len(group):,}; mốc thời gian khác nhau: {len(times):,}")
        print(f"Từ {times.min()} đến {times.max()}")
        print("Nhiệt độ (trên các dòng gốc, chưa gộp theo thời gian):")
        print(group["temp"].describe().round(2).to_string())
        print(f"Khoảng cách trung vị giữa hai mốc đo: {gaps.median():g} phút")
        print(f"Khoảng trống lớn nhất: {gaps.max():g} phút")
        conflicts = group.groupby("timestamp")["temp"].nunique().gt(1).sum()
        print(f"Số mốc có nhiều giá trị nhiệt độ khác nhau: {conflicts:,}")

        # Chỉ đếm các mốc/ô thời gian có số đo thật; không điền ô thiếu.
        # Với 5 phút/ô: 12 ô lịch sử + 6 ô tương lai = 18 ô liên tục.
        for minutes in (1, 5):
            observed_bins = times.floor(f"{minutes}min").unique()
            lengths = consecutive_lengths(observed_bins, f"{minutes}min")
            required_bins = (60 + 30) // minutes
            windows = int((lengths - required_bins + 1).clip(lower=0).sum())
            print(
                f"Độ phân giải {minutes} phút: "
                f"đoạn dài nhất {int(lengths.max())} ô; "
                f"{windows:,} cửa sổ đủ 60 phút lịch sử + 30 phút tương lai."
            )

    print("\nLưu ý: cửa sổ có thể chồng lấp, không phải các mẫu độc lập.")
    print("Có số đo trong ô 5 phút không có nghĩa cả 5 phút đều được đo.")
    print("Chưa gộp nhiệt độ, loại ngoại lệ, điền dữ liệu thiếu hay training.")


if __name__ == "__main__":
    main()
