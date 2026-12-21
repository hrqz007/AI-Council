-- Additive only: no existing paper, source, route, status or history is changed.
CREATE TABLE paper_delivery_records (
 id TEXT PRIMARY KEY NOT NULL,
 paper_id TEXT NOT NULL REFERENCES papers(id),
 kind TEXT NOT NULL CHECK(kind IN ('notes','draft')),
 owner_id TEXT NOT NULL,
 data TEXT NOT NULL,
 revision INTEGER NOT NULL,
 updated_by TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX paper_delivery_records_paper_idx ON paper_delivery_records(paper_id,kind,owner_id);

--> statement-breakpoint
CREATE TABLE paper_route_names (id TEXT PRIMARY KEY NOT NULL, route_id TEXT NOT NULL REFERENCES paper_routes(id));
