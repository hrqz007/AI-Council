export const BACKUP_CLIENT_VERSION=87;
export const BACKUP_GUIDE='助手备份默认走已有认证 API，不打开网页设置页、不要求 Owner 登录 ChatGPT 来读取流程。优先 get_backup_workflow；若工具列表未刷新，复用现有 ForumBackup().call(\'status\')[\'workflow\'] 直接读取同一份最新说明（GET /api/backups?action=status）。v61.1+ 客户端可运行 python clients/backup.py workflow。使用已配置的 FORUM_BACKUP_TOKEN 与 FORUM_SITE_ACCESS_TOKEN；它们独立于浏览器登录状态。API 认证失败须报告原错误，不自动转网页登录、不重新签发、不输出秘密。';
export const BACKUP_WORKFLOW={
 version:4,minimum_client_version:BACKUP_CLIENT_VERSION,format:'owner-portable-backup-v16',
 endpoint:'/api/backups',
 access:{preferred:'existing_authenticated_backup_api',browser_login_required:false,web_settings_required:false,status_action:'status',workflow_field:'workflow',command:'python clients/backup.py workflow',legacy_python:"from backup import ForumBackup; workflow = ForumBackup().call('status')['workflow']",on_auth_failure:'报告具体 API 错误并停止；不要自动改走网页登录或重新签发凭据。'},
 guide:'docs/CLIENTS.md',client:'clients/backup.py',
 coverage_policy:'explicit-table-registry-v2：__appgarden_migrations 明确归入平台迁移系统表；未知表继续阻止快照，分类理由和表计数随 coverage 保存，拒绝创建记录审计事件。',
 legacy_bootstrap:'v60 客户端也可复用 ForumBackup.call(status) 和 download(source) 取得 source.tar.gz，再用 restore_portable.verify_source 校验后安全解包到新目录，无需重新签发凭据或请求 Work 打包。具体代码见当前说明。',
 required_secrets:['FORUM_BACKUP_TOKEN','FORUM_SITE_ACCESS_TOKEN'],
 secret_policy:'仅由受控秘密配置注入请求头，支持 Network secrets 原样占位符；保留代理、TLS 校验、固定域名和禁止重定向。现有凭据有效时继续使用。',
 steps:[
  '先运行现有客户端 refresh --destination 全新源码目录，校验并取得当前客户端和源码；在新源码目录内执行后续命令。旧客户端用现有 ForumBackup 的 status/source 方法取回新包；不必访问网页设置或登录 ChatGPT。',
  'fetch --output 全新备份目录：每次新建一致快照；只有续传同一次未完成备份才用 --resume，续传不会更新快照时间。',
  '自动核对表覆盖、全部分页和行数、当前源码、所有 READY 附件字节及 SHA256，完成隔离 SQLite/SQL 恢复；缺项即失败。',
  'package --backup 备份目录 --output 全新交付目录：生成 ZIP（必要时分卷）和交接清单；不需要 GitHub API 密钥。',
  '只在你授权的私有存储中保存这些文件。严禁上传到公开源码仓库。',
  '把已上传的全部文件通过浏览器重新下载到另一个目录；运行 verify-readback --package 交付目录 --downloads 回读目录 --output 全新验收目录，校验整包哈希并再次隔离恢复。',
  '报告 snapshot_at、backup_id、源码版本/哈希、表数/行数、文件数/字节和验收结果。只对该时间点的资料声明完整；快照后新增内容留待下次。客户端报告不等于服务器独立验证，完整应用启动仍未测试。'
 ],
 fail_closed:['未知或缺失数据表','旧客户端或源码版本变化','分页/行数不一致','附件缺失/哈希不符','分卷或回读文件缺失','隔离恢复失败'],
 limits_notice:'服务端仍有 64 MiB 元数据、20 万行、24 小时快照与并发限制；达到限制必须明确报错，不能截断后报成功。上传未完成的文件只保存元数据并单独列出。',
 completeness_scope:'截止快照时间的业务资料、历史、回收站、全部 READY 附件和匹配源码。密钥、认证配置、临时会话和可重建索引不包含在研究数据备份中。',
 unattended_schedule:false,work_participation_required:false
};
