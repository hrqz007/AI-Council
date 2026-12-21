import Markdown from './markdown';
import {translationMathBody} from '../lib/translation-math';
export default function TranslationText({block,pdfSha}:{block:{source:string;zh:string;page:number};pdfSha?:string}){
 return <Markdown academic body={translationMathBody(block,pdfSha)}/>;
}
