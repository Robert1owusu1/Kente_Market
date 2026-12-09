// @ts-check
// FILE LOCATION: backend/migrateTryOnGallery.js
// DESCRIPTION: Try-on gallery / UGC (Phase 4, Step 13). A customer may choose
//   to share one of their AI try-on results. Sharing copies the image into a
//   separate gallery store (results themselves stay private and expire); an
//   admin must approve a post before it is public; the customer can withdraw
//   it at any time (the copy is then deleted). Additive; idempotent.
// Run from backend/:  node migrateTryOnGallery.js
import pool from './config/db.js';

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tryon_gallery_posts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      userId INT NOT NULL,
      productId INT NOT NULL,
      jobId CHAR(36) NOT NULL COMMENT 'the try-on job this was shared from (one post per job)',
      imageKey CHAR(36) NULL COMMENT 'random file name in the gallery store; NULL once deleted',
      caption VARCHAR(280) NULL,
      displayName VARCHAR(80) NOT NULL COMMENT 'name shown publicly, e.g. "Ama K."',
      status ENUM('pending','approved','rejected','withdrawn') NOT NULL DEFAULT 'pending',
      consentAt DATETIME NOT NULL COMMENT 'customer agreed to public display',
      moderatedBy INT NULL,
      moderatedAt DATETIME NULL,
      rejectReason VARCHAR(255) NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_gallery_job (jobId),
      UNIQUE KEY uq_gallery_image (imageKey),
      KEY idx_gallery_status (status, moderatedAt),
      KEY idx_gallery_product (productId, status),
      KEY idx_gallery_user (userId, status),
      CONSTRAINT fk_gallery_user FOREIGN KEY (userId) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);
  console.log('✅ try-on gallery schema ready');
  await pool.end();
  process.exit(0);
} catch (err) {
  console.error(`❌ migrateTryOnGallery failed: ${/** @type {any} */ (err).message}`);
  await pool.end().catch(() => {});
  process.exit(1);
}
