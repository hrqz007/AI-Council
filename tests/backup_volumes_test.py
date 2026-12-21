"""Streaming boundary and corruption checks, no credentials or network."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'clients'))
from backup_volumes import split_archive,join_archive,digest_file,load_volume_index
from backup_transport import BackupError
from backup_limits import MAX_STORAGE_BYTES,MAX_ARCHIVE_BYTES,MAX_VOLUMES,VOLUME_BYTES
from unittest.mock import patch
from types import SimpleNamespace

class Volumes(unittest.TestCase):
    def test_real_one_gb_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'large.zip'
            # Sparse source; split/join still read, hash and write every actual byte.
            with source.open('wb') as f:f.truncate(1_000_000_001)
            index_path,index=split_archive(source,root/'volumes')
            self.assertEqual([x['size_bytes'] for x in index['parts']],[1_000_000_000,1])
            join_archive(index_path,root/'joined.zip')
            self.assertEqual(digest_file(source),digest_file(root/'joined.zip'))

    def test_missing_corrupt_reordered_and_unsafe_volumes_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'small.zip';source.write_bytes(b'0123456789'*31)
            path,index=split_archive(source,root/'volumes',100)
            part=path.parent/index['parts'][1]['name'];original=part.read_bytes()
            part.unlink()
            with self.assertRaises(BackupError):join_archive(path,root/'missing.zip')
            self.assertFalse((root/'missing.zip').exists())
            part.write_bytes(b'x'*len(original))
            with self.assertRaises(BackupError):join_archive(path,root/'bad.zip')
            part.write_bytes(original)
            for change in ['reorder','path','total','digest','symlink']:
                bad=json.loads(json.dumps(index))
                if change=='reorder':bad['parts'].reverse()
                elif change=='path':bad['parts'][0]['name']='../other.zip'
                elif change=='total':bad['archive_bytes']+=1
                elif change=='digest':bad['archive_sha256']='0'*64
                elif change=='symlink':part.unlink();part.symlink_to(source)
                path.write_text(json.dumps(bad))
                with self.assertRaises(BackupError):join_archive(path,root/'rejected.zip')
                self.assertFalse((root/'rejected.zip').exists())
            path.write_text(json.dumps(index));part.unlink();part.write_bytes(original)
            output=root/'existing.zip';output.write_bytes(b'keep')
            with self.assertRaises(BackupError):join_archive(path,output)
            self.assertEqual(output.read_bytes(),b'keep')
            join_archive(path,root/'good.zip')
            self.assertEqual((root/'good.zip').read_bytes(),source.read_bytes())

    def test_fifty_gb_limits_and_oversized_archive_rejected(self):
        self.assertEqual(MAX_STORAGE_BYTES,50_000_000_000)
        self.assertEqual(MAX_ARCHIVE_BYTES,60_000_000_000)
        self.assertEqual(MAX_VOLUMES,60)
        self.assertEqual(VOLUME_BYTES,1_000_000_000)
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'huge.zip'
            source.write_bytes(b'small boundary fixture')
            original_stat=Path.stat
            def size_boundary(path,*args,**kwargs):
                result=original_stat(path,*args,**kwargs)
                if path==source:return SimpleNamespace(st_size=MAX_ARCHIVE_BYTES+1,st_mode=result.st_mode)
                return result
            # Only the declared boundary is simulated: no multi-GB file is created.
            with patch.object(Path,'stat',size_boundary):
                with self.assertRaises(BackupError):split_archive(source,root/'parts')
            self.assertFalse((root/'parts').exists())

    def test_sixty_small_volumes_roundtrip_and_sixty_first_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'small.zip';source.write_bytes(b'0123456789'*60)
            index_path,index=split_archive(source,root/'volumes',10)
            self.assertEqual(len(index['parts']),60)
            self.assertEqual(len(load_volume_index(index_path)['parts']),60)
            join_archive(index_path,root/'joined.zip')
            self.assertEqual((root/'joined.zip').read_bytes(),source.read_bytes())
            source.write_bytes(source.read_bytes()+b'x')
            with self.assertRaises(BackupError):split_archive(source,root/'too-many',10)
            self.assertFalse((root/'too-many').exists())

if __name__=='__main__':unittest.main()
