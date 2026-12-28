/**
 * Lightweight browser client matching `@yunlefun/comments-client` public HTTP contract.
 * Swap to `import { YunleCommentsClient } from '@yunlefun/comments-client'` once published to npm.
 */

export type CommentStatus = 'approved' | 'waiting' | 'spam' | 'rejected' | 'deleted'
export type ReportReasonCode = 'spam' | 'harassment' | 'illegal' | 'nsfw' | 'other'
export type AuthPolicy = 'guest_or_user' | 'user_only' | 'read_only'

export interface ReplyToSnapshot {
  commentId: string
  authorDisplay: string
}

export interface CommentThreadItem {
  id: string
  rootId: string | null
  parentId: string | null
  replyToSnapshot?: ReplyToSnapshot | null
  authorType: 'yunlefun_user' | 'guest' | 'legacy_user'
  authorUserId?: string | null
  authorDisplay: string
  avatarUrl?: string | null
  badge?: string | null
  contentHtml: string
  status: CommentStatus
  isPinned: boolean
  likeCount: number
  createdAt: string
  children: CommentThreadItem[]
}

export interface ThreadSummaryItem {
  key: string
  canonicalKey: string
  threadId: string | null
  approvedCount: number
  viewCount: number
  reactionCounts: Record<string, number>
}

export interface ResolveThreadResponse {
  spaceKey: string
  canonicalKey: string
  resolvedFromAlias: boolean
  authPolicy?: AuthPolicy
  readonlyMode: boolean
  thread: {
    id: string
    canonicalKey: string
    title: string | null
    status: 'open' | 'locked' | 'archived'
    approvedCount: number
    viewCount: number
    reactionCounts: Record<string, number>
  } | null
  comments: CommentThreadItem[]
  nextCursor: string | null
  myReactions: {
    thread: string[]
    comments: Record<string, string[]>
  }
}

export interface CreateCommentPayload {
  threadKey: string
  title?: string
  pageUrl?: string
  parentId?: string | null
  nick?: string
  email?: string
  website?: string
  contentMd: string
  turnstileToken?: string
}

export interface CreatedCommentResponse {
  comment: {
    id: string
    threadId: string
    canonicalKey: string
    rootId: string | null
    parentId: string | null
    authorDisplay: string
    contentHtml: string
    status: CommentStatus
    likeCount: number
    createdAt: string
  }
}

function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function')
    return globalThis.crypto.randomUUID()
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

export class CommentsApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message)
    this.name = 'CommentsApiError'
  }
}

export function createSiteCommentsClient(
  baseUrl: string,
  spaceKey: string,
  options: {
    getAccessToken?: () => string | null | Promise<string | null>
  } = {},
) {
  const root = baseUrl.replace(/\/+$/, '')
  const encodedSpace = encodeURIComponent(spaceKey)

  async function request<T>(path: string, init: RequestInit = {}, explicitToken?: string | null): Promise<T> {
    const headers = new Headers(init.headers)
    if (init.body && !headers.has('Content-Type'))
      headers.set('Content-Type', 'application/json')
    if (!headers.has('Authorization')) {
      if (explicitToken !== undefined) {
        if (explicitToken)
          headers.set('Authorization', `Bearer ${explicitToken}`)
      }
      else if (options.getAccessToken) {
        const token = await options.getAccessToken()
        if (token)
          headers.set('Authorization', `Bearer ${token}`)
      }
    }
    const res = await fetch(`${root}${path}`, { ...init, headers })
    const data = await res.json().catch(() => null) as Record<string, unknown> | null
    if (!res.ok) {
      const code = typeof data?.error === 'string'
        ? data.error
        : undefined
      const message = typeof data?.message === 'string'
        ? data.message
        : (code ?? `HTTP ${res.status}`)
      throw new CommentsApiError(message, res.status, code)
    }
    return data as T
  }

  return {
    async getSummary(key: string): Promise<ThreadSummaryItem | null> {
      const params = new URLSearchParams({ keys: key })
      const res = await request<{ items: ThreadSummaryItem[] }>(
        `/v1/comments/spaces/${encodedSpace}/threads/summary?${params.toString()}`,
      )
      return res.items[0] ?? null
    },

    resolveThread(key: string, options: { cursor?: string | null, limit?: number, accessToken?: string | null } = {}): Promise<ResolveThreadResponse> {
      const params = new URLSearchParams({ key })
      if (options.cursor)
        params.set('cursor', options.cursor)
      if (typeof options.limit === 'number')
        params.set('limit', String(options.limit))
      return request<ResolveThreadResponse>(
        `/v1/comments/spaces/${encodedSpace}/threads/resolve?${params.toString()}`,
        {},
        options.accessToken,
      )
    },

    createComment(
      payload: CreateCommentPayload,
      requestOptions: { accessToken?: string | null } = {},
    ): Promise<CreatedCommentResponse> {
      return request<CreatedCommentResponse>(
        `/v1/comments/spaces/${encodedSpace}/comments`,
        {
          method: 'POST',
          headers: {
            'Idempotency-Key': generateIdempotencyKey(),
          },
          body: JSON.stringify(payload),
        },
        requestOptions.accessToken,
      )
    },

    toggleReaction(targetType: 'thread' | 'comment', targetId: string, reactionKey = 'like'): Promise<{ active: boolean, count: number }> {
      return request<{ active: boolean, count: number }>(
        `/v1/comments/spaces/${encodedSpace}/reactions`,
        {
          method: 'POST',
          body: JSON.stringify({ targetType, targetId, reactionKey }),
        },
      )
    },

    createReport(commentId: string, reasonCode: ReportReasonCode, detail?: string): Promise<{ reportId: string, created: boolean }> {
      return request<{ reportId: string, created: boolean }>(
        `/v1/comments/spaces/${encodedSpace}/reports`,
        {
          method: 'POST',
          body: JSON.stringify({ commentId, reasonCode, detail }),
        },
      )
    },
  }
}
