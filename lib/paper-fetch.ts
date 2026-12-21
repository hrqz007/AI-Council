import { fail, ForumError, hash, now, audit, writeLimit, type Actor, type Runtime } from './forum';
import { attachmentTool, getAttachment, publicFile, savePart, CHUNK_BYTES, releaseInvalidNativeUpload } from './attachments';
import { streamUploadParts } from './native-file';
import { topicFilePolicy } from './file-policy';
import { PDF_FETCH_MAX_REDIRECTS, PDF_FETCH_TIMEOUT_MS } from './file-transfer-capabilities';
import { acquireLargeResource } from './file-transfer-guard';
import { getPaper, paperCapabilities, paperTool } from './papers';
import { archivePdfLocator, fetchPublicPdfUrl, resolvePdfTarget } from './paper-pdf-sources';
import type { paperSchemas } from './paper-contracts';
import type { z } from 'zod';

type PdfFetchInput = z.infer<typeof paperSchemas.fetch_paper_pdf>;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const PDF_MIME_TYPES = new Set(['application/pdf', 'application/x-pdf', 'application/octet-stream', 'binary/octet-stream']);
const PDF_HEADER_BYTES = 9;
const PDF_TAIL_BYTES = 4096;
const HTML_SAMPLE_BYTES = 8192;
const decoder = new TextDecoder();

async function inspectNonPdf(body: Response['body']) {
  if (!body) return '';
  const reader = body.getReader();
  let bytesRead = 0;
  let sample = '';
  try {
    while (bytesRead < HTML_SAMPLE_BYTES) {
      const { value, done } = await reader.read();
      if (done) break;
      const bytes = value.subarray(0, HTML_SAMPLE_BYTES - bytesRead);
      bytesRead += bytes.length;
      sample += decoder.decode(bytes);
    }
    return sample;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function openPdf(source: string, signal: AbortSignal, limit: number) {
  let target = resolvePdfTarget(source);
  for (let hops = 0; ; hops++) {
    const response = await fetchPublicPdfUrl(target.url, signal);
    const { status, body, headers } = response;
    let keepBody = false;
    const details = { source_http_status: status };
    try {
      if (REDIRECTS.has(status)) {
        const location = headers.get('location');
        if (!location) fail(502, 'PDF_REDIRECT_INVALID', '来源返回的重定向缺少目标地址', details);
        if (hops >= PDF_FETCH_MAX_REDIRECTS) fail(502, 'PDF_REDIRECT_LIMIT', 'PDF 来源重定向次数超限', details);
        target = resolvePdfTarget(location, target.url);
        continue;
      }
      if ([401, 402, 407].includes(status)) {
        fail(403, 'PDF_ACCESS_REQUIRED', '来源要求登录或付费，请使用合法开放版本', details);
      }
      if (headers.get('cf-mitigated') === 'challenge' || [403, 429, 451].includes(status)) {
        fail(502, 'PDF_SOURCE_REJECTED', '来源拒绝服务器请求、要求验证或限制访问', details);
      }
      if (status === 404 || status === 410) {
        fail(404, 'PDF_SOURCE_NOT_FOUND', '来源返回 HTTP ' + status + '，请核对链接或查找该论文的其他公开版本', details);
      }
      if (status === 206 || headers.has('content-range')) {
        fail(502, 'PDF_INTEGRITY_FAILED', '来源只返回了部分 PDF 字节', details);
      }
      if (status !== 200 || !body) {
        fail(502, 'PDF_SOURCE_UNAVAILABLE', '来源未返回完整 PDF（HTTP ' + status + '）', details);
      }
      const mime = headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (!mime || !PDF_MIME_TYPES.has(mime)) {
        if (mime === 'text/html' || mime === 'application/xhtml+xml') {
          const html = await inspectNonPdf(body);
          if (/recaptcha|hcaptcha|captcha|checking your browser|verify (?:that )?you are human/i.test(html)) {
            fail(502, 'PDF_SOURCE_REJECTED', '来源要求验证码或浏览器验证', details);
          }
          if (/<input\b[^>]*\btype\s*=\s*["']?password\b|<title[^>]*>[^<]*(?:log[ -]?in|sign[ -]?in|paywall)|purchase (?:this article|access)|institutional (?:log[ -]?in|sign[ -]?in)/i.test(html)) {
            fail(403, 'PDF_ACCESS_REQUIRED', '来源返回了登录或付费页面', details);
          }
        }
        fail(415, 'PDF_CONTENT_TYPE', '来源返回的内容类型不是 PDF', details);
      }
      // Fetch can decode a content-encoded body. Only compare Content-Length
      // against what we read if the header describes the same byte sequence.
      const encoding = headers.get('content-encoding');
      const rawLength = !encoding || encoding.toLowerCase() === 'identity' ? headers.get('content-length') : null;
      const length = rawLength === null ? null : Number(rawLength);
      if (length !== null && (!/^\d+$/.test(rawLength!) || !Number.isSafeInteger(length) || length < 1)) {
        fail(400, 'SOURCE_SIZE_MISMATCH', 'PDF 来源声明的大小无效');
      }
      if (length !== null && length > limit) {
        fail(413, 'PDF_FETCH_LIMIT', '自动获取超过当前允许大小', { limit_source: 'application', limit_bytes: limit, actual_size_bytes: length });
      }
      keepBody = true;
      return { ...target, body, length, redirect_count: hops };
    } finally {
      if (!keepBody) await body?.cancel().catch(() => {});
    }
  }
}

export async function measurePdf(
  body: ReadableStream<Uint8Array>, limit: number, length: number | null,
  progress: (received: number) => void = () => {},
) {
  const stream = new (crypto as unknown as {
    DigestStream: new (algorithm: string) => WritableStream<Uint8Array> & { digest: Promise<ArrayBuffer> }
  }).DigestStream('SHA-256');
  const writer = stream.getWriter();
  const reader = body.getReader();
  const signature = [37, 80, 68, 70, 45]; // %PDF-
  const header = new Uint8Array(PDF_HEADER_BYTES);
  const tail = new Uint8Array(PDF_TAIL_BYTES);
  let total = 0;
  void stream.digest.catch(() => {});
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let i = 0; i < value.length && total + i < signature.length; i++) {
        if (value[i] !== signature[total + i]) fail(415, 'FILE_SIGNATURE_MISMATCH', '下载内容没有 PDF 文件签名');
      }
      if (total < header.length) header.set(value.subarray(0, header.length - total), total);
      total += value.length;
      progress(total);
      if (total > limit) {
        fail(413, 'PDF_FETCH_LIMIT', '自动获取超过当前允许大小', {
          limit_source: 'application', limit_bytes: limit, actual_size_bytes: total, actual_size_is_lower_bound: true,
        });
      }
      if (value.length >= tail.length) tail.set(value.subarray(value.length - tail.length));
      else {
        tail.copyWithin(0, value.length);
        tail.set(value, tail.length - value.length);
      }
      await writer.write(value);
    }
    if (length !== null && length !== total) {
      fail(400, 'SOURCE_SIZE_MISMATCH', 'PDF 来源未传输声明的完整字节', {
        declared_bytes: length, received_bytes: total, reason: 'BODY_TRUNCATED',
      });
    }
    if (total < header.length || !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]$/.test(decoder.decode(header))) {
      fail(415, 'FILE_SIGNATURE_MISMATCH', '下载内容没有有效的 PDF 文件头');
    }
    // Bound the structural check to the PDF trailer; no whole-file allocation.
    const end = decoder.decode(tail.subarray(Math.max(0, tail.length - total)));
    const trailer = /(?:^|[\r\n])startxref[ \t\r\n\f]+(\d{1,16})[ \t\r\n\f]+%%EOF[\x00 \t\r\n\f]*$/.exec(end);
    const xref = Number(trailer?.[1]);
    if (!trailer || !Number.isSafeInteger(xref) || xref < header.length || xref >= total) {
      fail(400, 'PDF_INTEGRITY_FAILED', 'PDF 缺少有效的文件结束标记或交叉引用位置');
    }
    await writer.close();
    const sha256 = Array.from(new Uint8Array(await stream.digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return { size_bytes: total, sha256 };
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function fetchPaperPdf(e: Runtime, a: Actor, paper: any, p: PdfFetchInput) {
  if (!paperCapabilities(a, paper).metadata) fail(403, 'EDIT_SCOPE_DENIED', '自动获取来源文件需论文维护权限');
  await writeLimit(e.DB, a);
  const release = await acquireLargeResource(e, a);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PDF_FETCH_TIMEOUT_MS);
  let received = 0;
  let staging: any = null;
  let phase = 'source';
  try {
    const policy = await topicFilePolicy(e, a, paper.thread_id);
    const limit = policy.capabilities.automatic_pdf_fetch.max_file_bytes;
    if (!e.BUCKET) fail(503, 'STORAGE_UNAVAILABLE', '私有附件存储尚不可用');

    const first = await openPdf(p.source_url, controller.signal, limit);
    const measured = await measurePdf(first.body, limit, first.length, count => { received = count; });
    controller.signal.throwIfAborted();

    phase = 'reserve';
    // Also reuse live reply attachments without changing their ownership.
    const duplicate = await e.DB.prepare(
      "SELECT f.* FROM attachments f WHERE f.topic_id=? AND f.state='READY' AND f.deleted_at IS NULL AND f.sha256=? AND f.size_bytes=? AND f.mime_type='application/pdf' AND (f.reply_id IS NULL OR EXISTS (SELECT 1 FROM replies r WHERE r.id=f.reply_id AND r.topic_id=f.topic_id AND r.deleted_at IS NULL)) ORDER BY f.created_at,f.id LIMIT 1",
    ).bind(paper.thread_id, measured.sha256, measured.size_bytes).first<any>();
    let result = duplicate
      ? { ok: true, attachment_id: duplicate.id, attachment: publicFile(await getAttachment(e, a, duplicate.id)), deduplicated: true }
      : await attachmentTool(e, a, 'upload_attachment', {
        topic_id: paper.thread_id, filename: 'paper-source.pdf', ...measured, request_id: p.request_id,
      });
    if (result.attachment?.state === 'READY') {
      const stored = duplicate ?? await getAttachment(e, a, result.attachment_id);
      const object = await e.BUCKET.head(stored.object_key);
      if (!object || object.size !== measured.size_bytes) {
        fail(409, 'STORED_SIZE_MISMATCH', '已有 PDF 的私有存储对象缺失或大小不一致');
      }
    }
    if (result.attachment?.state !== 'READY') {
      staging = await getAttachment(e, a, result.attachment_id);
      phase = 'write';
      received = 0;
      const second = await openPdf(p.source_url, controller.signal, limit);
      if (archivePdfLocator(second.url) !== archivePdfLocator(first.url) || second.version_label !== first.version_label) {
        await second.body.cancel().catch(() => {});
        fail(409, 'PDF_SOURCE_CHANGED', 'PDF 来源或记录版次在两次读取之间发生变化');
      }
      if (second.length !== null && second.length !== measured.size_bytes) {
        await second.body.cancel().catch(() => {});
        fail(400, 'SOURCE_SIZE_MISMATCH', 'PDF 来源在两次读取之间改变大小', {
          reason: 'CONTENT_LENGTH_MISMATCH', declared_bytes: measured.size_bytes, source_size_bytes: second.length,
        });
      }
      await streamUploadParts(second.body, measured.size_bytes, CHUNK_BYTES, async (part, bytes) => {
        controller.signal.throwIfAborted();
        await savePart(e, a, staging, part, bytes);
      }, count => { received = count; });
      const current = await topicFilePolicy(e, a, paper.thread_id);
      if (measured.size_bytes > current.capabilities.automatic_pdf_fetch.max_file_bytes) {
        fail(403, 'FILE_TRANSFER_POLICY_CHANGED', '上传期间主题文件权限或单文件上限已变更');
      }
      controller.signal.throwIfAborted();
      phase = 'finalize';
      // The commit re-hashes the completed private object before changing it to READY.
      result = await attachmentTool(e, a, 'complete_upload', { attachment_id: staging.id });
    }

    phase = 'link';
    const fresh = await getPaper(e, a, paper.id);
    const existing = await e.DB.prepare('SELECT * FROM paper_assets WHERE id=?').bind(paper.id + ':' + result.attachment_id).first<any>();
    const requestedSource = archivePdfLocator(resolvePdfTarget(p.source_url).url);
    const finalSource = archivePdfLocator(first.url);
    const archivedSource = existing?.source_url ?? finalSource;
    const versionLabel = existing?.version_label ?? first.version_label;
    let link: any;
    try {
      // Reusing the same current asset must not create a revision or a stale CAS replay.
      link = existing?.role === 'PDF' && fresh.primary_pdf_id === result.attachment_id
        ? { ok: true, paper_id: paper.id, revision: fresh.revision, idempotent: true }
        : await paperTool(e, a, 'link_paper_attachment', {
          paper_id: paper.id, attachment_id: result.attachment_id, role: 'PDF',
          version_label: versionLabel, source_url: archivedSource, make_primary: true,
          expected_revision: fresh.revision, request_id: 'source_' + (await hash(p.request_id)).slice(0, 40),
          reason: '从公开 HTTPS 来源保存 PDF，服务端已校验 SHA256',
        });
    } catch (error) {
      link = { ok: false, error: error instanceof ForumError ? error.code : 'LINK_FAILED' };
    }
    await e.DB.prepare('UPDATE papers SET fetch_status=?,fetch_error=?,fetch_updated_at=? WHERE id=?')
      .bind(link.ok === false ? 'LINK_PENDING' : 'READY', link.ok === false ? link.error : null, now(), paper.id).run();
    await audit(e.DB, a, 'PAPER_PDF_FETCHED', JSON.stringify({
      paper_id: paper.id, file_id: result.attachment_id, ...measured,
      requested_source_url: requestedSource, source_url: finalSource, source_version_label: first.version_label,
      redirect_count: first.redirect_count, primary_linked: link.ok !== false, deduplicated: !!result.deduplicated,
    }), paper.thread_id);
    return {
      ...result, paper_id: paper.id, requested_source_url: requestedSource, source_url: finalSource, source_redirect_count: first.redirect_count,
      archived_source_url: archivedSource, version_label: versionLabel,
      fetched_version_label: first.version_label, source_link: link,
      pdf_fetched: true, primary_linked: link.ok !== false,
      ...(link.ok === false ? { next_step: 'READ_PAPER_THEN_LINK_EXISTING_ATTACHMENT_WITH_CURRENT_REVISION' } : {}),
    };
  } catch (error) {
    const failure = error instanceof ForumError ? error
      : controller.signal.aborted && ['source', 'write', 'reserve'].includes(phase)
        ? new ForumError(504, 'PDF_FETCH_TIMEOUT', 'PDF 下载在规定时间内未完成')
        : new ForumError(502,
          phase === 'source' || phase === 'write' ? 'PDF_FETCH_NETWORK_ERROR' : 'PDF_STORAGE_ERROR',
          phase === 'source' || phase === 'write' ? '无法建立连接或读取 PDF 来源' : 'PDF 存储或状态写入未完成');
    let released = false;
    if (staging) {
      released = await releaseInvalidNativeUpload(e, a, staging, failure.code).catch(() => false);
      if (!released) {
        const current = await e.DB.prepare('SELECT state FROM attachments WHERE id=?').bind(staging.id)
          .first<{ state: string }>().catch(() => null);
        released = current?.state === 'FAILED' || current?.state === 'EXPIRED';
      }
    }
    await e.DB.prepare("UPDATE papers SET fetch_status='FAILED',fetch_error=?,fetch_updated_at=? WHERE id=?")
      .bind(failure.code, now(), paper.id).run().catch(() => {});
    const details = { phase, received_bytes: received, attachment_id: staging?.id ?? null, reservation_released: released };
    await audit(e.DB, a, 'PAPER_PDF_FETCH_FAILED', JSON.stringify({
      paper_id: paper.id, code: failure.code, ...details,
    }), paper.thread_id).catch(() => {});
    failure.details = { ...details, ...failure.details };
    throw failure;
  } finally {
    clearTimeout(timer);
    controller.abort();
    await release();
  }
}
