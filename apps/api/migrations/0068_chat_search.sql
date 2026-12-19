-- Chat message search (docs/adr/0062). A full-text index (SQLite FTS5) of every message's words,
-- kept in step by triggers, so a search reads only the matching messages instead of every row.
-- chat_search_keys gives each message a fixed number for the index; the index never relies on
-- chat_messages' hidden rowid (which a VACUUM may renumber). Removed messages leave the index.
-- Both are left out of backups: restoring chat_messages fills them again through the triggers.
CREATE TABLE `chat_search_keys` (`n` integer PRIMARY KEY AUTOINCREMENT, `message_id` text NOT NULL);--> statement-breakpoint
CREATE UNIQUE INDEX `chat_search_keys_message_uq` ON `chat_search_keys` (`message_id`);--> statement-breakpoint
CREATE VIRTUAL TABLE `chat_messages_fts` USING fts5(`body`, tokenize = 'unicode61 remove_diacritics 2');--> statement-breakpoint
INSERT INTO `chat_search_keys` (`message_id`) SELECT `id` FROM `chat_messages` WHERE `body` IS NOT NULL AND `body` <> '' AND `removed_at` IS NULL ORDER BY `created_at`;--> statement-breakpoint
INSERT INTO `chat_messages_fts` (`rowid`, `body`) SELECT k.`n`, m.`body` FROM `chat_search_keys` k JOIN `chat_messages` m ON m.`id` = k.`message_id`;--> statement-breakpoint
CREATE TRIGGER `chat_messages_search_ai` AFTER INSERT ON `chat_messages` WHEN new.`body` IS NOT NULL AND new.`body` <> '' AND new.`removed_at` IS NULL BEGIN
  INSERT INTO `chat_search_keys` (`message_id`) VALUES (new.`id`);
  INSERT INTO `chat_messages_fts` (`rowid`, `body`) VALUES (last_insert_rowid(), new.`body`);
END;--> statement-breakpoint
CREATE TRIGGER `chat_messages_search_au` AFTER UPDATE OF `body`, `removed_at` ON `chat_messages` BEGIN
  DELETE FROM `chat_messages_fts` WHERE `rowid` = (SELECT `n` FROM `chat_search_keys` WHERE `message_id` = old.`id`);
  DELETE FROM `chat_search_keys` WHERE `message_id` = old.`id`;
  INSERT INTO `chat_search_keys` (`message_id`) SELECT new.`id` WHERE new.`body` IS NOT NULL AND new.`body` <> '' AND new.`removed_at` IS NULL;
  INSERT INTO `chat_messages_fts` (`rowid`, `body`) SELECT last_insert_rowid(), new.`body` WHERE new.`body` IS NOT NULL AND new.`body` <> '' AND new.`removed_at` IS NULL;
END;--> statement-breakpoint
CREATE TRIGGER `chat_messages_search_ad` AFTER DELETE ON `chat_messages` BEGIN
  DELETE FROM `chat_messages_fts` WHERE `rowid` = (SELECT `n` FROM `chat_search_keys` WHERE `message_id` = old.`id`);
  DELETE FROM `chat_search_keys` WHERE `message_id` = old.`id`;
END;
