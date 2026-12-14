import os
import unittest
from unittest.mock import patch
from pydantic import ValidationError
from fastapi import HTTPException
from ai import main as m


class Services(unittest.TestCase):
    def test_model(self):
        self.assertEqual(len(m.forecast(m.History(history=[30]*12))['predictions']), 6)
        for seq in [[30]*11, [float('nan')]*12]:
            with self.assertRaises(ValidationError):
                m.History(history=seq)

    def test_token(self):
        with self.assertRaises(HTTPException):
            m.internal("")

    def test_alert(self):
        with patch.object(m, 'hot', False), patch.object(m, 'notify', return_value=True) as notify, patch.object(m, 'insert', return_value=1) as insert:
            for t in [38, 39, 40, 38, 39]:
                self.assertTrue(m.environment(m.Measurement(temp=t, hum=70))['stored'])
            self.assertEqual(notify.call_count, 2)
            self.assertEqual(insert.call_count, 7)

    def test_offline(self):
        with patch.object(m,'hot',False), patch.object(m,'insert',side_effect=OSError), patch.object(m,'notify',return_value=False):
            result=m.environment(m.Measurement(temp=39,hum=60))
            self.assertFalse(result['stored'])
            self.assertFalse(result['alert']['sent'])

    def test_users(self):
        users=[dict(email='a@example.com',email_confirmed_at='ok'),dict(email='b@example.com')]
        with patch.object(m,'api',return_value={'users':users}):
            self.assertEqual(m.registered(), ['a@example.com'])

    def test_mail(self):
        with patch.dict(os.environ,GMAIL_USER='test',GMAIL_APP_PASSWORD='test'), patch.object(m,'send_mail') as send, patch.object(m,'registered',return_value=['a@example.com','b@example.com']), patch.object(m,'read_day',return_value=[dict(temp=30,hum=60),dict(temp=40,hum=80)]), patch.object(m,'insert',return_value=1):
            result=m.daily_report()
            self.assertTrue(result['sent'])
            self.assertIn('35.0',result['text'])
            self.assertIn('1 mẫu',result['text'])
            self.assertEqual(send.call_count,2)
            self.assertNotEqual(send.call_args_list[0].args[0],send.call_args_list[1].args[0])
