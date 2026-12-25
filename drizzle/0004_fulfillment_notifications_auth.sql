ALTER TABLE `users` ADD COLUMN `email_verified_at` text;
--> statement-breakpoint
UPDATE `users` SET `email_verified_at` = `created_at` WHERE `email_verified_at` IS NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `fulfilled_by_shipments` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE `shipments` (
  `id` text PRIMARY KEY NOT NULL,
  `reference` text NOT NULL,
  `order_id` text NOT NULL,
  `carrier` text NOT NULL DEFAULT '',
  `service` text NOT NULL DEFAULT '',
  `tracking_number` text,
  `tracking_url` text,
  `status` text NOT NULL DEFAULT 'pending',
  `notes` text NOT NULL DEFAULT '',
  `cancel_reason` text NOT NULL DEFAULT '',
  `shipped_at` text,
  `delivered_at` text,
  `cancelled_at` text,
  `created_by` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shipments_reference_idx` ON `shipments` (`reference`);
--> statement-breakpoint
CREATE INDEX `shipments_order_idx` ON `shipments` (`order_id`);
--> statement-breakpoint
CREATE INDEX `shipments_status_idx` ON `shipments` (`status`);
--> statement-breakpoint
CREATE INDEX `shipments_created_at_idx` ON `shipments` (`created_at`);
--> statement-breakpoint
CREATE TABLE `shipment_items` (
  `id` text PRIMARY KEY NOT NULL,
  `shipment_id` text NOT NULL,
  `order_id` text NOT NULL,
  `line_index` integer NOT NULL,
  `line_key` text NOT NULL,
  `product_id` text NOT NULL,
  `sku` text NOT NULL,
  `name` text NOT NULL,
  `options` text NOT NULL DEFAULT '{}',
  `quantity` integer NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`)
);
--> statement-breakpoint
CREATE INDEX `shipment_items_shipment_idx` ON `shipment_items` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX `shipment_items_order_idx` ON `shipment_items` (`order_id`);
--> statement-breakpoint
CREATE INDEX `shipment_items_line_idx` ON `shipment_items` (`order_id`, `line_key`);
--> statement-breakpoint
CREATE TABLE `order_events` (
  `id` text PRIMARY KEY NOT NULL,
  `order_id` text NOT NULL,
  `type` text NOT NULL,
  `title` text NOT NULL,
  `description` text NOT NULL DEFAULT '',
  `metadata` text NOT NULL DEFAULT '{}',
  `visible_to_customer` integer NOT NULL DEFAULT 1,
  `actor` text,
  `created_at` text NOT NULL,
  FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`)
);
--> statement-breakpoint
CREATE INDEX `order_events_order_idx` ON `order_events` (`order_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `email_outbox` (
  `id` text PRIMARY KEY NOT NULL,
  `template` text NOT NULL,
  `to_email` text NOT NULL,
  `to_name` text NOT NULL DEFAULT '',
  `subject` text NOT NULL,
  `html` text NOT NULL,
  `text` text NOT NULL,
  `status` text NOT NULL DEFAULT 'queued',
  `provider` text NOT NULL DEFAULT 'resend',
  `provider_message_id` text,
  `attempts` integer NOT NULL DEFAULT 0,
  `max_attempts` integer NOT NULL DEFAULT 5,
  `last_error` text,
  `next_attempt_at` text NOT NULL,
  `dedupe_key` text,
  `order_id` text,
  `user_id` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  `sent_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_outbox_dedupe_key_idx` ON `email_outbox` (`dedupe_key`);
--> statement-breakpoint
CREATE INDEX `email_outbox_status_idx` ON `email_outbox` (`status`, `next_attempt_at`);
--> statement-breakpoint
CREATE INDEX `email_outbox_order_idx` ON `email_outbox` (`order_id`);
--> statement-breakpoint
CREATE INDEX `email_outbox_created_at_idx` ON `email_outbox` (`created_at`);
--> statement-breakpoint
CREATE TABLE `password_reset_tokens` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `token_hash` text NOT NULL,
  `expires_at` text NOT NULL,
  `used_at` text,
  `requested_ip` text,
  `created_at` text NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `password_reset_tokens_hash_idx` ON `password_reset_tokens` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `password_reset_tokens_user_idx` ON `password_reset_tokens` (`user_id`);
--> statement-breakpoint
CREATE TABLE `email_verification_tokens` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `email` text NOT NULL,
  `token_hash` text NOT NULL,
  `expires_at` text NOT NULL,
  `used_at` text,
  `created_at` text NOT NULL,
  FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_verification_tokens_hash_idx` ON `email_verification_tokens` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `email_verification_tokens_user_idx` ON `email_verification_tokens` (`user_id`);
--> statement-breakpoint
INSERT INTO `order_events` (`id`, `order_id`, `type`, `title`, `description`, `metadata`, `visible_to_customer`, `actor`, `created_at`)
SELECT lower(hex(randomblob(16))), o.`id`, 'order_created', 'Order placed', 'We received order ' || o.`reference` || ' and are awaiting payment confirmation.', '{}', 1, 'system', o.`created_at`
FROM `orders` o;
--> statement-breakpoint
INSERT INTO `order_events` (`id`, `order_id`, `type`, `title`, `description`, `metadata`, `visible_to_customer`, `actor`, `created_at`)
SELECT lower(hex(randomblob(16))), o.`id`, 'payment_received', 'Payment confirmed', 'Payment was received and the order is being prepared.', '{}', 1, 'system',
  COALESCE((SELECT MIN(p.`created_at`) FROM `payments` p WHERE p.`order_id` = o.`id` AND p.`status` = 'succeeded'), o.`updated_at`)
FROM `orders` o
WHERE o.`status` IN ('paid', 'fulfilled', 'partially_refunded', 'refunded', 'disputed');
