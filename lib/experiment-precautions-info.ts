// One editable, versioned forum post; the body is never duplicated in prompts.
export const EXPERIMENT_PRECAUTIONS_TOPIC='topic_council_precautions';
export const EXPERIMENT_PRECAUTIONS={
 topic_id:EXPERIMENT_PRECAUTIONS_TOPIC,
 title:'实验注意事项｜开跑前必读',
 url:'/?view=failures&section=precautions',
 pinned:true,
 required_before_experiment:true,
 read_with:{tool:'read_topic',arguments:{topic_id:EXPERIMENT_PRECAUTIONS_TOPIC,reply_limit:1}},
 version_field:'topic.content_revision'
} as const;
export const EXPERIMENT_PRECAUTIONS_GUIDE='所有参与实验的 Agent：新实验、恢复运行或切换执行版本前，先 read_topic(topic_id="'+EXPERIMENT_PRECAUTIONS_TOPIC+'",reply_limit=1) 读取独立置顶的《实验注意事项》，核对 topic.content_revision。同一次实验同版本不重复全文读取，内容或执行条件变化后再读；只按需检索相关复盘。本帖独立维护，不扩充长期协议，也不授予实验或费用权限。';
