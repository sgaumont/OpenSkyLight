import { useEffect } from 'react'
import { nextAskIn } from '@shared/spotify'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ipcInvoke } from './client'
import type {
  CalendarCreateInput,
  CalendarUpdateInput,
  EventCreateInput,
  EventDeleteInput,
  EventUpdateInput,
  PersonCreateInput,
  PersonUpdateInput,
  AppSettings,
  CountdownInput
} from '@shared/types'
import type { DateRange } from '@shared/dates'
import { useToasts } from '../stores/toastStore'

export function useAppInfo() {
  return useQuery({ queryKey: ['appInfo'], queryFn: () => ipcInvoke('app:getInfo', undefined), staleTime: Infinity })
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => ipcInvoke('settings:getAll', undefined) })
}

export function usePeople() {
  return useQuery({ queryKey: ['people'], queryFn: () => ipcInvoke('people:list', undefined) })
}

export function useCalendars() {
  return useQuery({ queryKey: ['calendars'], queryFn: () => ipcInvoke('calendars:list', undefined) })
}

export function useEventDetail(id: string | null) {
  return useQuery({
    queryKey: ['event', id],
    queryFn: () => ipcInvoke('events:get', { id: id! }),
    enabled: id !== null
  })
}

export function useOccurrences(range: DateRange) {
  return useQuery({
    queryKey: ['occurrences', range.start, range.end],
    queryFn: () => ipcInvoke('events:getOccurrences', { start: range.start, end: range.end }),
    placeholderData: (prev) => prev
  })
}

function useInvalidatingMutation<TInput, TOutput>(
  fn: (input: TInput) => Promise<TOutput>,
  keys: string[][]
) {
  const queryClient = useQueryClient()
  const pushToast = useToasts((s) => s.push)
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      for (const key of keys) void queryClient.invalidateQueries({ queryKey: key })
    },
    onError: (err: Error) => pushToast(err.message)
  })
}

export function useEventMutations() {
  const create = useInvalidatingMutation((input: EventCreateInput) => ipcInvoke('events:create', input), [
    ['occurrences']
  ])
  const update = useInvalidatingMutation((input: EventUpdateInput) => ipcInvoke('events:update', input), [
    ['occurrences']
  ])
  const remove = useInvalidatingMutation((input: EventDeleteInput) => ipcInvoke('events:delete', input), [
    ['occurrences']
  ])
  return { create, update, remove }
}

export function usePeopleMutations() {
  const keys = [['people'], ['occurrences']]
  return {
    create: useInvalidatingMutation((input: PersonCreateInput) => ipcInvoke('people:create', input), keys),
    update: useInvalidatingMutation((input: PersonUpdateInput) => ipcInvoke('people:update', input), keys),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('people:delete', input), keys)
  }
}

export function useCalendarMutations() {
  const keys = [['calendars'], ['occurrences']]
  return {
    create: useInvalidatingMutation((input: CalendarCreateInput) => ipcInvoke('calendars:create', input), keys),
    update: useInvalidatingMutation((input: CalendarUpdateInput) => ipcInvoke('calendars:update', input), keys),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('calendars:delete', input), keys)
  }
}

export function useSettingsMutation() {
  return useInvalidatingMutation(
    (patch: Partial<AppSettings>) => ipcInvoke('settings:set', { patch }),
    [['settings'], ['occurrences'], ['weather']]
  )
}

export function useGoogleStatus() {
  // polled so the header's issue line notices a sign-in expiring (or being fixed) without a restart
  return useQuery({ queryKey: ['googleStatus'], queryFn: () => ipcInvoke('google:getStatus', undefined), refetchInterval: 60_000 })
}

export function useRemoteCalendars(accountId: string | null) {
  return useQuery({
    queryKey: ['remoteCalendars', accountId],
    queryFn: () => ipcInvoke('google:listRemoteCalendars', { accountId: accountId! }),
    enabled: accountId !== null,
    staleTime: 60_000
  })
}

export function useSyncStatus() {
  return useQuery({
    queryKey: ['syncStatus'],
    queryFn: () => ipcInvoke('sync:getStatus', undefined),
    refetchInterval: 15_000
  })
}

export function useGoogleMutations() {
  const calendarKeys = [['googleStatus'], ['remoteCalendars'], ['calendars'], ['occurrences'], ['syncStatus']]
  return {
    setCredentials: useInvalidatingMutation(
      (input: { clientId: string; clientSecret: string }) => ipcInvoke('google:setCredentials', input),
      [['googleStatus']]
    ),
    connect: useInvalidatingMutation(() => ipcInvoke('google:connect', undefined), calendarKeys),
    disconnect: useInvalidatingMutation(
      (input: { accountId: string }) => ipcInvoke('google:disconnect', input),
      calendarKeys
    ),
    setCalendarSelected: useInvalidatingMutation(
      (input: {
        accountId: string
        googleCalendarId: string
        name: string
        color: string
        readOnly: boolean
        selected: boolean
      }) => ipcInvoke('google:setCalendarSelected', input),
      calendarKeys
    )
  }
}

export function useIcsMutations() {
  return {
    add: useInvalidatingMutation(
      (input: { url: string; name: string; color: string }) => ipcInvoke('ics:add', input),
      [['calendars'], ['occurrences'], ['syncStatus']]
    )
  }
}

export function useSyncNow() {
  return useInvalidatingMutation(() => ipcInvoke('sync:now', undefined), [['syncStatus']])
}

export function useChores() {
  return useQuery({ queryKey: ['chores'], queryFn: () => ipcInvoke('chores:list', undefined) })
}

export function useChoresDay(date: string) {
  return useQuery({
    queryKey: ['choresDay', date],
    queryFn: () => ipcInvoke('chores:getDay', { date }),
    placeholderData: (prev) => prev
  })
}

export function useBalances() {
  return useQuery({ queryKey: ['balances'], queryFn: () => ipcInvoke('stars:balances', undefined) })
}

/** The game time log (newest first): one kid, or everyone. */
export function useGameTimeLog(personId: string | null, limit: number) {
  return useQuery({
    queryKey: ['gameTimeLog', personId, limit],
    queryFn: () => ipcInvoke('stars:log', { personId, limit }),
    placeholderData: (prev) => prev
  })
}

/** Game timers counting down (and finished ones waiting for an OK). */
export function useGameTimers() {
  return useQuery({ queryKey: ['gameTimers'], queryFn: () => ipcInvoke('stars:timers', undefined) })
}

export function useStopGameTimer() {
  return useInvalidatingMutation((input: { id: string }) => ipcInvoke('stars:stopTimer', input), [['gameTimers'], ['balances']])
}

/** A kid spends all their controllers on game time (balance → 0). */
export function useUseTime() {
  return useInvalidatingMutation((input: { personId: string; stars?: number; rewardId?: string }) => ipcInvoke('stars:useTime', input), [['balances'], ['gameTimers']])
}

export function useChecklists() {
  return useQuery({ queryKey: ['checklists'], queryFn: () => ipcInvoke('chores:checklists', undefined) })
}

export function useChecklistsDay(date: string) {
  return useQuery({
    queryKey: ['checklistsDay', date],
    queryFn: () => ipcInvoke('chores:checklistsDay', { date }),
    placeholderData: (prev) => prev
  })
}

export function usePendingUnlocks(date: string) {
  return useQuery({ queryKey: ['pendingUnlocks', date], queryFn: () => ipcInvoke('chores:pendingUnlocks', { date }) })
}

export function useChecklistMutations() {
  const keys = [['checklists'], ['checklistsDay'], ['pendingUnlocks']]
  return {
    create: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'chores:checklistCreate'>>[1]) => ipcInvoke('chores:checklistCreate', input),
      keys
    ),
    update: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'chores:checklistUpdate'>>[1]) => ipcInvoke('chores:checklistUpdate', input),
      keys
    ),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('chores:checklistDelete', input), keys),
    approve: useInvalidatingMutation(
      (input: { checklistId: string; personId: string; date: string; round?: number }) => ipcInvoke('chores:approveUnlock', input),
      [...keys, ['balances']]
    ),
    sendBack: useInvalidatingMutation(
      (input: { checklistId: string; personId: string; date: string; round?: number }) => ipcInvoke('chores:sendBackUnlock', input),
      [...keys, ['balances']]
    )
  }
}

/** Controllers paid for each finished Video Games set. */
export function useVideoGamesStars() {
  return useQuery({ queryKey: ['videoGamesStars'], queryFn: () => ipcInvoke('chores:videoGamesStars', undefined) })
}

export function useSetVideoGamesStars() {
  return useInvalidatingMutation(
    (input: { stars: number }) => ipcInvoke('chores:setVideoGamesStars', input),
    [['videoGamesStars'], ['checklistsDay']]
  )
}

export function useChoreMutations() {
  const defKeys = [['chores'], ['choresDay']]
  // a tick can finish (or undo) a checklist, so its views refresh too
  const checkKeys = [['choresDay'], ['balances'], ['checklistsDay'], ['pendingUnlocks']]
  return {
    create: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'chores:create'>>[1]) => ipcInvoke('chores:create', input),
      defKeys
    ),
    update: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'chores:update'>>[1]) => ipcInvoke('chores:update', input),
      defKeys
    ),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('chores:delete', input), defKeys),
    complete: useInvalidatingMutation(
      (input: { choreId: string; date: string; personId: string }) => ipcInvoke('chores:complete', input),
      checkKeys
    ),
    uncomplete: useInvalidatingMutation(
      (input: { choreId: string; date: string; personId?: string }) => ipcInvoke('chores:uncomplete', input),
      checkKeys
    )
  }
}

export function useRewards() {
  return useQuery({ queryKey: ['rewards'], queryFn: () => ipcInvoke('rewards:list', undefined) })
}

export function useRedemptions() {
  return useQuery({ queryKey: ['redemptions'], queryFn: () => ipcInvoke('rewards:redemptions', undefined) })
}

/** Each kid's weekly allowance (OPE-29; set up on the phone). */
export function useAllowances() {
  return useQuery({ queryKey: ['allowances'], queryFn: () => ipcInvoke('dollars:allowances', undefined) })
}

/** What each kid is saving up for in the Shop (OPE-26). */
export function useGoals() {
  return useQuery({ queryKey: ['goals'], queryFn: () => ipcInvoke('rewards:goals', undefined) })
}

export function useGoalMutations() {
  return {
    set: useInvalidatingMutation((input: { personId: string; rewardId: string }) => ipcInvoke('rewards:setGoal', input), [['goals']]),
    clear: useInvalidatingMutation((input: { personId: string }) => ipcInvoke('rewards:clearGoal', input), [['goals']])
  }
}

export function useRewardMutations() {
  return {
    create: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'rewards:create'>>[1]) => ipcInvoke('rewards:create', input),
      [['rewards']]
    ),
    update: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'rewards:update'>>[1]) => ipcInvoke('rewards:update', input),
      [['rewards']]
    ),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('rewards:delete', input), [['rewards']]),
    redeem: useInvalidatingMutation(
      (input: { rewardId: string; personId: string; stars?: number }) => ipcInvoke('rewards:redeem', input),
      [['balances'], ['redemptions']]
    ),
    grant: useInvalidatingMutation(
      (input: { redemptionId: string }) => ipcInvoke('rewards:grant', input),
      [['redemptions'], ['balances'], ['gameTimers'], ['goals']]
    ),
    deny: useInvalidatingMutation((input: { redemptionId: string }) => ipcInvoke('rewards:deny', input), [['redemptions'], ['balances']])
  }
}

export function useLists() {
  return useQuery({ queryKey: ['lists'], queryFn: () => ipcInvoke('lists:getAll', undefined) })
}

export function useListMutations() {
  const keys = [['lists']]
  return {
    create: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'lists:create'>>[1]) => ipcInvoke('lists:create', input),
      keys
    ),
    update: useInvalidatingMutation(
      (input: { id: string; name?: string; color?: string }) => ipcInvoke('lists:update', input),
      keys
    ),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('lists:delete', input), keys),
    addItem: useInvalidatingMutation(
      (input: { listId: string; text: string }) => ipcInvoke('listItems:add', input),
      keys
    ),
    toggleItem: useInvalidatingMutation((input: { id: string }) => ipcInvoke('listItems:toggle', input), keys),
    removeItem: useInvalidatingMutation((input: { id: string }) => ipcInvoke('listItems:delete', input), keys),
    clearChecked: useInvalidatingMutation(
      (input: { listId: string }) => ipcInvoke('listItems:clearChecked', input),
      keys
    )
  }
}

export function useMeals(start: string, end: string) {
  return useQuery({
    queryKey: ['meals', start, end],
    queryFn: () => ipcInvoke('meals:getRange', { start, end }),
    placeholderData: (prev) => prev
  })
}

export function useMealMutations() {
  return {
    set: useInvalidatingMutation(
      (input: Parameters<typeof ipcInvoke<'meals:set'>>[1]) => ipcInvoke('meals:set', input),
      [['meals']]
    )
  }
}

export function useWeather() {
  return useQuery({
    queryKey: ['weather'],
    queryFn: () => ipcInvoke('weather:get', undefined),
    refetchInterval: 10 * 60_000,
    retry: 2
  })
}

export function useCitySearch() {
  return useMutation({
    mutationFn: (query: string) => ipcInvoke('weather:searchCity', { query })
  })
}

export function useAuthStatus() {
  return useQuery({ queryKey: ['authStatus'], queryFn: () => ipcInvoke('auth:getStatus', undefined) })
}

export function useAuthMutations() {
  const keys = [['authStatus']]
  return {
    verifyPin: useInvalidatingMutation((input: { pin: string }) => ipcInvoke('auth:verifyPin', input), keys),
    setPin: useInvalidatingMutation((input: { pin: string | null }) => ipcInvoke('auth:setPin', input), keys),
    lock: useInvalidatingMutation(() => ipcInvoke('auth:lock', undefined), keys)
  }
}

export function useCountdowns() {
  // re-read hourly so one that has passed drops off even with nothing else changing
  return useQuery({ queryKey: ['countdowns'], queryFn: () => ipcInvoke('countdowns:list', undefined), refetchInterval: 60 * 60_000 })
}

export function useCountdownMutations() {
  const keys = [['countdowns']]
  return {
    create: useInvalidatingMutation((input: CountdownInput) => ipcInvoke('countdowns:create', input), keys),
    update: useInvalidatingMutation((input: CountdownInput & { id: string }) => ipcInvoke('countdowns:update', input), keys),
    remove: useInvalidatingMutation((input: { id: string }) => ipcInvoke('countdowns:delete', input), keys)
  }
}

/** "Leave by" times for the next day's located events; re-read every few minutes as they refresh. */
export function useLeaveTimes() {
  return useQuery({ queryKey: ['travel', 'leaveTimes'], queryFn: () => ipcInvoke('travel:leaveTimes', undefined), refetchInterval: 5 * 60_000 })
}

/** The leave-by time for one occurrence, if there is one. */
export function useLeaveTime(occurrenceKey: string) {
  const { data } = useLeaveTimes()
  return data?.find((t) => t.key === occurrenceKey) ?? null
}

export function useTravelStatus() {
  return useQuery({ queryKey: ['travel', 'status'], queryFn: () => ipcInvoke('travel:status', undefined), refetchInterval: 60_000 })
}

export function useTravelMutations() {
  const keys = [['travel']]
  return {
    setApiKey: useInvalidatingMutation((input: { apiKey: string | null }) => ipcInvoke('travel:setApiKey', input), keys),
    test: useInvalidatingMutation((input: { destination: string }) => ipcInvoke('travel:test', input), keys)
  }
}

/** Spotify "Now playing" settings state (v0.8.226). */
export function useSpotifyStatus() {
  return useQuery({ queryKey: ['spotify', 'status'], queryFn: () => ipcInvoke('spotify:status', undefined), refetchInterval: 30_000 })
}

export function useSpotifyMutations() {
  const keys = [['spotify']]
  return {
    setClientId: useInvalidatingMutation((input: { clientId: string | null }) => ipcInvoke('spotify:setClientId', input), keys),
    connect: useInvalidatingMutation((_: void) => ipcInvoke('spotify:connect', undefined), keys),
    disconnect: useInvalidatingMutation((_: void) => ipcInvoke('spotify:disconnect', undefined), keys),
    setShow: useInvalidatingMutation((input: { show: boolean }) => ipcInvoke('spotify:setShow', input), keys),
    setLyrics: useInvalidatingMutation((input: { on: boolean }) => ipcInvoke('spotify:setLyrics', input), keys)
  }
}

/** The song playing on Spotify, asked every 5 s — only while `enabled` (the screensaver is up). */
export function useNowPlaying(enabled: boolean) {
  return useQuery({
    queryKey: ['spotify', 'nowPlaying'],
    queryFn: () => ipcInvoke('spotify:nowPlaying', undefined),
    enabled,
    // v0.8.235: every 3 s, and also just after the song on screen should end
    refetchInterval: enabled ? (q) => nextAskIn(q.state.data, Date.now()) : false,
    refetchIntervalInBackground: true,
    staleTime: 0
  })
}

/**
 * v0.8.249: the Oilers' game today, for the screensaver card — asked only while `enabled` (the screensaver is up):
 * every 20 s (main reuses its answer for 15 min on a quiet day, so the NHL is only asked during a game).
 */
export function useOilersToday(enabled: boolean) {
  return useQuery({
    queryKey: ['oilers', 'today'],
    queryFn: () => ipcInvoke('oilers:today', undefined),
    enabled,
    refetchInterval: enabled ? 20_000 : false,
    refetchIntervalInBackground: true,
    staleTime: 0
  })
}

/** The one family conversation (tablet and phones), oldest first; re-read every minute as a backstop. */
export function useChat() {
  return useQuery({ queryKey: ['notes', 'timeline'], queryFn: () => ipcInvoke('chat:timeline', undefined), refetchInterval: 60_000 })
}

export function useChatMutations() {
  return {
    send: useInvalidatingMutation((input: { text: string }) => ipcInvoke('chat:kioskSend', input), [['notes']]),
    seen: useInvalidatingMutation(() => ipcInvoke('chat:seen', undefined), [['notes']])
  }
}

export function useBackupStatus() {
  // re-checked every few minutes so the gear's warning follows the nightly run
  return useQuery({ queryKey: ['backupStatus'], queryFn: () => ipcInvoke('backup:status', undefined), refetchInterval: 5 * 60_000 })
}

export function useBackupMutations() {
  const keys = [['backupStatus']]
  return {
    backupNow: useInvalidatingMutation(() => ipcInvoke('backup:now', undefined), keys),
    pickFolder: useInvalidatingMutation(() => ipcInvoke('backup:pickFolder', undefined), keys),
    clearFolder: useInvalidatingMutation(() => ipcInvoke('backup:clearFolder', undefined), keys),
    restore: useInvalidatingMutation((input: { name: string }) => ipcInvoke('backup:restore', input), keys)
  }
}

export function useCompanionStatus() {
  return useQuery({
    queryKey: ['companionStatus'],
    queryFn: () => ipcInvoke('companion:getStatus', undefined),
    refetchInterval: 5_000 // cheap local IPC; tracks server start/stop + pair count
  })
}

export function useCompanionMutations() {
  const keys = [['companionStatus']]
  return {
    issueToken: useInvalidatingMutation(() => ipcInvoke('companion:issueToken', undefined), keys),
    unpairAll: useInvalidatingMutation(() => ipcInvoke('companion:unpairAll', undefined), keys)
  }
}

/** v0.8.224: the grandparents' calls-only phones (Settings → Companion app). */
export function useCallsOnlyPhones() {
  return useQuery({
    queryKey: ['callsOnlyPhones'],
    queryFn: () => ipcInvoke('companion:callsPhones', undefined),
    refetchInterval: 10_000 // "last connected" follows the phone setting itself up
  })
}

export function useCallsOnlyMutations() {
  const keys = [['callsOnlyPhones']]
  return {
    add: useInvalidatingMutation((name: string) => ipcInvoke('companion:addCallsPhone', { name }), keys),
    remove: useInvalidatingMutation((id: string) => ipcInvoke('companion:removeCallsPhone', { id }), keys)
  }
}

/** Phone notifications: the Android (Firebase) key and the phones getting alerts (Settings). */
export function useNotifyStatus() {
  return useQuery({
    queryKey: ['notifyStatus'],
    queryFn: () => ipcInvoke('companion:notifyStatus', undefined),
    refetchInterval: 10_000 // picks up a key file dropped in, and phones signing up
  })
}

export function useNotifyMutations() {
  const keys = [['notifyStatus']]
  return {
    test: useInvalidatingMutation((id: string) => ipcInvoke('companion:testPhone', { id }), keys),
    remove: useInvalidatingMutation((id: string) => ipcInvoke('companion:removePhone', { id }), keys)
  }
}

/** Bin day (v0.8.204): upcoming pickups and the reminder showing now (re-read every minute: it starts at a set time). */
export function useBinStatus() {
  return useQuery({ queryKey: ['bins'], queryFn: () => ipcInvoke('bins:status', undefined), refetchInterval: 60_000 })
}

export function useBinMutations() {
  const keys = [['bins'], ['balances']]
  return {
    takenOut: useInvalidatingMutation(
      (input: { date: string; personId: string | null }) => ipcInvoke('bins:takenOut', input),
      keys
    ),
    setUrl: useInvalidatingMutation((input: { url: string | null }) => ipcInvoke('bins:setUrl', input), keys),
    refresh: useInvalidatingMutation(() => ipcInvoke('bins:refresh', undefined), keys)
  }
}

/** Refetch when the main process announces data changes (sync engine, other windows). */
export function usePushInvalidation(): void {
  const queryClient = useQueryClient()
  const pushToast = useToasts((s) => s.push)
  useEffect(() => {
    const offData = window.osl.on('push:dataChanged', (data) => {
      const domain = (data as { domain?: string })?.domain
      if (domain === 'events') void queryClient.invalidateQueries({ queryKey: ['occurrences'] })
      else if (domain) void queryClient.invalidateQueries({ queryKey: [domain] })
      if (domain === 'calendars') void queryClient.invalidateQueries({ queryKey: ['occurrences'] })
      // leave-by times follow event and travel-settings changes
      if (domain === 'events' || domain === 'calendars' || domain === 'settings') {
        void queryClient.invalidateQueries({ queryKey: ['travel'] })
      }
      // bin day: a "took them out" moves coins (chores domain); a new link is a settings change
      if (domain === 'chores' || domain === 'settings') void queryClient.invalidateQueries({ queryKey: ['bins'] })
      // a link saved from the phone is in the settings too
      if (domain === 'bins') void queryClient.invalidateQueries({ queryKey: ['settings'] })
      if (domain === 'chores') {
        // chore day views and star balances key off their own roots
        for (const key of ['choresDay', 'balances', 'checklists', 'checklistsDay', 'pendingUnlocks', 'videoGamesStars', 'gameTimeLog', 'gameTimers', 'rewards', 'redemptions', 'goals', 'allowances']) {
          void queryClient.invalidateQueries({ queryKey: [key] })
        }
      }
    })
    const offStatus = window.osl.on('push:syncStatus', () => {
      void queryClient.invalidateQueries({ queryKey: ['syncStatus'] })
    })
    const offConflict = window.osl.on('push:syncConflict', (data) => {
      const title = (data as { title?: string })?.title ?? 'An event'
      pushToast(`"${title}" was changed elsewhere — showing the latest version`)
    })
    return () => {
      offData()
      offStatus()
      offConflict()
    }
  }, [queryClient, pushToast])
}
