import {READING_COMPLETED_AT_GUIDE} from './paper-reading-time';
import {IMAGE_GUIDANCE} from './image-guide';
import {deliveryGuide} from './paper-delivery-guide';
import {LIBRARY_NOTICE,cardData,overviewData,routeData} from './paper-index-contracts';

export const INDEX_GUIDE_VERSION='2.1';
export const INDEX_FIELD_HELP:Record<string,Record<string,string>>={
 overview:{
  scope:'研究范围与阅读入口：说明本库关注的对象、核心问题和推荐阅读顺序；不重复填写库内数量。',
  major_route_ids:'优先展示/排序的精选路线ID，最多12条；不是全部路线清单，也不是路线总数上限。未精选的有效路线仍在目录分页出现。',
  relationships:'路线之间为什么相关、如何衔接阅读；区分概念关联与有文献依据的引用/方法继承，不编造继承链。',
  representative_paper_ids:'已有同一资料范围的代表论文ID，最多12条；人工选择，外部论文与内部报告按来源类别分开显示。',
  gaps:'本库尚未覆盖或仍需核验的问题，说明下一步应读什么；本库缺少资料不等于领域无人研究。',
  maintenance_note:'维护安排、待处理原因与证据定位；正文说明放对应字段，维护日志不要代替研究框架。'
 },
 route:{
  aliases:'同义名称数组（最多20）；与现有标题/登记别名查重，语义重复仍须精读者读完整目录判断。',
  boundaries:'说明与相近路线的问题边界；概念关联不冒充引用或方法继承。',
  title:'简短明确的路线名称；新增前先无筛选分页读完整有效目录，再用关键词补充查重；已存在则复用原ID。',
  group:'所属浏览分组，先复用已有名称；确需新分组可填新名称，统计自动更新。空值统一展示“未分组”。',
  description:'路线卡片直接展示的简介：用1—3句说明研究什么、解决哪类问题；保留关键边界，建议80—180字。',
  problem:'更具体的研究问题与适用场景，作为展开详情；没有核实依据时留null，不编造结论。',
  representative_paper_ids:'已有且已属于这条路线的论文ID，最多6条，当前展示前3条；贡献引用对应短卡。省略则保留原设置或沿用总览与路线的交集；[]表示明确不指定。新路线先建立，再将论文短卡关联此路线，最后指定代表论文。',
  related_route_ids:'同一资料范围的相关路线ID，最多12条，不得包含自己；仅表示概念相关，不证明引用或方法继承。',
  active:'true显示在默认目录；false停用路线但保留历史与论文关联。路线总数由有效记录动态计算，不固定10条。'
 },
 card:{
  question:'论文试图解决的具体问题；紧凑写清对象、困难与目标。',
  contribution:'一句话说明作者相对既有工作的具体贡献，注明是作者报告、解读推断还是独立实测；不能只写“效果很好”。',
  method:'核心机制及关键执行步骤，细节留在原九章精读，不粘贴整篇正文。',
  model_settings:'分别记录协调者/执行者/评审者等模型角色、完整模型与版本、思考模式/强度和关键推理参数；缺失明确未知，不按参数量自动判定强模型。',
  task_evidence:'任务与数据集、指标/分母、比较条件、关键结果及原文页/表/章节定位；综述区分自身分析与所引用的实验。',
  boundaries:'结论适用的模型、任务和资源条件，以及作者承认或证据显示的限制；不要推断所有场景有效。',
  unverified:'尚未核实的配置、预算、实现或结论，注明待查来源；缺失不是失败证据。',
  record_kind:'EXTERNAL_PAPER外部论文；INTERNAL_REPORT内部综合报告；无法确定填UNKNOWN。内部报告不能充作独立外部证据。',
  curation_state:'NEEDS_BACKFILL待补录；DRAFT整理中；CURATED表示短卡字段、来源、路线和固定版本已整理，不能代表完成科学复核。',
  entry_state:'UNCLASSIFIED入库状态未分类；CANDIDATE候选；ARCHIVED已归档。与精读进度、短卡整理和科学复核分别记录。',
  review_state:'UNKNOWN未知；NOT_REVIEWED未科学复核；PARTIAL部分复核；REVIEWED已按声明范围科学复核。后两项必须填写review_note，不能仅因入库或精读而升级。',
  review_note:'科学复核的实际范围、方法、证据和未核验部分；没有做过的核验不要写成完成。',
  provenance:'本短卡依据的固定论文版本、原文页/章节、站内精读或更正记录；保留可回查来源。',
  paper_version:'固定论文版本，例如arXiv v3及日期、正式会议版；不能用“最新版”代替固定版本。未知留null。',
  source_pdf_id:'同篇论文讨论中状态READY的PDF附件ID；服务端核验归属与哈希。没有确认的PDF留null，禁止借用其他论文附件。',
  route_ids:'引用已存在的同一资料范围路线ID，可多选最多20条；不会复制论文。编辑时保留原有有效关联，再增删需要改变的项。'
 }
};
export const INDEX_SAVE_TOOLS={overview:'save_paper_library_overview',route:'save_paper_route',card:'save_paper_card'};
export type IndexGuideSection='quickstart'|'overview'|'route'|'card'|'delivery'|'all';
const pdfAcquisition = {
  tool: 'fetch_paper_pdf',
  arguments: ['paper_id', 'source_url', 'request_id'],
  discover_sources: 'get_storage_usage.paper_pdf_sources 显示实时公网出站状态，read_paper.pdf_transfer 显示该论文的单文件上限。',
  source: '使用权利人公开且允许自动访问的 HTTPS 全文链接，可含查询参数或经过公开跳转。PMC 推荐使用其官方开放数据服务。',
  new_source: '直接调用 fetch_paper_pdf，所有来源共用公网安全检查。',
  completion: '确认 attachment.state 为 READY 且 primary_linked 为 true，再回读 read_paper 核对附件、SHA256、真实来源和版次。保留既有原文与来源记录。',
  failure: '依据错误代码处理。会话预留已释放时使用新 request_id；LINK_PENDING 时关联已有附件。有登录、付费或验证码时查找合法开放版本。',
};
const common=[
 '新窗口先按原流程读取当前团队协议；本指南只是填写说明，不授予任务、付费调用或管理员权限。',
 '先读取原记录及最新revision，再合并完整data保存。data是完整替换，不是局部补丁；省略字段可能清空内容或恢复默认值。',
 'expected_revision使用刚读取的索引revision；首次创建为0。短卡还要expected_paper_revision=metadata_revision。',
 '每次新编辑使用唯一request_id；相同请求因网络失败重试时复用原request_id和原参数。内容改变、冲突后合并需新request_id。',
 '409版本冲突时重读并人工合并；403说明当前身份无权编辑，不换署名冒充权限。can_edit与实际服务端检查为准。',
 '缺失用null或明确“未知及待核来源”；数组用[]，但完整替换时不得无意删除原关联。完成整理与科学复核分别记录。',
 '保存后读取原对象核对内容、revision及关联；历史用list_paper_index_revisions。总数、更新时间、source_changed和待维护原因由系统计算。',
 '仅在当前用户授权范围内维护；不批量编造摘要，不重写原九章精读，不自动启动模型调用或科研实验。'
];
export function indexMaintenanceHint(section:'overview'|'route'|'card'){
 return {delivery:{responsibility:deliveryGuide.responsibility,check_tool:'check_paper_delivery',guide_arguments:{section:'delivery'}},guide_version:INDEX_GUIDE_VERSION,guide_tool:'get_paper_library_guide',guide_arguments:{section},save_tool:INDEX_SAVE_TOOLS[section],data_fields:INDEX_FIELD_HELP[section],save_rule:common[1],version_rule:common[2],readback_rule:common[6],cache_note:'旧窗口若没有指南工具，当前响应的字段说明仍可使用；按客户端正常方式刷新工具目录或在新窗口读取，不改鉴权。'};
}
export function paperLibraryGuide(section:IndexGuideSection='quickstart'){
 const examples={
  overview:{read_first:{tool:'get_paper_library_overview',arguments:{collection:'test'}},tool:'save_paper_library_overview',arguments:{collection:'test',expected_revision:'latest.revision',request_id:'REPLACE_UNIQUE_REQUEST_ID',reason:'【示例】整理研究范围；替换占位值后仅在授权范围提交',confirm_synthesis_review:false,data:overviewData.parse({scope:'【示例】关注智能体如何组织执行、管理状态与核验结果；先读综述，再按问题选择路线。',relationships:'【示例】按执行、状态与评测问题交叉阅读；具体路线关系待原文核实。',gaps:'【示例】尚需补齐不同任务与模型条件下的证据。',maintenance_note:'示例模板；不代表正式库结论。'})}},
  route:{read_first:{tool:'list_paper_routes',arguments:{collection:'test',limit:50,offset:0},until:'next_offset=null；先不带q/group读完整目录，再用关键词补充查重；确认确需新建才用0'},tool:'save_paper_route',arguments:{collection:'test',expected_revision:0,request_id:'REPLACE_UNIQUE_REQUEST_ID',reason:'【示例】新增路线；提交前查重',data:routeData.parse({title:'【示例】执行结果核验',group:'可靠性与评测',description:'【示例】研究智能体怎样确认工具动作产生预期结果，关注动作回执与任务验收。具体结论待原文核实。',problem:null})}},
  card:{read_first:{tool:'read_paper_card',arguments:{paper_id:'REPLACE_EXISTING_PAPER_ID'}},tool:'save_paper_card',arguments:{paper_id:'REPLACE_EXISTING_PAPER_ID',expected_revision:'latest.card.revision',expected_paper_revision:'latest.card.metadata_revision',request_id:'REPLACE_UNIQUE_REQUEST_ID',reason:'【示例】补录短卡，现有字段应从最新读取结果合并',data:cardData.parse({question:'【示例】工具返回成功是否意味着任务目标已经满足？',contribution:'未知：待阅读原文确认作者实际贡献。',curation_state:'DRAFT',provenance:'示例占位；替换为真实论文版本与页码后提交。'})}}
 };
 const chosen=section==='all'?['overview','route','card']:['quickstart','delivery'].includes(section)?[]:[section];
 const notes={overview:'major_route_ids最多12条仅控制精选入口；所有有效路线由list_paper_routes分页列出。confirm_synthesis_review=true只在实际结合当前资料重新核对综合说明后提交；格式修改保持false或省略。',route:'新增省略route_id；已有路线必须带原route_id和最新revision。title/group/description等属于完整data替换；problem和代表论文字段具有旧客户端省略保留兼容规则，推荐读取后合并。新建路线不得先指定尚未关联的代表论文。',card:'标题、中文标题、作者、年份来自原论文档案，通过原档案维护接口更正；精读状态来自原精读流程，不属于短卡data。CURATED要求七个正文栏、来源类别、provenance、至少一条路线及固定版本或PDF；确实未知写明缺口，不能造数据。科学复核仍独立。'};
 return {ok:true,pdf_acquisition:pdfAcquisition,reading_completion:READING_COMPLETED_AT_GUIDE,image_guidance:IMAGE_GUIDANCE,delivery_guide:section==='quickstart'?{version:deliveryGuide.version,responsibility:deliveryGuide.responsibility,shortest_workflow:deliveryGuide.shortest_workflow,details:{tool:'get_paper_library_guide',section:'delivery'}}:deliveryGuide,guide_version:INDEX_GUIDE_VERSION,section,notice:LIBRARY_NOTICE,read_only:true,execution_authorized:false,workflow:[{step:1,tool:'get_paper_library_overview',purpose:'读总体范围、实时统计和维护队列'},{step:2,tool:'list_paper_routes',purpose:'先不带q/group筛选分页读完整有效目录，next_offset=null才结束；再用关键词补充查重'},{step:3,tool:'list_paper_cards',purpose:'按route_id或maintenance分页查短卡，引用同一paper_id'},{step:4,tool:'read_paper_card',purpose:'读取最新完整data、revision、metadata_revision与can_edit，再核对原文'}],common_rules:common,route_capacity:'路线总数不固定为10，也不受主要路线12个精选位置限制；按有效路线动态统计、按next_offset分页。',templates_are_examples:'示例仅说明结构，不是正式科研内容或写入授权。版本表达式必须从 read_first 的成功回读结果解析为数字，不能直接提交字符串或固定填0。必须替换ID和请求ID；修改已有对象时从最新完整data合并，不能直接提交此空模板覆盖。',sections:Object.fromEntries(chosen.map(k=>[k,{...indexMaintenanceHint(k as 'overview'|'route'|'card'),notes:notes[k as keyof typeof notes],example:examples[k as keyof typeof examples]}])),next_sections:section==='quickstart'?['overview','route','card','delivery']:[]};
}
