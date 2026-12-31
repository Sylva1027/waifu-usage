"""Bridge for audits that digest a file and subsequently pass its path to numpy.fromfile."""
import atexit
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

class ProofFolder:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.parent = self.folder.parent
        self.worker = None
        self.temp = None
        self.recent = {}
        atexit.register(self.close)

    def close(self):
        if self.worker:
            worker, self.worker = self.worker, None
            worker.stdin.close()
            worker.stdout.close()
            try:
                worker.wait(3)
            except subprocess.TimeoutExpired:
                worker.terminate()
                worker.wait()
        self.recent.clear()
        if self.temp:
            self.temp.cleanup()
            self.temp = None

    def __truediv__(self, name):
        if not str(name).endswith('.bin'):
            return self.folder / name
        if not re.fullmatch(r'[a-z0-9-]{1,56}-\d{3,5}\.bin',name):
            raise ValueError('Invalid chunk')
        if name in self.recent:
            return self.recent[name]
        base = Path(os.environ['WAIFU_OUTPUT_ROOT'])
        if base.drive != 'E:' or base.resolve() != base or not self.folder.resolve().is_relative_to(base):
            raise ValueError('Expected project storage on E:')
        if not self.worker:
            node = shutil.which('node.exe')
            if not node:
                raise RuntimeError('Node 26 required for reading proof files')
            self.temp = tempfile.TemporaryDirectory(dir=base, prefix='waifu-probe-')
            self.worker = subprocess.Popen(
                [node, str(Path(__file__).with_name('proof-pipe.mjs')), str(self.folder)],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            self.worker.stdin.write((name+'\n').encode('ascii'))
            self.worker.stdin.flush()
            header = self.worker.stdout.read(4)
            size = int.from_bytes(header,'little')
            if len(header)!=4 or not 0 < size <= 8*1024*1024:
                raise OSError('Invalid proof block '+name)
            data = self.worker.stdout.read(size)
            if len(data)!=size:
                raise OSError('Truncated proof block '+name)
            if len(self.recent) >= 3:
                self.recent.pop(next(iter(self.recent))).unlink()
            path = Path(self.temp.name) / name
            with path.open('xb') as stream:
                stream.write(data)
            self.recent[name] = path
            return path
        except BaseException:
            self.close()
            raise
