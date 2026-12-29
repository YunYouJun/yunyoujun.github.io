<script setup lang="ts">
import type {
  CommentBeforeSubmitContext,
  CommentBeforeSubmitResult,
  CommentReplyTarget,
  CommentSubmitUnauthorizedContext,
  CommentSubmitUnauthorizedResult,
  CommentUserIdentity,
} from '@yunlefun/comments-vue'
import type { YunleBlogUser } from '../utils/yunle-auth'
import { CommentThread } from '@yunlefun/comments-vue'
import { useFrontmatter } from 'valaxy'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { commentsApiBase, commentsLandingUrl, commentsSpaceKey } from '../config/comments'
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
import '@yunlefun/comments-vue/style.css'

const props = withDefaults(defineProps<{
  poweredByHref?: string
}>(), {
  poweredByHref: commentsLandingUrl,
})

interface CommentThreadExposed {
  contentMd: string
  replyContentMd: string
  replyTo: CommentReplyTarget | null
  setContentMd: (value: string) => void
  setReplyContentMd: (value: string) => void
  setReplyTo: (value: CommentReplyTarget | null) => void
  setAuthRequired: (value: boolean) => void
  setErrorMessage: (value: string) => void
  refresh: () => Promise<void>
}

const { t, locale } = useI18n()
const route = useRoute()
const frontmatter = useFrontmatter()

const threadRef = ref<CommentThreadExposed | null>(null)
const currentUser = ref<YunleBlogUser | null>(null)
const authLoading = ref(false)

const threadKey = computed(() => route.path || '/')
const threadTitle = computed(() => (
  typeof frontmatter.value.title === 'string'
    ? frontmatter.value.title
    : undefined
))
const threadUser = computed<CommentUserIdentity | null>(() => {
  const user = currentUser.value
  if (!user)
    return null
  return {
    id: user.sub,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  }
})

function syncCurrentUserFromStorage() {
  const nextUser = readYunleBlogSession()?.user ?? null
  const prev = currentUser.value
  const changed = (prev?.sub ?? null) !== (nextUser?.sub ?? null)
    || (prev?.displayName ?? null) !== (nextUser?.displayName ?? null)
    || (prev?.avatarUrl ?? null) !== (nextUser?.avatarUrl ?? null)
  if (changed)
    currentUser.value = nextUser
}

function applyPendingDraft(key: string) {
  const pendingDraft = consumePendingCommentDraft(key)
  if (!pendingDraft)
    return
  const inst = threadRef.value
  if (!inst)
    return
  if (pendingDraft.replyTo && !inst.replyTo)
    inst.setReplyTo(pendingDraft.replyTo)
  if (pendingDraft.content) {
    if (pendingDraft.replyTo) {
      if (!inst.replyContentMd)
        inst.setReplyContentMd(pendingDraft.content)
    }
    else if (!inst.contentMd) {
      inst.setContentMd(pendingDraft.content)
    }
  }
}

function handlePageShow() {
  authLoading.value = false
  syncCurrentUserFromStorage()
}

function handleStorage(event: StorageEvent) {
  if (event.key === null || event.key === BLOG_SESSION_STORAGE_KEY)
    syncCurrentUserFromStorage()
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible')
    syncCurrentUserFromStorage()
}

async function handleLogin() {
  if (authLoading.value)
    return
  authLoading.value = true
  threadRef.value?.setErrorMessage('')
  try {
    await startYunleBlogLogin({
      returnTo: route.fullPath || '/',
      draftKey: threadKey.value,
      draftContent: threadRef.value?.replyTo
        ? (threadRef.value.replyContentMd || threadRef.value.contentMd)
        : (threadRef.value?.contentMd ?? ''),
      draftReplyTo: threadRef.value?.replyTo ?? null,
    })
  }
  catch (err) {
    authLoading.value = false
    const msg = err instanceof Error
      ? err.message
      : ''
    if (msg)
      threadRef.value?.setErrorMessage(msg)
  }
}

function handleLogout() {
  markYunleBlogLoggedOut()
  currentUser.value = null
  threadRef.value?.setReplyTo(null)
  threadRef.value?.setAuthRequired(false)
  threadRef.value?.setErrorMessage('')
}

function handleSubmitted() {
  clearPendingCommentDraft(threadKey.value)
}

function handleResolveUnauthorized(usedToken: string) {
  clearYunleBlogSessionIfMatches({ accessToken: usedToken })
  syncCurrentUserFromStorage()
}

async function handleBeforeSubmit(ctx: CommentBeforeSubmitContext): Promise<CommentBeforeSubmitResult> {
  const displayedUser = currentUser.value
  if (displayedUser) {
    const tokenRes = await resolveYunleAccessToken({ expectedSub: displayedUser.sub })
    if (threadKey.value !== ctx.threadKey)
      return { ok: false }
    const latestSession = readYunleBlogSession()
    if (tokenRes.status === 'ok') {
      if (!latestSession || latestSession.user.sub !== displayedUser.sub) {
        currentUser.value = latestSession?.user ?? null
        return {
          ok: false,
          errorMessage: t('comments.session_changed_error'),
        }
      }
      return { ok: true, accessToken: tokenRes.accessToken }
    }
    if (latestSession && latestSession.user.sub !== displayedUser.sub) {
      currentUser.value = latestSession.user
      return {
        ok: false,
        errorMessage: t('comments.session_changed_error'),
      }
    }
    if (tokenRes.status === 'transient_error')
      return { ok: false }
    savePendingCommentDraft(ctx.threadKey, ctx.contentMd, ctx.replyTo)
    currentUser.value = null
    return { ok: false, requireAuth: true }
  }

  const latestSession = readYunleBlogSession()
  if (latestSession?.user) {
    currentUser.value = latestSession.user
    return {
      ok: false,
      errorMessage: t('comments.session_changed_error'),
    }
  }
  return { ok: true, accessToken: null }
}

function handleSubmitUnauthorized(ctx: CommentSubmitUnauthorizedContext): CommentSubmitUnauthorizedResult {
  const displayedUser = currentUser.value
  if (displayedUser && ctx.accessToken) {
    const cleared = clearYunleBlogSessionIfMatches({
      accessToken: ctx.accessToken,
      sub: displayedUser.sub,
    })
    const latestSession = readYunleBlogSession()
    if (!cleared && latestSession && latestSession.user.sub !== displayedUser.sub) {
      currentUser.value = latestSession.user
      return {
        handled: true,
        requireAuth: false,
        errorMessage: t('comments.session_changed_error'),
      }
    }
    savePendingCommentDraft(ctx.threadKey, ctx.contentMd, ctx.replyTo)
    currentUser.value = null
    return { handled: true, requireAuth: true }
  }

  const latestSession = readYunleBlogSession()
  if (latestSession?.user) {
    currentUser.value = latestSession.user
    return {
      handled: true,
      requireAuth: false,
      errorMessage: t('comments.session_changed_error'),
    }
  }
  savePendingCommentDraft(ctx.threadKey, ctx.contentMd, ctx.replyTo)
  return { handled: true, requireAuth: true }
}

let unsubscribeSession: (() => void) | null = null

onMounted(async () => {
  currentUser.value = readYunleBlogSession()?.user ?? null
  unsubscribeSession = subscribeYunleSessionChange(() => syncCurrentUserFromStorage())
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', handleVisibilityChange)
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', handlePageShow)
    window.addEventListener('storage', handleStorage)
  }
  await nextTick()
  applyPendingDraft(threadKey.value)
})

watch(threadKey, (key) => {
  applyPendingDraft(key)
}, { flush: 'post' })

onBeforeUnmount(() => {
  unsubscribeSession?.()
  unsubscribeSession = null
  if (typeof document !== 'undefined')
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (typeof window !== 'undefined') {
    window.removeEventListener('pageshow', handlePageShow)
    window.removeEventListener('storage', handleStorage)
  }
})
</script>

<template>
  <CommentThread
    ref="threadRef"
    :base-url="commentsApiBase"
    :space-key="commentsSpaceKey"
    :thread-key="threadKey"
    :title="threadTitle"
    :powered-by-href="props.poweredByHref"
    :locale="locale"
    :current-user="threadUser"
    :auth-loading="authLoading"
    :get-access-token="getValidYunleAccessToken"
    :before-submit="handleBeforeSubmit"
    :on-resolve-unauthorized="handleResolveUnauthorized"
    :on-submit-unauthorized="handleSubmitUnauthorized"
    :classes="{ root: 'yunle-comments' }"
    @login="handleLogin"
    @logout="handleLogout"
    @submitted="handleSubmitted"
  />
</template>

<style>
.yunle-comments {
  --ylc-brand: var(--va-c-primary, #0078e7);
  --ylc-brand-text: var(--va-c-link, var(--va-c-primary, #0078e7));
  --ylc-text: var(--va-c-text, #1f2937);
  --ylc-text-muted: var(--va-c-text-3, #6b7280);
  --ylc-bg: var(--va-c-bg, #ffffff);
  --ylc-bg-soft: var(--va-c-bg-soft, #f8fafc);
  --ylc-bg-input: var(--va-c-bg, #ffffff);
  --ylc-border: var(--va-c-divider, var(--yun-surface-line, rgb(128 128 128 / 0.22)));
  --ylc-font-family: var(--va-font-sans, inherit);
  --ylc-font-mono: var(--va-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}
</style>
