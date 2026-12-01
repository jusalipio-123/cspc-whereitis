// models/messageModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Direct messages between registered users, always about one report. Every query uses ? placeholders.
// -----------------------------------------------------------------------

const { pool } = require('../db');

// findOrCreateConversation: UNIQUE (report_id, starter_user_id) means a
// second "Message" click reopens the same thread. INSERT IGNORE + re-select
// is race-safe if the button is double-clicked.
// ownerId is simply "the person being written to" (the report's poster, or a commenter).
// A thread between the same two people about the same report is reused in EITHER direction.
async function findOrCreateConversation(reportId, ownerId, starterId) {
  const found = await findExisting(reportId, starterId, ownerId);
  if (found) return found;
  await pool.execute(
    `INSERT IGNORE INTO conversations (report_id, owner_user_id, starter_user_id)
     VALUES (?, ?, ?)`,
    [reportId, ownerId, starterId]
  );
  const [rows] = await pool.execute(
    'SELECT id FROM conversations WHERE report_id = ? AND owner_user_id = ? AND starter_user_id = ?',
    [reportId, ownerId, starterId]
  );
  return rows[0].id;
}

// findExisting: the thread between these two people about this report, whoever started it.
async function findExisting(reportId, userA, userB) {
  const [rows] = await pool.execute(
    `SELECT id FROM conversations
     WHERE report_id = ?
       AND ((owner_user_id = ? AND starter_user_id = ?) OR (owner_user_id = ? AND starter_user_id = ?))
     ORDER BY id ASC LIMIT 1`,
    [reportId, userA, userB, userB, userA]
  );
  return rows[0] ? rows[0].id : null;
}

// Thread between a finder who scanned a tagged item's QR sticker and that item's owner.
async function findOrCreateBelongingConversation(belongingId, ownerId, starterId) {
  const found = await findExistingForBelonging(belongingId, starterId, ownerId);
  if (found) return found;
  await pool.execute(
    `INSERT IGNORE INTO conversations (belonging_id, owner_user_id, starter_user_id)
     VALUES (?, ?, ?)`,
    [belongingId, ownerId, starterId]
  );
  const [rows] = await pool.execute(
    'SELECT id FROM conversations WHERE belonging_id = ? AND owner_user_id = ? AND starter_user_id = ?',
    [belongingId, ownerId, starterId]
  );
  return rows[0].id;
}

async function findExistingForBelonging(belongingId, userA, userB) {
  const [rows] = await pool.execute(
    `SELECT id FROM conversations
     WHERE belonging_id = ?
       AND ((owner_user_id = ? AND starter_user_id = ?) OR (owner_user_id = ? AND starter_user_id = ?))
     ORDER BY id ASC LIMIT 1`,
    [belongingId, userA, userB, userB, userA]
  );
  return rows[0] ? rows[0].id : null;
}

// A chat is about a report OR a tagged item. These columns make both look the same to the views:
// reference_no / report_title / report_photo / report_kind are filled from whichever one it is.
const CONV_SELECT = `
  SELECT c.*, COALESCE(r.reference_no, b.tag_code) AS reference_no, COALESCE(r.title, b.title) AS report_title,
         r.user_id AS report_user_id, b.user_id AS belonging_user_id,
         CASE WHEN r.hide_details = 1 THEN NULL ELSE r.photo_url END AS report_photo,
         b.photo_url AS belonging_photo, b.show_photo_public AS belonging_photo_public,
         COALESCE(r.kind, 'lost') AS report_kind, r.status AS report_status,
         ou.full_name AS owner_name, su.full_name AS starter_name,
         ou.avatar_url AS owner_avatar, su.avatar_url AS starter_avatar
  FROM conversations c
  LEFT JOIN reports r ON r.id = c.report_id
  LEFT JOIN belongings b ON b.id = c.belonging_id
  JOIN users ou  ON ou.id = c.owner_user_id
  JOIN users su  ON su.id = c.starter_user_id
`;

// getForUser: returns the conversation ONLY if userId is one of its two
// participants - the route treats null as a 404, so a thread's existence is
// never confirmed to an outsider.
async function getForUser(id, userId) {
  const [rows] = await pool.execute(
    `${CONV_SELECT} WHERE c.id = ? AND (c.owner_user_id = ? OR c.starter_user_id = ?)`,
    [id, userId, userId]
  );
  return rows[0] ? decorate(rows[0], userId) : null;
}

// decorate: where "the item" link goes and which photo to show, for either kind of chat.
// A tagged item's photo is shown to its owner, or to anyone only if the owner made it public.
function decorate(row, userId) {
  if (row.belonging_id) {
    const owner = row.belonging_user_id === userId;
    row.is_tag = true;
    row.item_href = owner ? '/belongings/' + encodeURIComponent(row.reference_no) : '/qr/' + encodeURIComponent(row.reference_no);
    row.report_photo = (owner || Number(row.belonging_photo_public) === 1) ? row.belonging_photo : null;
  } else {
    row.is_tag = false;
    row.item_href = '/reports/' + encodeURIComponent(row.reference_no);
  }
  return row;
}

async function listForUser(userId) {
  const [rows] = await pool.execute(
    `${CONV_SELECT.replace('SELECT c.*,', `SELECT c.*,
       (SELECT m.body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_body,
       (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id
          AND m.sender_user_id <> ? AND m.read_at IS NULL) AS unread,`)}
     WHERE c.owner_user_id = ? OR c.starter_user_id = ?
     ORDER BY c.last_message_at DESC`,
    [userId, userId, userId]
  );
  return rows.map(function (r) { return decorate(r, userId); });
}

// unreadTotal: every message sent TO this user (in any of their threads) that is still unread.
// This is what the Inbox badge shows for messages.
async function unreadTotal(userId) {
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE (c.owner_user_id = ? OR c.starter_user_id = ?)
       AND m.sender_user_id <> ? AND m.read_at IS NULL`,
    [userId, userId, userId]
  );
  return Number(rows[0].n);
}

// ---- Reactions (Messenger-style: one reaction per person per message) ----
const REACTIONS = ['like', 'heart', 'haha', 'angry'];

function emptyReactions() {
  return { counts: { like: 0, heart: 0, haha: 0, angry: 0 }, total: 0, mine: null };
}

// Reactions for every message of one conversation, keyed by message id.
async function reactionsForConversation(conversationId, userId) {
  const [rows] = await pool.execute(
    `SELECT r.message_id, r.user_id, r.reaction
     FROM message_reactions r JOIN messages m ON m.id = r.message_id
     WHERE m.conversation_id = ?`,
    [conversationId]
  );
  const map = {};
  rows.forEach((r) => {
    const e = map[r.message_id] || (map[r.message_id] = emptyReactions());
    if (e.counts[r.reaction] === undefined) return;
    e.counts[r.reaction] += 1;
    e.total += 1;
    if (r.user_id === userId) e.mine = r.reaction;
  });
  return map;
}

async function listMessages(conversationId, userId) {
  const [rows] = await pool.execute(
    `SELECT m.id, m.sender_user_id, m.body, m.created_at, u.full_name AS sender_name, u.avatar_url AS sender_avatar
     FROM messages m JOIN users u ON u.id = m.sender_user_id
     WHERE m.conversation_id = ? ORDER BY m.id ASC`,
    [conversationId]
  );
  let map = {};
  try {
    map = await reactionsForConversation(conversationId, userId);
  } catch (err) {
    // Reactions are decoration: if the table is missing, the chat itself must still load.
    console.error('[messages] could not load reactions:', err.message);
  }
  rows.forEach((m) => { m.reactions = map[m.id] || emptyReactions(); });
  return rows;
}

// reactionsFor: the summary for ONE message, as the given user sees it.
async function reactionsFor(messageId, userId) {
  const [rows] = await pool.execute(
    'SELECT user_id, reaction FROM message_reactions WHERE message_id = ?', [messageId]);
  const e = emptyReactions();
  rows.forEach((r) => {
    if (e.counts[r.reaction] === undefined) return;
    e.counts[r.reaction] += 1;
    e.total += 1;
    if (r.user_id === userId) e.mine = r.reaction;
  });
  return e;
}

// messageInConversation: true only if the message belongs to that conversation.
async function messageInConversation(messageId, conversationId) {
  const [rows] = await pool.execute(
    'SELECT id FROM messages WHERE id = ? AND conversation_id = ?', [messageId, conversationId]);
  return rows.length > 0;
}

// toggleReaction: same reaction again removes it; a different one replaces it.
async function toggleReaction(messageId, userId, reaction) {
  if (!REACTIONS.includes(reaction)) return null;
  const [rows] = await pool.execute(
    'SELECT reaction FROM message_reactions WHERE message_id = ? AND user_id = ?', [messageId, userId]);
  if (rows.length && rows[0].reaction === reaction) {
    await pool.execute('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?', [messageId, userId]);
  } else {
    await pool.execute(
      `INSERT INTO message_reactions (message_id, user_id, reaction) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE reaction = VALUES(reaction), created_at = CURRENT_TIMESTAMP`,
      [messageId, userId, reaction]
    );
  }
  return reactionsFor(messageId, userId);
}

async function addMessage(conversationId, senderId, body) {
  const [result] = await pool.execute(
    'INSERT INTO messages (conversation_id, sender_user_id, body) VALUES (?, ?, ?)',
    [conversationId, senderId, body]
  );
  await pool.execute('UPDATE conversations SET last_message_at = NOW() WHERE id = ?', [conversationId]);
  return result.insertId;
}

// markThreadRead: marks the OTHER person's messages as read by `userId`.
async function markThreadRead(conversationId, userId) {
  await pool.execute(
    `UPDATE messages SET read_at = NOW()
     WHERE conversation_id = ? AND sender_user_id <> ? AND read_at IS NULL`,
    [conversationId, userId]
  );
}

// countRecentBySender: backs the per-user send limit.
async function countRecentBySender(userId, minutes) {
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n FROM messages
     WHERE sender_user_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
    [userId, minutes]
  );
  return Number(rows[0].n);
}

module.exports = {
  findOrCreateConversation, findExisting, findOrCreateBelongingConversation, findExistingForBelonging, getForUser, listForUser,
  listMessages, addMessage, markThreadRead, countRecentBySender,
  unreadTotal, REACTIONS, toggleReaction, messageInConversation,
};
