-- Run once if you prefer to fix the database by hand (the updated lib/migrate.js does this automatically on boot).
ALTER TABLE uploaded_images MODIFY COLUMN name VARCHAR(64) NOT NULL;
ALTER TABLE uploaded_image_chunks MODIFY COLUMN name VARCHAR(64) NOT NULL;
