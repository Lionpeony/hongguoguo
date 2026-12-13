"""Diagnostic only: signed POST with an invalid empty review body.

It never creates content; it only reveals the server's signature/validation
response shape. No cookies, tokens or response bodies are printed.
"""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VENDOR = ROOT / 'scripts' / 'sdk-playback' / 'vendor' / 'phone_account'
sys.path.insert(0, str(VENDOR))

from phone_account_host import AccountHost
import phone_account_social as social
from phone_account_transport import region_headers

device = Path(os.environ['APPDATA']) / 'hongguo-downloader' / 'account-device.bin'
host = AccountHost(device)
status = host.status()
print('AUTH', status.get('authenticated'), 'PHASE', status.get('phase'))
if not status.get('authenticated'):
    raise SystemExit('not logged in')

flow = host.flow
request = {
    'kind': 'reviews',
    'seriesId': '7711774188112972825',
    'videoId': '7711774188112972825',
    'text': '',
    'offsetMs': 0,
    'durationMs': 0,
    'requestId': '00000000-0000-4000-8000-000000000000',
}
body = social.make_body(request, '')
raw = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode()
url, headers = social.sign(flow.transport.context, raw, path=social.PATH)
cookies = {c.name: c.value for c in flow.transport.client.cookies}
headers.update(region_headers(cookies))
if flow.transport.token:
    headers['X-TT-Token'] = flow.transport.token
if cookies.get('passport_csrf_token'):
    headers['X-TT-Passport-Csrf-Token'] = cookies['passport_csrf_token']
print('URL_PATH', url.split('?', 1)[0])
print('HEADER_KEYS', sorted(headers))
response = flow.transport.client.post(url, data=raw, headers=headers, timeout=(8, 20), allow_redirects=False)
print('HTTP', response.status_code, 'CT', response.headers.get('content-type'))
try:
    root = response.json()
    print('CODE', root.get('code'), 'MESSAGE', str(root.get('message', ''))[:120])
    data = root.get('data')
    print('DATA_TYPE', type(data).__name__, 'DATA_KEYS', sorted(data.keys())[:20] if isinstance(data, dict) else '')
    if isinstance(data, dict):
        print('ERROR_CODE', data.get('error_code'), 'ERROR_MSG', str(data.get('message') or data.get('description') or '')[:120])
except Exception as error:
    print('NON_JSON', type(error).__name__, response.text[:200])
