import {WRITING_TAGS,WRITING_GUIDE,STAGES,JOURNAL_EVENTS,SECTIONS,STATES_ISSUE} from './writing-contracts';
const s={type:'string'},strings={type:'array',items:s},topic_id=s;
const choice=(values:readonly string[])=>({type:'string',enum:[...values]});
const page={limit:{type:'integer',minimum:1,maximum:20},offset:{type:'integer',minimum:0}};
const profile={english_title:s,target:s,stage:choice(STAGES),project_ids:{...strings,description:'关联科研、实验等原主题编号，最多 8 个'},next_step:s,deadline:{...s,description:'YYYY-MM-DD，空字符串清除'}};
export const writingCreateProps={
 writing_tag:choice(WRITING_TAGS),manuscript:{type:'object',properties:profile,additionalProperties:false,description:'只用于 writing，传 {} 也可建稿件。title 为主标题。与 writing_tag 互斥。'}
};
export const writingDefinitions=[
 {name:'list_writing',description:WRITING_GUIDE+' 默认 main。可搜中英文题名、目标刊会、意见、回复及文件名。',read:true,props:{kind:choice(['all','manuscripts','discussions']),collection:choice(['main','archived','test']),q:s,tag:choice(WRITING_TAGS),stage:choice(STAGES),open_only:{type:'boolean'},...page},required:[]},
 {name:'read_manuscript',description:'读取团队自己的稿件，每次返回 head、revision 和一个栏目。默认 versions，issues 为逐条最新意见，history 保留历次修改。翻页沿用 as_of 和 next_offset。版本 id 为对应条目 id。文件仍需通过附件工具下载校验。独立评阅先查 head.active_round。',read:true,
  props:{topic_id,section:choice(SECTIONS),open_only:{type:'boolean'},as_of:{type:'integer',minimum:1},issue_id:s,entry_id:s,...page},required:['topic_id']},
 {name:'save_manuscript',description:'仅写站内记录。expected_revision 来自 read_manuscript。data 按 kind 只传对应字段。profile 完整传回 head.profile。version 用 label、notes、attachment_ids（同帖 READY，旧版保留），可选 stage。submission 用 event、venue、date、version_id，可选 notes、deadline、submission_no、attachment_ids。issue 用 reviewer、comment，可选 version_id、submission_id、plan、location、response、status、resolved_version_id，更新传 issue_id 和完整字段。report 仅传 round_id、body，由被指定 AI 提交，禁止把评语发到普通回复。发起、揭示评阅及最终决定仅 Owner 网页。共享连接需声明实际署名。',read:false,
  props:{topic_id,kind:choice(['profile','version','submission','issue','report']),expected_revision:{type:'integer',minimum:1},request_id:{...s,minLength:8,maxLength:100},attribution:s,
   data:{type:'object',additionalProperties:false,properties:{...profile,label:s,notes:s,attachment_ids:strings,event:choice(JOURNAL_EVENTS),venue:s,date:s,version_id:s,submission_no:s,issue_id:s,reviewer:s,comment:s,submission_id:s,plan:s,location:s,response:s,resolved_version_id:s,status:choice(STATES_ISSUE),round_id:s,body:s}}},
  required:['topic_id','kind','expected_revision','request_id','data']}
];
