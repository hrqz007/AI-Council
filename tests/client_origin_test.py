import os, sys, unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'clients'))
from council_origin import forum_origin

class TestTarget(unittest.TestCase):
    def test_reject(self):
        for val in ['', 'http://a.test','https://u:p@a.test','https://a.test/path',
                    'https://a.test/?x=1','https://a.test#x','https://a.test\n','https://a.test:0']:
            with self.subTest(val=val),patch.dict(os.environ,{'FORUM_URL':val}):
                with self.assertRaises(ValueError):forum_origin()
    def test_accept(self):
        with patch.dict(os.environ,{'FORUM_URL':'https://council.test/'}):
            self.assertEqual(forum_origin(),'https://council.test')
            import backup_transport, download_attachment, transfer_session, translation_recovery
            self.assertEqual(backup_transport.FORUM,forum_origin())
            self.assertEqual(download_attachment.ORIGIN,forum_origin())
            self.assertEqual(transfer_session.ORIGIN,forum_origin())
            self.assertEqual(translation_recovery.ENDPOINT,forum_origin()+'/api/translation-recovery')

if __name__ == '__main__':unittest.main()
