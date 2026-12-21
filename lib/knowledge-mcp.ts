import {COURSE_GUIDE} from './courses';
import {SEARCH_GUIDE} from './knowledge-search';
const str={type:'string'},revision={type:'integer',minimum:0},page={limit:{type:'integer',minimum:1,maximum:50},offset:{type:'integer',minimum:0}},ids={type:'array',items:str},kind={type:'string',enum:['learning','teaching']};
export const knowledgeDefinitions=[
 {name:'import_course_lessons',description:'从课程原主题已有留言中导入分讲目录。仅识别明确的第 N 讲标题，绑定留言和当前附件。默认 preview=true 只返回候选；preview=false 才保存。每次最多扫描20条留言，按 next_offset 继续；已有讲次不覆盖、已移除条目不自动恢复，不改变个人学习进度。',read:false,props:{course_id:str,offset:{type:'integer',minimum:0},preview:{type:'boolean'}},required:['course_id']},
 {name:'search_forum',description:SEARCH_GUIDE,read:true,props:{q:{type:'string',minLength:1,maxLength:160},kind:{type:'string',enum:['all','topic','manuscript','reply','summary','paper','document','translation','course','attachment','failure']},category_id:str,include_tests:{type:'boolean'},...page},required:['q']},
 {name:'attachment_search_status',description:'读取附件正文索引覆盖情况；未索引、扫描件、提取错误或超出上限不代表全文无命中。无需模型调用。',read:true,props:{},required:[]},
 {name:'list_courses',description:COURSE_GUIDE,read:true,props:{q:str,include_archived:{type:'boolean'},include_tests:{type:'boolean'},...page},required:[]},
 {name:'read_course',description:'按分讲读取课程目录、材料状态、关联留言/附件/论文。按 next_offset 继续。共享接口不返回 Owner 私人学习进度。',read:true,props:{course_id:str,lesson_id:str,...page},required:['course_id']},
 {name:'save_course',description:COURSE_GUIDE+' 用教学或学习主题 topic_id 登记课程；新目录 expected_revision=0，修改时传当前 revision。',read:false,props:{topic_id:str,title:str,description:str,kind,expected_revision:revision},required:['topic_id','title','kind','expected_revision']},
 {name:'save_course_lesson',description:'创建或修改一讲。新增时 request_id 固定用于重试，expected_revision=0；修改需 lesson_id 与当前 revision。position 决定排序。材料可以关联本主题 reply_id、attachment_ids 和论文 paper_ids；附件保留原归属。material_state=READY 只表示备课资料完成，不表示用户学完。完整提交所有字段，防止误清空引用。',read:false,props:{course_id:str,lesson_id:str,request_id:{type:'string',minLength:8,maxLength:100},expected_revision:revision,title:str,description:str,position:{type:'integer',minimum:1,maximum:100000},material_state:{type:'string',enum:['PLANNED','PREPARING','READY']},reply_id:{type:['string','null']},attachment_ids:{...ids,maxItems:20},paper_ids:{...ids,maxItems:10}},required:['course_id','request_id','expected_revision','title','position']}
];
