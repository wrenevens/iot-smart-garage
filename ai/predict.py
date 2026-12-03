"""Hàm dự báo để gọi từ route POST /predict của FastAPI."""
import json
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np
import pandas as pd


@lru_cache(maxsize=1)
def load_forecaster():
    directory = Path(__file__).resolve().parent / "model"
    metadata = json.loads((directory / "ridge_temperature_metadata.json").read_text(encoding="utf-8"))
    return joblib.load(directory / "ridge_temperature.joblib"), metadata["contract"]["features"]


def predict(history):
    """Nhận 12 trung vị 5 phút từ cũ đến mới, trả 6 nhiệt độ cho 30 phút tới."""
    model, columns = load_forecaster()
    values = np.asarray(history, dtype=float)
    if values.shape != (len(columns),) or not np.isfinite(values).all():
        raise ValueError("Cần 12 giá trị nhiệt độ hữu hạn theo thứ tự từ cũ đến mới.")
    frame = pd.DataFrame([values], columns=columns)
    return model.predict(frame)[0].tolist()
