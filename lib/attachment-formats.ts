// Use the same extensions for the browser picker and the upload API.
export const ATTACHMENT_MIME:Record<string,string>={
 zip:'application/zip',pdf:'application/pdf',md:'text/markdown',txt:'text/plain',
 csv:'text/csv',json:'application/json',jsonl:'application/x-ndjson',
 png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',
 xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 doc:'application/msword',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 py:'text/plain',js:'text/plain',ts:'text/plain',ipynb:'application/json'
};
export const ATTACHMENT_ACCEPT=Object.keys(ATTACHMENT_MIME).map(ext=>'.'+ext).join(',');
