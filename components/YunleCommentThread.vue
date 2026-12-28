<script setup lang="ts">
import type { CommentThreadItem, ReportReasonCode } from '../utils/comments-client'
import { useFrontmatter } from 'valaxy'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { commentsApiBase, commentsSpaceKey } from '../config/comments'
import { CommentsApiError, createSiteCommentsClient } from '../utils/comments-client'

const STORAGE_KEY = 'yunle-comments-guest-profile'

const route = useRoute()
const frontmatter = useFrontmatter()
const client = createSiteCommentsClient(commentsApiBase, commentsSpaceKey)

const threadKey = computed(() => route.path || '/')
const loading = ref(true)
const loadingMore = ref(false)
const submitting = ref(false)
const errorMessage = ref('')
const noticeMessage = ref('')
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

const reportOptions: Array<{ value: ReportReasonCode, label: string }> = [
  { value: 'spam', label: '垃圾广告' },
  { value: 'harassment', label: '骚扰/人身攻击' },
  { value: 'illegal', label: '违法违规' },
  { value: 'nsfw', label: '不当内容' },
  { value: 'other', label: '其他' },
]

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
  return new Intl.DateTimeFormat('zh-CN', {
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
  errorMessage.value = ''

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
    errorMessage.value = err instanceof CommentsApiError
      ? `评论加载失败：${err.message}`
      : '评论服务暂时不可用，请稍后重试。'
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
  errorMessage.value = ''
  noticeMessage.value = ''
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
      noticeMessage.value = '评论已提交，正在等待审核通过后展示。'
    }
    else {
      noticeMessage.value = '评论发布成功！'
      await fetchThread(false)
    }
  }
  catch (err) {
    errorMessage.value = err instanceof CommentsApiError
      ? `发布失败：${err.message}`
      : '发布失败，请稍后重试。'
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
    errorMessage.value = err instanceof CommentsApiError
      ? `操作失败：${err.message}`
      : '点赞失败，请稍后重试。'
  }
}

async function submitReport(item: CommentThreadItem) {
  try {
    await client.createReport(item.id, reportReason.value, reportDetail.value.trim() || undefined)
    reportingId.value = null
    reportDetail.value = ''
    noticeMessage.value = '已收到你的举报，感谢共同维护讨论环境。'
  }
  catch (err) {
    errorMessage.value = err instanceof CommentsApiError
      ? `举报失败：${err.message}`
      : '举报失败，请稍后重试。'
  }
}

function startReply(item: CommentThreadItem) {
  replyTo.value = item
  noticeMessage.value = ''
}

onMounted(() => {
  loadProfile()
  void fetchThread(false)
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
        评论
        <span class="yc-count" data-testid="yunle-comment-count">{{ approvedCount }}</span>
      </h3>
      <span class="yc-powered">
        由 <strong>云言</strong> 提供支持
      </span>
    </header>

    <form v-if="!readonlyMode" class="yc-composer" @submit.prevent="submitComment">
      <div class="yc-meta-row">
        <input v-model="nick" type="text" class="yc-input" placeholder="昵称（选填）" maxlength="50" autocomplete="nickname">
        <input v-model="email" type="email" class="yc-input" placeholder="邮箱（选填，用于头像和回复通知）" maxlength="200" autocomplete="email">
        <input v-model="website" type="url" class="yc-input" placeholder="网站（选填）" maxlength="200" autocomplete="url">
      </div>

      <div v-if="replyTo" class="yc-reply-banner">
        <span>正在回复 <strong>@{{ replyTo.authorDisplay }}</strong></span>
        <button type="button" class="yc-link-btn" @click="replyTo = null">
          取消
        </button>
      </div>

      <textarea
        v-model="contentMd"
        class="yc-textarea"
        rows="4"
        placeholder="写下你的想法，支持 Markdown 语法..."
        required
      />

      <div class="yc-actions">
        <span class="yc-hint">支持 **粗体**、*斜体*、`代码`、引用与链接</span>
        <button type="submit" class="yc-submit" :disabled="submitting || !contentMd.trim()">
          {{ submitting ? '发送中...' : (replyTo ? '发送回复' : '发表评论') }}
        </button>
      </div>
    </form>
    <p v-else class="yc-notice">
      当前空间处于只读模式，暂不开放新评论。
    </p>

    <p v-if="noticeMessage" class="yc-notice yc-notice--ok" role="status">
      {{ noticeMessage }}
    </p>
    <p v-if="errorMessage" class="yc-notice yc-notice--err" role="alert">
      {{ errorMessage }}
    </p>

    <div v-if="loading" class="yc-empty">
      正在加载评论...
    </div>
    <div v-else-if="comments.length === 0" class="yc-empty">
      还没有评论，来说第一句吧。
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
              <span v-if="item.isPinned" class="yc-badge yc-badge--pin">置顶</span>
              <time class="yc-time">{{ formatTime(item.createdAt) }}</time>
            </div>
            <div class="yc-content" v-html="item.contentHtml" />
            <div v-if="item.status !== 'deleted'" class="yc-item-actions">
              <button
                type="button"
                class="yc-action-btn"
                :class="{ 'is-active': likedIds.has(item.id) }"
                @click="toggleLike(item)"
              >
                👍 {{ item.likeCount }}
              </button>
              <button type="button" class="yc-action-btn" @click="startReply(item)">
                回复
              </button>
              <button type="button" class="yc-action-btn" @click="reportingId = reportingId === item.id ? null : item.id">
                举报
              </button>
            </div>

            <div v-if="reportingId === item.id" class="yc-report-box">
              <select v-model="reportReason" class="yc-input">
                <option v-for="opt in reportOptions" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
              <input v-model="reportDetail" type="text" class="yc-input" placeholder="补充说明（选填）" maxlength="300">
              <button type="button" class="yc-submit yc-submit--sm" @click="submitReport(item)">
                提交举报
              </button>
            </div>

            <ul v-if="item.children.length > 0" class="yc-children">
              <li v-for="child in item.children" :key="child.id" class="yc-child" :data-comment-id="child.id">
                <div class="yc-item-meta">
                  <span class="yc-author">{{ child.authorDisplay }}</span>
                  <span v-if="child.replyToSnapshot" class="yc-reply-to">回复 @{{ child.replyToSnapshot.authorDisplay }}</span>
                  <time class="yc-time">{{ formatTime(child.createdAt) }}</time>
                </div>
                <div class="yc-content" v-html="child.contentHtml" />
                <div v-if="child.status !== 'deleted'" class="yc-item-actions">
                  <button
                    type="button"
                    class="yc-action-btn"
                    :class="{ 'is-active': likedIds.has(child.id) }"
                    @click="toggleLike(child)"
                  >
                    👍 {{ child.likeCount }}
                  </button>
                  <button type="button" class="yc-action-btn" @click="startReply(child)">
                    回复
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
        {{ loadingMore ? '加载中...' : '加载更多评论' }}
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
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.yc-hint {
  color: var(--va-c-text-3);
  font-size: 0.75rem;
}

.yc-submit {
  padding: 0.42rem 0.95rem;
  border: 0;
  border-radius: 0.5rem;
  background: var(--va-c-primary, #0078e7);
  color: #fff;
  font-size: 0.8125rem;
  font-weight: 500;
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
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--va-c-text-3);
  font-size: 0.75rem;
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
