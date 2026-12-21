// Only allowlisted categories leave this function. Never log arbitrary error
// messages, SQL, request arguments, authorization headers or source URLs.
export function toolErrorCategory(error:unknown):string{
 const seen=new Set<unknown>();let current=error;
 for(let depth=0;depth<4&&current instanceof Error&&!seen.has(current);depth++){
  seen.add(current);const message=current.message.slice(0,4096);
  if(/too many terms in compound SELECT/i.test(message))return 'DB_COMPOUND_LIMIT';
  if(/too many SQL variables|too many bound parameters/i.test(message))return 'DB_PARAMETER_LIMIT';
  if(/no such (?:table|column)/i.test(message))return 'DB_SCHEMA_MISMATCH';
  if(/(?:UNIQUE|FOREIGN KEY|NOT NULL|CHECK) constraint failed/i.test(message))return 'DB_CONSTRAINT';
  if(/D1_(?:ERROR|EXEC_ERROR)/.test(message)&&/timeout|timed out|overload|busy/i.test(message))return 'DB_TRANSIENT';
  current=current.cause;
 }
 return 'UNCLASSIFIED';
}

// Fixed diagnostic vocabulary only; raw database messages can contain SQL/data.
export function databaseFailureDetail(error:unknown):string{
 const seen=new Set<unknown>();let current=error;
 for(let depth=0;depth<4&&current instanceof Error&&!seen.has(current);depth++){
  seen.add(current);const message=current.message.slice(0,4096);
  if(/D1_(?:ERROR|EXEC_ERROR)/.test(message)){
   if(/too many|request limit|query limit/i.test(message))return 'REQUEST_LIMIT';
   if(/timeout|timed out/i.test(message))return 'TIMEOUT';
   if(/overload/i.test(message))return 'OVERLOADED';
   if(/busy/i.test(message))return 'BUSY';
  }
  current=current.cause;
 }
 return 'UNCLASSIFIED';
}
