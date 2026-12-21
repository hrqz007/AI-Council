'use client';
export default function SummaryCoverage({coverage,topicId}:{coverage:any;topicId:string}){
 if(!coverage)return null;
 return <div className={'summary-coverage '+(!coverage.known||coverage.pending_changes?'needs-update':'current')}><span className="coverage-dot"/><div><b>{!coverage.known?'覆盖范围尚未标注':coverage.pending_changes?'摘要之后还有讨论变化':'摘要已标注覆盖当前讨论'}</b><p>{!coverage.known?'此摘要保留原文；编辑时可明确标注整理到哪里。':`已覆盖 ${coverage.covered_replies} 条现存回复；另有 ${coverage.new_replies} 条新回复，${coverage.pending_changes} 项内容变化待核对。`}</p>{coverage.first_pending_reply_id&&<a href={'/?topic='+encodeURIComponent(topicId)+'&reply='+encodeURIComponent(coverage.first_pending_reply_id)}>查看待纳入的回复 →</a>}</div></div>;
}
