"""Kiểm tra baseline, cách tính sai số và việc fit scaler trên train."""

from pathlib import Path
import tempfile
import unittest

import joblib
import numpy as np
import pandas as pd

from ai.training.train_model import persistence_predict, regression_metrics, select_ridge


class TrainingTests(unittest.TestCase):
    def test_baseline_repeats_only_the_most_recent_temperature(self):
        x = pd.DataFrame({"temp_lag_55m": [100, -100], "temp_lag_00m": [28, 31]})
        predicted = persistence_predict(x, 6)
        np.testing.assert_array_equal(predicted, [[28] * 6, [31] * 6])

    def test_metrics_on_known_errors(self):
        metrics = regression_metrics([[0, 0], [0, 0]], [[1, -1], [0, 2]])
        self.assertEqual(metrics["mae_c"], 1.0)
        self.assertAlmostEqual(metrics["rmse_c"], np.sqrt(1.5))
        np.testing.assert_array_equal(metrics["mae_by_horizon_c"], [0.5, 1.5])

    def test_metrics_reject_shape_mismatch_instead_of_broadcasting(self):
        with self.assertRaises(ValueError):
            regression_metrics(np.zeros((2, 6)), np.zeros((2, 1)))

    def test_scaler_sees_only_train_and_saved_model_keeps_six_outputs(self):
        random = np.random.default_rng(42)
        x_train = pd.DataFrame(random.normal(size=(80, 12)))
        x_validation = pd.DataFrame(random.normal(loc=3, size=(20, 12)))
        coefficients = random.normal(size=(12, 6))
        y_train = x_train.to_numpy() @ coefficients
        y_validation = x_validation.to_numpy() @ coefficients
        model, _ = select_ridge(x_train, y_train, x_validation, y_validation, alphas=(0.01, 1e6))
        np.testing.assert_allclose(model.named_steps["scaler"].mean_, x_train.mean().to_numpy())
        self.assertEqual(model.named_steps["scaler"].n_samples_seen_, len(x_train))
        self.assertEqual(model.named_steps["ridge"].alpha, 0.01)
        self.assertLess(regression_metrics(y_validation, model.predict(x_validation))["mae_c"], 0.1)
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "model.joblib"
            joblib.dump(model, path)
            restored = joblib.load(path)
            predicted = restored.predict(x_validation)
            self.assertEqual(predicted.shape, (20, 6))
            np.testing.assert_allclose(predicted, model.predict(x_validation))


if __name__ == "__main__":
    unittest.main()
