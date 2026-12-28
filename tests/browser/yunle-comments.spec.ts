import type { Page } from '@playwright/test'
import process from 'node:process'
import { expect, test } from '@playwright/test'

const isYunleMode = process.env.VITE_COMMENTS_PROVIDER !== 'waline'
const isLocalApi = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/.test(process.env.VITE_COMMENTS_API_BASE || '')

interface MockCommentNode {
  id: string
  rootId: string | null
  parentId: string | null
  authorType: 'guest' | 'yunlefun_user'
  authorDisplay: string
  contentHtml: string
  status: 'approved'
  isPinned: boolean
  likeCount: number
  createdAt: string
  replyToSnapshot?: { authorDisplay: string }
  children: MockCommentNode[]
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

async function installStatefulCommentsMock(page: Page) {
  const threads = new Map<string, { approvedCount: number, comments: MockCommentNode[] }>([
    [
      '/about',
      {
        approvedCount: 390,
        comments: [
          {
            id: 'mock-about-1',
            rootId: null,
            parentId: null,
            authorType: 'guest',
            authorDisplay: '历史读者',
            contentHtml: '<p>来自 LeanCloud 迁移的留言</p>',
            status: 'approved',
            isPinned: false,
            likeCount: 2,
            createdAt: '2026-12-01T10:00:00.000Z',
            children: [],
          },
        ],
      },
    ],
    [
      '/posts/how-to-build-your-site',
      {
        approvedCount: 159,
        comments: [
          {
            id: 'mock-guide-1',
            rootId: null,
            parentId: null,
            authorType: 'guest',
            authorDisplay: '建站读者',
            contentHtml: '<p>教程非常清晰</p>',
            status: 'approved',
            isPinned: false,
            likeCount: 1,
            createdAt: '2026-11-20T08:00:00.000Z',
            children: [
              {
                id: 'mock-guide-1-r1',
                rootId: 'mock-guide-1',
                parentId: 'mock-guide-1',
                authorType: 'yunlefun_user',
                authorDisplay: '云游君',
                replyToSnapshot: { authorDisplay: '建站读者' },
                contentHtml: '<p>感谢支持！</p>',
                status: 'approved',
                isPinned: false,
                likeCount: 0,
                createdAt: '2026-11-20T09:00:00.000Z',
                children: [],
              },
            ],
          },
        ],
      },
    ],
  ])
  const liked = new Set<string>()
  let nextSeq = 1

  await page.route('https://api.yunle.fun/v1/comments/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    }

    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: corsHeaders })
    }

    if (path.endsWith('/threads/resolve')) {
      const key = (url.searchParams.get('key') || '/').replace(/\/+$/, '') || '/'
      const data = threads.get(key) ?? { approvedCount: 0, comments: [] }
      const myComments: Record<string, string[]> = {}
      for (const id of liked)
        myComments[id] = ['like']

      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({
          spaceKey: 'blog:yunyoujun',
          canonicalKey: key,
          resolvedFromAlias: false,
          readonlyMode: false,
          thread: {
            id: `thread-${key}`,
            canonicalKey: key,
            title: key,
            status: 'open',
            approvedCount: data.approvedCount,
            viewCount: 100,
            reactionCounts: {},
          },
          comments: data.comments,
          nextCursor: null,
          myReactions: { thread: [], comments: myComments },
        }),
      })
    }

    if (path.endsWith('/threads/summary')) {
      const keys = (url.searchParams.get('keys') || '').split(',').filter(Boolean)
      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({
          spaceKey: 'blog:yunyoujun',
          items: keys.map(k => ({
            canonicalKey: k,
            approvedCount: threads.get(k)?.approvedCount ?? 0,
            viewCount: 100,
          })),
        }),
      })
    }

    if (req.method() === 'POST' && path.endsWith('/comments')) {
      const body = req.postDataJSON() as {
        threadKey?: string
        parentId?: string | null
        nick?: string
        contentMd?: string
      }
      const key = (body.threadKey || '/').replace(/\/+$/, '') || '/'
      let bucket = threads.get(key)
      if (!bucket) {
        bucket = { approvedCount: 0, comments: [] }
        threads.set(key, bucket)
      }
      const id = `mock-new-${nextSeq++}`
      const node: MockCommentNode = {
        id,
        rootId: body.parentId ?? null,
        parentId: body.parentId ?? null,
        authorType: 'guest',
        authorDisplay: body.nick || '匿名',
        contentHtml: `<p>${escapeHtml(body.contentMd || '')}</p>`,
        status: 'approved',
        isPinned: false,
        likeCount: 0,
        createdAt: new Date().toISOString(),
        children: [],
      }
      if (body.parentId) {
        const parent = bucket.comments.find(c => c.id === body.parentId)
        if (parent) {
          node.replyToSnapshot = { authorDisplay: parent.authorDisplay }
          parent.children.push(node)
        }
      }
      else {
        bucket.comments.unshift(node)
      }
      bucket.approvedCount += 1
      return route.fulfill({
        status: 201,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({
          comment: {
            ...node,
            threadId: `thread-${key}`,
            canonicalKey: key,
          },
        }),
      })
    }

    if (req.method() === 'POST' && path.endsWith('/reactions')) {
      const body = req.postDataJSON() as { targetId: string }
      const active = !liked.has(body.targetId)
      if (active)
        liked.add(body.targetId)
      else
        liked.delete(body.targetId)
      let count = 0
      for (const bucket of threads.values()) {
        for (const item of bucket.comments) {
          if (item.id === body.targetId) {
            item.likeCount += active
              ? 1
              : -1
            count = item.likeCount
          }
          for (const child of item.children) {
            if (child.id === body.targetId) {
              child.likeCount += active
                ? 1
                : -1
              count = child.likeCount
            }
          }
        }
      }
      return route.fulfill({
        status: 200,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({
          active,
          count,
          reactionCounts: { like: count },
        }),
      })
    }

    if (req.method() === 'POST' && path.endsWith('/reports')) {
      return route.fulfill({
        status: 201,
        headers: corsHeaders,
        contentType: 'application/json',
        body: JSON.stringify({ reportId: `mock-report-${nextSeq++}`, status: 'open', created: true }),
      })
    }

    return route.fulfill({
      status: 200,
      headers: corsHeaders,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    })
  })
}

test.describe('云言 (Yunle Comments) end-to-end integration', () => {
  test.skip(!isYunleMode, 'Runs when Yunle Comments is enabled (default or VITE_COMMENTS_PROVIDER=yunle)')

  test.beforeEach(async ({ page }) => {
    if (!isLocalApi)
      await installStatefulCommentsMock(page)
  })

  test('loads real migrated historical comments and nested replies', async ({ page }) => {
    await page.goto('/about')
    const section = page.locator('.yunle-comments')
    await section.scrollIntoViewIfNeeded()
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const aboutCount = Number(await page.getByTestId('yunle-comment-count').textContent())
    expect(aboutCount).toBeGreaterThanOrEqual(390)
    await expect(page.locator('.yc-item').first()).toBeVisible()

    await page.goto('/posts/how-to-build-your-site')
    await section.scrollIntoViewIfNeeded()
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    await expect(page.getByTestId('yunle-comment-count')).toHaveText('159')
    await expect(page.locator('.yc-child').first()).toBeVisible()
  })

  test('posts a new comment, replies, likes, reports, and persists after reload', async ({ page }) => {
    const marker = `E2E-YUNLE-${Date.now()}`
    await page.goto('/about')
    const section = page.locator('.yunle-comments')
    await section.scrollIntoViewIfNeeded()
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const countBefore = Number(await page.getByTestId('yunle-comment-count').textContent())

    // Post new root comment
    const powered = section.locator('.yc-powered')
    await expect(powered).toHaveCSS('display', 'flex')
    await expect(powered).toHaveText('由 云言 提供支持')
    await expect(powered.locator('> *')).toHaveText(['由', '云言', '提供支持'])
    const poweredGap = await powered.evaluate(el => Number.parseFloat(getComputedStyle(el).columnGap || '0'))
    expect(poweredGap).toBeGreaterThan(0)
    const poweredBoxes = await powered.locator('> *').evaluateAll(els => els.map(el => el.getBoundingClientRect()))
    expect(poweredBoxes).toHaveLength(3)
    expect(poweredBoxes[1]!.left - poweredBoxes[0]!.right).toBeGreaterThan(0)
    expect(poweredBoxes[2]!.left - poweredBoxes[1]!.right).toBeGreaterThan(0)

    const submitBtn = section.locator('button.yc-submit[type="submit"]')
    await expect(submitBtn).toHaveText('发表')
    await expect(submitBtn).toHaveCSS('white-space', 'nowrap')

    // Markdown tip is hidden by default, opens on click, and stays open when moving across the gap
    const mdTipTrigger = section.locator('.yc-md-tip-trigger')
    const mdTipPopover = section.locator('.yc-md-tip-popover')
    await expect(mdTipPopover).toBeHidden()
    await mdTipTrigger.hover()
    await expect(mdTipPopover).toBeVisible()
    const triggerBox = await mdTipTrigger.boundingBox()
    const popoverBox = await mdTipPopover.boundingBox()
    expect(triggerBox).not.toBeNull()
    expect(popoverBox).not.toBeNull()
    const gapX = triggerBox!.x + triggerBox!.width / 2
    const gapY = (popoverBox!.y + popoverBox!.height + triggerBox!.y) / 2
    await page.mouse.move(gapX, gapY)
    await expect(mdTipPopover).toBeVisible()
    await mdTipPopover.hover()
    await expect(mdTipPopover).toBeVisible()
    await page.mouse.move(0, 0)
    await expect(mdTipPopover).toBeHidden()
    await mdTipTrigger.click()
    await expect(mdTipPopover).toBeVisible()
    await expect(mdTipPopover).toContainText('**bold**')
    await mdTipTrigger.click()
    await expect(mdTipPopover).toBeHidden()

    await section.locator('input[placeholder*="昵称"]').fill('E2E测试')
    await section.locator('textarea.yc-textarea').fill(`Hello **云言** ${marker}`)
    await submitBtn.click()
    await expect(section.locator('.yc-notice--ok')).toContainText('评论发布成功')

    const createdItem = section.locator('.yc-item', { hasText: marker }).first()
    await expect(createdItem).toBeVisible({ timeout: 10000 })

    // Like the comment
    const likeBtn = createdItem.locator('.yc-action-btn').first()
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(likeBtn).toHaveAttribute('aria-label', /0/)
    await likeBtn.click()
    await expect(likeBtn).toContainText('1')
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(likeBtn).toHaveAttribute('aria-label', /1/)

    // Reply to the comment
    await createdItem.getByRole('button', { name: '回复' }).click()
    await expect(section.locator('.yc-reply-banner')).toContainText('E2E测试')
    await expect(submitBtn).toHaveText('回复')
    await section.locator('textarea.yc-textarea').fill(`REPLY-${marker}`)
    await submitBtn.click()
    await expect(createdItem.locator('.yc-child', { hasText: `REPLY-${marker}` })).toBeVisible({ timeout: 10000 })

    // Report the comment
    await createdItem.getByRole('button', { name: '举报' }).click()
    await createdItem.getByRole('button', { name: '提交举报' }).click()
    await expect(section.locator('.yc-notice--ok')).toContainText('已收到你的举报')

    // Reload and confirm persistence
    await page.reload()
    await section.scrollIntoViewIfNeeded()
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const countAfter = Number(await page.getByTestId('yunle-comment-count').textContent())
    expect(countAfter).toBeGreaterThanOrEqual(countBefore + 2)
    const persisted = section.locator('.yc-item', { hasText: marker }).first()
    await expect(persisted).toBeVisible({ timeout: 10000 })
    await expect(persisted.locator('.yc-child', { hasText: `REPLY-${marker}` })).toBeVisible()
  })
})
