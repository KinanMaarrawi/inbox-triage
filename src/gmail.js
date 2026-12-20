/**
 * gmail.js: the only file that changes Gmail.
 *
 * Reads: GmailApp plus one read-only Gmail API call (Messages.get, metadata only).
 * The full list of Gmail write operations in this project:
 *   automatic sorting:   addLabel, markRead, moveToArchive, label creation
 *   your Telegram taps:  the same, plus removing the To Reply label, moving a
 *                        thread back to the inbox (Undo), and saving a reply
 *                        DRAFT (createDraftReply). A draft is never sent.
 * Nothing here (or anywhere) sends, forwards, trashes or deletes.
 * test/safety.test.js enforces that.
 */

const labelCache_ = {};

function getOrCreateLabel_(name) {
  if (labelCache_[name]) return labelCache_[name];
  const label = GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
  labelCache_[name] = label;
  return label;
}

/** Apply an actions object from decideActions(). Order: labels → read → archive → Bot/Processed. */
function applyActions_(thread, actions) {
  actions.labels
    .filter((l) => l !== PROCESSED_LABEL)
    .forEach((l) => thread.addLabel(getOrCreateLabel_(l)));
  if (actions.markRead) thread.markRead();
  if (actions.archive) thread.moveToArchive();
  thread.addLabel(getOrCreateLabel_(PROCESSED_LABEL));
}

/** The newest unread message in a thread (the one we classify), or null. */
function latestUnreadMessage_(thread) {
  const msgs = thread.getMessages();
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].isUnread()) return msgs[i];
  }
  return null;
}

/** Facts guardThreadActions() needs about the rest of the thread. */
function threadContext_(thread, msg, seenRecord) {
  const prev = parseSeenRecord(seenRecord);
  return {
    hasToReplyLabel: thread.getLabels().some((l) => l.getName() === TO_REPLY),
    otherUnreadIds: thread.getMessages().filter((m) => m.isUnread() && m.getId() !== msg.getId()).map((m) => m.getId()),
    previousSeenId: prev ? prev.messageId : null,
  };
}

/**
 * Every Authentication-Results header of a message, top-most first, via the
 * Gmail API (read-only metadata call). GmailMessage.getHeader() may return any
 * one of several, and senders can add their own, so we need them all in order.
 */
function authResultsHeaders_(messageId) {
  try {
    const m = Gmail.Users.Messages.get('me', messageId, { format: 'metadata', metadataHeaders: ['Authentication-Results'] });
    return ((m.payload && m.payload.headers) || [])
      .filter((h) => String(h.name).toLowerCase() === 'authentication-results')
      .map((h) => h.value);
  } catch (e) {
    console.warn('Could not read auth headers: ' + e);
    return []; // unauthenticated -> no rule, goes to the AI
  }
}

/* ---------------------------------------------- actions you trigger from Telegram */

/** 📥 Archive / 🔕 Not important: read, archive, drop To Reply. */
function botArchive_(thread) {
  thread.markRead();
  thread.removeLabel(getOrCreateLabel_(TO_REPLY));
  thread.moveToArchive();
}

/** ↩️ Undo: back to the inbox, unread, with To Reply if it had it. */
function botUndo_(thread, wasToReply) {
  thread.moveToInbox();
  thread.markUnread();
  if (wasToReply) thread.addLabel(getOrCreateLabel_(TO_REPLY));
}

/** ✍️ Draft reply: saves a draft replying to that message. Never sent. */
function botSaveDraft_(message, text) {
  return message.createDraftReply(text);
}

/**
 * Your display name for signing drafts: OWNER_NAME if set, otherwise the name
 * on your most recent sent email (cached in OWNER_NAME_AUTO).
 */
function ownerName_(cfg) {
  if (cfg.ownerName) return cfg.ownerName;
  const p = props_();
  const cached = p.getProperty('OWNER_NAME_AUTO');
  if (cached !== null) return cached;
  let name = '';
  try {
    const me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase();
    const threads = GmailApp.search('in:sent', 0, 5);
    for (const t of threads) {
      const mine = t.getMessages().map((m) => parseSender(m.getFrom())).filter((s) => s.email === me && s.name !== s.email);
      if (mine.length) {
        name = mine[mine.length - 1].name;
        break;
      }
    }
  } catch (e) {
    console.warn('Could not detect your name: ' + e);
  }
  p.setProperty('OWNER_NAME_AUTO', name);
  return name;
}

/** Short summary for the digest: [{ from, subject }]. */
function summarizeThreads_(threads) {
  return threads.map((t) => {
    const msgs = t.getMessages();
    const last = msgs[msgs.length - 1];
    return { from: parseSender(last.getFrom()).name, subject: t.getFirstMessageSubject() };
  });
}

/**
 * Create Bot/Processed hidden from the label list (needs the Gmail advanced
 * service; falls back to a normal label if it isn't available).
 */
function ensureLabels_() {
  BUCKETS.forEach((b) => getOrCreateLabel_(b));
  if (GmailApp.getUserLabelByName(PROCESSED_LABEL)) return 'exists';
  try {
    if (!GmailApp.getUserLabelByName('Bot')) {
      Gmail.Users.Labels.create({ name: 'Bot', labelListVisibility: 'labelHide', messageListVisibility: 'hide' }, 'me');
    }
    Gmail.Users.Labels.create(
      { name: PROCESSED_LABEL, labelListVisibility: 'labelHide', messageListVisibility: 'hide' },
      'me'
    );
    return 'created hidden';
  } catch (e) {
    GmailApp.createLabel(PROCESSED_LABEL);
    return 'created (visible; hide it in Gmail settings → Labels)';
  }
}
