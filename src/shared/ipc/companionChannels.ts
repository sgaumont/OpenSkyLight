import type { IpcChannel } from './contract'

/**
 * The ONLY channels the companion HTTP API will dispatch. Everything else
 * (settings, auth, google, camera, screensaver, updater…) returns 404 even
 * with a valid bearer token — a paired phone edits family data, it does not
 * administer the kiosk.
 */
export const COMPANION_CHANNELS: ReadonlySet<IpcChannel> = new Set<IpcChannel>([
  'lists:getAll',
  'lists:create',
  'lists:update',
  'lists:delete',
  'lists:restore',
  'listItems:add',
  'listItems:toggle',
  'listItems:delete',
  'listItems:clearChecked',
  'listItems:restore',
  'meals:getRange',
  'meals:set',
  // the game time log, read-only (Chores → Game time → History)
  'stars:log',
  // running timers: see them, change them, stop them (OPE-21/22)
  'stars:timers',
  'stars:adjustTimer',
  'stars:stopTimer',
  'notes:list',
  'notes:add',
  'chat:timeline',
  'chat:send',
  // v0.8.234: a parent's phone clears the whole conversation (Chat tab → trash icon)
  'chat:clear',
  'notes:done',
  'notes:recent',
  'notes:reply',
  'countdowns:list',
  // bin day (v0.8.204): the phone sets the link (pasting a long one), sees pickups, says who took them out
  'bins:status',
  'bins:takenOut',
  'bins:setUrl',
  'bins:refresh',
  'countdowns:create',
  'countdowns:update',
  'countdowns:delete',
  'chores:list',
  'chores:create',
  'chores:update',
  'chores:delete',
  'chores:getDay',
  'chores:complete',
  'chores:uncomplete',
  'chores:checklists',
  'chores:checklistCreate',
  'chores:checklistUpdate',
  'chores:checklistDelete',
  'chores:checklistsDay',
  'chores:pendingUnlocks',
  'chores:approveUnlock',
  'chores:sendBackUnlock',
  'chores:videoGamesStars',
  'chores:setVideoGamesStars',
  'stars:balances',
  'stars:adjust',
  // the Shop's rewards: add, edit, delete (Chores → Rewards)
  'rewards:list',
  'rewards:create',
  'rewards:update',
  'rewards:delete',
  // Shop purchases waiting for a parent: OK or no from the phone
  'rewards:redemptions',
  'rewards:grant',
  'rewards:deny',
  // saving up for a coin reward (OPE-26)
  'rewards:goals',
  'rewards:setGoal',
  'rewards:clearGoal',
  // dollars owed to the kids (OPE-29): see, add, pay out, allowance
  'dollars:add',
  'dollars:payOut',
  'dollars:allowances',
  'dollars:setAllowance',
  'dollars:log',
  'events:getOccurrences',
  'people:list',
  'notify:publicKey',
  'notify:get',
  'notify:subscribe',
  // the Android app's notifications (Firebase Cloud Messaging)
  'notify:subscribeFcm',
  'notify:unsubscribe',
  'notify:test'
])
