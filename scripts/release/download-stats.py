"""Incremental combined-log counters. Store only day, platform, version and totals."""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import sys

LOG = Path('/www/wwwlogs/www.shinghan.com.log')
ENTRY = re.compile(rb'\[(\d{2}/\w{3}/\d{4}):[^\]]+\] "GET /canvas/([^ ]+) HTTP/[\d.]+" (\d+) (\d+) ')
VERSION = r'(\d{1,8}\.\d{1,8}\.\d{1,8})'
CLICK = re.compile(r'(windows|mac)-release\.json\?download-click=' + VERSION)
FILE = re.compile(r'files/Bohu-(win|mac)-' + VERSION + r'-(arm64\.dmg|x64\.exe)(?:\?(.*))?')
# The download page sends installers from the CDN through this redirect; each one is a download started.
CDN = re.compile(r'api/download/(windows|mac)\?v=' + VERSION)
COLUMNS = 5


def record(line, sizes, totals):
    if b'GET /canvas/' not in line:
        return
    match = ENTRY.search(line)
    if not match:
        return
    day, request, status, size = match.groups()
    path = request.decode('ascii', 'ignore')
    click, binary, cdn = CLICK.fullmatch(path), FILE.fullmatch(path), CDN.fullmatch(path)
    if click and status == b'200':
        platform, version = click.groups()
        column = 0
    elif cdn and status == b'302':
        platform, version = cdn.groups()
        column = 4
    elif binary and binary[4] != 'verify=1':
        filename = path.split('?')[0][6:]
        if filename not in sizes:
            return
        platform = 'windows' if binary[1] == 'win' else 'mac'
        version = binary[2]
        if status == b'200' and int(size) == sizes[filename]:
            column = 1
        elif status == b'206':
            column = 2
        elif status == b'200' or int(status) >= 400:
            column = 3
        else:
            return
    else:
        return
    date = datetime.datetime.strptime(day.decode(), '%d/%b/%Y').date().isoformat()
    key = '{}  {:7}  {}'.format(date, platform, version)
    counts = totals.setdefault(key, [0] * COLUMNS)
    counts.extend([0] * (COLUMNS - len(counts)))
    counts[column] += 1


def fingerprint(log, offset):
    start = max(0, offset - 128)
    log.seek(start)
    return hashlib.sha256(log.read(offset - start)).hexdigest()


def update(logfile, packages, statefile):
    sizes = {p.name: p.stat().st_size for p in packages.glob('Bohu-*')}
    with open(str(statefile) + '.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        state = json.loads(statefile.read_text()) if statefile.exists() else {}
        totals = state.setdefault('totals', {})
        for counts in totals.values():
            counts.extend([0] * (COLUMNS - len(counts)))
        with logfile.open('rb') as log:
            # Detect both renamed logs and copy-truncate rotation during the last interval.
            offset = state.get('offset', 0)
            if offset and fingerprint(log, offset) != state.get('tail'):
                offset = 0
            log.seek(offset)
            while True:
                line = log.readline()
                if not line.endswith(b'\n'):
                    break
                record(line, sizes, totals)
                offset += len(line)
            state.update(offset=offset, tail=fingerprint(log, offset))
        temp = statefile.with_suffix('.tmp')
        temp.write_text(json.dumps(state))
        os.replace(str(temp), str(statefile))
        return totals


if __name__ == '__main__':
    counts = update(LOG, Path('../packages'), Path('counts.json'))
    if '--quiet' not in sys.argv:
        print('日期        平台     版本       点击   完整   分段   失败/中断  CDN下载')
        for key, values in sorted(counts.items(), reverse=True):
            print('{:<28} {:>5} {:>6} {:>6} {:>6} {:>8}'.format(key, *values))
        print('总计                         {:>5} {:>6} {:>6} {:>6} {:>8}'.format(
            *(sum(v[i] for v in counts.values()) for i in range(COLUMNS))))
