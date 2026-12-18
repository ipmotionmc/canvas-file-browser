from pathlib import Path
import runpy
import tempfile

update = runpy.run_path(str(Path(__file__).with_name('download-stats.py')))['update']
with tempfile.TemporaryDirectory() as directory:
    base = Path(directory)
    log, state = base / 'access.log', base / 'state.json'
    name = 'Bohu-win-0.1.3-x64.exe'
    (base / name).write_bytes(b'1234567')
    def line(path='files/' + name, status=200, size=7, method='GET'):
        return '127.0.0.1 - - [17/Dec/2026:16:12:00 +0800] "{} /canvas/{} HTTP/2.0" {} {} "-" "agent"\n'.format(method, path, status, size)
    def counts():
        return list(update(log, base, state).values())
    log.write_text(line('download/') + line('windows-release.json?download-click=0.1.3') +
                   line() + line(status=206) + line(status=200, size=5) + line(status=404) +
                   line(method='HEAD') + line('files/' + name + '?verify=1') + line()[:-1])
    assert counts() == counts() == [[1, 1, 1, 2]]
    with log.open('a') as f:
        f.write('\n')
    assert counts() == [[1, 2, 1, 2]]
    log.write_text(line())
    assert counts() == [[1, 3, 1, 2]]
    assert '127.0.0.1' not in state.read_text()
    print('Download accounting checks passed')
