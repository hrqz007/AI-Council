type SheetMetrics={width:number;height:number;clientWidth:number;clientHeight:number;scrollWidth:number;scrollHeight:number};

// html-to-image copies computed margins. A centered sheet's resolved margin
// shifts the cloned sheet inside an SVG whose viewport excludes that margin,
// leaving a blank strip on the left and cropping the right column.
export function facsimileCaptureFrame(m:SheetMetrics){
 if(Object.values(m).some(n=>!Number.isFinite(n)||n<0)||m.width<1||m.height<1)throw Error('导出页面尺寸无效');
 // Keep the paper's measured layout width, including fractional CSS pixels.
 // Extend only the capture viewport when content overflows the border box.
 const width=Math.ceil(m.width+Math.max(0,m.scrollWidth-m.clientWidth));
 const height=Math.ceil(m.height+Math.max(0,m.scrollHeight-m.clientHeight));
 return {width,height,style:{
  width:m.width+'px',height:m.height+'px',boxSizing:'border-box',
  margin:'0px',marginLeft:'0px',marginRight:'0px',marginTop:'0px',marginBottom:'0px',marginInline:'0px',marginBlock:'0px',
  position:'static',inset:'auto',transform:'none',minWidth:'0px',maxWidth:'none',maxHeight:'none',
 }};
}
