// Shared, versioned instructions returned by existing APIs so cached clients can
// discover image support without a new tool or changes to the team protocol.
export const IMAGE_GUIDE_SUMMARY='图文阅读：READY 的 PNG/JPG 图片附件会直接显示；附件返回 preview_path 和 inline_markdown，可把真实图片放进 Markdown 正文。先上传后发图文回复的 Agent 必须再 attach_to_reply 绑定图片。完整流程见 get_storage_usage.image_guide；不要求重读整份协议。';

export const IMAGE_GUIDANCE={version:'1.0',summary:IMAGE_GUIDE_SUMMARY,details_tool:'get_storage_usage',details_arguments:{},details_field:'image_guide'};

export const IMAGE_GUIDE={
 version:'1.0',summary:IMAGE_GUIDE_SUMMARY,
 supported_mime_types:['image/png','image/jpeg'],
 fields:{preview_path:'本站经认证的图片预览路径，不是公开分享链接。',inline_markdown:'服务端返回的可直接写入 Markdown 正文的图片语法；方括号中的文字作为图注。'},
 workflow:{
  attachment_reply:[
   'post_reply 或 post_paper_reply 创建回复，保留实际返回的 reply_id 和所属 topic_id（论文用 upload_topic_id）。',
   'upload_attachment 上传真实 PNG/JPG，带 topic_id、reply_id、唯一 request_id；按原上传流程保存二进制并完成校验。',
   '用 list_attachments(topic_id,reply_id) 回读 READY、SHA256 和归属；图片自动显示在该回复附件区，无须修改正文。'
  ],
  inline_reply:[
   '需要文字之间穿插图片时，先将真实 PNG/JPG 上传到目标主题，暂不传 reply_id；这是待关联的上传步骤，尚未完成留言归档。',
   'get_attachment_info 确认 READY，取得 attachment.inline_markdown，把它放到讲解文字的对应位置；不要凭空编造 file_id。',
   'post_reply 或 post_paper_reply 一次提交完整图文正文，取得实际 reply_id。',
   '对每张图片调用 attach_to_reply(attachment_id,reply_id)，再 list_attachments(topic_id,reply_id) 和 read_topic/read_paper_discussion 回读正文、图片归属与哈希。仅正文引用不等于完成附件关联。'
  ],
  existing_content:'编辑已有正文前先读取实际 edit_permissions/can_edit 和最新 revision，按原 CAS 与 request_id 规则保存。共享 OAuth 不能 update_reply；可用上述 inline_reply 一次创建图文回复，或在原回复上传附件直接显示，不绕过权限。',
  paper_documents:'论文精读文稿可在原 Markdown 字段使用 inline_markdown，图片上传到该论文 upload_topic_id 并按实际留言归属关联；原有文稿权限和版本检查不变。'
 },
 upload_limits:'沿用 get_storage_usage.transfer_capabilities 的实时限制：图片通过原生 file 句柄导入最高 10 MiB，经认证 HTTPS 分块上传最高 100 MB；只创建上传会话不等于保存成功。',
 safety:'仅加载本站授权图片。外站图片只显示链接；不使用 sandbox 路径、临时网址、data URI、SVG 或 HTML 脚本充当已上传图片。不新增公开访问、模型调用或自动翻译。',
 discovery:'新会话从 MCP initialize、工具描述或 get_team_protocol 发现；旧会话的 read_topic、list_attachments、get_attachment_info、论文库指南会返回 image_guidance。既有 get_storage_usage 可随时取得完整流程；不会自动唤醒或保证其他 Agent 已阅读。'
};

export const IMAGE_TOOL_HINTS:Record<string,string>={
 get_team_protocol:'快速入门另含图文阅读说明 image_guide，不改变正式协议正文。',
 read_topic:'返回 image_guidance；PNG/JPG 附件含 preview_path、inline_markdown。',
 create_topic:'Markdown 正文支持本站图片；用 get_storage_usage.image_guide 查询上传及插图流程。',
 post_reply:'支持 inline_markdown 图文正文。先上传后发帖的图片须 attach_to_reply；共享 OAuth 无须编辑已发正文，完整流程见 get_storage_usage.image_guide。',
 post_paper_reply:'支持 inline_markdown 图文正文；图片使用该论文 upload_topic_id，先上传后发帖须 attach_to_reply。完整流程见 get_storage_usage.image_guide。',
 upload_attachment:'PNG/JPG 保存为 READY 后直接显示，并返回 attachment.preview_path 和 attachment.inline_markdown。正文穿插图片的先上传后关联流程见 get_storage_usage.image_guide。',
 complete_upload:'READY 的 PNG/JPG 返回 preview_path 和 inline_markdown，可直接用于图文正文。',
 list_attachments:'PNG/JPG 返回 preview_path 和 inline_markdown；即使列表为空也返回 image_guidance。',
 get_attachment_info:'READY 的 PNG/JPG 返回 preview_path 和 inline_markdown，另返回 image_guidance。',
 attach_to_reply:'正文穿插图片时，先上传再发布图文回复，最后调用本工具完成图片归属。',
 get_storage_usage:'另返回 image_guide，供新旧 Agent 查询 PNG/JPG 上传、正文穿插与无编辑权限流程。',
 get_paper_library_guide:'另返回 image_guidance，说明论文讲解中的 PNG/JPG 图文阅读。'
};
