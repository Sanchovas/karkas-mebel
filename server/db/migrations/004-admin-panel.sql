ALTER TABLE requests ADD COLUMN status TEXT NOT NULL DEFAULT 'new'
  CHECK (status IN ('new', 'in_progress', 'done', 'canceled'));

CREATE INDEX requests_by_status ON requests (status, created_at);
CREATE INDEX product_images_by_file_key ON product_images (file_key);

CREATE TRIGGER requests_status_set_updated_at
AFTER UPDATE OF status ON requests
FOR EACH ROW
WHEN NEW.updated_at IS OLD.updated_at AND NEW.status IS NOT OLD.status
BEGIN
  UPDATE requests
  SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.id;
END;
