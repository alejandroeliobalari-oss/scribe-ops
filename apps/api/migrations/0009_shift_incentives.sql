ALTER TABLE `shifts` ADD `incentive_cents` integer;--> statement-breakpoint
ALTER TABLE `shifts` ADD `incentive_note` text;--> statement-breakpoint
ALTER TABLE `shifts` ADD `precharted` integer DEFAULT false NOT NULL;