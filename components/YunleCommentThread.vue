<script setup lang="ts">
import type { AuthPolicy, CommentThreadItem, ReportReasonCode } from '../utils/comments-client'
import type { PendingReplyTarget, YunleBlogUser } from '../utils/yunle-auth'
import { useFrontmatter } from 'valaxy'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { commentsApiBase, commentsSpaceKey } from '../config/comments'
import { CommentsApiError, createSiteCommentsClient } from '../utils/comments-client'
import {
  BLOG_SESSION_STORAGE_KEY,
  clearPendingCommentDraft,
  clearYunleBlogSessionIfMatches,
  consumePendingCommentDraft,
  getValidYunleAccessToken,
  markYunleBlogLoggedOut,
  readYunleBlogSession,
  resolveYunleAccessToken,
  savePendingCommentDraft,
  startYunleBlogLogin,
  subscribeYunleSessionChange,
} from '../utils/yunle-auth'

const props = defineProps<{
  poweredByHref?: string
}>()

const STORAGE_KEY = 'yunle-comments-guest-profile'

const { t, locale } = useI18n()
const route = useRoute()
const frontmatter = useFrontmatter()
const client = createSiteCommentsClient(commentsApiBase, commentsSpaceKey, {
  getAccessToken: () => getValidYunleAccessToken(),
})

const threadKey = computed(() => route.path || '/')
const loading = ref(true)
const loadingMore = ref(false)
const submitting = ref(false)
const authLoading = ref(false)
const authPolicy = ref<AuthPolicy>('guest_or_user')
const policyResolved = ref(false)
const authRequiredByServer = ref(false)
const currentUser = ref<YunleBlogUser | null>(null)
const readonlyMode = ref(false)
const effectiveReadonly = computed(() => readonlyMode.value || authPolicy.value === 'read_only')
const requiresLogin = computed(() => !currentUser.value && (authPolicy.value === 'user_only' || authRequiredByServer.value))

type NoticeKey = 'comments.submitted_waiting' | 'comments.submitted_success' | 'comments.report_success'
type ErrorKind = 'load' | 'submit' | 'like' | 'report' | 'auth' | 'session_changed'
const noticeState = ref<NoticeKey | null>(null)
const errorState = ref<{ kind: ErrorKind, detail?: string } | null>(null)
const noticeMessage = computed(() => (noticeState.value
  ? t(noticeState.value)
  : ''))
const errorMessage = computed(() => {
  const state = errorState.value
  if (!state)
    return ''
  if (state.kind === 'auth')
    return t('comments.auth_required_error')
  if (state.kind === 'session_changed')
    return t('comments.session_changed_error')
  if (state.kind === 'load') {
    return state.detail
      ? t('comments.load_error', { message: state.detail })
      : t('comments.load_error_fallback')
  }
  if (state.kind === 'submit') {
    return state.detail
      ? t('comments.submit_error', { message: state.detail })
      : t('comments.submit_error_fallback')
  }
  if (state.kind === 'like') {
    return state.detail
      ? t('comments.like_error', { message: state.detail })
      : t('comments.like_error_fallback')
  }
  return state.detail
    ? t('comments.report_error', { message: state.detail })
    : t('comments.report_error_fallback')
})
const approvedCount = ref(0)
const comments = ref<CommentThreadItem[]>([])
const nextCursor = ref<string | null>(null)
const likedIds = ref<Set<string>>(new Set())

const nick = ref('')
const email = ref('')
const website = ref('')
const contentMd = ref('')
const replyTo = ref<PendingReplyTarget | null>(null)
const reportingId = ref<string | null>(null)
const reportReason = ref<ReportReasonCode>('spam')
const reportDetail = ref('')

const reportOptions = computed<Array<{ value: ReportReasonCode, label: string }>>(() => [
  {
    value: 'spam',
    label: t('comments.reason_spam'),
  },
  {
    value: 'harassment',
    label: t('comments.reason_harassment'),
  },
  {
    value: 'illegal',
    label: t('comments.reason_illegal'),
  },
  {
    value: 'nsfw',
    label: t('comments.reason_nsfw'),
  },
  {
    value: 'other',
    label: t('comments.reason_other'),
  },
])

const markdownTipItems = computed(() => [
  {
    syntax: '**bold**',
    label: t('comments.markdown_tip_bold'),
  },
  {
    syntax: '*italic*',
    label: t('comments.markdown_tip_italic'),
  },
  {
    syntax: '`code`',
    label: t('comments.markdown_tip_code'),
  },
  {
    syntax: '> quote',
    label: t('comments.markdown_tip_quote'),
  },
  {
    syntax: '[text](URL)',
    label: t('comments.markdown_tip_link'),
  },
])

const mdTipId = useId()
const markBubbleId = useId()
const markMaskId = useId()
const mdTipRef = ref<HTMLElement | null>(null)
const mdTipOpen = ref(false)
const mdTipPinned = ref(false)
const failedAvatarUrls = ref<Set<string>>(new Set())
const poppingLikeIds = ref<Set<string>>(new Set())
const likePopTimers = new Map<string, ReturnType<typeof setTimeout>>()

function clearLikePop(id: string) {
  const timer = likePopTimers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    likePopTimers.delete(id)
  }
  if (!poppingLikeIds.value.has(id))
    return
  const next = new Set(poppingLikeIds.value)
  next.delete(id)
  poppingLikeIds.value = next
}

function triggerLikePop(id: string) {
  clearLikePop(id)
  const next = new Set(poppingLikeIds.value)
  next.add(id)
  poppingLikeIds.value = next
  likePopTimers.set(id, setTimeout(() => {
    clearLikePop(id)
  }, 400))
}

function hasValidAvatar(url: string | null | undefined): url is string {
  return Boolean(url && !failedAvatarUrls.value.has(url))
}

function markAvatarFailed(url: string | null | undefined) {
  if (!url || failedAvatarUrls.value.has(url))
    return
  const next = new Set(failedAvatarUrls.value)
  next.add(url)
  failedAvatarUrls.value = next
}

function openMdTipOnHover() {
  if (!mdTipPinned.value)
    mdTipOpen.value = true
}

function closeMdTipOnLeave() {
  if (!mdTipPinned.value)
    mdTipOpen.value = false
}

function toggleMdTip() {
  mdTipPinned.value = !mdTipPinned.value
  mdTipOpen.value = mdTipPinned.value
}

function closeMdTip() {
  mdTipPinned.value = false
  mdTipOpen.value = false
}

function handleDocumentPointerDown(event: Event) {
  if (!mdTipOpen.value || !mdTipRef.value)
    return
  if (event.target instanceof Node && !mdTipRef.value.contains(event.target))
    closeMdTip()
}

function handleDocumentKeydown(event: KeyboardEvent) {
  if (mdTipOpen.value && event.key === 'Escape')
    closeMdTip()
}

function loadProfile() {
  if (typeof window === 'undefined')
    return
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, string>
    nick.value = saved.nick || ''
    email.value = saved.email || ''
    website.value = saved.website || ''
  }
  catch {
    // Ignore storage errors
  }
}

function saveProfile() {
  if (typeof window === 'undefined')
    return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      nick: nick.value.trim(),
      email: email.value.trim(),
      website: website.value.trim(),
    }))
  }
  catch {
    // Ignore storage errors
  }
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime()))
    return iso
  const fmtLocale = locale.value?.toLowerCase().startsWith('en')
    ? 'en-US'
    : 'zh-CN'
  return new Intl.DateTimeFormat(fmtLocale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function applyPendingDraft(key: string) {
  const pendingDraft = consumePendingCommentDraft(key)
  if (!pendingDraft)
    return
  if (pendingDraft.content && !contentMd.value)
    contentMd.value = pendingDraft.content
  if (pendingDraft.replyTo && !replyTo.value)
    replyTo.value = pendingDraft.replyTo
}

function syncCurrentUserFromStorage(refreshOnChange = false) {
  const nextUser = readYunleBlogSession()?.user ?? null
  const prevSub = currentUser.value?.sub ?? null
  const nextSub = nextUser?.sub ?? null
  const changed = prevSub !== nextSub
    || (currentUser.value?.displayName ?? null) !== (nextUser?.displayName ?? null)
    || (currentUser.value?.avatarUrl ?? null) !== (nextUser?.avatarUrl ?? null)
  if (!changed)
    return
  currentUser.value = nextUser
  if (nextUser)
    authRequiredByServer.value = false
  if (!nextUser && prevSub !== null)
    likedIds.value = new Set()
  if (refreshOnChange && prevSub !== nextSub && policyResolved.value)
    void fetchThread(false)
}

function handlePageShow() {
  authLoading.value = false
  syncCurrentUserFromStorage(true)
}

function handleStorage(event: StorageEvent) {
  if (event.key === null || event.key === BLOG_SESSION_STORAGE_KEY)
    syncCurrentUserFromStorage(true)
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible')
    syncCurrentUserFromStorage(true)
}

async function fetchThread(append = false) {
  const targetKey = threadKey.value
  const requestCursor = append ? nextCursor.value : null
  if (append)
    loadingMore.value = true
  else
    loading.value = true
  errorState.value = null

  try {
    const usedToken = await getValidYunleAccessToken()
    syncCurrentUserFromStorage(false)
    if (threadKey.value !== targetKey)
      return
    let res
    try {
      res = await client.resolveThread(targetKey, {
        cursor: requestCursor,
        limit: 20,
        accessToken: usedToken,
      })
    }
    catch (err) {
      if (err instanceof CommentsApiError && err.status === 401 && usedToken) {
        clearYunleBlogSessionIfMatches({ accessToken: usedToken })
        syncCurrentUserFromStorage(false)
        if (threadKey.value !== targetKey)
          return
        res = await client.resolveThread(targetKey, {
          cursor: requestCursor,
          limit: 20,
          accessToken: null,
        })
      }
      else {
        throw err
      }
    }
    if (threadKey.value !== targetKey)
      return
    authPolicy.value = res.authPolicy ?? 'guest_or_user'
    readonlyMode.value = res.readonlyMode
    policyResolved.value = true
    approvedCount.value = res.thread?.approvedCount ?? 0
    nextCursor.value = res.nextCursor
    comments.value = append
      ? [
          ...comments.value,
          ...res.comments,
        ]
      : res.comments
    const nextLiked = new Set(append
      ? likedIds.value
      : [])
    for (const [id, rx] of Object.entries(res.myReactions.comments)) {
      if (rx.includes('like'))
        nextLiked.add(id)
    }
    likedIds.value = nextLiked
  }
  catch (err) {
    if (threadKey.value !== targetKey)
      return
    errorState.value = {
      kind: 'load',
      detail: err instanceof CommentsApiError
        ? err.message
        : undefined,
    }
  }
  finally {
    if (threadKey.value === targetKey) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

async function handleLogin() {
  if (authLoading.value)
    return
  authLoading.value = true
  errorState.value = null
  try {
    await startYunleBlogLogin({
      returnTo: route.fullPath || '/',
      draftKey: threadKey.value,
      draftContent: contentMd.value,
      draftReplyTo: replyTo.value,
    })
  }
  catch (err) {
    authLoading.value = false
    errorState.value = {
      kind: 'submit',
      detail: err instanceof Error
        ? err.message
        : undefined,
    }
  }
}

function handleLogout() {
  markYunleBlogLoggedOut()
  currentUser.value = null
  replyTo.value = null
  noticeState.value = null
  errorState.value = null
  likedIds.value = new Set()
  void fetchThread(false)
}

async function submitComment() {
  const text = contentMd.value.trim()
  if (!text || submitting.value || !policyResolved.value || effectiveReadonly.value)
    return
  if (requiresLogin.value) {
    errorState.value = { kind: 'auth' }
    return
  }
  submitting.value = true
  errorState.value = null
  noticeState.value = null

  const targetThreadKey = threadKey.value
  const targetTitle = typeof frontmatter.value.title === 'string'
    ? frontmatter.value.title
    : undefined
  const targetPageUrl = typeof window !== 'undefined'
    ? window.location.href
    : undefined
  const targetReplyTo = replyTo.value
    ? { ...replyTo.value }
    : null
  const displayedUser = currentUser.value
  let accessToken: string | null = null

  if (displayedUser) {
    const tokenRes = await resolveYunleAccessToken({ expectedSub: displayedUser.sub })
    if (threadKey.value !== targetThreadKey) {
      submitting.value = false
      return
    }
    const latestSession = readYunleBlogSession()
    if (tokenRes.status === 'ok') {
      if (!latestSession || latestSession.user.sub !== displayedUser.sub) {
        currentUser.value = latestSession?.user ?? null
        authRequiredByServer.value = false
        errorState.value = { kind: 'session_changed' }
        submitting.value = false
        return
      }
      accessToken = tokenRes.accessToken
    }
    else if (latestSession && latestSession.user.sub !== displayedUser.sub) {
      currentUser.value = latestSession.user
      authRequiredByServer.value = false
      errorState.value = { kind: 'session_changed' }
      submitting.value = false
      return
    }
    else if (tokenRes.status === 'transient_error') {
      errorState.value = { kind: 'submit' }
      submitting.value = false
      return
    }
    else {
      savePendingCommentDraft(targetThreadKey, text, targetReplyTo)
      currentUser.value = null
      authRequiredByServer.value = true
      errorState.value = { kind: 'auth' }
      submitting.value = false
      return
    }
  }
  else {
    const latestSession = readYunleBlogSession()
    if (latestSession?.user) {
      currentUser.value = latestSession.user
      authRequiredByServer.value = false
      errorState.value = { kind: 'session_changed' }
      submitting.value = false
      return
    }
    saveProfile()
  }

  try {
    const res = await client.createComment({
      threadKey: targetThreadKey,
      title: targetTitle,
      pageUrl: targetPageUrl,
      parentId: targetReplyTo?.id ?? null,
      nick: displayedUser
        ? undefined
        : (nick.value.trim() || undefined),
      email: displayedUser
        ? undefined
        : (email.value.trim() || undefined),
      website: displayedUser
        ? undefined
        : (website.value.trim() || undefined),
      contentMd: text,
    }, { accessToken })
    clearPendingCommentDraft(targetThreadKey)
    if (threadKey.value === targetThreadKey) {
      contentMd.value = ''
      replyTo.value = null
      if (res.comment.status === 'waiting') {
        noticeState.value = 'comments.submitted_waiting'
      }
      else {
        noticeState.value = 'comments.submitted_success'
        await fetchThread(false)
      }
    }
  }
  catch (err) {
    if (err instanceof CommentsApiError && (err.status === 401 || err.code === 'AUTH_REQUIRED')) {
      if (displayedUser && accessToken) {
        const cleared = clearYunleBlogSessionIfMatches({ accessToken, sub: displayedUser.sub })
        const latestSession = readYunleBlogSession()
        if (!cleared && latestSession && latestSession.user.sub !== displayedUser.sub) {
          currentUser.value = latestSession.user
          authRequiredByServer.value = false
          errorState.value = { kind: 'session_changed' }
        }
        else {
          savePendingCommentDraft(targetThreadKey, text, targetReplyTo)
          currentUser.value = null
          authRequiredByServer.value = true
          errorState.value = { kind: 'auth' }
        }
      }
      else {
        const latestSession = readYunleBlogSession()
        if (latestSession?.user) {
          currentUser.value = latestSession.user
          authRequiredByServer.value = false
          errorState.value = { kind: 'session_changed' }
        }
        else {
          savePendingCommentDraft(targetThreadKey, text, targetReplyTo)
          authRequiredByServer.value = true
          errorState.value = { kind: 'auth' }
        }
      }
    }
    else {
      errorState.value = {
        kind: 'submit',
        detail: err instanceof CommentsApiError
          ? err.message
          : undefined,
      }
    }
  }
  finally {
    submitting.value = false
  }
}

async function toggleLike(item: CommentThreadItem) {
  try {
    const res = await client.toggleReaction('comment', item.id, 'like')
    item.likeCount = res.count
    const next = new Set(likedIds.value)
    if (res.active) {
      next.add(item.id)
      triggerLikePop(item.id)
    }
    else {
      next.delete(item.id)
      clearLikePop(item.id)
    }
    likedIds.value = next
  }
  catch (err) {
    errorState.value = {
      kind: 'like',
      detail: err instanceof CommentsApiError
        ? err.message
        : undefined,
    }
  }
}

async function submitReport(item: CommentThreadItem) {
  try {
    await client.createReport(item.id, reportReason.value, reportDetail.value.trim() || undefined)
    reportingId.value = null
    reportDetail.value = ''
    noticeState.value = 'comments.report_success'
  }
  catch (err) {
    errorState.value = {
      kind: 'report',
      detail: err instanceof CommentsApiError
        ? err.message
        : undefined,
    }
  }
}

function startReply(item: CommentThreadItem) {
  if (effectiveReadonly.value)
    return
  replyTo.value = {
    id: item.id,
    authorDisplay: item.authorDisplay,
  }
  if (requiresLogin.value) {
    errorState.value = { kind: 'auth' }
    if (typeof document !== 'undefined')
      document.getElementById('yunle-comments')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }
  noticeState.value = null
}

let unsubscribeSession: (() => void) | null = null

onMounted(() => {
  loadProfile()
  currentUser.value = readYunleBlogSession()?.user ?? null
  applyPendingDraft(threadKey.value)
  unsubscribeSession = subscribeYunleSessionChange(() => syncCurrentUserFromStorage(false))
  void fetchThread(false)
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', handleDocumentPointerDown)
    document.addEventListener('keydown', handleDocumentKeydown)
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', handlePageShow)
    window.addEventListener('storage', handleStorage)
  }
})

onBeforeUnmount(() => {
  failedAvatarUrls.value = new Set()
  for (const timer of likePopTimers.values())
    clearTimeout(timer)
  likePopTimers.clear()
  poppingLikeIds.value = new Set()
  unsubscribeSession?.()
  unsubscribeSession = null
  if (typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', handleDocumentPointerDown)
    document.removeEventListener('keydown', handleDocumentKeydown)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pageshow', handlePageShow)
    window.removeEventListener('storage', handleStorage)
  }
})

watch(threadKey, () => {
  policyResolved.value = false
  authRequiredByServer.value = false
  replyTo.value = null
  reportingId.value = null
  applyPendingDraft(threadKey.value)
  void fetchThread(false)
})
</script>

<template>
  <section class="yunle-comments" :data-comment-ready="!loading ? 'true' : 'false'" :data-space-key="commentsSpaceKey">
    <header class="yc-header">
      <h3 class="yc-title">
        {{ t('comments.title') }}
        <span class="yc-count" data-testid="yunle-comment-count">{{ approvedCount }}</span>
      </h3>
      <span class="yc-powered">
        <span>{{ t('comments.powered_by_prefix') }}</span>{{ ' ' }}<component
          :is="props.poweredByHref ? 'a' : 'span'"
          class="yc-powered-brand"
          :href="props.poweredByHref || undefined"
          :target="props.poweredByHref ? '_blank' : undefined"
          :rel="props.poweredByHref ? 'noopener noreferrer' : undefined"
        >
          <svg
            class="yc-powered-mark"
            width="16"
            height="16"
            viewBox="0 0 48 48"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <path :id="markBubbleId" d="M6 33.8c0-6.6 4.6-11 10.6-11 2 0 3.5.5 4.9 1.3 2.1-3.1 5.6-4.9 9.6-4.9 7.1 0 12.1 5.2 12.1 12.4v2.8c0 5.9-4 10.2-10 10.2H20.6c-3.1 3.7-8 6.4-11.8 6.8-1.3.1-1.8-1-.8-2.3 1.3-1.7 2.2-3.7 2.4-6-2.9-2-4.4-5.3-4.4-9.3" />
              <mask :id="markMaskId">
                <rect width="48" height="48" fill="#fff" />
                <use :href="`#${markBubbleId}`" fill="#000" stroke="#000" stroke-width="5.6" stroke-linejoin="round" transform="matrix(.85 0 0 .85 -3.4 -3.1)" />
              </mask>
            </defs>
            <g fill="currentColor">
              <g :mask="`url(#${markMaskId})`">
                <use :href="`#${markBubbleId}`" transform="matrix(-.64 0 0 .64 50.49 -5.82)" />
              </g>
              <use :href="`#${markBubbleId}`" transform="matrix(.85 0 0 .85 -3.4 -3.1)" />
            </g>
          </svg>
          <strong>{{ t('comments.powered_by_name') }}</strong>
        </component><template v-if="t('comments.powered_by_suffix')">{{ ' ' }}<span>{{ t('comments.powered_by_suffix') }}</span></template>
      </span>
    </header>

    <p v-if="effectiveReadonly" class="yc-notice">
      {{ t('comments.readonly') }}
    </p>

    <div v-else-if="requiresLogin" class="yc-composer yc-auth-gate" data-auth-gate="true">
      <div v-if="replyTo" class="yc-reply-banner yc-reply-banner--gate">
        <span>{{ t('comments.replying_to') }} <strong>@{{ replyTo.authorDisplay }}</strong></span>
        <button type="button" class="yc-link-btn" @click="replyTo = null">
          {{ t('comments.cancel') }}
        </button>
      </div>
      <div class="yc-auth-gate-row">
        <p class="yc-auth-gate-text">
          {{ t('comments.login_required_prompt') }}
        </p>
        <button
          type="button"
          class="yc-submit yc-login-btn"
          data-testid="yunle-login-btn"
          :disabled="authLoading"
          @click="handleLogin"
        >
          <svg
            class="yc-login-mark"
            width="16"
            height="11"
            viewBox="0 0 100 70"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M44 35 27.5 44.526V25.474L44 35Z" />
            <path d="M74 35a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
            <path fill-rule="evenodd" d="M85 0H15v15H0v40h15v15h70V55h15V15H85V0Zm0 15H15v40h70V15Z" clip-rule="evenodd" />
          </svg>
          <span>{{ authLoading ? t('comments.logging_in') : t('comments.login_action') }}</span>
        </button>
      </div>
    </div>

    <form v-else-if="policyResolved" class="yc-composer" @submit.prevent="submitComment">
      <div v-if="currentUser" class="yc-user-bar" data-testid="yunle-user-bar">
        <div class="yc-user-info">
          <img
            v-if="hasValidAvatar(currentUser.avatarUrl)"
            :src="currentUser.avatarUrl"
            :alt="currentUser.displayName"
            class="yc-user-avatar"
            referrerpolicy="no-referrer"
            @error="markAvatarFailed(currentUser.avatarUrl)"
          >
          <div v-else class="yc-user-avatar yc-user-avatar--fallback">
            {{ currentUser.displayName.slice(0, 1) }}
          </div>
          <span>{{ t('comments.commenting_as') }}<strong>{{ currentUser.displayName }}</strong></span>
        </div>
        <button type="button" class="yc-link-btn" data-testid="yunle-logout-btn" @click="handleLogout">
          {{ t('comments.logout_action') }}
        </button>
      </div>
      <div v-else class="yc-meta-row">
        <input v-model="nick" type="text" class="yc-input" :placeholder="t('comments.nick')" maxlength="50" autocomplete="nickname">
        <input v-model="email" type="email" class="yc-input" :placeholder="t('comments.email')" maxlength="200" autocomplete="email">
        <input v-model="website" type="url" class="yc-input" :placeholder="t('comments.website')" maxlength="200" autocomplete="url">
      </div>

      <div v-if="replyTo" class="yc-reply-banner">
        <span>{{ t('comments.replying_to') }} <strong>@{{ replyTo.authorDisplay }}</strong></span>
        <button type="button" class="yc-link-btn" @click="replyTo = null">
          {{ t('comments.cancel') }}
        </button>
      </div>

      <textarea
        v-model="contentMd"
        class="yc-textarea"
        rows="4"
        :placeholder="t('comments.placeholder')"
        required
      />

      <div class="yc-actions">
        <div
          ref="mdTipRef"
          class="yc-md-tip"
          :data-open="mdTipOpen ? 'true' : 'false'"
          @mouseenter="openMdTipOnHover"
          @mouseleave="closeMdTipOnLeave"
        >
          <button
            type="button"
            class="yc-md-tip-trigger"
            :aria-expanded="mdTipOpen ? 'true' : 'false'"
            :aria-controls="mdTipOpen ? mdTipId : undefined"
            :title="t('comments.markdown_tip_title')"
            @click="toggleMdTip"
          >
            <span class="yc-md-tip-icon" aria-hidden="true">?</span>
            <span>{{ t('comments.markdown_tip_label') }}</span>
          </button>
          <div
            v-if="mdTipOpen"
            :id="mdTipId"
            role="tooltip"
            class="yc-md-tip-popover"
          >
            <strong class="yc-md-tip-title">{{ t('comments.markdown_tip_title') }}</strong>
            <ul class="yc-md-tip-list">
              <li v-for="tip in markdownTipItems" :key="tip.syntax">
                <code>{{ tip.syntax }}</code>
                <span>{{ tip.label }}</span>
              </li>
            </ul>
          </div>
        </div>
        <button type="submit" class="yc-submit" :disabled="submitting || !contentMd.trim()">
          {{ submitting ? t('comments.submitting') : (replyTo ? t('comments.submit_reply') : t('comments.submit')) }}
        </button>
      </div>
    </form>

    <p v-if="noticeMessage" class="yc-notice yc-notice--ok" role="status">
      {{ noticeMessage }}
    </p>
    <p v-if="errorMessage" class="yc-notice yc-notice--err" role="alert">
      {{ errorMessage }}
    </p>

    <div v-if="loading" class="yc-empty">
      {{ t('comments.loading') }}
    </div>
    <div v-else-if="comments.length === 0" class="yc-empty">
      {{ t('comments.empty') }}
    </div>

    <ul v-else class="yc-list">
      <li v-for="item in comments" :key="item.id" class="yc-item" :data-comment-id="item.id">
        <div class="yc-item-main">
          <img
            v-if="hasValidAvatar(item.avatarUrl)"
            :src="item.avatarUrl"
            :alt="item.authorDisplay"
            class="yc-avatar"
            loading="lazy"
            referrerpolicy="no-referrer"
            @error="markAvatarFailed(item.avatarUrl)"
          >
          <div v-else class="yc-avatar yc-avatar--fallback">
            {{ item.authorDisplay.slice(0, 1) }}
          </div>
          <div class="yc-body">
            <div class="yc-item-meta">
              <span class="yc-author">{{ item.authorDisplay }}</span>
              <span v-if="item.badge" class="yc-badge">{{ item.badge }}</span>
              <span v-if="item.isPinned" class="yc-badge yc-badge--pin">{{ t('comments.pinned') }}</span>
              <time class="yc-time">{{ formatTime(item.createdAt) }}</time>
            </div>
            <div class="yc-content" v-html="item.contentHtml" />
            <div v-if="item.status !== 'deleted'" class="yc-item-actions">
              <button
                type="button"
                class="yc-action-btn"
                data-action="like"
                :aria-label="`${t('comments.like')} (${item.likeCount})`"
                :aria-pressed="likedIds.has(item.id) ? 'true' : 'false'"
                :class="{ 'is-active': likedIds.has(item.id) }"
                @click="toggleLike(item)"
              >
                <svg
                  class="yc-action-icon yc-like-icon"
                  :class="{ 'is-popping': poppingLikeIds.has(item.id) }"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                  @animationend="clearLikePop(item.id)"
                >
                  <path d="M7 10v12" />
                  <path
                    d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"
                    :fill="likedIds.has(item.id) ? 'currentColor' : 'none'"
                  />
                </svg>
                <span v-if="item.likeCount > 0" class="yc-like-count">{{ item.likeCount }}</span>
              </button>
              <button type="button" class="yc-action-btn" data-action="reply" @click="startReply(item)">
                <svg
                  class="yc-action-icon"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                </svg>
                <span>{{ t('comments.reply') }}</span>
              </button>
              <button
                type="button"
                class="yc-action-btn yc-action-report"
                data-action="report"
                :aria-label="t('comments.report')"
                :title="t('comments.report')"
                @click="reportingId = reportingId === item.id ? null : item.id"
              >
                <svg
                  class="yc-action-icon"
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                  <line x1="4" x2="4" y1="22" y2="15" />
                </svg>
              </button>
            </div>

            <div v-if="reportingId === item.id" class="yc-report-box">
              <select v-model="reportReason" class="yc-input">
                <option v-for="opt in reportOptions" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
              <input v-model="reportDetail" type="text" class="yc-input" :placeholder="t('comments.report_detail')" maxlength="300">
              <button type="button" class="yc-submit yc-submit--sm" @click="submitReport(item)">
                {{ t('comments.submit_report') }}
              </button>
            </div>

            <ul v-if="item.children.length > 0" class="yc-children">
              <li v-for="child in item.children" :key="child.id" class="yc-child" :data-comment-id="child.id">
                <div class="yc-child-main">
                  <img
                    v-if="hasValidAvatar(child.avatarUrl)"
                    :src="child.avatarUrl"
                    :alt="child.authorDisplay"
                    class="yc-avatar yc-avatar--sm"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    @error="markAvatarFailed(child.avatarUrl)"
                  >
                  <div v-else class="yc-avatar yc-avatar--sm yc-avatar--fallback">
                    {{ child.authorDisplay.slice(0, 1) }}
                  </div>
                  <div class="yc-body">
                    <div class="yc-item-meta">
                      <span class="yc-author">{{ child.authorDisplay }}</span>
                      <span v-if="child.badge" class="yc-badge">{{ child.badge }}</span>
                      <span v-if="child.replyToSnapshot" class="yc-reply-to">{{ t('comments.reply_to') }} @{{ child.replyToSnapshot.authorDisplay }}</span>
                      <time class="yc-time">{{ formatTime(child.createdAt) }}</time>
                    </div>
                    <div class="yc-content" v-html="child.contentHtml" />
                    <div v-if="child.status !== 'deleted'" class="yc-item-actions">
                      <button
                        type="button"
                        class="yc-action-btn"
                        data-action="like"
                        :aria-label="`${t('comments.like')} (${child.likeCount})`"
                        :aria-pressed="likedIds.has(child.id) ? 'true' : 'false'"
                        :class="{ 'is-active': likedIds.has(child.id) }"
                        @click="toggleLike(child)"
                      >
                        <svg
                          class="yc-action-icon yc-like-icon"
                          :class="{ 'is-popping': poppingLikeIds.has(child.id) }"
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.75"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          aria-hidden="true"
                          @animationend="clearLikePop(child.id)"
                        >
                          <path d="M7 10v12" />
                          <path
                            d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"
                            :fill="likedIds.has(child.id) ? 'currentColor' : 'none'"
                          />
                        </svg>
                        <span v-if="child.likeCount > 0" class="yc-like-count">{{ child.likeCount }}</span>
                      </button>
                      <button type="button" class="yc-action-btn" data-action="reply" @click="startReply(child)">
                        <svg
                          class="yc-action-icon"
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.75"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                        </svg>
                        <span>{{ t('comments.reply') }}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            </ul>
          </div>
        </div>
      </li>
    </ul>

    <div v-if="nextCursor" class="yc-more">
      <button type="button" class="yc-load-more" :disabled="loadingMore" @click="fetchThread(true)">
        {{ loadingMore ? t('comments.loading_more') : t('comments.load_more') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.yunle-comments {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  width: 100%;
  color: var(--va-c-text);
  font-size: 0.9375rem;
}

.yc-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.yc-title {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 1.125rem;
  font-weight: 600;
}

.yc-count {
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--va-c-primary, #0078e7) 12%, transparent);
  color: var(--va-c-primary, #0078e7);
  font-size: 0.75rem;
  font-weight: 600;
}

.yc-powered {
  display: inline-flex;
  align-items: center;
  gap: 0.25em;
  color: var(--va-c-text-3);
  font-size: 0.75rem;
}

.yc-powered-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.25em;
  color: inherit;
  text-decoration: none;
  transition: color 0.15s ease;
}

.yc-powered-brand:hover {
  color: #007aff;
}

:global(.dark .yunle-comments .yc-powered-brand:hover) {
  color: #38bdf8;
}

.yc-powered-mark {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
}

.yc-auth-gate {
  gap: 0.5rem;
  min-height: 48px;
  padding: 8px 8px 8px 14px;
  border-radius: 12px;
}

.yc-auth-gate-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.yc-reply-banner--gate {
  width: 100%;
}

.yc-auth-gate-text {
  min-width: 0;
  margin: 0;
  color: var(--va-c-text-2, var(--va-c-text-3));
  font-size: 14px;
  line-height: 1.4;
}

.yc-login-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px 0 10px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1;
}

.yc-login-mark {
  display: block;
  width: 16px;
  height: 11px;
  flex-shrink: 0;
}

.yc-user-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.8125rem;
  color: var(--va-c-text-3);
}

.yc-user-info {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.yc-user-avatar {
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 999px;
  object-fit: cover;
}

.yc-user-avatar--fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--va-c-primary, #0078e7) 16%, transparent);
  color: var(--va-c-primary, #0078e7);
  font-size: 0.75rem;
  font-weight: 600;
}

.yc-composer {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0.875rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.22));
  border-radius: 0.75rem;
  background: color-mix(in srgb, var(--va-c-bg-soft, transparent) 60%, transparent);
}

.yc-meta-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.5rem;
}

@media (width <= 640px) {
  .yc-meta-row {
    grid-template-columns: 1fr;
  }
}

.yc-input,
.yc-textarea {
  width: 100%;
  padding: 0.45rem 0.65rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.25));
  border-radius: 0.5rem;
  background: var(--va-c-bg, transparent);
  color: var(--va-c-text);
  font-family: inherit;
  font-size: 0.875rem;
}

.yc-textarea {
  resize: vertical;
  min-height: 5.5rem;
}

.yc-reply-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.35rem 0.65rem;
  border-radius: 0.5rem;
  background: color-mix(in srgb, var(--va-c-primary, #0078e7) 10%, transparent);
  font-size: 0.8125rem;
}

.yc-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.yc-md-tip {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.yc-md-tip-trigger {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.22rem 0.55rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.25));
  border-radius: 999px;
  background: transparent;
  color: var(--va-c-text-3);
  font-family: inherit;
  font-size: 0.75rem;
  line-height: 1.25;
  white-space: nowrap;
  cursor: pointer;
}

.yc-md-tip-trigger:hover,
.yc-md-tip[data-open='true'] .yc-md-tip-trigger {
  border-color: var(--va-c-primary, #0078e7);
  color: var(--va-c-text);
}

.yc-md-tip-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.95rem;
  height: 0.95rem;
  border: 1px solid currentcolor;
  border-radius: 999px;
  font-size: 0.625rem;
  font-weight: 600;
  line-height: 1;
}

.yc-md-tip-popover {
  position: absolute;
  bottom: calc(100% + 0.5rem);
  left: 0;
  z-index: 20;
  min-width: 13.5rem;
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.25));
  border-radius: 0.5rem;
  background: var(--va-c-bg, #fff);
  color: var(--va-c-text);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
  font-size: 0.75rem;
}

.yc-md-tip-popover::after {
  content: '';
  position: absolute;
  top: 100%;
  right: 0;
  left: 0;
  height: 0.65rem;
}

.yc-md-tip-title {
  display: block;
  margin-bottom: 0.35rem;
  font-size: 0.75rem;
  font-weight: 600;
}

.yc-md-tip-list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.yc-md-tip-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  color: var(--va-c-text-3);
}

.yc-md-tip-list code {
  padding: 0.05rem 0.3rem;
  border-radius: 0.25rem;
  background: color-mix(in srgb, var(--va-c-text) 6%, transparent);
  color: var(--va-c-text);
  font-size: 0.7rem;
}

.yc-submit {
  flex-shrink: 0;
  padding: 0.42rem 0.95rem;
  border: 0;
  border-radius: 0.5rem;
  background: var(--va-c-primary, #0078e7);
  color: #fff;
  font-size: 0.8125rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.yc-submit:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.yc-submit--sm {
  padding: 0.3rem 0.75rem;
}

.yc-notice {
  margin: 0;
  padding: 0.5rem 0.75rem;
  border-radius: 0.5rem;
  font-size: 0.8125rem;
  background: color-mix(in srgb, var(--va-c-text-3) 12%, transparent);
}

.yc-notice--ok {
  color: #16a34a;
}

.yc-notice--err {
  color: #dc2626;
}

.yc-empty {
  padding: 1.5rem 0;
  text-align: center;
  color: var(--va-c-text-3);
  font-size: 0.875rem;
}

.yc-list,
.yc-children {
  list-style: none;
  margin: 0;
  padding: 0;
}

.yc-list {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.yc-item {
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.16));
}

.yc-item-main {
  display: flex;
  gap: 0.75rem;
}

.yc-avatar {
  flex: 0 0 2.25rem;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 999px;
  object-fit: cover;
}

.yc-avatar--fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--va-c-primary, #0078e7) 18%, transparent);
  color: var(--va-c-primary, #0078e7);
  font-weight: 600;
  font-size: 0.875rem;
}

.yc-avatar--sm {
  flex: 0 0 1.5rem;
  width: 1.5rem;
  height: 1.5rem;
  font-size: 0.75rem;
}

.yc-child-main {
  display: flex;
  gap: 0.5rem;
}

.yc-body {
  flex: 1;
  min-width: 0;
}

.yc-item-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
  margin-bottom: 0.3rem;
  font-size: 0.8125rem;
}

.yc-author {
  font-weight: 600;
}

.yc-badge {
  padding: 0.05rem 0.4rem;
  border-radius: 0.3rem;
  background: color-mix(in srgb, var(--va-c-primary, #0078e7) 12%, transparent);
  color: var(--va-c-primary, #0078e7);
  font-size: 0.7rem;
}

.yc-time,
.yc-reply-to {
  color: var(--va-c-text-3);
  font-size: 0.75rem;
}

.yc-content :deep(p) {
  margin: 0.25rem 0;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.yc-content :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 0.5rem;
}

.yc-content :deep(img[data-emoji='true']),
.yc-content :deep(img.ylc-emoji) {
  display: inline-block;
  width: auto;
  height: 1.45em;
  max-width: none;
  margin: 0 0.08em;
  border-radius: 0;
  vertical-align: -0.25em;
}

.yc-content :deep(pre) {
  overflow-x: auto;
  padding: 0.65rem;
  border-radius: 0.5rem;
  background: color-mix(in srgb, var(--va-c-text) 6%, transparent);
}

.yc-item-actions {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 28px;
  margin-top: 0.4rem;
}

.yc-action-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 32px;
  min-height: 32px;
  margin: -6px -4px;
  padding: 6px 4px;
  border: 0;
  background: transparent;
  color: var(--va-c-text-3);
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: color 150ms ease, opacity 150ms ease, transform 120ms ease;
}

.yc-action-btn:active {
  transform: scale(0.92);
}

.yc-action-icon {
  display: block;
  flex-shrink: 0;
}

.yc-like-icon {
  transform-origin: 20% 80%;
}

.yc-like-icon.is-popping {
  animation: yc-like-pop 360ms cubic-bezier(0.2, 0.8, 0.3, 1.2);
}

@keyframes yc-like-pop {
  0% {
    transform: scale(1) rotate(0deg);
  }
  30% {
    transform: scale(0.8) rotate(0deg);
  }
  60% {
    transform: scale(1.18) rotate(-10deg);
  }
  100% {
    transform: scale(1) rotate(0deg);
  }
}

.yc-like-count {
  font-variant-numeric: tabular-nums;
}

.yc-action-report {
  margin-left: auto;
  opacity: 0.7;
}

.yc-action-report:hover,
.yc-action-report:focus-visible {
  opacity: 1;
}

.yc-link-btn {
  flex-shrink: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--va-c-text-3);
  font-size: 0.75rem;
  white-space: nowrap;
  cursor: pointer;
}

.yc-action-btn:hover,
.yc-action-btn.is-active {
  color: #2563eb;
}

:global(.dark .yunle-comments .yc-action-btn:hover),
:global(.dark .yunle-comments .yc-action-btn.is-active) {
  color: #60a5fa;
}

.yc-link-btn:hover {
  color: var(--va-c-primary, #0078e7);
}

@media (prefers-reduced-motion: reduce) {
  .yc-action-btn {
    transition: color 150ms ease, opacity 150ms ease;
  }

  .yc-action-btn:active {
    transform: none;
  }

  .yc-like-icon.is-popping {
    animation: none;
  }
}

.yc-report-box {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.5rem;
  padding: 0.5rem;
  border-radius: 0.5rem;
  background: color-mix(in srgb, var(--va-c-text) 4%, transparent);
}

.yc-report-box .yc-input {
  flex: 1;
  min-width: 140px;
}

.yc-children {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  margin-top: 0.65rem;
  padding-left: 0.85rem;
  border-left: 2px solid var(--yun-surface-line, rgb(128 128 128 / 0.2));
}

.yc-more {
  display: flex;
  justify-content: center;
}

.yc-load-more {
  padding: 0.4rem 1rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.25));
  border-radius: 0.5rem;
  background: transparent;
  color: var(--va-c-link);
  font-size: 0.8125rem;
  cursor: pointer;
}
</style>
