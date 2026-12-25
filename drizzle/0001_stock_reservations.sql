CREATE TABLE `inventory_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`product_id` text NOT NULL,
	`sku` text NOT NULL,
	`warehouse` text DEFAULT 'main' NOT NULL,
	`quantity` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_reservations_order_product_idx` ON `inventory_reservations` (`order_id`,`product_id`,`warehouse`);--> statement-breakpoint
CREATE INDEX `inventory_reservations_order_idx` ON `inventory_reservations` (`order_id`);--> statement-breakpoint
CREATE INDEX `inventory_reservations_status_expires_idx` ON `inventory_reservations` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `inventory_reservations_product_idx` ON `inventory_reservations` (`product_id`,`warehouse`);--> statement-breakpoint
ALTER TABLE `inventory_ledger` ADD `reserved_delta` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `inventory_ledger` ADD `available_after` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `inventory_ledger` SET `available_after` = `balance_after` WHERE `available_after` = 0;