<script setup lang="ts">
import type { CommentThreadItem, ReportReasonCode } from '../utils/comments-client'
import { useFrontmatter } from 'valaxy'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { commentsApiBase, commentsSpaceKey } from '../config/comments'
import { CommentsApiError, createSiteCommentsClient } from '../utils/comments-client'

const STORAGE_KEY = 'yunle-comments-guest-profile'

const { t, locale } = useI18n()
const route = useRoute()
const frontmatter = useFrontmatter()
const client = createSiteCommentsClient(commentsApiBase, commentsSpaceKey)

const threadKey = computed(() => route.path || '/')
const loading = ref(true)
const loadingMore = ref(false)
const submitting = ref(false)
type NoticeKey = 'comments.submitted_waiting' | 'comments.submitted_success' | 'comments.report_success'
type ErrorKind = 'load' | 'submit' | 'like' | 'report'
const noticeState = ref<NoticeKey | null>(null)
const errorState = ref<{ kind: ErrorKind, detail?: string } | null>(null)
const noticeMessage = computed(() => (noticeState.value
  ? t(noticeState.value)
  : ''))
const errorMessage = computed(() => {
  const state = errorState.value
  if (!state)
    return ''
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
const readonlyMode = ref(false)
const approvedCount = ref(0)
const comments = ref<CommentThreadItem[]>([])
const nextCursor = ref<string | null>(null)
const likedIds = ref<Set<string>>(new Set())

const nick = ref('')
const email = ref('')
const website = ref('')
const contentMd = ref('')
const replyTo = ref<CommentThreadItem | null>(null)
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
const mdTipRef = ref<HTMLElement | null>(null)
const mdTipOpen = ref(false)
const mdTipPinned = ref(false)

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

async function fetchThread(append = false) {
  if (append)
    loadingMore.value = true
  else
    loading.value = true
  errorState.value = null

  try {
    const res = await client.resolveThread(threadKey.value, {
      cursor: append ? nextCursor.value : null,
      limit: 20,
    })
    readonlyMode.value = res.readonlyMode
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
    errorState.value = {
      kind: 'load',
      detail: err instanceof CommentsApiError
        ? err.message
        : undefined,
    }
  }
  finally {
    loading.value = false
    loadingMore.value = false
  }
}

async function submitComment() {
  const text = contentMd.value.trim()
  if (!text || submitting.value || readonlyMode.value)
    return
  submitting.value = true
  errorState.value = null
  noticeState.value = null
  saveProfile()

  try {
    const res = await client.createComment({
      threadKey: threadKey.value,
      title: typeof frontmatter.value.title === 'string'
        ? frontmatter.value.title
        : undefined,
      pageUrl: typeof window !== 'undefined'
        ? window.location.href
        : undefined,
      parentId: replyTo.value?.id ?? null,
      nick: nick.value.trim() || undefined,
      email: email.value.trim() || undefined,
      website: website.value.trim() || undefined,
      contentMd: text,
    })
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
  catch (err) {
    errorState.value = {
      kind: 'submit',
      detail: err instanceof CommentsApiError
        ? err.message
        : undefined,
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
    if (res.active)
      next.add(item.id)
    else
      next.delete(item.id)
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
  replyTo.value = item
  noticeState.value = null
}

onMounted(() => {
  loadProfile()
  void fetchThread(false)
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', handleDocumentPointerDown)
    document.addEventListener('keydown', handleDocumentKeydown)
  }
})

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', handleDocumentPointerDown)
    document.removeEventListener('keydown', handleDocumentKeydown)
  }
})

watch(threadKey, () => {
  replyTo.value = null
  reportingId.value = null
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
        <span>{{ t('comments.powered_by_prefix') }}</span>{{ ' ' }}<strong>{{ t('comments.powered_by_name') }}</strong><template v-if="t('comments.powered_by_suffix')">{{ ' ' }}<span>{{ t('comments.powered_by_suffix') }}</span></template>
      </span>
    </header>

    <form v-if="!readonlyMode" class="yc-composer" @submit.prevent="submitComment">
      <div class="yc-meta-row">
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
    <p v-else class="yc-notice">
      {{ t('comments.readonly') }}
    </p>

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
            v-if="item.avatarUrl"
            :src="item.avatarUrl"
            :alt="item.authorDisplay"
            class="yc-avatar"
            loading="lazy"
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
                :aria-label="`${t('comments.like')} (${item.likeCount})`"
                :aria-pressed="likedIds.has(item.id) ? 'true' : 'false'"
                :class="{ 'is-active': likedIds.has(item.id) }"
                @click="toggleLike(item)"
              >
                👍 {{ item.likeCount }}
              </button>
              <button type="button" class="yc-action-btn" @click="startReply(item)">
                {{ t('comments.reply') }}
              </button>
              <button type="button" class="yc-action-btn" @click="reportingId = reportingId === item.id ? null : item.id">
                {{ t('comments.report') }}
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
                <div class="yc-item-meta">
                  <span class="yc-author">{{ child.authorDisplay }}</span>
                  <span v-if="child.replyToSnapshot" class="yc-reply-to">{{ t('comments.reply_to') }} @{{ child.replyToSnapshot.authorDisplay }}</span>
                  <time class="yc-time">{{ formatTime(child.createdAt) }}</time>
                </div>
                <div class="yc-content" v-html="child.contentHtml" />
                <div v-if="child.status !== 'deleted'" class="yc-item-actions">
                  <button
                    type="button"
                    class="yc-action-btn"
                    :aria-label="`${t('comments.like')} (${child.likeCount})`"
                    :aria-pressed="likedIds.has(child.id) ? 'true' : 'false'"
                    :class="{ 'is-active': likedIds.has(child.id) }"
                    @click="toggleLike(child)"
                  >
                    👍 {{ child.likeCount }}
                  </button>
                  <button type="button" class="yc-action-btn" @click="startReply(child)">
                    {{ t('comments.reply') }}
                  </button>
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
  gap: 0.75rem;
  margin-top: 0.4rem;
}

.yc-action-btn,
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
.yc-action-btn.is-active,
.yc-link-btn:hover {
  color: var(--va-c-primary, #0078e7);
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
