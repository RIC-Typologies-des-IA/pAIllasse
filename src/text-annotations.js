export function createTextAnchor(value,start,end){
 const text=String(value??""),from=Math.max(0,Math.min(text.length,Number(start)||0)),to=Math.max(from,Math.min(text.length,Number(end)||0));
 if(from===to)return null;
 return {version:1,offsetEncoding:"utf-16",start:from,end:to,quote:text.slice(from,to),prefix:text.slice(Math.max(0,from-48),from),suffix:text.slice(to,Math.min(text.length,to+48))};
}
export function resolveTextAnchor(value,anchor){
 const text=String(value??"");if(!anchor)return {status:"unanchored"};
 if(typeof anchor==="string"){if(!anchor)return {status:"unanchored"};const at=text.indexOf(anchor);return at<0?{status:"orphaned"}:text.indexOf(anchor,at+1)>=0?{status:"ambiguous"}:{status:"resolved",start:at,end:at+anchor.length};}
 const quote=String(anchor.quote??"");if(!quote)return {status:"orphaned"};const start=Number(anchor.start),end=Number(anchor.end);
 if(Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>=start&&text.slice(start,end)===quote)return {status:"resolved",start,end,exact:true};
 const matches=[];let cursor=0;while((cursor=text.indexOf(quote,cursor))!==-1){const prefix=String(anchor.prefix??""),suffix=String(anchor.suffix??""),left=prefix?text.slice(Math.max(0,cursor-prefix.length),cursor):"",right=suffix?text.slice(cursor+quote.length,cursor+quote.length+suffix.length):"",score=(prefix&&left.endsWith(prefix)?1:0)+(suffix&&right.startsWith(suffix)?1:0);matches.push({start:cursor,end:cursor+quote.length,score});cursor+=Math.max(1,quote.length);}
 if(!matches.length)return {status:"orphaned"};matches.sort((a,b)=>b.score-a.score);if(matches.length>1&&matches[0].score===matches[1].score)return {status:"ambiguous"};return {status:"resolved",start:matches[0].start,end:matches[0].end,exact:false};
}
export function describeTextAnchor(anchor){if(!anchor)return "";if(typeof anchor==="string")return anchor;return anchor.quote?"« "+anchor.quote+" » (caractères "+anchor.start+"–"+anchor.end+")":"";}