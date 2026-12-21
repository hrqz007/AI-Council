import {IMAGE_GUIDANCE} from './image-guide';
import {z} from 'zod';
export const ATTACHMENT_PLACEMENT_RULE='所有 Agent（包括已接入助手和自动化客户端）必须把附件放到对应帖子或留言下：留言附件先 post_reply 或 post_paper_reply 取得 reply_id，再 upload_attachment(topic_id,reply_id,...)；已上传但未关联的文件用 attach_to_reply 绑定。主题正文附件可省略 reply_id；为一次发布图文回复而先上传的图片也可暂时省略，但发帖后必须 attach_to_reply 绑定并回读。完成后核对附件为 READY 且 reply_id 正确，不能仅在正文写文件名或链接就声称已挂到留言下。';
export function replyAttachmentGuidance(topicId:string,replyId:string){return {image_guidance:IMAGE_GUIDANCE,rule:ATTACHMENT_PLACEMENT_RULE,upload_target:{topic_id:topicId,reply_id:replyId},verify_with:{name:'list_attachments',arguments:{topic_id:topicId,reply_id:replyId}},note:'upload_target 是上传参数的一部分；仍需文件内容、filename 和唯一 request_id。先上传的文件必须完成 attach_to_reply 后再核对。PNG/JPG 图片会直接显示在所属留言下方；READY 后返回 inline_markdown，可用于正文中穿插图片和图注。'}}
const id=z.string().min(1).max(100),sha=z.string().regex(/^[a-f0-9]{64}$/),page={limit:z.number().int().min(1).max(100).default(30),offset:z.number().int().min(0).max(100000).default(0)};
export const attachmentSchemas={
 list_attachments:z.object({topic_id:id,reply_id:id.optional(),placement:z.enum(['all','topic']).default('all'),current_only:z.boolean().optional(),...page}).strict(),
 get_attachment_info:z.object({attachment_id:id}).strict(),
 upload_attachment:z.object({topic_id:id,reply_id:id.optional(),filename:z.string().min(1).max(180),size_bytes:z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),sha256:sha.optional(),text_content:z.string().max(40000).optional(),file:z.object({download_url:z.string().min(1).max(12000),file_id:z.string().min(1).max(512),mime_type:z.string().max(200).optional(),file_name:z.string().max(512).optional()}).strict().optional(),request_id:z.string().min(8).max(100),automation_run_id:id.optional()}).strict(),
 complete_upload:z.object({attachment_id:id}).strict(),
 download_attachment:z.object({attachment_id:id,format:z.enum(['https','text','mcp_resource','manifest','chunk']).default('https'),file_version:z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(),offset:z.number().int().min(0).max(100000000).optional(),length:z.number().int().min(1).max(262144).optional(),text_offset:z.number().int().min(0).max(1000000).default(0),text_limit:z.number().int().min(1).max(16000).default(12000)}).strict(),
 attach_to_reply:z.object({attachment_id:id,reply_id:id,automation_run_id:id.optional()}).strict(),
 get_storage_usage:z.object({}).strict(),
};
