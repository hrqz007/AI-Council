'use client';
import {useEffect,useState} from 'react';
import {openVerifiedPdf} from '../lib/verified-pdf';

export function useVerifiedPdf(file:any){
 const key=file.id+':'+file.sha256+':'+file.size_bytes;
 const [state,setState]=useState<{key:string;pdf:any;error:string}>({key:'',pdf:null,error:''});
 useEffect(()=>{let live=true;const controller=new AbortController();setState({key,pdf:null,error:''});
  openVerifiedPdf(file,controller.signal).then(({pdf})=>{if(live)setState({key,pdf,error:''})}).catch(e=>{if(live)setState({key,pdf:null,error:e.message||'PDF 无法加载'})});
  return()=>{live=false;controller.abort()};
 },[key,file.id,file.size_bytes,file.sha256]);
 return state.key===key?state:{key,pdf:null,error:''};
}
