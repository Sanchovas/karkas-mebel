import { withTransaction } from './database.js';

const requestColumns = `
  id, version, topic, status, contact_kind, contact_id, product_id,
  product_snapshot_json, configuration_json, calculation_json, created_at, updated_at
`;
const summaryColumns = 'id, topic, status, product_snapshot_json, created_at, updated_at';
const orderAndLimit = 'ORDER BY created_at DESC, id DESC LIMIT ?';
const cursorCondition = '(created_at, id) < (?, ?)';
const selectSummary = `SELECT ${summaryColumns} FROM requests`;

export const adminRequestListSql = Object.freeze({
  all: `${selectSummary} ${orderAndLimit}`,
  allAfter: `${selectSummary} WHERE ${cursorCondition} ${orderAndLimit}`,
  status: `${selectSummary} WHERE status = ? ${orderAndLimit}`,
  statusAfter: `${selectSummary} WHERE status = ? AND ${cursorCondition} ${orderAndLimit}`,
  topic: `${selectSummary} WHERE topic = ? ${orderAndLimit}`,
  topicAfter: `${selectSummary} WHERE topic = ? AND ${cursorCondition} ${orderAndLimit}`,
  statusTopic: `${selectSummary} WHERE status = ? AND topic = ? ${orderAndLimit}`,
  statusTopicAfter: `${selectSummary} WHERE status = ? AND topic = ? AND ${cursorCondition} ${orderAndLimit}`,
});

export const adminRequestCountSql = Object.freeze({
  all: 'SELECT COUNT(*) AS total FROM requests',
  status: 'SELECT COUNT(*) AS total FROM requests WHERE status = ?',
  topic: 'SELECT COUNT(*) AS total FROM requests WHERE topic = ?',
  statusTopic: 'SELECT COUNT(*) AS total FROM requests WHERE status = ? AND topic = ?',
});

export function adminRequestRepository(db) {
  const requestById = db.prepare(`SELECT ${requestColumns} FROM requests WHERE id = ?`);
  const listAll = db.prepare(adminRequestListSql.all);
  const listAllAfter = db.prepare(adminRequestListSql.allAfter);
  const listStatus = db.prepare(adminRequestListSql.status);
  const listStatusAfter = db.prepare(adminRequestListSql.statusAfter);
  const listTopic = db.prepare(adminRequestListSql.topic);
  const listTopicAfter = db.prepare(adminRequestListSql.topicAfter);
  const listStatusTopic = db.prepare(adminRequestListSql.statusTopic);
  const listStatusTopicAfter = db.prepare(adminRequestListSql.statusTopicAfter);

  const countAll = db.prepare(adminRequestCountSql.all);
  const countStatus = db.prepare(adminRequestCountSql.status);
  const countTopic = db.prepare(adminRequestCountSql.topic);
  const countStatusTopic = db.prepare(adminRequestCountSql.statusTopic);

  const recentRows = db.prepare(`
    SELECT ${summaryColumns}
    FROM requests
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `);
  const requestCounts = db.prepare(`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END), 0) AS new_total
    FROM requests
  `);
  const updateStatusRow = db.prepare('UPDATE requests SET status = ? WHERE id = ?');

  return {
    transaction: (work) => withTransaction(db, work),

    listRequests: ({ status = null, topic = null, limit, cursor = null }) => {
      const statusValue = status ?? null;
      const topicValue = topic ?? null;
      let rows;
      let total;

      if (statusValue && topicValue) {
        total = countStatusTopic.get(statusValue, topicValue).total;
        rows = cursor
          ? listStatusTopicAfter.all(statusValue, topicValue, cursor.createdAt, cursor.id, limit)
          : listStatusTopic.all(statusValue, topicValue, limit);
      } else if (statusValue) {
        total = countStatus.get(statusValue).total;
        rows = cursor
          ? listStatusAfter.all(statusValue, cursor.createdAt, cursor.id, limit)
          : listStatus.all(statusValue, limit);
      } else if (topicValue) {
        total = countTopic.get(topicValue).total;
        rows = cursor
          ? listTopicAfter.all(topicValue, cursor.createdAt, cursor.id, limit)
          : listTopic.all(topicValue, limit);
      } else {
        total = countAll.get().total;
        rows = cursor
          ? listAllAfter.all(cursor.createdAt, cursor.id, limit)
          : listAll.all(limit);
      }

      return { rows, total: Number(total) };
    },
    findRequest: (id) => requestById.get(id) ?? null,
    updateRequestStatus: (id, status) => updateStatusRow.run(status, id).changes > 0,
    recentRequests: (limit = 5) => recentRows.all(limit),
    overviewRequestCounts: () => {
      const row = requestCounts.get();
      return { total: Number(row.total), newTotal: Number(row.new_total) };
    },
  };
}
