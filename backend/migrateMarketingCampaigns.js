// @ts-check
// FILE LOCATION: backend/migrateMarketingCampaigns.js
// DESCRIPTION: Email marketing hub (Phase 4, Step 14). Admin-written campaigns
//   sent to newsletter subscribers. Each send snapshots its recipients into
//   marketing_campaign_deliveries (one row per address, unique), so a send
//   interrupted by a restart resumes where it stopped and nobody is emailed
//   twice. Additive; idempotent.
// Run from backend/:  node migrateMarketingCampaigns.js
import pool from './config/db.js';

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS marketing_campaigns (
      id INT AUTO_INCREMENT PRIMARY KEY,
      subject VARCHAR(150) NOT NULL,
      headline VARCHAR(150) NULL,
      body TEXT NOT NULL COMMENT 'plain text; paragraphs separated by blank lines',
      image VARCHAR(500) NULL,
      ctaLabel VARCHAR(60) NULL,
      ctaUrl VARCHAR(500) NULL,
      status ENUM('draft','sending','sent') NOT NULL DEFAULT 'draft',
      recipientCount INT NOT NULL DEFAULT 0,
      sentCount INT NOT NULL DEFAULT 0,
      failedCount INT NOT NULL DEFAULT 0,
      createdBy INT NULL,
      sendStartedAt DATETIME NULL,
      sentAt DATETIME NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_campaign_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS marketing_campaign_deliveries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      campaignId INT NOT NULL,
      email VARCHAR(255) NOT NULL,
      status ENUM('pending','sent','failed','skipped') NOT NULL DEFAULT 'pending',
      attemptedAt DATETIME NULL,
      UNIQUE KEY uq_campaign_email (campaignId, email),
      KEY idx_delivery_pending (campaignId, status),
      CONSTRAINT fk_delivery_campaign FOREIGN KEY (campaignId) REFERENCES marketing_campaigns (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  console.log('✅ marketing campaigns schema ready');
  await pool.end();
  process.exit(0);
} catch (err) {
  console.error(`❌ migrateMarketingCampaigns failed: ${/** @type {any} */ (err).message}`);
  await pool.end().catch(() => {});
  process.exit(1);
}
