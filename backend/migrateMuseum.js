// @ts-check
// FILE LOCATION: backend/migrateMuseum.js
// DESCRIPTION: Kente Museum exhibits (Phase 4, Step 12). Curated, admin-written
//   entries about Kente patterns and their history, independent of products
//   (the museum used to show only products that happened to carry pattern
//   metadata, so it was nearly empty). Each published exhibit gets its own
//   page (/museum/:slug) and links to products woven in that pattern.
//   Seeds a few widely documented patterns as UNPUBLISHED drafts: an admin
//   must check the wording with Bonwire weavers and add a photo before
//   publishing. Additive; idempotent (seed rows are keyed by slug).
// Run from backend/:  node migrateMuseum.js
import pool from './config/db.js';

const DRAFT_NOTE = 'Draft starter text: verify the meaning and history with Bonwire weavers and add a photograph before publishing.';

const SEED = [
  {
    slug: 'adweneasa', title: 'Adweneasa', patternName: 'Adweneasa',
    meaning: 'My skill is exhausted',
    history: 'A design in which every part of the cloth is filled with woven motifs, leaving the weaver nothing more to add. It is regarded as a showcase of the highest weaving skill and was historically associated with royalty and great occasions.',
  },
  {
    slug: 'sika-futoro', title: 'Sika Futoro', patternName: 'Sika Futoro',
    meaning: 'Gold dust',
    history: 'Named for gold dust, once the measure of wealth among the Asante. Its yellow and gold tones speak of prosperity, status and the riches of the land.',
  },
  {
    slug: 'emaa-da', title: 'Emaa Da', patternName: 'Emaa Da',
    meaning: 'It has never happened before',
    history: 'A celebration of novelty and creative excellence: a design said to be unlike anything woven before it.',
  },
  {
    slug: 'obaakofo-mmu-man', title: 'Obaakofo Mmu Man', patternName: 'Obaakofo Mmu Man',
    meaning: 'One person does not rule a nation',
    history: 'A statement of collective decision-making and shared leadership: no single person should hold all power.',
  },
  {
    slug: 'abusua-ye-dom', title: 'Abusua Ye Dom', patternName: 'Abusua Ye Dom',
    meaning: 'The extended family is a force',
    history: 'Honours the strength and unity of the extended family, the foundation of Akan social life.',
  },
  {
    slug: 'fathia-fata-nkrumah', title: 'Fathia Fata Nkrumah', patternName: 'Fathia Fata Nkrumah',
    meaning: 'Fathia befits Nkrumah',
    history: "Woven to commemorate the marriage of Ghana's first president, Kwame Nkrumah, to Fathia Rizk around the time of independence, and worn as a symbol of a good match.",
  },
];

try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS museum_exhibits (
      id INT AUTO_INCREMENT PRIMARY KEY,
      slug VARCHAR(120) NOT NULL,
      title VARCHAR(160) NOT NULL,
      patternName VARCHAR(160) NULL COMMENT 'links the exhibit to products with this product.patternName',
      meaning VARCHAR(255) NULL COMMENT 'the name''s translation / proverb',
      history TEXT NULL,
      era VARCHAR(120) NULL,
      origin VARCHAR(160) NULL,
      image VARCHAR(500) NULL,
      imageCredit VARCHAR(255) NULL,
      sourceNote VARCHAR(500) NULL COMMENT 'provenance / who the story came from',
      sortOrder INT NOT NULL DEFAULT 0,
      isPublished TINYINT(1) NOT NULL DEFAULT 0,
      publishedAt DATETIME NULL,
      createdBy INT NULL,
      created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_museum_slug (slug),
      KEY idx_museum_published (isPublished, sortOrder)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  `);

  let seeded = 0;
  for (const [i, e] of SEED.entries()) {
    const [r] = /** @type {any} */ (await pool.query(
      `INSERT IGNORE INTO museum_exhibits (slug, title, patternName, meaning, history, origin, sourceNote, sortOrder, isPublished)
       VALUES (?, ?, ?, ?, ?, 'Bonwire, Ashanti Region', ?, ?, 0)`,
      [e.slug, e.title, e.patternName, e.meaning, e.history, DRAFT_NOTE, (i + 1) * 10]
    ));
    seeded += r.affectedRows;
  }
  if (seeded) console.log(` Seeded ${seeded} draft museum exhibits (unpublished)`);
  console.log('✅ museum schema ready');
  await pool.end();
  process.exit(0);
} catch (err) {
  console.error(`❌ migrateMuseum failed: ${/** @type {any} */ (err).message}`);
  await pool.end().catch(() => {});
  process.exit(1);
}
