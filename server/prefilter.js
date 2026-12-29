/**
 * Deterministic candidate detection. Pure functions, no I/O, no LLM.
 *
 * This is the cost control: only messages that survive here are ever shown to
 * the model. Everything else is discarded for free.
 */

const BROADCAST_RE = /<!(channel|here|everyone)>/;

const OTHER_MENTION = /<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g;

/** Does the message @mention someone, and is none of them me? Then it is theirs. */
function addressedToSomeoneElse(text, myUserId) {
  const ids = [...String(text).matchAll(OTHER_MENTION)].map((m) => m[1]);
  return ids.length > 0 && !ids.includes(myUserId);
}

/**
 * How a candidate reached the user, in the words the classifier is given.
 *
 * Note what is absent: who sent it. A priority person's rank changes a card's
 * priority in enrich.js; it is never a reason to call something a task, and the
 * model reading "this is someone important" was what turned their chatter into
 * cards. The one place the list shows up is `not_addressed` - a message read
 * only because the sender is watched, which the model is told to hold to a
 * stricter bar, not a looser one.
 */
const ADDRESSED = {
  mention: 'mentioned',
  group_dm: 'mentioned',
  self: 'note_to_self',
  dm: 'direct_message',
  alias: 'named',
  thread_reply: 'thread',
  broadcast: 'everyone',
  priority_person: 'not_addressed',
  email_to: 'email_to',
  email_cc: 'email_cc',
  imported: 'chosen_by_user',
};

export function addressedAs({ reason, isBroadcast } = {}) {
  if (isBroadcast) return 'everyone';
  return ADDRESSED[reason] ?? 'mentioned';
}

/** Escape a user-supplied alias for safe use inside a RegExp. */
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build one case-insensitive regex matching any alias on a word boundary.
 * `\b` doesn't work for aliases starting with "@", so we anchor on a
 * non-word character or string edge instead.
 */
export function buildAliasMatcher(aliases) {
  const cleaned = (aliases ?? []).map((a) => String(a).trim()).filter(Boolean);
  if (cleaned.length === 0) return null;
  const alt = cleaned.map(escapeRe).join('|');
  return new RegExp(`(?:^|[^\\w])(?:${alt})(?:$|[^\\w])`, 'i');
}

/** Strip Slack markup so alias matching isn't fooled by links or code blocks. */
export function plainText(text = '') {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/<(https?:[^|>]+)\|([^>]*)>/g, '$2')
    .replace(/<(https?:[^>]+)>/g, ' ')
    .replace(/<@([UW][A-Z0-9]+)(\|[^>]*)?>/g, ' ')
    .replace(/<#(C[A-Z0-9]+)(\|[^>]*)?>/g, ' ');
}

/**
 * Decide whether a Slack message is a candidate task for `me`.
 *
 * @param message  raw Slack message object
 * @param ctx      { myUserId, channelKind, aliasMatcher, priorityUserIds?:Set<string> }
 * @returns {null | { reason, isBroadcast }}
 */
export function classifyCandidate(message, ctx) {
  const { myUserId, channelKind, aliasMatcher, priorityUserIds } = ctx;

  // Structural skips - never worth a look.
  if (!message || message.subtype === 'channel_join' || message.subtype === 'channel_leave') return null;
  if (message.subtype === 'message_deleted' || message.subtype === 'tombstone') return null;
  if (!message.text || !message.text.trim()) return null;

  const text = message.text;
  const mentionsMe = Boolean(myUserId) && text.includes(`<@${myUserId}>`);

  // Bots only matter when they address me outright - "<@you> was assigned FOO"
  // from Jira or Asana is a real task. Status echoes that merely repeat my name
  // ("Alex is currently working on...") are noise and must not cost a call.
  // Note some bots post with a user id too, so bot_id alone is the tell.
  if ((message.bot_id || message.subtype === 'bot_message') && !mentionsMe) return null;

  // My own messages are skipped, unless I deliberately @mentioned myself -
  // that is a note-to-self, and an intentional signal worth capturing.
  if (message.user === myUserId && !mentionsMe) return null;

  // 1. Direct @mention of me (including one I wrote myself).
  //
  // Note there is deliberately no "everything in a DM counts" rule, and no
  // "every reply in my threads counts" rule either. Both were tried. DMs and
  // threads are ordinary conversation, and reading every line of them sent the
  // model a stream of chatter to pay for - a sync's cost should scale with how
  // often people ask you for things, not with how much they talk. A DM or a
  // thread reply has to mention you or use your name, like anything else.
  if (mentionsMe) {
    const isDm = channelKind === 'im' || channelKind === 'mpim';
    const reason = message.user === myUserId
      ? 'self'
      : isDm
        ? (channelKind === 'im' ? 'dm' : 'group_dm')
        : 'mention';
    return { reason, isBroadcast: false };
  }

  // 2. Anything from someone on the priority list, unless it is aimed at
  // someone else.
  //
  // People who matter often just say "can you take a look at this" without
  // tagging anyone, so the list is read in full. But "<@Sam> can you fix the
  // flaky test" is Sam's job however senior the sender is, and passing it on
  // was how a priority person's asks to other people became the user's cards.
  //
  // Top-level channel posts only. In a DM or a thread the rule above holds for
  // everyone, the priority list included: no mention, no name, no model call.
  const isThreadReply = Boolean(message.thread_ts) && message.thread_ts !== message.ts;
  const isDm = channelKind === 'im' || channelKind === 'mpim';
  if (
    priorityUserIds?.size && message.user && priorityUserIds.has(message.user) &&
    !isDm && !isThreadReply && !addressedToSomeoneElse(text, myUserId)
  ) {
    return { reason: 'priority_person', isBroadcast: false };
  }

  // 3. Channel-wide broadcast - low value, goes to Miscellaneous.
  if (BROADCAST_RE.test(text)) {
    return { reason: 'broadcast', isBroadcast: true };
  }

  // 4. My name typed out without an @mention.
  if (aliasMatcher && aliasMatcher.test(plainText(text))) {
    return { reason: 'alias', isBroadcast: false };
  }

  return null;
}

const LINK_LABELS = [
  [/docs\.google\.com\/document/i, 'Google Doc'],
  [/docs\.google\.com\/spreadsheets/i, 'Google Sheet'],
  [/docs\.google\.com\/presentation/i, 'Google Slides'],
  [/drive\.google\.com/i, 'Google Drive'],
  [/figma\.com/i, 'Figma'],
  [/notion\.so/i, 'Notion'],
  [/atlassian\.net\/browse/i, 'Jira'],
  [/atlassian\.net\/wiki/i, 'Confluence'],
  [/linear\.app/i, 'Linear'],
  [/github\.com\/[^/]+\/[^/]+\/pull/i, 'GitHub PR'],
  [/github\.com\/[^/]+\/[^/]+\/issues/i, 'GitHub Issue'],
  [/github\.com/i, 'GitHub'],
  [/loom\.com/i, 'Loom'],
  [/zoom\.us/i, 'Zoom'],
  [/miro\.com/i, 'Miro'],
  [/slack\.com\/archives/i, 'Slack message'],
];

/**
 * Pull URLs out of a message: the text itself, any uploaded files, and any
 * attachment blocks. Deterministic - the model never invents or fetches links.
 *
 * For uploaded files we store Slack's `permalink` (the Slack-hosted page) and
 * deliberately never `url_private`: the card should link back into Slack, not
 * hand out a direct handle on the document.
 *
 * @param message a Slack message object, or a plain string for text-only use
 */
export function extractLinks(message = '') {
  const msg = typeof message === 'string' ? { text: message } : (message ?? {});
  const text = msg.text ?? '';
  const found = new Map();

  const add = (url, label, kind) => {
    if (typeof url !== 'string') return;
    const clean = url.replace(/[).,;]+$/, '');
    if (!/^https?:\/\//i.test(clean) || found.has(clean)) return;
    const known = LINK_LABELS.find(([re]) => re.test(clean));
    found.set(clean, { url: clean, label: label || (known ? known[1] : 'Link'), ...(kind ? { kind } : {}) });
  };

  // <url|label> and <url>
  for (const m of text.matchAll(/<(https?:[^|>]+)(?:\|([^>]*))?>/g)) add(m[1], m[2]?.trim() || null);

  // bare urls, ignoring the angle-bracket forms already handled
  const stripped = text.replace(/<https?:[^>]+>/g, ' ');
  for (const m of stripped.matchAll(/https?:\/\/[^\s<>|]+/g)) add(m[0], null);

  // Uploaded files - Slack permalink only.
  for (const f of msg.files ?? []) {
    if (!f?.permalink) continue;
    const kind = (f.filetype || f.pretty_type || 'file').toUpperCase();
    add(f.permalink, f.name ? `${kind} · ${f.name}` : `${kind} file`, 'file');
  }

  // Link previews and app attachments.
  for (const a of msg.attachments ?? []) {
    add(a?.title_link, a?.title?.trim() || null);
    add(a?.from_url, a?.title?.trim() || null);
  }

  return [...found.values()];
}

/**
 * Is this stored link a file someone uploaded, rather than a URL they wrote?
 *
 * New rows say so with `kind`. Rows saved before that was recorded are told
 * apart by what a Slack file permalink looks like.
 */
export const isAttachment = (link) =>
  link?.kind === 'file' || /^https:\/\/[^/]+\.slack\.com\/files\//i.test(link?.url ?? '');
