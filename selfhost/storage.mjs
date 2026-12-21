// Only the D1 and object-store operations used by AI Council. Single Linux host.
import fs from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash, randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import assert from 'node:assert/strict';

export const sha = value => createHash('sha256').update(value).digest('hex');
export function database(directory, fresh = false) {
  const file = join(directory, 'council.sqlite');
  if (fresh) fs.closeSync(fs.openSync(file, 'wx', 0o600));
  assert(fs.lstatSync(file).isFile(), 'Database missing');
  const sql = new DatabaseSync(file, {enableForeignKeyConstraints:true});
  function transaction(operation) {
    sql.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      sql.exec('COMMIT');
      return result;
    } catch (err) {
      sql.exec('ROLLBACK');
      throw err;
    }
  }
  try {
    sql.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
    const names = JSON.parse(fs.readFileSync('drizzle/meta/_journal.json')).entries.map(x => x.tag+'.sql');
    transaction(() => {
      if (fresh) sql.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT UNIQUE, sha256 TEXT NOT NULL)');
      const applied = sql.prepare('SELECT * FROM d1_migrations ORDER BY id').all();
      assert(fresh || applied.length > 0, 'Missing migration history');
      assert(applied.length <= names.length, 'Database from newer software');
      names.forEach((name,i) => {
        const source = fs.readFileSync(join('drizzle',name),'utf8');
        const digest = sha(source);
        if (i < applied.length) {
          const row = applied[i];
          assert(row.id===i && row.name===name && row.sha256===digest,'Migration history mismatch');
        } else {
          sql.exec(source);
          sql.prepare('INSERT INTO d1_migrations VALUES(?,?,?)').run(i, name, digest);
        }
      });
      assert(!sql.prepare('PRAGMA foreign_key_check').get(),'Foreign key failure');
    });
    assert.equal(sql.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    // Approval sessions are meaningful only inside a live browser session.
    sql.exec('DELETE FROM approval_sessions');
  } catch (err) { sql.close(); throw err; }

  class Statement {
    constructor(query, values=[]) { this.query=query; this.values=values; }
    bind(...values) { return new Statement(this.query, values); }
    execute() {
      const stmt = sql.prepare(this.query);
      const params = this.values.map(v => typeof v==='boolean' ? Number(v) : v);
      if (stmt.columns().length) {
        const rows = stmt.all(...params);
        return {success:true,results:rows.map(row=>({...row})),meta:{changes:0,rows_read:rows.length}};
      }
      const result = stmt.run(...params);
      return {success:true,results:[],meta:{changes:result.changes,last_row_id:result.lastInsertRowid}};
    }
    async first(column) {
      const row=this.execute().results[0];
      return (column===undefined ? row : row?.[column]) ?? null;
    }
    async all() { return this.execute(); }
    async run() { return this.execute(); }
  }
  return {
    prepare: query=>new Statement(query),
    async batch(statements) {
      // No await inside the transaction. Keep changes() and trigger effects on this connection.
      return transaction(()=>statements.map(stmt=>stmt.execute()));
    },
    close:()=>sql.close()
  };
}

function syncDir(dir) {
  const fd = fs.openSync(dir,'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
export function publish(file, chunks, replace=false) {
  const temp = file+'.'+randomUUID()+'.tmp';
  const fd = fs.openSync(temp,'wx',0o600);
  try {
    try {
      for (const chunk of chunks) fs.writeFileSync(fd,chunk);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    if (replace) fs.renameSync(temp,file);
    else fs.linkSync(temp,file); // never overwrite a committed object
    syncDir(join(file,'..'));
  } finally { fs.rmSync(temp,{force:true}); }
}

export function bucket(directory) {
  const objects=join(directory,'objects');
  const parts=join(directory,'parts');
  for (const dir of [objects,parts]) assert(fs.lstatSync(dir).isDirectory());
  const target = key => join(objects,sha(key));
  async function head(key) {
    const stat=fs.lstatSync(target(key),{throwIfNoEntry:false,bigint:true});
    if (!stat) return null;
    assert(stat.isFile());
    const tag=sha([stat.ino,stat.size,stat.mtimeNs].join('-'));
    return {key,size:Number(stat.size),etag:tag,version:tag};
  }
  function resume(key, uploadId) {
    assert(/^[a-f0-9-]{36}$/.test(uploadId));
    const dir=join(parts,sha(key)+'-'+uploadId);
    function partPath(n) {
      assert(Number.isInteger(n) && n>0 && n<=10000);
      assert(fs.lstatSync(dir).isDirectory());
      return join(dir,String(n));
    }
    function discard() { fs.rmSync(dir,{recursive:true,force:true}); }
    return {
      uploadId, key,
      async uploadPart(partNumber, bytes) {
        const part=partPath(partNumber);
        const etag=sha(bytes);
        if (fs.existsSync(part)) assert(sha(fs.readFileSync(part))===etag,'Conflicting part');
        else publish(part,[bytes]);
        return {partNumber,etag};
      },
      async complete(list) {
        function* chunks() {
          assert(list.length);
          for (const [i,p] of list.entries()) {
            assert.equal(p.partNumber,i+1);
            const bytes=fs.readFileSync(partPath(i+1));
            assert.equal(sha(bytes),p.etag,'Part checksum mismatch');
            yield bytes;
          }
        }
        publish(target(key),chunks());
        discard();
        return head(key);
      },
      async abort() { discard(); }
    };
  }
  return {
    head,
    async get(key, {range,onlyIf}={}) {
      const meta=await head(key);
      if (!meta || (onlyIf && onlyIf.etagMatches!==meta.etag)) return meta;
      const start=range?.offset??0, length=range?.length??meta.size;
      assert(Number.isSafeInteger(start) && start>=0 && Number.isSafeInteger(length) && length>0 && length+start<=meta.size);
      const body=Readable.toWeb(fs.createReadStream(target(key),{start,end:start+length-1}));
      return {...meta,body,range:{offset:start,length},text:()=>new Response(body).text(),arrayBuffer:()=>new Response(body).arrayBuffer()};
    },
    async put(key, bytes, options={}) {
      if (options.sha256) assert.equal(sha(bytes),options.sha256);
      publish(target(key),[bytes]);
      return head(key);
    },
    async delete(key) { fs.rmSync(target(key),{force:true}); },
    async createMultipartUpload(key) {
      const id=randomUUID();
      fs.mkdirSync(join(parts,sha(key)+'-'+id),{mode:0o700});
      return resume(key,id);
    },
    resumeMultipartUpload:resume
  };
}

// Supply the Web Stream digest used by the existing multipart finalizer.
export class DigestStream extends WritableStream {
  constructor(name) {
    assert.equal(name,'SHA-256');
    const hash=createHash('sha256');
    const {promise,resolve,reject}=Promise.withResolvers();
    super({write:b=>{hash.update(b);},close:()=>resolve(Uint8Array.from(hash.digest()).buffer),abort:reject});
    promise.catch(()=>{});
    this.digest=promise;
  }
}
