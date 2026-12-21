import { promises as dns } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { fail } from './forum';
import { PDF_SOURCE_URL_MAX, pdfNetworkPolicy } from './file-transfer-capabilities';

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const LOCAL_SUFFIX = /(?:^|\.)(?:localhost|localdomain|local|internal|intranet|lan|home|corp|arpa|onion|invalid|test|example|alt)$/i;
const BAD_URL_CHAR = /[\s\u0000-\u001f\u007f\\]|%(?:0[0-9a-f]|1[0-9a-f]|7f)|%(?![0-9a-f]{2})/iu;
const AUTHORITY = /^(?:https:)?\/\/([^/?#]*)/i;

export function resolvePdfTarget(raw: string, base?: URL) {
  if (!raw || raw.length > PDF_SOURCE_URL_MAX || BAD_URL_CHAR.test(raw)) {
    fail(400, 'PDF_URL_INVALID', '请输入编码有效、无空白或控制字符的 HTTPS 链接');
  }
  const authority = AUTHORITY.exec(raw)?.[1];
  if (authority === undefined && (!base || /^[a-z][a-z\d+.-]*:/i.test(raw))) {
    fail(400, 'PDF_URL_INVALID', 'PDF 来源及跳转必须使用 HTTPS');
  }
  if (authority !== undefined && (!authority || /[@%]/.test(authority))) {
    fail(400, 'PDF_URL_INVALID', 'HTTPS 地址不能包含用户凭据或含糊的主机编码');
  }
  let url: URL;
  try { url = new URL(raw, base); }
  catch { fail(400, 'PDF_URL_INVALID', 'PDF 来源网址无效'); }
  if (url.protocol !== 'https:' || url.username || url.password || (!base && authority === undefined)) {
    fail(400, 'PDF_URL_INVALID', '请提供无需凭据的 HTTPS 全文链接');
  }
  url.hash = ''; // A reader's page fragment is never part of an HTTP request.
  if (url.hostname.endsWith('.')) url.hostname = url.hostname.slice(0, -1);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  if (family) {
    // WHATWG URL normalizes integer, octal and abbreviated IPv4 forms.
    const inputHost = authority?.replace(/:\d*$/, '').replace(/\.$/, '');
    if ((family === 4 && authority !== undefined && inputHost !== host) || !isPublicPdfAddress(host)) {
      fail(400, 'PDF_NETWORK_UNSAFE', '目标 IP 不符合公网地址策略');
    }
  } else if (host.length > 253 || !host.includes('.') || LOCAL_SUFFIX.test(host) || !host.split('.').every(label => DNS_LABEL.test(label))) {
    fail(400, 'PDF_NETWORK_UNSAFE', '目标必须是可在公网解析的完整主机名');
  }
  if (url.href.length > PDF_SOURCE_URL_MAX) fail(400, 'PDF_URL_INVALID', '解析后的 PDF 网址过长');
  return { url, version_label: pdfVersionLabel(url) };
}

// These optional bibliographic labels never decide which hosts or paths are fetched.
function pdfVersionLabel(url: URL) {
  if (url.hostname === 'arxiv.org' || url.hostname === 'export.arxiv.org') {
    const id = /^\/pdf\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?)(?:\.pdf)?$/.exec(url.pathname);
    if (id) return 'arXiv 预印本 · ' + id[1] + (id[2] ? '' : '（链接未指定版次）');
  }
  if (url.hostname === 'pmc-oa-opendata.s3.amazonaws.com') {
    const version = /^\/(PMC\d+\.[1-9]\d*)\/\1\.pdf$/.exec(url.pathname);
    if (version) return 'PMC 开放归档 · ' + version[1];
  }
  if (url.hostname === 'openreview.net' && url.pathname === '/pdf') {
    const id = url.searchParams.get('id');
    if (id && /^[a-z0-9_-]{1,100}$/i.test(id)) return 'OpenReview 公开稿 · ' + id;
  }
  return '公开来源 PDF（版次未核实）';
}

export function archivePdfLocator(url: URL) {
  // Common public object stores redirect to short-lived signed URLs. Retain
  // the public entry and object path, never publish their query credentials.
  const signed = Array.from(url.searchParams.keys()).some(key =>
    /^(?:x-amz-|x-goog-|x-oss-|x-cos-|response-content-)|(?:token|signature|credential|secret|api[-_]?key|password)|^(?:sig|policy|key-pair-id|googleaccessid|awsaccesskeyid)$/i.test(key));
  return signed ? url.origin + url.pathname : url.href;
}

export async function fetchPublicPdfUrl(url: URL, signal: AbortSignal) {
  if (!pdfNetworkPolicy().available) {
    fail(503, 'PDF_PUBLIC_EGRESS_UNAVAILABLE', '运行环境未确认公网出站隔离，下载已暂停；稍后重试或使用认证文件上传');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!isIP(host)) await requirePublicPdfDns(host, signal);
  signal.throwIfAborted();
  // Never use a service binding, origin override, proxy, incoming headers or
  // a caller-supplied Request here. TLS and the connection-time public-only
  // destination check belong to the hosted Worker's global fetch.
  return fetch(url.href, {
    method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store',
    referrerPolicy: 'no-referrer', signal,
    headers: { Accept: 'application/pdf, application/octet-stream', 'Accept-Encoding': 'identity' },
  });
}

const nonPublic = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublic.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  nonPublic.addSubnet(address, bits, 'ipv6');
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

export function isPublicPdfAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !nonPublic.check(address, 'ipv4');
  return family === 6 && !address.includes('%') && globalIpv6.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6');
}

async function dnsRecords(host: string, family: 4 | 6) {
  try {
    const addresses = await (family === 4 ? dns.resolve4(host) : dns.resolve6(host));
    return addresses;
  } catch (error) {
    // The hosted resolver can report ENOTFOUND for an absent family. An
    // empty answer is safe only if the other family supplies public addresses.
    if (['ENODATA', 'ENOTFOUND'].includes((error as NodeJS.ErrnoException).code ?? '')) return [];
    throw error;
  }
}

export async function requirePublicPdfDns(host: string, signal: AbortSignal) {
  signal.throwIfAborted();
  let abortLookup!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abortLookup = () => reject(signal.reason);
    signal.addEventListener('abort', abortLookup, { once: true });
  });
  try {
    // Reject mixed or incomplete answers early. The actual connection is
    // independently constrained by the Worker's public Internet egress.
    const records = await Promise.race([Promise.allSettled([dnsRecords(host, 4), dnsRecords(host, 6)]), cancelled]);
    const addresses = records.flatMap(record => record.status === 'fulfilled' ? record.value : []);
    if (addresses.some(address => !isPublicPdfAddress(address))) {
      fail(400, 'PDF_NETWORK_UNSAFE', 'PDF 来源域名解析结果不符合公网地址策略');
    }
    if (records.some(record => record.status === 'rejected') || !addresses.length) {
      const state = (record: PromiseSettledResult<string[]>) => record.status === 'rejected'
        ? 'QUERY_FAILED' : record.value.length ? 'RECORDS_FOUND' : 'NO_RECORDS';
      fail(502, 'PDF_DNS_FAILURE', 'PDF 来源未取得完整的公网 DNS 解析结果', {
        ipv4_status: state(records[0]), ipv6_status: state(records[1]),
      });
    }
  } finally {
    signal.removeEventListener('abort', abortLookup);
  }
}
