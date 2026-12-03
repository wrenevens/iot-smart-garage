"""Bước 3: học Ridge dự báo trực tiếp 6 khoảng nhiệt độ từ 12 khoảng quá khứ.

Chạy từ project: .venv/Scripts/python.exe scripts/train_model.py
Luồng: đọc dữ liệu -> baseline -> chọn alpha bằng validation -> đánh giá -> lưu.
Không fit lại trên validation/test; mô hình lưu đúng là mô hình được đánh giá.
"""

import hashlib
import json
from pathlib import Path
import platform
import sys

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler


ALPHAS = (0.01, 0.1, 1.0, 10.0, 100.0, 1000.0)
SPLITS = ("train", "validation", "test")
TIME_COLUMNS = ["history_start", "forecast_origin", "target_end"]


def validate_splits(frames, features, targets):
    """Dừng sớm khi CSV bị sửa sai hoặc các tập dùng chung quan sát."""
    seen_samples, seen_segments = set(), set()
    previous_end = None
    for name in SPLITS:
        frame = frames[name]
        if frame.empty or not np.isfinite(frame[features + targets].to_numpy(dtype=float)).all():
            raise ValueError(f"Tập {name} rỗng hoặc chứa số không hợp lệ.")
        if frame[TIME_COLUMNS + ["sample_id", "segment_id"]].isna().any().any():
            raise ValueError(f"Tập {name} thiếu thông tin thời gian hoặc ID.")
        if not frame["sample_id"].is_unique or seen_samples & set(frame["sample_id"]):
            raise ValueError("ID mẫu bị trùng trong hoặc giữa các tập.")
        if seen_segments & set(frame["segment_id"]):
            raise ValueError("Các tập dùng chung đoạn dữ liệu.")
        if not frame["forecast_origin"].is_monotonic_increasing:
            raise ValueError(f"Tập {name} chưa được sắp xếp theo thời gian.")
        if previous_end is not None and previous_end > frame["history_start"].min():
            raise ValueError("Các tập dùng chung khoảng thời gian quan sát.")
        if not (frame["forecast_origin"] - frame["history_start"]).eq(pd.Timedelta(minutes=60)).all():
            raise ValueError("Thời lượng đầu vào không đúng 60 phút.")
        if not (frame["target_end"] - frame["forecast_origin"]).eq(pd.Timedelta(minutes=30)).all():
            raise ValueError("Thời lượng mục tiêu không đúng 30 phút.")
        seen_samples.update(frame["sample_id"])
        seen_segments.update(frame["segment_id"])
        previous_end = frame["target_end"].max()


def load_data(directory):
    summary = json.loads((directory / "preparation_summary.json").read_text(encoding="utf-8"))
    contract = summary["contract"]
    features, targets = contract["features"], contract["targets"]
    expected_features = [f"temp_lag_{lag:02d}m" for lag in range(55, -1, -5)]
    expected_targets = [f"temp_next_{lead:02d}m" for lead in range(5, 31, 5)]
    if features != expected_features or targets != expected_targets or contract["step_minutes"] != 5:
        raise ValueError("Code này yêu cầu 12 khoảng đầu vào và 6 khoảng đầu ra, mỗi khoảng 5 phút.")
    frames = {
        name: pd.read_csv(directory / f"{name}.csv", parse_dates=TIME_COLUMNS)
        for name in SPLITS
    }
    validate_splits(frames, features, targets)
    for name, frame in frames.items():
        if len(frame) != summary["splits"][name]["samples"]:
            raise ValueError(f"Số dòng tập {name} không khớp báo cáo chuẩn bị dữ liệu.")
    return frames, summary


def persistence_predict(x, target_count):
    """Baseline: cả 6 khoảng tương lai đều bằng nhiệt độ khoảng gần nhất."""
    latest = x[["temp_lag_00m"]].to_numpy(dtype=float)
    return np.repeat(latest, target_count, axis=1)


def regression_metrics(actual, predicted):
    """MAE: độ lệch tuyệt đối trung bình; RMSE phạt sai số lớn mạnh hơn."""
    actual, predicted = np.asarray(actual, dtype=float), np.asarray(predicted, dtype=float)
    if actual.shape != predicted.shape or actual.ndim != 2 or actual.size == 0:
        raise ValueError("Kết quả dự báo và đáp án phải cùng kích thước (số mẫu, số mục tiêu).")
    if not np.isfinite(actual).all() or not np.isfinite(predicted).all():
        raise ValueError("Không thể đánh giá giá trị thiếu hoặc vô hạn.")
    error = predicted - actual
    return {
        "mae_c": float(np.abs(error).mean()),
        "rmse_c": float(np.sqrt(np.square(error).mean())),
        "mae_by_horizon_c": np.abs(error).mean(axis=0).tolist(),
        "rmse_by_horizon_c": np.sqrt(np.square(error).mean(axis=0)).tolist(),
    }


def select_ridge(x_train, y_train, x_validation, y_validation, alphas=ALPHAS):
    """Chỉ nhận train và validation, không nhận test để chọn alpha.

    Alpha điều khiển mức co nhỏ hệ số. Scaler và Ridge chỉ fit trên train.
    Ridge hỗ trợ nhiều đầu ra: mỗi khoảng tương lai có một bộ hệ số riêng.
    Tài liệu: https://scikit-learn.org/stable/modules/generated/sklearn.linear_model.Ridge.html
    """
    if not alphas or any(not np.isfinite(alpha) or alpha <= 0 for alpha in alphas):
        raise ValueError("Các alpha phải hữu hạn và lớn hơn 0.")
    trials = []
    best_model, best_score = None, float("inf")
    for alpha in sorted(set(alphas)):
        model = Pipeline([
            ("scaler", StandardScaler()),
            ("ridge", Ridge(alpha=alpha, solver="svd")),
        ])
        model.fit(x_train, y_train)
        predicted = model.predict(x_validation)
        score = regression_metrics(y_validation, predicted)["mae_c"]
        trials.append({"alpha": float(alpha), "validation_mae_c": score})
        if score < best_score:
            best_model, best_score = model, score
    return best_model, pd.DataFrame(trials)


def prediction_rows(frame, targets, ridge_prediction, baseline_prediction):
    """Bảng dài: mỗi dòng là một khoảng tương lai của một mẫu."""
    rows = []
    for index, sample in frame.iterrows():
        for column, target in enumerate(targets):
            horizon = (column + 1) * 5
            rows.append({
                "sample_id": sample["sample_id"],
                "segment_id": sample["segment_id"],
                "forecast_origin": sample["forecast_origin"],
                "horizon_minutes": horizon,
                "interval_start": sample["forecast_origin"] + pd.Timedelta(minutes=horizon - 5),
                "interval_end": sample["forecast_origin"] + pd.Timedelta(minutes=horizon),
                "actual_c": sample[target],
                "ridge_c": ridge_prediction[index, column],
                "persistence_c": baseline_prediction[index, column],
            })
    return pd.DataFrame(rows)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    root = Path(__file__).resolve().parents[1]
    directory = root / "data" / "processed"
    frames, preparation = load_data(directory)
    contract = preparation["contract"]
    features, targets = contract["features"], contract["targets"]
    train, validation = frames["train"], frames["validation"]

    model, trials = select_ridge(
        train[features], train[targets], validation[features], validation[targets]
    )
    best_alpha = float(model.named_steps["ridge"].alpha)
    print("=== CHỌN ALPHA BẰNG VALIDATION ===")
    print(trials.to_string(index=False))
    print(f"Alpha được chọn: {best_alpha:g}")

    report_directory = root / "reports" / "training"
    model_directory = root / "models"
    report_directory.mkdir(parents=True, exist_ok=True)
    model_directory.mkdir(parents=True, exist_ok=True)
    versions = {
        "python": platform.python_version(), "numpy": np.__version__,
        "pandas": pd.__version__, "scikit_learn": sklearn.__version__, "joblib": joblib.__version__,
    }
    report = {
        "model": "StandardScaler + multi-output Ridge (solver=svd)",
        "best_alpha": best_alpha,
        "alpha_candidates": list(ALPHAS),
        "selection_metric": "Minimum validation MAE, equal weighting across samples and six horizons.",
        "fitted_on": "train only; no refit on validation or test",
        "baseline": "Repeat temp_lag_00m for all six future intervals.",
        "versions": versions,
        "processed_file_sha256": {
            name: hashlib.sha256((directory / f"{name}.csv").read_bytes()).hexdigest()
            for name in SPLITS
        },
        "data_limitations": preparation["limitations"],
        "splits": {},
    }
    horizon_metrics = []
    print("\n=== KẾT QUẢ: SAI SỐ CÀNG NHỎ CÀNG TỐT (°C) ===")
    for name in SPLITS:
        frame = frames[name]
        predicted = model.predict(frame[features])
        baseline = persistence_predict(frame[features], len(targets))
        scores = {
            "ridge": regression_metrics(frame[targets], predicted),
            "persistence": regression_metrics(frame[targets], baseline),
        }
        report["splits"][name] = {"samples": len(frame), **scores}
        print(f"{name:10s} | Ridge MAE={scores['ridge']['mae_c']:.4f}, "
              f"RMSE={scores['ridge']['rmse_c']:.4f} | "
              f"Baseline MAE={scores['persistence']['mae_c']:.4f}, "
              f"RMSE={scores['persistence']['rmse_c']:.4f}")
        for model_name, metrics in scores.items():
            for index in range(len(targets)):
                horizon_metrics.append({
                    "split": name, "model": model_name, "horizon_minutes": (index + 1) * 5,
                    "mae_c": metrics["mae_by_horizon_c"][index],
                    "rmse_c": metrics["rmse_by_horizon_c"][index],
                })
        if name != "train":
            prediction_rows(frame, targets, predicted, baseline).to_csv(
                report_directory / f"{name}_predictions.csv", index=False,
                date_format="%Y-%m-%d %H:%M:%S",
            )

    validation_scores = report["splits"]["validation"]
    report["validation_winner"] = (
        "ridge" if validation_scores["ridge"]["mae_c"] < validation_scores["persistence"]["mae_c"]
        else "persistence"
    )
    report["note"] = "The saved artifact is Ridge, regardless of whether it beats persistence. No automatic deployment."
    trials.to_csv(report_directory / "alpha_search.csv", index=False)
    pd.DataFrame(horizon_metrics).to_csv(report_directory / "metrics_by_horizon.csv", index=False)
    (report_directory / "metrics.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8"
    )
    joblib.dump(model, model_directory / "ridge_temperature.joblib")
    metadata = {
        "best_alpha": best_alpha, "fitted_on": "train only", "versions": versions,
        "contract": contract, "source_sha256": preparation["source_sha256"],
        "processed_file_sha256": report["processed_file_sha256"],
    }
    (model_directory / "ridge_temperature_metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    # Bảo đảm file lưu nạp lại được và tạo đúng các dự báo vừa báo cáo.
    reloaded = joblib.load(model_directory / "ridge_temperature.joblib")
    np.testing.assert_allclose(
        reloaded.predict(validation[features]), model.predict(validation[features])
    )
    print(f"\nMô hình đã lưu và nạp lại thành công: {model_directory / 'ridge_temperature.joblib'}")
    print(f"Báo cáo: {report_directory}")
    print("Mô hình đầu ra là 6 giá trị theo khoảng 5 phút, không phải 30 giá trị từng phút.")


if __name__ == "__main__":
    main()
