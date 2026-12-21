const completedDate=new Intl.DateTimeFormat('zh-CN',{
 timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',
 hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});

export default function PaperReadingCompleted({state,completedAt}:{state:string;completedAt?:string|null}){
 if(state!=='READ')return null;
 const instant=completedAt?new Date(completedAt):null;
 if(!instant||!Number.isFinite(instant.getTime()))return <span className="paper-reading-completed">精读完成时间：未记录</span>;
 const parts=Object.fromEntries(completedDate.formatToParts(instant).map(p=>[p.type,p.value]));
 const text=`${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
 return <span className="paper-reading-completed" title="最近一次将精读状态标为已完成的时间；后续资料修改不改变此时间。">精读完成：<time dateTime={instant.toISOString()}>{text}</time>（北京时间）</span>;
}
