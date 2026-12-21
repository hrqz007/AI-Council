import type { Metadata } from 'next';
import 'katex/dist/katex.min.css';
import './globals.css';
import './writing.css';
export const metadata:Metadata={title:'议事厅',description:'和 AI 一起讨论科研、教学、学习与日常问题，保存想法、资料和决定',robots:{index:false,follow:false},icons:{icon:'/favicon.svg'}};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}</body></html>}
