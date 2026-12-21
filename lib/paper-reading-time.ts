// Derive completion from the atomic state-change history, never from mutable
// paper/report/card update timestamps. The existing object/revision index keeps
// this lookup scoped to one paper. No historical records are rewritten.
export const readingCompletedAtSql=`CASE WHEN p.reading_state='READ' THEN (
 SELECT cr.created_at FROM content_revisions cr
 WHERE cr.object_type='paper' AND cr.object_id=p.id
 AND CASE WHEN json_valid(cr.before_content) THEN json_extract(cr.before_content,'$.reading_state') END IN ('TO_READ','READING','NEEDS_MORE')
 AND CASE WHEN json_valid(cr.after_content) THEN json_extract(cr.after_content,'$.reading_state') END='READ'
 ORDER BY cr.revision DESC LIMIT 1
) ELSE NULL END`;

export const READING_COMPLETED_AT_GUIDE='reading_completed_at 为最近一次从未完成转为 READ 的系统登记时间（UTC ISO 8601），从版本历史只读推导；当前未完成或缺少可信历史时为 null。更正标题、短卡或精读内容不会刷新该时间；重新精读完成会更新。Agent 不需手填时间。';
