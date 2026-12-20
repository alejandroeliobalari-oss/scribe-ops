-- Companies with or without clients (multi-company M7, docs/adr/0067). A Client can be marked
-- "Our own": the company's own locations, for a company that staffs clients and itself. Additive:
-- every existing Client stays a real client, so nothing changes for ScribeAmerica.
ALTER TABLE `clients` ADD `internal` integer DEFAULT false NOT NULL;
