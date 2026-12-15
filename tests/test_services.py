import unittest
from pydantic import ValidationError
from ai import main as m


class Services(unittest.TestCase):
    def test_model(self):
        self.assertEqual(len(m.forecast(m.History(history=[30]*12))['predictions']), 6)
        for seq in [[30]*11, [float('nan')]*12]:
            with self.assertRaises(ValidationError):
                m.History(history=seq)

    def test_only_prediction(self):
        self.assertEqual(set(m.app.openapi()["paths"]), {"/predict"})
