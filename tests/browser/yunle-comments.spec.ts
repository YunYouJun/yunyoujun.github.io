import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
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
  avatarUrl?: string | null
  badge?: string | null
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

async function scrollToComments(page: Page) {
  const host = page.locator('#yunle-comments')
  // Wait for the client before scrolling. Initial navigation can reset the SSG page to the top.
  await expect(host.locator('.yun-comment-load-btn, .yun-comment-content')).toBeAttached()
  await host.scrollIntoViewIfNeeded()
}

async function installStatefulCommentsMock(page: Page, options: { authPolicy?: 'guest_or_user' | 'user_only' } = {}) {
  const authPolicy = options.authPolicy ?? 'guest_or_user'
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
            avatarUrl: 'https://cravatar.com/avatar/0123456789abcdef0123456789abcdef?d=identicon&s=96',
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
                avatarUrl: 'https://assets.yunle.fun/avatars/mock-owner.webp',
                badge: '站长',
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
          authPolicy,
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
      const authHeader = req.headers().authorization || ''
      if (authPolicy === 'user_only' && !authHeader.startsWith('Bearer ')) {
        return route.fulfill({
          status: 401,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'AUTH_REQUIRED' }),
        })
      }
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
      const isAuthenticated = authHeader.startsWith('Bearer ')
      const node: MockCommentNode = {
        id,
        rootId: body.parentId ?? null,
        parentId: body.parentId ?? null,
        authorType: isAuthenticated ? 'yunlefun_user' : 'guest',
        authorDisplay: isAuthenticated
          ? '云游君测试'
          : (body.nick || '匿名'),
        contentHtml: `<p>${escapeHtml(body.contentMd || '')}</p>`,
        status: 'approved',
        isPinned: false,
        likeCount: 0,
        createdAt: new Date().toISOString(),
        children: [],
      }
      if (body.parentId) {
        const rootParent = bucket.comments.find(c => c.id === body.parentId)
        if (rootParent) {
          node.replyToSnapshot = { authorDisplay: rootParent.authorDisplay }
          rootParent.children.push(node)
        }
        else {
          for (const rootItem of bucket.comments) {
            const nestedParent = rootItem.children.find(ch => ch.id === body.parentId)
            if (nestedParent) {
              node.rootId = rootItem.id
              node.replyToSnapshot = { authorDisplay: nestedParent.authorDisplay }
              rootItem.children.push(node)
              break
            }
          }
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
    if (!isLocalApi) {
      await installStatefulCommentsMock(page)
      const pixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
      await page.route('https://assets.yunle.fun/avatars/mock-owner.webp', route =>
        route.fulfill({ status: 200, contentType: 'image/png', body: pixelPng }))
      await page.route('https://cravatar.com/avatar/**', route =>
        route.fulfill({ status: 200, contentType: 'image/png', body: pixelPng }))
    }
  })

  test('follows the site theme on a dark system and keeps focus rings on controls only', async ({ page }) => {
    test.skip(isLocalApi, 'Uses a mocked empty thread with authPolicy=user_only')
    await page.unroute('https://api.yunle.fun/v1/comments/**')
    await installStatefulCommentsMock(page, { authPolicy: 'user_only' })
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await page.addInitScript(() => localStorage.setItem('vueuse-color-scheme', 'light'))
    await page.goto('/posts/cook-app#yunle-comments')

    const host = page.locator('#yunle-comments')
    const thread = host.locator('.yunle-comments')
    await expect(thread.locator('[data-ylc-part="empty"]')).toBeVisible({ timeout: 12000 })
    await expect(host).toBeFocused()
    await expect(host).toHaveCSS('outline-style', 'none')
    await page.keyboard.press('Tab')
    await expect(thread.locator('.ylc-powered-brand')).toBeFocused()
    await page.keyboard.press('Tab')
    const login = thread.getByTestId('yunle-login-btn')
    await expect(login).toBeFocused()
    await expect(login).not.toHaveCSS('outline-style', 'none')

    for (const [index, scheme] of ['light', 'dark', 'light'].entries()) {
      if (index > 0)
        await page.locator('.yun-toggle-dark:visible').click()
      await expect(thread).toHaveCSS('color-scheme', scheme)
      const colors = await thread.evaluate((el) => {
        const style = getComputedStyle(el)
        const tokens = (...names: string[]) => names.map(name => style.getPropertyValue(name).trim())
        return {
          site: tokens('--va-c-text', '--va-c-text-2', '--va-c-bg-soft', '--va-c-link'),
          comments: tokens('--ylc-text', '--ylc-text-muted', '--ylc-bg-soft', '--ylc-brand-text'),
        }
      })
      expect(colors.comments).toEqual(colors.site)
    }
  })

  test('loads real migrated historical comments and nested replies', async ({ page }) => {
    await page.goto('/about', { waitUntil: 'domcontentloaded' })
    await scrollToComments(page)
    const section = page.locator('.yunle-comments')
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const aboutCount = Number(await page.getByTestId('yunle-comment-count').textContent())
    expect(aboutCount).toBeGreaterThanOrEqual(390)
    await expect(page.locator('.ylc-item').first()).toBeVisible()

    await page.goto('/posts/how-to-build-your-site', { waitUntil: 'domcontentloaded' })
    await scrollToComments(page)
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    await expect(page.getByTestId('yunle-comment-count')).toHaveText('159')
    await expect(page.locator('.ylc-child').first()).toBeVisible()
    if (!isLocalApi) {
      const rootAvatar = page.locator('.ylc-item-main > img.ylc-avatar').first()
      await expect(rootAvatar).toHaveAttribute('referrerpolicy', 'no-referrer')
      const childAvatar = page.locator('.ylc-child-main > img.ylc-avatar--sm').first()
      await expect(childAvatar).toHaveAttribute('referrerpolicy', 'no-referrer')
      await expect(page.locator('.ylc-child .ylc-badge').first()).toHaveText('站长')
      await rootAvatar.dispatchEvent('error')
      await expect(page.locator('.ylc-item-main > .ylc-avatar--fallback').first()).toHaveText('建')

      // Action icons replace emoji, zero count is hidden visually, and report is icon-only pushed right
      const actionsText = await page.locator('.ylc-item-actions').first().textContent()
      expect(actionsText).not.toContain('👍')
      const childLikeBtn = page.locator('.ylc-child button[data-action="like"]').first()
      await expect(childLikeBtn).toHaveAttribute('aria-label', /0/)
      await expect(childLikeBtn.locator('.ylc-like-count')).toHaveCount(0)
      await childLikeBtn.click()
      await expect(childLikeBtn).toHaveClass(/ylc-is-active/)
      await expect(childLikeBtn.locator('.ylc-like-count')).toHaveText('1')
      const replyBox = await page.locator('.ylc-item button[data-action="reply"]').first().boundingBox()
      const reportBtn = page.locator('.ylc-item button[data-action="report"]').first()
      await expect(reportBtn).toHaveAttribute('aria-label', '举报')
      await expect(reportBtn).toHaveAttribute('title', '举报')
      const reportBox = await reportBtn.boundingBox()
      expect(replyBox).not.toBeNull()
      expect(reportBox).not.toBeNull()
      expect(reportBox!.x).toBeGreaterThan(replyBox!.x + replyBox!.width)
    }
  })

  test('posts a new comment, replies, likes, reports, and persists after reload', async ({ page }) => {
    const marker = `E2E-YUNLE-${Date.now()}`
    await page.goto('/about')
    await scrollToComments(page)
    const section = page.locator('.yunle-comments')
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const countBefore = Number(await page.getByTestId('yunle-comment-count').textContent())

    // Post new root comment
    const powered = section.locator('.ylc-powered')
    await expect(powered).toHaveCSS('display', 'flex')
    await expect(powered).toHaveText('由 云言 提供支持')
    await expect(powered.locator('> *')).toHaveText(['由', '云言', '提供支持'])
    await expect(powered.locator('svg.ylc-powered-mark')).toBeVisible()
    await expect(powered.locator('svg.ylc-powered-mark')).toHaveAttribute('width', '16')
    const poweredGap = await powered.evaluate(el => Number.parseFloat(getComputedStyle(el).columnGap || '0'))
    expect(poweredGap).toBeGreaterThan(0)
    const poweredBoxes = await powered.locator('> *').evaluateAll(els => els.map(el => el.getBoundingClientRect()))
    expect(poweredBoxes).toHaveLength(3)
    expect(poweredBoxes[1]!.left - poweredBoxes[0]!.right).toBeGreaterThan(0)
    expect(poweredBoxes[2]!.left - poweredBoxes[1]!.right).toBeGreaterThan(0)

    const submitBtn = section.locator('button.ylc-btn[type="submit"]')
    await expect(submitBtn).toHaveText('发表')
    await expect(submitBtn).toHaveCSS('white-space', 'nowrap')

    // Markdown tip is hidden by default, opens on click, and stays open when moving across the gap
    const mdTipTrigger = section.locator('.ylc-md-tip-trigger')
    const mdTipPopover = section.locator('.ylc-md-tip-popover')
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
    await expect(mdTipPopover).toContainText('**粗体**')
    await mdTipTrigger.click()
    await expect(mdTipPopover).toBeHidden()

    await section.locator('input[placeholder*="昵称"]').fill('E2E测试')
    await section.locator('textarea.ylc-textarea').fill(`Hello **云言** ${marker}`)
    await submitBtn.click()
    await expect(section.locator('.ylc-notice--ok')).toContainText('评论发布成功')

    const createdItem = section.locator('.ylc-item', { hasText: marker }).first()
    await expect(createdItem).toBeVisible({ timeout: 10000 })

    // Like the comment
    const likeBtn = createdItem.locator('.ylc-action-btn').first()
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'false')
    await expect(likeBtn).toHaveAttribute('aria-label', /0/)
    await likeBtn.click()
    await expect(likeBtn).toContainText('1')
    await expect(likeBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(likeBtn).toHaveAttribute('aria-label', /1/)

    // Reply to the comment inline beneath it (not in the top composer)
    await createdItem.getByRole('button', { name: '回复' }).click()
    const topComposer = section.locator('[data-ylc-part="composer"]:not([data-ylc-inline-reply="true"])')
    const inlineReply = createdItem.locator('form[data-ylc-inline-reply="true"]')
    await expect(inlineReply).toBeVisible()
    await expect(inlineReply.locator('.ylc-reply-banner')).toContainText('E2E测试')
    await expect(topComposer.locator('.ylc-reply-banner')).toHaveCount(0)
    const topBox = await topComposer.boundingBox()
    const inlineBox = await inlineReply.boundingBox()
    expect(topBox).not.toBeNull()
    expect(inlineBox).not.toBeNull()
    expect(inlineBox!.y).toBeGreaterThan(topBox!.y + topBox!.height)
    const inlineSubmitBtn = inlineReply.locator('button.ylc-btn[type="submit"]')
    await expect(inlineSubmitBtn).toHaveText('回复')
    await inlineReply.locator('textarea.ylc-textarea').fill(`REPLY-${marker}`)
    await inlineSubmitBtn.click()
    await expect(createdItem.locator('.ylc-child', { hasText: `REPLY-${marker}` })).toBeVisible({ timeout: 10000 })

    // Report the comment (icon-only flag button)
    await createdItem.locator('button[data-action="report"]').click()
    await createdItem.getByRole('button', { name: '提交举报' }).click()
    await expect(section.locator('.ylc-notice--ok')).toContainText('已收到你的举报')

    // Reload and confirm persistence
    await page.reload()
    await scrollToComments(page)
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const countAfter = Number(await page.getByTestId('yunle-comment-count').textContent())
    expect(countAfter).toBeGreaterThanOrEqual(countBefore + 2)
    const persisted = section.locator('.ylc-item', { hasText: marker }).first()
    await expect(persisted).toBeVisible({ timeout: 10000 })
    await expect(persisted.locator('.ylc-child', { hasText: `REPLY-${marker}` })).toBeVisible()
  })

  test('enforces user_only login gate, allows guest like/report, and completes OAuth PKCE flow', async ({ page }) => {
    test.skip(isLocalApi, 'Uses mocked authPolicy=user_only and auth.yunle.fun OAuth endpoints')
    await page.unroute('https://api.yunle.fun/v1/comments/**')
    await installStatefulCommentsMock(page, { authPolicy: 'user_only' })

    let capturedAuthUrl: URL | null = null
    await page.route('https://auth.yunle.fun/api/auth/**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const authCors = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      }
      if (req.method() === 'OPTIONS')
        return route.fulfill({ status: 204, headers: authCors })

      if (url.pathname.endsWith('/oauth2/authorize')) {
        capturedAuthUrl = url
        const state = url.searchParams.get('state') || ''
        const callbackUrl = new URL(url.searchParams.get('redirect_uri') || '/')
        callbackUrl.searchParams.set('code', 'mock-code')
        callbackUrl.searchParams.set('state', state)
        callbackUrl.searchParams.set('iss', 'https://auth.yunle.fun/api/auth')
        return route.fulfill({
          status: 302,
          headers: {
            Location: callbackUrl.toString(),
          },
        })
      }

      if (url.pathname.endsWith('/oauth2/token')) {
        const body = req.postData() || ''
        expect(body).toContain('code=mock-code')
        expect(body).toContain('client_id=yunyoujun-blog-web')
        expect(body).toContain('code_verifier=')
        return route.fulfill({
          status: 200,
          headers: authCors,
          contentType: 'application/json',
          body: JSON.stringify({
            access_token: 'mock-access-token',
            token_type: 'Bearer',
            expires_in: 300,
          }),
        })
      }

      if (url.pathname.endsWith('/oauth2/userinfo')) {
        expect(req.headers().authorization).toBe('Bearer mock-access-token')
        return route.fulfill({
          status: 200,
          headers: authCors,
          contentType: 'application/json',
          body: JSON.stringify({
            sub: 'user-1',
            name: '云游君测试',
            picture: null,
            email: 'tester@example.com',
          }),
        })
      }

      return route.fulfill({ status: 404, headers: authCors })
    })

    await page.goto('/about')
    await scrollToComments(page)
    const section = page.locator('.yunle-comments')
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })

    // Unauthenticated user_only state shows compact login bar with YunLeFun mark and hides guest inputs
    const authGate = section.locator('[data-ylc-auth-gate="true"]')
    await expect(authGate).toBeVisible()
    await expect(authGate.locator('.ylc-auth-gate-text')).toHaveText('登录云乐坊账号，参与评论')
    const loginBtn = section.getByTestId('yunle-login-btn')
    await expect(loginBtn).toHaveText('登录')
    await expect(loginBtn.locator('svg.ylc-login-mark')).toBeVisible()
    const gateBox = await authGate.boundingBox()
    const promptBox = await authGate.locator('.ylc-auth-gate-text').boundingBox()
    const btnBox = await loginBtn.boundingBox()
    expect(gateBox).not.toBeNull()
    expect(promptBox).not.toBeNull()
    expect(btnBox).not.toBeNull()
    expect(gateBox!.height).toBeLessThanOrEqual(68)
    expect(Math.abs((promptBox!.y + promptBox!.height / 2) - (btnBox!.y + btnBox!.height / 2))).toBeLessThanOrEqual(12)
    await expect(section.locator('input[autocomplete="nickname"]')).toHaveCount(0)

    // Guest like & report remain usable without login
    const existingItem = section.locator('.ylc-item').first()
    const likeBtn = existingItem.locator('button[data-action="like"]').first()
    await likeBtn.click()
    await expect(likeBtn).toContainText('3')
    await existingItem.locator('button[data-action="report"]').click()
    await existingItem.getByRole('button', { name: '提交举报' }).click()
    await expect(section.locator('.ylc-notice--ok')).toContainText('已收到你的举报')

    // Login starts PKCE authorize flow, returns via /auth/callback, and lands back on /about#yunle-comments
    await section.getByTestId('yunle-login-btn').click()
    await expect(section.getByTestId('yunle-user-bar')).toBeVisible({ timeout: 12000 })
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    await expect(section.getByTestId('yunle-user-bar')).toContainText('云游君测试')
    expect(capturedAuthUrl).not.toBeNull()
    expect(capturedAuthUrl!.searchParams.get('client_id')).toBe('yunyoujun-blog-web')
    expect(capturedAuthUrl!.searchParams.get('code_challenge_method')).toBe('S256')
    expect(capturedAuthUrl!.searchParams.get('redirect_uri')).toContain('/auth/callback')

    // Post authenticated comment and verify persistence + logout
    const marker = `E2E-AUTH-${Date.now()}`
    await section.locator('textarea.ylc-textarea').fill(marker)
    await section.locator('button.ylc-btn[type="submit"]').click()
    await expect(section.locator('.ylc-item', { hasText: marker }).first()).toBeVisible({ timeout: 10000 })
    await expect(section.locator('.ylc-item', { hasText: marker }).first()).toContainText('云游君测试')

    await page.reload()
    await scrollToComments(page)
    await expect(section.getByTestId('yunle-user-bar')).toContainText('云游君测试')

    // Verify dark mode hover color is scoped to the brand link and not leaked globally to .dark
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    const bodyColor = await page.evaluate(() => getComputedStyle(document.body).color)
    expect(bodyColor).not.toBe('rgb(56, 189, 248)')
    await page.evaluate(() => document.documentElement.classList.remove('dark'))

    await section.getByTestId('yunle-logout-btn').click()
    await expect(section.locator('[data-ylc-auth-gate="true"]')).toBeVisible()

    // Reply target is preserved inline across the OAuth redirect and submits with parentId
    const targetItem = section.locator('.ylc-item').first()
    await targetItem.getByRole('button', { name: '回复' }).click()
    const inlineGate = targetItem.locator('[data-ylc-inline-reply="true"][data-ylc-auth-gate="true"]')
    await expect(inlineGate).toBeVisible()
    await expect(inlineGate.locator('.ylc-reply-banner')).toContainText('云游君测试')
    await inlineGate.getByTestId('yunle-inline-login-btn').click()
    await expect(section.getByTestId('yunle-user-bar')).toBeVisible({ timeout: 12000 })
    const restoredInline = section.locator('form[data-ylc-inline-reply="true"]')
    await expect(restoredInline).toBeVisible()
    await expect(restoredInline.locator('.ylc-reply-banner')).toContainText('云游君测试')
    const replyMarker = `E2E-REPLY-AUTH-${Date.now()}`
    await restoredInline.locator('textarea.ylc-textarea').fill(replyMarker)
    await restoredInline.locator('button.ylc-btn[type="submit"]').click()
    await expect(section.locator('.ylc-child', { hasText: replyMarker }).first()).toBeVisible({ timeout: 10000 })
  })

  test('activates lazy comment host anchor after login return and reveals login on server AUTH_REQUIRED', async ({ page }) => {
    test.skip(isLocalApi, 'Uses mocked authPolicy/OAuth endpoints')
    await page.unroute('https://api.yunle.fun/v1/comments/**')
    await installStatefulCommentsMock(page, { authPolicy: 'guest_or_user' })

    // Override POST /comments to return 401 AUTH_REQUIRED despite initial guest_or_user policy
    await page.route('https://api.yunle.fun/v1/comments/spaces/*/comments', async (route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({
          status: 401,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, Idempotency-Key',
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
          },
          contentType: 'application/json',
          body: JSON.stringify({ error: 'AUTH_REQUIRED' }),
        })
      }
      return route.fallback()
    })

    await page.goto('/about')
    await scrollToComments(page)
    const section = page.locator('.yunle-comments')
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const firstItem = section.locator('.ylc-item').first()
    await firstItem.getByRole('button', { name: '回复' }).click()
    const inlineForm = firstItem.locator('form[data-ylc-inline-reply="true"]')
    await inlineForm.locator('textarea.ylc-textarea').fill('Draft kept on 401')
    await inlineForm.locator('button.ylc-btn[type="submit"]').click()
    const inlineGate = firstItem.locator('[data-ylc-inline-reply="true"][data-ylc-auth-gate="true"]')
    await expect(inlineGate).toBeVisible()
    await expect(inlineGate.getByTestId('yunle-inline-login-btn')).toBeVisible()
    await expect(inlineGate.locator('.ylc-reply-banner')).toContainText('历史读者')

    // Lazy page anchor exists on the always-mounted host and activates when navigated with #yunle-comments
    await page.goto('/posts/build-your-site-with-valaxy#yunle-comments')
    const host = page.locator('#yunle-comments.yun-comment-host')
    await expect(host).toHaveAttribute('data-comment-activated', 'true', { timeout: 12000 })
    await expect(host.locator('.yunle-comments')).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })
    const inViewport = await host.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return rect.top < window.innerHeight && rect.bottom > 0
    })
    expect(inViewport).toBe(true)
  })

  test('activates lazy comments from header count link and supports hinted silent SSO with logout guard', async ({ page }) => {
    test.skip(isLocalApi, 'Uses mocked authPolicy=user_only and auth.yunle.fun OAuth endpoints')
    await page.unroute('https://api.yunle.fun/v1/comments/**')
    await installStatefulCommentsMock(page, { authPolicy: 'user_only' })

    // 1. Clicking header comment count activates lazy comments without scrolling manually first
    await page.goto('/posts/how-to-build-your-site', { waitUntil: 'domcontentloaded' })
    const countLink = page.locator('a.yunle-comment-count')
    await expect(countLink).toBeVisible({ timeout: 12000 })
    await countLink.click()
    const lazyHost = page.locator('#yunle-comments.yun-comment-host')
    await expect(lazyHost).toHaveAttribute('data-comment-activated', 'true', { timeout: 12000 })
    await expect(lazyHost.locator('.yunle-comments')).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })

    // 2. Hinted silent SSO with unauthenticated IdP returns cleanly without error or loop
    let idpLoggedIn = false
    const authorizePrompts: Array<string | null> = []
    await page.route('https://auth.yunle.fun/api/auth/**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const authCors = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      }
      if (req.method() === 'OPTIONS')
        return route.fulfill({ status: 204, headers: authCors })

      if (url.pathname.endsWith('/oauth2/authorize')) {
        authorizePrompts.push(url.searchParams.get('prompt'))
        const callbackUrl = new URL(url.searchParams.get('redirect_uri') || '/')
        callbackUrl.searchParams.set('state', url.searchParams.get('state') || '')
        callbackUrl.searchParams.set('iss', 'https://auth.yunle.fun/api/auth')
        if (idpLoggedIn)
          callbackUrl.searchParams.set('code', 'mock-silent-code')
        else
          callbackUrl.searchParams.set('error', 'login_required')
        return route.fulfill({
          status: 302,
          headers: {
            Location: callbackUrl.toString(),
          },
        })
      }

      if (url.pathname.endsWith('/oauth2/token')) {
        return route.fulfill({
          status: 200,
          headers: authCors,
          contentType: 'application/json',
          body: JSON.stringify({
            access_token: 'mock-silent-access-token',
            token_type: 'Bearer',
            expires_in: 300,
          }),
        })
      }

      if (url.pathname.endsWith('/oauth2/userinfo')) {
        return route.fulfill({
          status: 200,
          headers: authCors,
          contentType: 'application/json',
          body: JSON.stringify({
            sub: 'silent-user-1',
            name: '静默登录用户',
            picture: null,
            email: 'silent@example.com',
          }),
        })
      }

      return route.fulfill({ status: 404, headers: authCors })
    })

    await page.goto('/about?yunle_sso=1', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/about\/?$/)
    await page.waitForFunction(() =>
      location.pathname.replace(/\/+$/, '') === '/about'
      && !location.search.includes('yunle_sso')
      && !sessionStorage.getItem('yunle:blog-comments:oidc-tx')
      && Boolean(document.querySelector('#app') && '__vue_app__' in document.querySelector('#app')!),
    )
    await expect(page.locator('.yc-callback-error')).toHaveCount(0)
    expect(authorizePrompts).toEqual(['none'])

    // 3. Authenticated IdP silently logs in when a new tab arrives with ?yunle_sso=1
    idpLoggedIn = true
    await page.evaluate(() => sessionStorage.clear())
    await page.goto('/about?yunle_sso=1', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/about\/?$/)
    await page.waitForFunction(() =>
      location.pathname.replace(/\/+$/, '') === '/about'
      && !location.search.includes('yunle_sso')
      && Boolean(localStorage.getItem('yunle:blog-comments:session'))
      && Boolean(document.querySelector('#app') && '__vue_app__' in document.querySelector('#app')!),
    )
    expect(authorizePrompts).toEqual(['none', 'none'])
    await scrollToComments(page)
    const section = page.locator('.yunle-comments')
    await expect(section.getByTestId('yunle-user-bar')).toContainText('静默登录用户', { timeout: 12000 })

    // 4. Explicit logout prevents subsequent silent re-login even in a fresh tab
    await section.getByTestId('yunle-logout-btn').click()
    await expect(section.locator('[data-ylc-auth-gate="true"]')).toBeVisible()
    await page.evaluate(() => sessionStorage.clear())
    await page.goto('/about?yunle_sso=1', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() =>
      location.pathname.replace(/\/+$/, '') === '/about'
      && Boolean(document.querySelector('#app') && '__vue_app__' in document.querySelector('#app')!),
    )
    await scrollToComments(page)
    await expect(section.locator('[data-ylc-auth-gate="true"]')).toBeVisible({ timeout: 12000 })
    expect(authorizePrompts).toEqual(['none', 'none'])
  })

  test('keeps nested inline reply readable, non-overflowing, and clickable on 320px mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('/posts/how-to-build-your-site', { waitUntil: 'domcontentloaded' })
    await scrollToComments(page)
    const section = page.locator('.yunle-comments')
    await expect(section).toHaveAttribute('data-comment-ready', 'true', { timeout: 12000 })

    const childItem = section.locator('.ylc-child').first()
    await childItem.locator('button[data-action="reply"]').click()
    const inlineForm = childItem.locator('form[data-ylc-inline-reply="true"]')
    await expect(inlineForm).toBeVisible()

    const textarea = inlineForm.locator('textarea.ylc-textarea')
    const fontSize = await textarea.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize).toBeGreaterThanOrEqual(16)

    const layout = await section.evaluate((el) => {
      const form = el.querySelector('form[data-ylc-inline-reply="true"]')
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        right: el.getBoundingClientRect().right,
        formRight: form
          ? form.getBoundingClientRect().right
          : 0,
        formScrollWidth: form ? form.scrollWidth : 0,
        formClientWidth: form ? form.clientWidth : 0,
      }
    })
    expect(layout.docScrollWidth).toBeLessThanOrEqual(layout.innerWidth + 1)
    expect(layout.formRight).toBeLessThanOrEqual(layout.right + 1)
    expect(layout.formScrollWidth).toBeLessThanOrEqual(layout.formClientWidth + 1)

    const submitBtn = inlineForm.locator('button.ylc-btn[type="submit"]')
    const submitBox = await submitBtn.boundingBox()
    expect(submitBox).not.toBeNull()
    expect(submitBox!.x + submitBox!.width).toBeLessThanOrEqual(layout.right + 1)

    const mobileMarker = `MOBILE-320-${Date.now()}`
    await textarea.fill(mobileMarker)
    await textarea.blur()
    await submitBtn.click()
    await expect(section.locator('.ylc-child', { hasText: mobileMarker }).first()).toBeVisible({ timeout: 10000 })
  })
})
