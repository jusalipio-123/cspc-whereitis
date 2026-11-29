// middleware/unread.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Puts two small things about the signed-in user on res.locals so the nav
// can show them on every page:
//   - unreadNotifs : unread notifications that are NOT messages (badge on the Notifications tab)
//   - unreadMessages : unread chat messages (badge on the Messages tab)
//   - unreadCount : unreadNotifs + unreadMessages (badge on "Inbox")
//   - profileName : the user's full name (revealed when hovering the
//                   profile icon)
//   - profileAvatar : the user's profile picture path, or '' (shown in the header)
// Signed-in users only; one indexed COUNT and one primary-key lookup, run
// together. A failure just hides the badge / falls back to the student
// number; it never breaks the page.
// -----------------------------------------------------------------------

const notificationModel = require('../models/notificationModel');
const userModel = require('../models/userModel');
const messageModel = require('../models/messageModel');

module.exports = async function unread(req, res, next) {
  res.locals.unreadCount = 0;
  res.locals.unreadNotifs = 0;
  res.locals.unreadMessages = 0;
  res.locals.profileName = '';
  res.locals.profileAvatar = '';
  if (!req.identity) return next();

  // Unread messages are counted from the messages themselves, so the badge on the
  // Inbox icon and on the Messages tab is right even after "Mark all read" in notifications.
  // Message notifications are left out of the notification count so nothing is counted twice.
  const [count, msgs, user] = await Promise.allSettled([
    notificationModel.unreadCount(req.identity.userId, { excludeMessages: true }),
    messageModel.unreadTotal(req.identity.userId),
    userModel.findById(req.identity.userId),
  ]);
  if (count.status === 'fulfilled') res.locals.unreadNotifs = count.value;
  if (msgs.status === 'fulfilled') res.locals.unreadMessages = msgs.value;
  // unreadCount = total shown on the nav / dock Inbox badge.
  res.locals.unreadCount = res.locals.unreadNotifs + res.locals.unreadMessages;
  if (user.status === 'fulfilled' && user.value && user.value.full_name) {
    res.locals.profileName = user.value.full_name;
  }
  if (user.status === 'fulfilled' && user.value && user.value.avatar_url) {
    res.locals.profileAvatar = user.value.avatar_url;
  }
  next();
};
