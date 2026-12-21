'use client';
import {BookOpen,Handshake,ChartNoAxesColumn,ChevronRight,FileText,GraduationCap,Lightbulb,MessagesSquare,Play,type LucideIcon} from 'lucide-react';
import {CATEGORIES} from '@/lib/contracts';

const icons:Record<string,LucideIcon>={coordination:Handshake,research:FileText,teaching:GraduationCap,general:MessagesSquare,learning:BookOpen,design:Lightbulb,execution:Play,review:ChartNoAxesColumn};
export function WorkspaceIcon({id,size=19}:{id:string;size?:number}){const Icon=icons[id]||MessagesSquare;return <Icon size={size} aria-hidden="true"/>}
export type DiscussionDraft={title:string;body:string};
export const workspaceStarters:Record<string,DiscussionDraft[]>={
 teaching:[
  {title:'一起备一节课',body:'## 课程与学生\n课程 / 章节：\n学生年级、已有基础：\n课时：\n\n## 希望学生学会什么\n\n## 目前的思路与材料\n\n## 希望 AI 帮助的地方\n请结合以上信息，和我一起打磨教学流程、课堂活动与学习效果检查。'},
  {title:'设计习题与讲评',body:'## 知识点与学生水平\n\n## 题型、难度与题量\n\n## 常见错误或现有题目\n\n## 希望得到的帮助\n一起设计习题、参考答案、解题思路与讲评重点。'},
  {title:'记录一次教学反思',body:'## 这次课的目标\n\n## 课堂上实际发生了什么\n\n## 学生的反馈与作品\n\n## 我想讨论的问题\n\n## 下次可以尝试的改进\n'},
 ],
 general:[
  {title:'聊一个还没想清的问题',body:'最近我在想：\n\n相关背景：\n\n我希望先聊聊、理清思路，不急着下结论。'},
  {title:'一起比较一个选择',body:'## 我正在考虑的选择\n\n## 对我重要的事情\n\n## 已知情况与限制\n\n## 希望一起分析的疑问\n'},
 ],
 learning:[
  {title:'制定一个学习计划',body:'## 想学什么，为什么\n\n## 目前的基础\n\n## 可投入的时间\n\n## 希望达成的目标\n\n请和我一起把目标拆成可执行的学习步骤。'},
  {title:'把一个概念讲明白',body:'我想理解的概念：\n\n我目前的理解：\n\n卡住的地方：\n\n请从我的基础出发，用例子和循序渐进的问题帮助我理解。'},
 ],
};

export function WorkspaceOverview({onOpen}:{onOpen:(id:string)=>void}){
 return <section className="workspace-overview" aria-label="选择讨论工作区">
  <div className="workspace-section-heading"><h2>今天想聊什么？</h2><span>选一个工作区，让想法各有归处</span></div>
  <div className="workspace-grid">{CATEGORIES.filter(c=>c.group==='workspace').map(c=><a key={c.id} className={'workspace-card workspace-'+c.id} href={'/?category='+c.id} onClick={e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&e.button===0){e.preventDefault();onOpen(c.id)}}}>
   <span className="workspace-symbol"><WorkspaceIcon id={c.id} size={23}/></span><h3>{c.name}</h3><p>{c.description}</p><span className="workspace-enter">进入讨论<ChevronRight size={14}/></span>
  </a>)}</div>
 </section>
}

export function WorkspaceStarters({category,onStart}:{category:string;onStart:(draft:DiscussionDraft)=>void}){
 const starters=workspaceStarters[category];
 if(!starters)return null;
 return <section className="workspace-starters" aria-label="讨论起点"><span>从这里开始</span><div>{starters.map(draft=><button key={draft.title} onClick={()=>onStart(draft)}><Lightbulb size={15}/>{draft.title}</button>)}</div><small>打开可编辑的讨论提纲，写好后再发布。</small></section>
}
