export function PaperPdfSourceSettings({ available }: { available: boolean | null }) {
  return <details id="paper-pdf-sources">
    <summary>论文 PDF 自动下载</summary>
    <p>{available === null ? '正在读取下载策略…' : available
      ? '公网 HTTPS 下载已启用。把公开全文链接粘贴到论文的「PDF 原文与附件」即可保存。'
      : '公网出站保护尚未就绪，服务器已暂停自动下载。可使用认证文件上传。'}</p>
    <p>每次连接和跳转都使用公网出口。需要登录、购买或验证码时，请使用作者或机构提供的公开版本。</p>
  </details>;
}
