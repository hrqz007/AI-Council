// Application limits; host file-handle delivery remains a separate capability.
export const FILE_MAX_BYTES=100_000_000,UPLOAD_PART_BYTES=5*1024*1024,NATIVE_OTHER_MAX_BYTES=10*1024*1024;
export const NATIVE_TIMEOUT_MS=120000,PDF_FETCH_TIMEOUT_MS=75000,PDF_FETCH_MAX_REDIRECTS=2;
export const PDF_SOURCE_URL_MAX = 8192;
export function pdfNetworkPolicy() {
 const strictPublic = typeof Cloudflare !== 'undefined' && Cloudflare.compatibilityFlags?.global_fetch_strictly_public === true;
 return {
  source_policy: strictPublic ? 'PUBLIC_HTTPS_EACH_HOP' : 'PUBLIC_EGRESS_UNAVAILABLE',
  available: strictPublic, source_registration_required: false, manual_approval_required: false,
  connection_policy: 'CLOUDFLARE_PUBLIC_INTERNET', runtime_strictly_public: strictPublic,
  dns_precheck: true, dns_pinning: false,
 };
}
export function fileTransferCapabilities(maxFile=FILE_MAX_BYTES,enabled=true,selfHosted=false){
 const max=Math.min(maxFile,FILE_MAX_BYTES),native=Math.min(max,enabled?FILE_MAX_BYTES:NATIVE_OTHER_MAX_BYTES);
 return {version:'v69',units:'bytes; 100 MB = 100000000 bytes',web_upload:{max_file_bytes:max,part_bytes:UPLOAD_PART_BYTES},https_multipart_upload:{max_file_bytes:max,part_bytes:UPLOAD_PART_BYTES,site_auth_required:!selfHosted},native_import:{pdf_max_bytes:native,zip_max_bytes:native,other_max_bytes:Math.min(max,NATIVE_OTHER_MAX_BYTES),part_bytes:UPLOAD_PART_BYTES,timeout_ms:NATIVE_TIMEOUT_MS,host_file_handle_delivery:selfHosted?'DISABLED':'HOST_DEPENDENT',topic_policy_applies:true},automatic_pdf_fetch:{max_file_bytes:native,timeout_ms:PDF_FETCH_TIMEOUT_MS,max_redirects:PDF_FETCH_MAX_REDIRECTS,...pdfNetworkPolicy(),passes:2,whole_file_buffered:false,topic_policy_applies:true},mcp_chunk_download:{max_file_bytes:enabled?FILE_MAX_BYTES:16384,max_chunk_bytes:262144,registered_pdf_legacy_floor_bytes:10485760},mcp_whole_resource:{registered_pdf_max_bytes:10485760,zip_max_bytes:enabled?20971520:16384,other_max_bytes:16384},limits_scope:'APPLICATION; does not certify host transfer capacity',query_tools:['get_storage_usage','read_paper','read_topic']};
}
