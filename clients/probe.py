"""只读备份认证检测。仅访问 FORUM_URL 所设站点的 status 接口，不创建快照。

Python 3.11+，只用标准库。令牌只从进程环境读取，不打印值或原始响应。
--check-env 仅检查本地配置；--gateway-only 只检测站点外层访问。
"""
import argparse
import json
import os
import re
import urllib.error
import urllib.request
from backup_transport import FORUM, BackupError, credential, secure_opener

ENDPOINT = FORUM + '/api/backups?action=status'


def probe(mode='authenticated'):
    # 只报告是否存在，不报告长度、片段、哈希或真实值。
    backup = os.environ.get('FORUM_BACKUP_TOKEN', '')
    site = os.environ.get('FORUM_SITE_ACCESS_TOKEN', '')
    result = {'endpoint': ENDPOINT, 'mode': mode,
              'backup_token_present': bool(backup), 'site_access_token_present': bool(site),
              'request_sent': False, 'backup_token_verified': False}
    if mode == 'check-env':
        return {**result, 'ok': True, 'notice': '只检查环境变量存在性，未验证凭据有效性。'}
    try:
        site = credential('FORUM_SITE_ACCESS_TOKEN')
        if mode != 'gateway-only':
            backup = credential('FORUM_BACKUP_TOKEN')
    except BackupError as error:
        return {**result, 'ok': False, 'error': str(error)}
    headers = {'OAI-Sites-Authorization': 'Bearer ' + site, 'Accept': 'application/json'}
    if mode != 'gateway-only':
        headers['Authorization'] = 'Bearer ' + backup
    opener = secure_opener()
    result['request_sent'] = True
    try:
        response = opener.open(urllib.request.Request(ENDPOINT, headers=headers, method='GET'), timeout=30)
    except urllib.error.HTTPError as error:
        response = error
    except Exception as error:
        # 网络异常可能包含 URL 或代理信息，不输出异常的原始文本。
        return {**result, 'ok': False, 'error': 'NETWORK_UNCONFIRMED', 'error_type': type(error).__name__}
    with response:
        result['http_status'] = response.status
        if 300 <= response.status < 400:
            return {**result, 'ok': False, 'error': 'REDIRECT_REJECTED'}
        raw = response.read(65537)
    if len(raw) > 65536:
        return {**result, 'ok': False, 'error': 'RESPONSE_TOO_LARGE'}
    try:
        payload = json.loads(raw)
        if not isinstance(payload, dict):
            payload = {}
    except (ValueError, UnicodeError):
        payload = {}
    error = payload.get('error', {})
    code = error.get('code') if isinstance(error, dict) else None
    # 仅输出本服务已知错误码，不回显任意服务器文本。
    known = {'BACKUP_CREDENTIAL_REQUIRED', 'BACKUP_CREDENTIAL_INVALID', 'BACKUP_RATE_LIMIT'}
    if code in known:
        result['app_error_code'] = code
        result['reached_backup_endpoint'] = True
    if mode == 'gateway-only' and result['http_status'] == 401 and code == 'BACKUP_CREDENTIAL_REQUIRED':
        return {**result, 'ok': True, 'notice': '站点外层访问已通过；本次故意不发送备份令牌，尚未验证备份权限。'}
    source = payload.get('source', {})
    if not isinstance(source, dict):
        source = {}
    if result['http_status'] == 200 and payload.get('ok') is True and re.fullmatch(r'[a-f0-9]{64}', str(source.get('sha256', ''))):
        return {**result, 'ok': True, 'reached_backup_endpoint': True,
                'backup_token_verified': mode != 'gateway-only',
                'notice': 'status 检测通过；未创建快照、未下载研究数据、未调用模型。'}
    if code in known:
        return {**result, 'ok': False, 'error': code}
    return {**result, 'ok': False, 'error': 'HTTP_' + str(result['http_status']),
            'notice': '尚不能判定备份令牌有效性。检查外层站点权限及执行环境网络；不要用首页响应替代本接口测试。'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--check-env', action='store_true')
    modes.add_argument('--gateway-only', action='store_true')
    args = parser.parse_args()
    result = probe('check-env' if args.check_env else 'gateway-only' if args.gateway_only else 'authenticated')
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
