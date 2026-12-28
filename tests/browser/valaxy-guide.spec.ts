import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { expect, test } from '@playwright/test'

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const app = document.querySelector('#app')
    return Boolean(app && '__vue_app__' in app)
  })
}

async function scrollToLazyComponent(page: Page, componentName: string) {
  const host = page.locator(`[data-lazy-component="${componentName}"]`)
  await host.scrollIntoViewIfNeeded()
  await expect(host).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })
}

const tutorialSource = readFileSync(
  resolve(process.cwd(), 'pages/posts/build-your-site-with-valaxy.md'),
  'utf-8',
)
const frontmatterMatch = tutorialSource.match(/^---\r?\n([\s\S]*?)\r?\n---/)
const isTutorialDraft = Boolean(frontmatterMatch && /^draft:\s*true\b/m.test(frontmatterMatch[1]))

// Isolate third-party fonts/analytics/comment network requests so offline or flaky TLS does not mask app errors.
test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }))
  await page.route('https://fonts.gstatic.com/**', route => route.fulfill({ contentType: 'font/woff2', body: '' }))
  await page.route('https://api.yunle.fun/v1/comments/**', (route) => {
    const url = route.request().url()
    if (url.includes('/threads/summary')) {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ spaceKey: 'blog:yunyoujun', items: [] }),
      })
    }
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        spaceKey: 'blog:yunyoujun',
        canonicalKey: '/',
        resolvedFromAlias: false,
        readonlyMode: false,
        thread: null,
        comments: [],
        nextCursor: null,
        myReactions: { thread: [], comments: {} },
      }),
    })
  })
  await page.route('https://waline.yunyoujun.cn/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/comment') && url.includes('type=count')) {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          errno: 0,
          errmsg: '',
          data: [0],
        }),
      })
    }
    if (url.includes('/api/article')) {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          errno: 0,
          errmsg: '',
          data: [
            { time: 0 },
          ],
        }),
      })
    }
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        errno: 0,
        errmsg: '',
        data: {
          data: [],
          count: 0,
          totalPages: 1,
          page: 1,
          pageSize: 10,
        },
      }),
    })
  })
  await page.route('https://unpkg.com/**', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      name: 'emoji',
      folder: '',
      icon: 'smile',
      prefix: '',
      type: 'png',
      items: [],
    }),
  }))
  await page.route('https://www.googletagmanager.com/**', route => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.route('https://analytics.google.com/**', route => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.route('https://www.clarity.ms/**', route => route.fulfill({ contentType: 'text/javascript', body: '' }))
  await page.route('https://scripts.clarity.ms/**', route => route.fulfill({ contentType: 'text/javascript', body: '' }))
})

test('tutorial guide components render and work end-to-end without console errors', async ({ page }, testInfo) => {
  // Note: PLAYWRIGHT_INCLUDE_DRAFTS=1 only lifts this skip guard; production `pnpm build`
  // still filters out draft posts, so pair it with `pnpm dev`.
  test.skip(
    isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
    'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
  )
  test.setTimeout(60_000)
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const requestedUrls: string[] = []
  let commentCountRequests = 0

  await page.route('https://waline.yunyoujun.cn/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/comment') && url.includes('type=count')) {
      commentCountRequests += 1
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          errno: 0,
          errmsg: '',
          data: [7],
        }),
      })
    }
    return route.fallback()
  })
  await page.route('https://api.yunle.fun/v1/comments/**', (route) => {
    const url = route.request().url()
    if (url.includes('/threads/summary')) {
      commentCountRequests += 1
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          spaceKey: 'blog:yunyoujun',
          items: [
            {
              canonicalKey: '/posts/build-your-site-with-valaxy',
              approvedCount: 7,
              viewCount: 100,
            },
          ],
        }),
      })
    }
    return route.fallback()
  })

  page.on('request', (req) => {
    requestedUrls.push(req.url())
  })

  page.on('console', (msg) => {
    if (msg.type() === 'error')
      consoleErrors.push(msg.text())
  })

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
  await waitForHydration(page)

  const stack = page.locator('.vg-stack')
  const roadmap = page.locator('.vg-roadmap')
  const env = page.locator('.vg-env')
  const cli = page.locator('.vg-cli')
  const tree = page.locator('.vg-tree')
  const playground = page.locator('.vg-playground')
  const flow = page.locator('.vg-flow')
  const deploy = page.locator('.vg-deploy')
  const hosts = page.locator('.vg-hosts')
  const mcp = page.locator('.vg-mcp')

  // 00. Adaptive Vue cover component renders, animates, and switches light/dark modes
  const pageCover = page.locator('.vg-cover[data-context="page"]')
  await expect(pageCover).toBeVisible({ timeout: 12000 })

  // Verify far-below-the-fold widgets and comments are deferred until scrolled near viewport,
  // while the env checklist preserves static download links and commands before loading.
  const envHost = page.locator('[data-lazy-component="ValaxyGuideEnvChecklist"]')
  await expect(envHost).toHaveAttribute('data-lazy-state', 'idle')
  await expect(envHost.locator('a[href="https://nodejs.org/"]')).toBeAttached()
  await expect(envHost).toContainText('node --version')

  await expect(playground).toHaveCount(0)
  await expect(flow).toHaveCount(0)
  await expect(deploy).toHaveCount(0)
  await expect(hosts).toHaveCount(0)
  await expect(mcp).toHaveCount(0)
  await expect(page.locator('.vg-firstpost')).toHaveCount(0)
  await expect(page.locator('.vg-feedback')).toHaveCount(0)
  await expect(page.locator('.yun-comment [data-comment-activated="true"]')).toHaveCount(0)
  await expect(page.locator('.yun-comment .wl-panel')).toHaveCount(0)
  await expect(page.locator('.waline-comment-count, .yunle-comment-count').first()).toHaveText(/^7(?:\s*条评论)?$/, { timeout: 12000 })
  expect(commentCountRequests).toBe(1)
  await expect(page.locator('[data-lazy-component="ValaxyGuideHostMatrix"]')).toContainText('netlify.toml')
  await expect(page.locator('[data-lazy-component="ValaxyGuideFeedback"] a[href="https://github.com/YunYouJun/valaxy/discussions"]')).toBeAttached()
  expect(requestedUrls.some(url => /ValaxyGuideMcpCheck|ValaxyWritingFlow|YunWaline|YunleCommentThread/.test(url))).toBe(false)
  const coverSvgBox = await pageCover.locator('.vg-cover-svg').boundingBox()
  expect(coverSvgBox?.width).toBeGreaterThan(200)
  expect(coverSvgBox?.height).toBeGreaterThan(100)

  const initialDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  const lightCoverBg = 'rgb(238, 241, 249)'
  const darkCoverBg = 'rgb(21, 24, 34)'
  const initialCoverBg = initialDark ? darkCoverBg : lightCoverBg
  const toggledCoverBg = initialDark ? lightCoverBg : darkCoverBg

  await expect(pageCover).toHaveCSS('background-color', initialCoverBg)
  await pageCover.screenshot({
    path: testInfo.outputPath(`cover-page-${initialDark ? 'dark' : 'light'}.png`),
    animations: 'disabled',
  })

  const orbitBtn = pageCover.locator('.vg-cover-orbit-btn')
  const orbitHit = pageCover.locator('.vg-cover-orbit-hit')
  const controlsBox = await pageCover.locator('.vg-cover-controls').boundingBox()
  const orbitHitBox = await orbitHit.boundingBox()
  expect(controlsBox).not.toBeNull()
  expect(orbitHitBox).not.toBeNull()
  expect(controlsBox!.x + controlsBox!.width).toBeLessThan(orbitHitBox!.x)
  await orbitBtn.click()
  await expect(orbitBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(pageCover).toHaveClass(/\bis-orbiting\b/)
  await orbitHit.click()
  await expect(orbitBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(pageCover).not.toHaveClass(/\bis-orbiting\b/)

  const themeBtn = pageCover.locator('.vg-cover-theme-btn')
  await expect(themeBtn).toBeVisible()
  await themeBtn.click()
  await expect(page.locator('html')).toHaveClass(initialDark ? /^(?!.*\bdark\b).*$/ : /\bdark\b/)
  await expect(pageCover).toHaveCSS('background-color', toggledCoverBg)
  await pageCover.screenshot({
    path: testInfo.outputPath(`cover-page-${initialDark ? 'light' : 'dark'}.png`),
    animations: 'disabled',
  })

  // Restore initial theme so downstream contrast assertions test the project's native color scheme
  await themeBtn.click()
  await expect(pageCover).toHaveCSS('background-color', initialCoverBg)

  // Ensure no horizontal overflow on desktop or mobile viewports
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  expect(hasOverflow).toBe(false)

  if (testInfo.project.name === 'mobile') {
    // Scroll into the theme's active floating state (.play / .show) before checking backdrop-filter overrides.
    await page.evaluate(() => window.scrollTo(0, 400))
    const navMenu = page.locator('.yun-nav-menu')
    const localOutlineNav = page.locator('.yun-local-outline-nav')
    const backToTop = page.locator('.back-to-top')
    await expect(localOutlineNav).toBeVisible()
    await expect(navMenu).toHaveClass(/\bplay\b/)
    await expect(localOutlineNav).toHaveClass(/\bplay\b/)
    await expect(backToTop).toHaveClass(/\bshow\b/)

    const mobileFilters = await page.evaluate(() => {
      const nav = document.querySelector('.yun-nav-menu')
      const outline = document.querySelector('.yun-local-outline-nav')
      const topBtn = document.querySelector('.back-to-top')
      return {
        navBefore: nav
          ? getComputedStyle(nav, '::before').backdropFilter
          : null,
        outline: outline
          ? getComputedStyle(outline).backdropFilter
          : null,
        backToTopBefore: topBtn
          ? getComputedStyle(topBtn, '::before').backdropFilter
          : null,
      }
    })
    expect(mobileFilters.navBefore).toBe('none')
    expect(mobileFilters.outline).toBe('none')
    expect(mobileFilters.backToTopBefore).toBe('none')

    await page.evaluate(() => window.scrollTo(0, 0))
  }

  // 0a. Inline tech-stack links render leading icons with valid links and non-img elements
  const inlineTechLabels = [
    'React',
    'Vue',
    'Svelte',
    'Solid',
    'Hexo',
    'hexo-theme-yun',
    'GitHub Pages',
    'Travis CI',
    'Valaxy',
  ]
  for (const label of inlineTechLabels) {
    const link = page.locator('.markdown-body a', { hasText: label }).first()
    await expect(link).toBeVisible()
    const href = await link.getAttribute('href')
    expect(href).toBeTruthy()
    const icon = link.locator('.inline-tech-icon')
    await expect(icon).toBeVisible()
    const box = await icon.boundingBox()
    expect(box?.width).toBeGreaterThan(0)
    expect(box?.height).toBeGreaterThan(0)
    await expect(link.locator('img')).toHaveCount(0)
  }

  // 0. Tech stack pills + Valaxy logo pointer-events check
  await scrollToLazyComponent(page, 'ValaxyGuideTechStack')
  await expect(stack).toBeVisible()
  const stackLogoStyles = await stack.locator('.vg-stack-img').evaluate((el) => {
    const cs = window.getComputedStyle(el)
    return {
      pointerEvents: cs.pointerEvents,
      marginTop: cs.marginTop,
      marginBottom: cs.marginBottom,
      boxShadow: cs.boxShadow,
    }
  })
  expect(stackLogoStyles).toEqual({
    pointerEvents: 'none',
    marginTop: '0px',
    marginBottom: '0px',
    boxShadow: 'none',
  })
  const valaxyBox = await stack.getByRole('tab', { name: 'Valaxy' }).boundingBox()
  const mcpBox = await stack.getByRole('tab', { name: 'MCP' }).boundingBox()
  expect(valaxyBox).not.toBeNull()
  expect(mcpBox).not.toBeNull()
  expect(Math.abs(valaxyBox!.height - mcpBox!.height)).toBeLessThanOrEqual(1)
  expect(valaxyBox!.height).toBeLessThanOrEqual(48)
  await stack.getByRole('tab', { name: 'Vue 3' }).click()
  await expect(stack.locator('.vg-stack-note')).toContainText('交互组件体系')

  // 0.5 Env checklist -> syncs Step 1 completion with Roadmap (and stays PowerShell 5.1 compatible)
  await scrollToLazyComponent(page, 'ValaxyGuideRoadmap')
  await expect(roadmap).toBeVisible()
  await scrollToLazyComponent(page, 'ValaxyGuideEnvChecklist')
  await expect(env).toBeVisible()
  await expect(envHost.locator('.lazy-viewport-static')).toHaveCount(0)
  await expect(env).toContainText('npm install -g pnpm')
  await expect(env).toContainText('pnpm --version')
  await expect(env).not.toContainText('&&')
  await expect(roadmap).not.toContainText('&&')
  await env.getByRole('button', { name: '标记 Node.js 已就绪' }).click()
  await env.getByRole('button', { name: '标记 pnpm 已就绪' }).click()
  await env.getByRole('button', { name: '标记 Git 已就绪' }).click()
  await env.getByRole('button', { name: '标记 VS Code 已就绪' }).click()
  await expect(env).toContainText('4/4 已就绪')
  await expect(roadmap).toContainText('1/5 已完成')
  await env.getByRole('button', { name: '清空勾选' }).click()
  await expect(env).toContainText('0/4 已就绪')
  await expect(roadmap).toContainText('0/5 已完成')

  // 1. Roadmap step selection & persistent checklist
  await expect(roadmap.locator('.vg-roadmap-jump')).toHaveAttribute('href', '#准备环境')
  await roadmap.getByRole('tab', { name: '第 5 步：部署上线' }).click()
  await expect(roadmap.locator('.vg-roadmap-detail')).toContainText('git push -u origin main')
  const jumpHref = await roadmap.locator('.vg-roadmap-jump').getAttribute('href')
  expect(jumpHref).toBe('#部署')

  await roadmap.getByRole('button', { name: '我做完了' }).click()
  await expect(roadmap).toContainText('1/5 已完成')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await waitForHydration(page)
  await scrollToLazyComponent(page, 'ValaxyGuideRoadmap')
  await expect(roadmap).toContainText('1/5 已完成')

  // Complete remaining steps 1..4 to trigger 5/5 milestone celebration
  for (const tabLabel of [
    '第 1 步：准备环境',
    '第 2 步：一条命令建站',
    '第 3 步：基础配置',
    '第 4 步：开始写作',
  ]) {
    await roadmap.getByRole('tab', { name: tabLabel }).click()
    await roadmap.getByRole('button', { name: '我做完了' }).click()
  }
  await expect(roadmap).toContainText('5/5 已完成')
  await expect(roadmap).toContainText('全程通关')
  await expect(roadmap.locator('.vg-roadmap-celebrate')).toContainText('5/5 全部完成')

  // 2. CLI simulator + shared project name propagation + compact preview drawer
  await scrollToLazyComponent(page, 'ValaxyGuideCli')
  await expect(cli).toBeVisible()
  await scrollToLazyComponent(page, 'ValaxyGuideFileTree')
  await expect(tree).toBeVisible()
  const projectInput = cli.getByLabel('Project name')
  await projectInput.fill('my-notes')
  await expect(cli.locator('.vg-cli-next-cmds')).toContainText('cd my-notes')
  await expect(tree.locator('.vg-tree-root')).toContainText('my-notes/')

  await cli.locator('.vg-cli-port-btn').click()
  await expect(cli.locator('.vg-cli-preview-drawer .vg-minisite')).toBeVisible()
  await cli.getByRole('button', { name: '重置默认选项' }).click()
  await expect(tree.locator('.vg-tree-root')).toContainText('valaxy-blog/')

  // 3. File tree explorer + collapsible hierarchy + beginner filter
  await tree.getByRole('treeitem', { name: /site\.config\.ts/ }).click()
  await expect(tree.locator('.vg-tree-detail')).toContainText('站点基本信息配置文件')
  await expect(tree.locator('.vg-tree-detail')).toContainText('Hexo: _config.yml')

  await tree.getByRole('treeitem', { name: /AGENTS\.md/ }).click()
  await expect(tree.locator('.vg-tree-detail')).toContainText('写给 AI 编程助手看的项目说明书')

  await tree.getByRole('button', { name: '只看新手必改 3 项' }).click()
  await expect(tree.locator('.vg-tree-detail')).toContainText('pages/posts/hello-valaxy.md')

  // 4. Config Playground ("Code IS the Control") + YunBannerCharContainer + Popover
  await scrollToLazyComponent(page, 'ValaxyGuideConfigPlayground')
  await expect(playground).toBeVisible()
  const bannerChars = playground.locator('.vg-minisite-banner .char')
  await expect(bannerChars).toHaveCount(5)
  await expect.poll(async () => {
    const rects = await bannerChars.evaluateAll(nodes =>
      nodes.map((node) => {
        const wrapper = node.closest('.char-left, .char-right') ?? node
        const style = window.getComputedStyle(wrapper)
        const charStyle = window.getComputedStyle(node)
        return {
          top: Math.round(node.getBoundingClientRect().top),
          opacity: Number(style.opacity),
          fontSize: Number.parseFloat(charStyle.fontSize),
        }
      }),
    )
    if (rects.length !== 5)
      return false
    for (let i = 0; i < rects.length; i++) {
      if (rects[i].opacity <= 0.9 || rects[i].fontSize <= 10)
        return false
      if (i > 0 && rects[i].top <= rects[i - 1].top)
        return false
    }
    return true
  }).toBe(true)

  await playground.getByRole('tab', { name: 'site.config.ts' }).click()
  await playground.getByLabel('站点标题 title').fill('星海博客')
  await expect(playground.locator('.vg-minisite-brand')).toHaveText('星海博客')
  await expect(playground).toContainText('整页刷新：0 次')

  await playground.getByRole('tab', { name: 'valaxy.config.ts' }).click()
  await playground.getByRole('button', { name: /选择主题主色/ }).click()
  const teleportedPopover = page.locator('#valaxy-teleports .vg-popover')
  await teleportedPopover.getByRole('button', { name: 'Valaxy 紫' }).click()
  await page.keyboard.press('Escape')
  const primaryCssVar = await playground.locator('.vg-minisite').evaluate(el =>
    (el as HTMLElement).style.getPropertyValue('--va-c-primary').trim(),
  )
  expect(primaryCssVar).toBe('#6E44FF')

  await playground.locator('.vg-shiki-bool').click()
  await expect(playground.locator('.vg-minisite-banner')).toHaveCount(0)

  await playground.locator('.vg-shiki-key', { hasText: 'primary' }).click()
  await expect(teleportedPopover).toContainText('colors?: { primary?: string }')
  await page.keyboard.press('Escape')

  // 5. Writing flow (HMR vs Full Reload + <!-- more --> excerpt slicer)
  await scrollToLazyComponent(page, 'ValaxyWritingFlow')
  await expect(flow).toBeVisible()
  const counterBtn = flow.locator('.vg-flow-counter')
  await counterBtn.click()
  await counterBtn.click()
  await expect(counterBtn).toContainText('Count: 2')

  await flow.getByLabel('文章标题 title').fill('Hello, Valaxy!')
  await flow.getByRole('button', { name: /保存并热更新/ }).click()
  await expect(flow.locator('.vg-flow-article-title')).toHaveText('Hello, Valaxy!')
  await expect(counterBtn).toContainText('Count: 2')

  await flow.getByRole('button', { name: /模拟整页刷新/ }).click()
  await expect(counterBtn).toContainText('Count: 0')

  const flowLogoStyles = await flow.locator('.vg-flow-logo img').evaluate((el) => {
    const cs = window.getComputedStyle(el)
    return {
      pointerEvents: cs.pointerEvents,
      marginTop: cs.marginTop,
      marginBottom: cs.marginBottom,
      boxShadow: cs.boxShadow,
    }
  })
  expect(flowLogoStyles).toEqual({
    pointerEvents: 'none',
    marginTop: '0px',
    marginBottom: '0px',
    boxShadow: 'none',
  })

  await flow.getByRole('tab', { name: /<!-- more --> 摘要裁剪/ }).click()
  await flow.getByRole('button', { name: '把 <!-- more --> 移到第 1 段后面' }).click()
  await expect(flow.locator('.vg-more-excerpt-body p')).toHaveCount(1)
  await expect(flow.locator('.vg-more-readmore')).toContainText('阅读全文')

  // 6. Deploy pipeline + repo base diff + broken base 404 mode
  await scrollToLazyComponent(page, 'ValaxyGuideDeployPipeline')
  await expect(deploy).toBeVisible()
  await expect(deploy).toContainText('actions/checkout@v7')
  await expect(deploy).toContainText('fetch-depth: 0')

  await deploy.getByRole('button', { name: /pnpm install/ }).click()
  await expect(deploy.locator('.vg-deploy-step-detail code')).toHaveText('run: pnpm install')

  await deploy.getByRole('button', { name: /actions\/deploy-pages/ }).click()
  await expect(deploy).toContainText('actions/deploy-pages@v5')

  await deploy.getByRole('button', { name: 'my-blog' }).click()
  await expect(deploy.locator('.vg-deploy-repo-result')).toContainText('https://you.github.io/my-blog/')
  await expect(deploy.locator('.vg-deploy-repo-result')).toContainText('vite: { base: \'/my-blog/\' }')

  await deploy.getByRole('button', { name: '模拟忘了加 base' }).click()
  await expect(deploy.locator('.vg-minisite.is-broken-base')).toBeVisible()
  await expect(deploy.locator('.vg-broken-alert')).toContainText('GET https://you.github.io/assets/index.css → 404 Not Found')
  await expect(deploy.locator('.vg-broken-alert')).not.toContainText('/my-blog/assets/index.css')

  // 6.5 Multi-platform hosting switcher
  await scrollToLazyComponent(page, 'ValaxyGuideHostMatrix')
  await expect(hosts).toBeVisible()
  await hosts.getByRole('tab', { name: 'Vercel' }).click()
  await expect(hosts.locator('.vg-host-panel')).toContainText('vercel.json')
  await hosts.getByRole('tab', { name: 'Cloudflare Pages' }).click()
  await expect(hosts.locator('.vg-host-panel')).toContainText('pnpm build')

  // 7. MCP missing-link diagnostic popover + dark/light text contrast
  await scrollToLazyComponent(page, 'ValaxyGuideMcpCheck')
  await expect(mcp).toBeVisible()
  const squiggleBtn = mcp.getByRole('button', { name: /\[入门指南\]\(\/posts\/getting-started\)/ })
  const expectedSquiggleColor = await page.evaluate(() => {
    const isDark = document.documentElement.classList.contains('dark')
    const el = document.querySelector('.vg-mcp-squiggle')
    return {
      isDark,
      color: el
        ? window.getComputedStyle(el).color
        : '',
    }
  })
  expect(expectedSquiggleColor.color).toBe(
    expectedSquiggleColor.isDark ? 'rgb(158, 203, 255)' : 'rgb(3, 47, 98)',
  )
  await squiggleBtn.click()
  await expect(teleportedPopover).toContainText('missing-link')
  await expect(teleportedPopover).toContainText('/posts/getting-started')
  await page.keyboard.press('Escape')

  // 8. Epilogue Easter eggs (first-post launch card + postcard + AI prompt, blessing quote) & closing feedback section
  await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
  const firstPost = page.locator('.vg-firstpost')
  await expect(firstPost).toBeVisible()
  await expect(firstPost.locator('img')).toHaveCount(0)
  await firstPost.getByRole('button', { name: /给自己的小站立个项，顺手写下第一句/ }).click()
  const firstPostPanel = firstPost.locator('.vg-firstpost-panel')
  await expect(firstPostPanel).toBeVisible()
  await expect(firstPostPanel).toContainText('星海博客')
  await firstPost.getByLabel('写下第一句').fill('今晚点亮了我的小站。')
  await expect(firstPost.locator('.vg-postcard')).toContainText('今晚点亮了我的小站。')
  await firstPost.getByRole('button', { name: '立项盖章' }).click()
  await expect(firstPost.locator('.vg-postcard-stamp.is-stamped')).toContainText('已立项')
  await firstPost.getByRole('tab', { name: 'AI 建站指令' }).click()
  await expect(firstPost.locator('.vg-firstpost-prompt')).toContainText('星海博客')
  await expect(firstPost.locator('.vg-firstpost-prompt')).toContainText('#6E44FF')
  await expect(firstPost.locator('.vg-firstpost-prompt')).toContainText('今晚点亮了我的小站。')
  await expect(firstPost.getByRole('button', { name: '复制 AI 建站提示词' })).toBeVisible()
  await expect(firstPost.getByRole('button', { name: '保存明信片 PNG' })).toBeVisible()
  const flagBtn = firstPost.getByRole('button', { name: '去评论区立个 Flag' })
  await expect(flagBtn).toBeVisible()

  await scrollToLazyComponent(page, 'ValaxyGuideBlessing')
  const blessing = page.locator('.vg-blessing')
  await expect(blessing).toBeVisible()
  await blessing.locator('.vg-blessing-trigger').click()
  await expect(blessing.locator('.vg-blessing-whisper')).toContainText('2020 → 2026')
  await expect(blessing.locator('.vg-blessing-whisper')).toContainText('已点亮 1 次')

  await scrollToLazyComponent(page, 'ValaxyGuideFeedback')
  const feedback = page.locator('.vg-feedback')
  await expect(feedback).toBeVisible()
  await expect(feedback.locator('img')).toHaveCount(0)
  await expect(feedback.getByRole('button', { name: '前往评论区' })).toBeVisible()
  const discussionsLink = feedback.getByRole('link', { name: /Valaxy Discussions/ })
  const issuesLink = feedback.getByRole('link', { name: /Issues/ })
  await expect(discussionsLink).toHaveAttribute(
    'href',
    'https://github.com/YunYouJun/valaxy/discussions',
  )
  await expect(issuesLink).toHaveAttribute(
    'href',
    'https://github.com/YunYouJun/valaxy/issues',
  )
  for (const btnLink of [
    roadmap.locator('.vg-roadmap-jump'),
    discussionsLink,
    issuesLink,
  ]) {
    await expect(btnLink).toHaveCSS('border-bottom-width', '1px')
    await expect(btnLink).toHaveCSS('border-bottom-style', 'solid')
  }

  const hasOverflowAtEnd = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  )
  expect(hasOverflowAtEnd).toBe(false)

  // 9. Clicking the comment shortcut activates YunWaline and moves focus to its editor textarea
  const commentSection = page.locator('.yun-comment')
  const countRequestsBeforeActivate = commentCountRequests
  await flagBtn.scrollIntoViewIfNeeded()
  await flagBtn.click()
  await expect(commentSection.locator('[data-comment-activated="true"]')).toBeVisible({ timeout: 12000 })
  await expect.poll(() => requestedUrls.some(url => /YunWaline|YunleCommentThread/.test(url))).toBe(true)
  const commentTextarea = commentSection.locator('textarea.wl-editor, textarea').first()
  await expect(commentTextarea).toBeVisible({ timeout: 12000 })
  await expect(commentTextarea).toBeFocused({ timeout: 12000 })
  await expect(page.locator('.waline-comment-count, .yunle-comment-count').first()).toHaveText(/^7(?:\s*条评论)?$/)
  expect(commentCountRequests).toBe(countRequestsBeforeActivate)

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('homepage post card renders adaptive ValaxyGuideCover without blocking navigation', async ({ page }, testInfo) => {
  test.skip(
    isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
    'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
  )
  test.setTimeout(60_000)
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error')
      consoleErrors.push(msg.text())
  })

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  await page.goto('/', { waitUntil: 'domcontentloaded' })

  const card = page.locator('.yun-post-list .post-card-wrapper', {
    hasText: '用 Valaxy 从零搭建一个属于自己的网站',
  }).first()
  await card.scrollIntoViewIfNeeded()
  await expect(card).toBeVisible({ timeout: 12000 })

  const cardCover = card.locator('.vg-cover[data-context="card"]')
  await expect(cardCover).toBeVisible({ timeout: 12000 })

  const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  await expect(cardCover).toHaveCSS('background-color', isDark ? 'rgb(21, 24, 34)' : 'rgb(238, 241, 249)')

  const cardCoverBox = await cardCover.locator('.vg-cover-svg').boundingBox()
  expect(cardCoverBox?.width).toBeGreaterThan(150)
  expect(cardCoverBox?.height).toBeGreaterThan(80)

  const orbitBtn = cardCover.locator('.vg-cover-orbit-btn')
  await expect(orbitBtn).toBeVisible()
  await expect(cardCover.locator('.vg-cover-theme-btn')).toHaveCount(0)

  await orbitBtn.click()
  await expect(orbitBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(cardCover).toHaveClass(/\bis-orbiting\b/)
  await expect(page).toHaveURL(/\/$/)

  await card.screenshot({
    path: testInfo.outputPath(`cover-card-${isDark ? 'dark' : 'light'}.png`),
    animations: 'disabled',
  })

  await card.locator('.post-title-link').click()
  await expect(page).toHaveURL(/\/posts\/build-your-site-with-valaxy\/?$/)

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('cover keeps animations disabled under prefers-reduced-motion after activating orbit', async ({ page }) => {
  test.skip(
    isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
    'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
  )
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
  await waitForHydration(page)

  const pageCover = page.locator('.vg-cover[data-context="page"]')
  await expect(pageCover).toBeVisible({ timeout: 12000 })
  await pageCover.locator('.vg-cover-orbit-btn').click()
  await expect(pageCover).toHaveClass(/\bis-orbiting\b/)

  const animationNames = await pageCover.evaluate((el) => {
    const selectors = [
      '.vg-cover-emblem-pulse',
      '.vg-cover-comet',
      '.vg-cover-tracer--a',
      '.vg-cover-tracer--b',
    ]
    return selectors.map(selector => getComputedStyle(el.querySelector(selector)!).animationName)
  })
  expect(animationNames).toEqual(['none', 'none', 'none', 'none'])
})

test('cover pauses orbiting animations when scrolled offscreen', async ({ page }) => {
  test.skip(
    isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
    'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
  await waitForHydration(page)

  const pageCover = page.locator('.vg-cover[data-context="page"]')
  await expect(pageCover).toBeVisible({ timeout: 12000 })
  await pageCover.scrollIntoViewIfNeeded()
  await pageCover.locator('.vg-cover-orbit-btn').click()
  await expect(pageCover).toHaveClass(/\bis-orbiting\b/)
  await expect(pageCover).toHaveClass(/\bis-playing\b/)

  const selectors = [
    '.vg-cover-emblem-pulse',
    '.vg-cover-comet',
    '.vg-cover-tracer--a',
    '.vg-cover-tracer--b',
  ]
  const playingMetrics = await pageCover.evaluate((el, selList) => {
    return selList.map((selector) => {
      const style = getComputedStyle(el.querySelector(selector)!)
      return {
        name: style.animationName,
        state: style.animationPlayState,
      }
    })
  }, selectors)
  expect(playingMetrics.map(item => item.name)).toEqual([
    expect.stringMatching(/^vg-cover-breathe/),
    expect.stringMatching(/^vg-cover-spin/),
    expect.stringMatching(/^vg-cover-dash-a/),
    expect.stringMatching(/^vg-cover-dash-b/),
  ])
  expect(playingMetrics.map(item => item.state)).toEqual([
    'running',
    'running',
    'running',
    'running',
  ])

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(pageCover).toHaveClass(/\bis-orbiting\b/)
  await expect(pageCover).not.toHaveClass(/\bis-playing\b/)

  const pausedMetrics = await pageCover.evaluate((el, selList) => {
    return selList.map((selector) => {
      const style = getComputedStyle(el.querySelector(selector)!)
      return {
        name: style.animationName,
        state: style.animationPlayState,
      }
    })
  }, selectors)
  expect(pausedMetrics.map(item => item.name)).toEqual(playingMetrics.map(item => item.name))
  expect(pausedMetrics.map(item => item.state)).toEqual(['paused', 'paused', 'paused', 'paused'])
})

test('cold deep-link fragment navigation stays anchored and loads nearby widgets cleanly', async ({ page }) => {
  test.skip(
    isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
    'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
  )
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error')
      consoleErrors.push(msg.text())
  })
  page.on('pageerror', err => pageErrors.push(err.message))

  let releaseDeployPipeline!: () => void
  const deployPipelineGate = new Promise<void>((resolve) => {
    releaseDeployPipeline = resolve
  })
  let markDeployPipelineRequested!: () => void
  const deployPipelineRequested = new Promise<void>((resolve) => {
    markDeployPipelineRequested = resolve
  })

  await page.route(/\/assets\/ValaxyGuideDeployPipeline[^/]*\.js(?:\?|$)/, async (route) => {
    markDeployPipelineRequested()
    await deployPipelineGate
    await route.continue()
  })

  await page.goto(`/posts/build-your-site-with-valaxy#${encodeURIComponent('部署')}`, { waitUntil: 'domcontentloaded' })
  await waitForHydration(page)

  const deployHeading = page.locator('#部署')
  await expect(deployHeading).toBeVisible({ timeout: 12000 })
  const headingTopBefore = await deployHeading.evaluate(el => el.getBoundingClientRect().top)
  expect(headingTopBefore).toBeGreaterThan(-120)
  expect(headingTopBefore).toBeLessThan(500)

  // Wait for any other widgets already in intersection range to settle without scrolling, confirming no layout jump.
  await page.waitForFunction(
    () => document.querySelectorAll('[data-lazy-state="loading"]:not([data-lazy-component="ValaxyGuideDeployPipeline"])').length === 0,
  )
  const headingTopAfter = await deployHeading.evaluate(el => el.getBoundingClientRect().top)
  expect(Math.abs(headingTopAfter - headingTopBefore)).toBeLessThan(40)
  expect(headingTopAfter).toBeGreaterThan(-120)
  expect(headingTopAfter).toBeLessThan(500)

  const deployHost = page.locator('[data-lazy-component="ValaxyGuideDeployPipeline"]')
  await deployHost.scrollIntoViewIfNeeded()
  await deployPipelineRequested
  releaseDeployPipeline()
  await expect(deployHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })
  await expect(page.locator('.vg-deploy')).toBeVisible()

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('default posts lazy-load comments until scrolled or activated', async ({ page }) => {
  let resolveRequests = 0
  await page.route('https://api.yunle.fun/v1/comments/**/threads/resolve**', async (route) => {
    resolveRequests += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        spaceKey: 'blog:yunyoujun',
        canonicalKey: '/posts/cook-app',
        resolvedFromAlias: false,
        authPolicy: 'user_only',
        readonlyMode: false,
        thread: null,
        comments: [],
        nextCursor: null,
        myReactions: { thread: [], comments: {} },
      }),
    })
  })

  await page.goto('/posts/cook-app', { waitUntil: 'domcontentloaded' })
  await waitForHydration(page)

  const commentSection = page.locator('.yun-comment')
  const host = commentSection.locator('#yunle-comments.yun-comment-host')
  await expect(commentSection).toBeAttached()
  await expect(host).toHaveAttribute('data-comment-activated', 'false')
  await expect(commentSection.locator('.yun-comment-placeholder')).toBeVisible()
  await expect(commentSection.locator('.yunle-comments')).toHaveCount(0)
  expect(resolveRequests).toBe(0)

  await host.scrollIntoViewIfNeeded()
  await expect(host).toHaveAttribute('data-comment-activated', 'true', { timeout: 12000 })
  await expect(commentSection.locator('textarea.wl-editor, .wl-panel, textarea.yc-textarea, .yunle-comments').first()).toBeVisible({ timeout: 12000 })
})

test.describe('lazy loading and comment focus state machine', () => {
  test.skip(
    ({ isMobile, colorScheme }) => Boolean(isMobile || colorScheme === 'dark'),
    'Desktop covers viewport- and theme-independent retry/focus state machine',
  )

  test('keyboard activation on lazy placeholder loads widget and moves focus inside', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )
    await page.addInitScript(() => {
      const OriginalIO = window.IntersectionObserver
      window.IntersectionObserver = class extends OriginalIO {
        observe(target: Element) {
          if (target instanceof HTMLElement && target.dataset.lazyComponent === 'ValaxyGuideTechStack')
            return
          super.observe(target)
        }
      }
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const stackHost = page.locator('[data-lazy-component="ValaxyGuideTechStack"]')
    const loadBtn = stackHost.locator('.lazy-viewport-load-btn')
    await expect(loadBtn).toBeAttached()
    await loadBtn.focus()
    await expect(loadBtn).toBeFocused()
    await expect(stackHost).toHaveAttribute('data-lazy-state', 'idle')
    await page.keyboard.press('Enter')

    await expect(stackHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })
    await expect(stackHost.locator('.vg-stack [role="tab"]').first()).toBeFocused({ timeout: 12000 })
  })

  test('tabbing away during delayed lazy load preserves reader focus', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    let releaseStackChunk!: () => void
    const stackGate = new Promise<void>((resolve) => {
      releaseStackChunk = resolve
    })
    let markStackRequested!: () => void
    const stackRequested = new Promise<void>((resolve) => {
      markStackRequested = resolve
    })

    await page.route('**/assets/ValaxyGuideTechStack*.js', async (route) => {
      markStackRequested()
      await stackGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const stackHost = page.locator('[data-lazy-component="ValaxyGuideTechStack"]')
    const loadBtn = stackHost.locator('.lazy-viewport-load-btn')
    await expect(loadBtn).toBeAttached()
    await loadBtn.focus()
    if (await stackHost.getAttribute('data-lazy-state') === 'idle')
      await page.keyboard.press('Enter')

    await stackRequested
    await expect(stackHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(loadBtn).toBeFocused()

    await page.keyboard.press('Shift+Tab')
    const movedOutside = await page.evaluate(() => {
      const host = document.querySelector('[data-lazy-component="ValaxyGuideTechStack"]')
      const active = document.activeElement
      return Boolean(
        active
        && active !== document.body
        && active !== document.documentElement
        && host
        && !host.contains(active),
      )
    })
    expect(movedOutside).toBe(true)

    releaseStackChunk()
    await expect(stackHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })

    const stayedOutside = await page.evaluate(() => {
      const host = document.querySelector('[data-lazy-component="ValaxyGuideTechStack"]')
      const active = document.activeElement
      return Boolean(
        active
        && active !== document.body
        && active !== document.documentElement
        && host
        && !host.contains(active),
      )
    })
    expect(stayedOutside).toBe(true)
  })

  test('failed lazy load keeps static checklist links and focus on Retry, then loads on Retry', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    let attempts = 0
    let releaseFail!: () => void
    const failGate = new Promise<void>((resolve) => {
      releaseFail = resolve
    })
    let markFirstAttempt!: () => void
    const firstAttemptStarted = new Promise<void>((resolve) => {
      markFirstAttempt = resolve
    })

    await page.route(/\/assets\/ValaxyGuideEnvChecklist[^/]*\.js(?:\?|$)/, async (route) => {
      attempts += 1
      if (attempts === 1) {
        markFirstAttempt()
        await failGate
        await route.abort('failed')
        return
      }
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const envHost = page.locator('[data-lazy-component="ValaxyGuideEnvChecklist"]')
    const loadBtn = envHost.locator('.lazy-viewport-load-btn')
    await expect(loadBtn).toBeAttached()
    await loadBtn.focus()
    if (await envHost.getAttribute('data-lazy-state') === 'idle')
      await page.keyboard.press('Enter')

    await firstAttemptStarted
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(loadBtn).toBeFocused()

    releaseFail()
    await expect(envHost).toHaveAttribute('data-lazy-state', 'error', { timeout: 12000 })
    await expect(envHost.locator('.lazy-viewport-retry').first()).toBeFocused()
    await expect(envHost.locator('.lazy-viewport-reload')).toBeVisible()
    await expect(envHost.locator('a[href="https://nodejs.org/"]')).toBeVisible()
    await expect(envHost).toContainText('node --version')

    await page.keyboard.press('Enter')
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })
    await expect(envHost.locator('.vg-env')).toBeVisible()

    const focusedInside = await page.evaluate(() => {
      const host = document.querySelector('[data-lazy-component="ValaxyGuideEnvChecklist"]')
      return Boolean(host && document.activeElement && host.contains(document.activeElement))
    })
    expect(focusedInside).toBe(true)
  })

  test('failed dependency chunk keeps static checklist links and focus on Retry, then loads on Retry', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    let retryOneReturned503 = false
    let retryTwoContinued = false
    let releaseFail!: () => void
    const failGate = new Promise<void>((resolve) => {
      releaseFail = resolve
    })
    let markFirstAttempt!: () => void
    const firstAttemptStarted = new Promise<void>((resolve) => {
      markFirstAttempt = resolve
    })

    await page.route(/\/assets\/ValaxyGuideFrame[^/]*\.js(?:\?|$)/, async (route) => {
      const retryParam = new URL(route.request().url()).searchParams.get('lazy-retry')
      if (!retryParam) {
        markFirstAttempt()
        await failGate
        await route.abort('failed')
        return
      }
      if (retryParam === '1') {
        retryOneReturned503 = true
        await route.fulfill({
          status: 503,
          contentType: 'text/plain',
          body: 'Service Unavailable',
        })
        return
      }
      retryTwoContinued = true
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const envHost = page.locator('[data-lazy-component="ValaxyGuideEnvChecklist"]')
    const loadBtn = envHost.locator('.lazy-viewport-load-btn')
    await expect(loadBtn).toBeAttached()
    await loadBtn.focus()
    if (await envHost.getAttribute('data-lazy-state') === 'idle')
      await page.keyboard.press('Enter')

    await firstAttemptStarted
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(loadBtn).toBeFocused()

    releaseFail()
    await expect(envHost).toHaveAttribute('data-lazy-state', 'error', { timeout: 12000 })
    await expect(envHost.locator('.lazy-viewport-retry').first()).toBeFocused()
    await expect(envHost.locator('.lazy-viewport-reload')).toBeVisible()
    await expect(envHost.locator('a[href="https://nodejs.org/"]')).toBeVisible()
    await expect(envHost).toContainText('node --version')

    // First Retry keeps ValaxyGuideFrame failing: widget must remain in error without losing entry URL
    await page.keyboard.press('Enter')
    await expect.poll(() => retryOneReturned503).toBe(true)
    await expect(envHost.locator('.lazy-viewport-hint')).toContainText('建议刷新页面重试', { timeout: 12000 })
    await expect(envHost).toHaveAttribute('data-lazy-state', 'error')
    await expect(envHost.locator('.lazy-viewport-retry').first()).toBeFocused()
    await expect(envHost.locator('a[href="https://nodejs.org/"]')).toBeVisible()

    // Second Retry succeeds cleanly using the preserved checklist entry URL
    await page.keyboard.press('Enter')
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })
    await expect(envHost.locator('.vg-env')).toBeVisible()
    expect(retryTwoContinued).toBe(true)

    const focusedInside = await page.evaluate(() => {
      const host = document.querySelector('[data-lazy-component="ValaxyGuideEnvChecklist"]')
      return Boolean(host && document.activeElement && host.contains(document.activeElement))
    })
    expect(focusedInside).toBe(true)
  })

  test('comment loader preserves focus on Enter activation and reserves min-height while loading', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    await page.addInitScript(() => {
      const OriginalIO = window.IntersectionObserver
      window.IntersectionObserver = class extends OriginalIO {
        observe(target: Element) {
          if (target instanceof HTMLElement && target.classList.contains('yun-comment-host'))
            return
          super.observe(target)
        }
      }
    })

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const commentHost = page.locator('.yun-comment-host')
    const commentLoadBtn = page.locator('.yun-comment-load-btn')
    await expect(commentLoadBtn).toBeAttached()
    await commentLoadBtn.focus()
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'false')
    await expect(commentLoadBtn).toBeFocused()

    await page.keyboard.press('Enter')
    await walineRequested
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'true')
    await expect(commentHost).toBeFocused()
    await expect(commentHost).toHaveCSS('min-height', '220px')
    const pendingBox = await commentHost.boundingBox()
    expect(pendingBox?.height).toBeGreaterThanOrEqual(220)

    releaseWaline()
    await expect(page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()).toBeVisible({ timeout: 12000 })
  })

  test('delayed comment shortcut cancels on non-focusing click outside trigger', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
    await page.locator('.vg-firstpost .vg-firstpost-trigger').click()
    const flagBtn = page.locator('.vg-firstpost').getByRole('button', { name: '去评论区立个 Flag' })
    await flagBtn.click()
    await walineRequested

    await page.evaluate(() => {
      const scope = window as unknown as { __cancelFocusInCount?: number }
      scope.__cancelFocusInCount = 0
      document.addEventListener('focusin', () => {
        scope.__cancelFocusInCount = (scope.__cancelFocusInCount ?? 0) + 1
      }, { capture: true })
    })

    await page.locator('.yun-footer .copyright > span').first().click()
    const focusInCount = await page.evaluate(
      () => (window as unknown as { __cancelFocusInCount?: number }).__cancelFocusInCount ?? 0,
    )
    expect(focusInCount).toBe(0)

    releaseWaline()
    const editor = page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()
    await expect(editor).toBeVisible({ timeout: 12000 })
    await expect(editor).not.toBeFocused()
  })

  test('delayed comment shortcut cancels on focus-only movement into comment host', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
    await page.locator('.vg-firstpost .vg-firstpost-trigger').click()
    const flagBtn = page.locator('.vg-firstpost').getByRole('button', { name: '去评论区立个 Flag' })
    await flagBtn.click()
    await walineRequested

    await page.evaluate(() => {
      const scope = window as unknown as { __cancelClickCount?: number }
      scope.__cancelClickCount = 0
      document.addEventListener('click', () => {
        scope.__cancelClickCount = (scope.__cancelClickCount ?? 0) + 1
      }, { capture: true })
    })

    const commentHost = page.locator('.yun-comment-host')
    await commentHost.focus()
    await expect(commentHost).toBeFocused()
    await flagBtn.focus()
    await expect(flagBtn).toBeFocused()
    const clickCount = await page.evaluate(
      () => (window as unknown as { __cancelClickCount?: number }).__cancelClickCount ?? 0,
    )
    expect(clickCount).toBe(0)

    releaseWaline()
    const editor = page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()
    await expect(editor).toBeVisible({ timeout: 12000 })
    await expect(editor).not.toBeFocused()
    await expect(flagBtn).toBeFocused()
  })

  test('unfocused programmatic shortcut cancels when independent focus returns to shortcut', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    await page.addInitScript(() => {
      const OriginalIO = window.IntersectionObserver
      window.IntersectionObserver = class extends OriginalIO {
        observe(target: Element) {
          if (target instanceof HTMLElement && target.classList.contains('yun-comment-host'))
            return
          super.observe(target)
        }
      }
    })

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
    await page.locator('.vg-firstpost .vg-firstpost-trigger').click()

    const commentHost = page.locator('.yun-comment-host')
    const commentLoadBtn = page.locator('.yun-comment-load-btn')
    await expect(commentLoadBtn).toBeAttached()
    await commentLoadBtn.focus()
    await expect(commentLoadBtn).toBeFocused()

    const flagBtn = page.locator('.vg-firstpost').getByRole('button', { name: '去评论区立个 Flag' })
    await flagBtn.evaluate((el) => {
      const button = el as HTMLButtonElement
      button.click()
    })

    await walineRequested
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'true')
    await expect(commentHost).toBeFocused()

    // Independent .focus() back to the shortcut button must cancel the pending handoff.
    await flagBtn.focus()
    await expect(flagBtn).toBeFocused()

    releaseWaline()
    const editor = page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()
    await expect(editor).toBeVisible({ timeout: 12000 })
    await expect(editor).not.toBeFocused()
    await expect(flagBtn).toBeFocused()
  })

  test('unfocused programmatic double-click from comment placeholder keeps and hands off focus to delayed editor', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    await page.addInitScript(() => {
      const OriginalIO = window.IntersectionObserver
      window.IntersectionObserver = class extends OriginalIO {
        observe(target: Element) {
          if (target instanceof HTMLElement && target.classList.contains('yun-comment-host'))
            return
          super.observe(target)
        }
      }
    })

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
    await page.locator('.vg-firstpost .vg-firstpost-trigger').click()

    const commentHost = page.locator('.yun-comment-host')
    const commentLoadBtn = page.locator('.yun-comment-load-btn')
    await expect(commentLoadBtn).toBeAttached()
    await commentLoadBtn.focus()
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'false')
    await expect(commentLoadBtn).toBeFocused()

    const flagBtn = page.locator('.vg-firstpost').getByRole('button', { name: '去评论区立个 Flag' })
    await flagBtn.evaluate((el) => {
      const button = el as HTMLButtonElement
      button.click()
      button.click()
    })

    await walineRequested
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'true')
    await expect(commentHost).toBeFocused()

    releaseWaline()
    const editor = page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()
    await expect(editor).toBeVisible({ timeout: 12000 })
    await expect(editor).toBeFocused({ timeout: 12000 })
  })

  test('shortcut cancels when independent blur and focus of comment host occur during activation dispatch', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    await page.addInitScript(() => {
      const OriginalIO = window.IntersectionObserver
      window.IntersectionObserver = class extends OriginalIO {
        observe(target: Element) {
          if (target instanceof HTMLElement && target.classList.contains('yun-comment-host'))
            return
          super.observe(target)
        }
      }
    })

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
    await page.locator('.vg-firstpost .vg-firstpost-trigger').click()

    const commentHost = page.locator('.yun-comment-host')
    const commentLoadBtn = page.locator('.yun-comment-load-btn')
    await expect(commentLoadBtn).toBeAttached()
    await commentLoadBtn.focus()
    await expect(commentLoadBtn).toBeFocused()
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'false')

    const flagBtn = page.locator('.vg-firstpost').getByRole('button', { name: '去评论区立个 Flag' })
    await flagBtn.evaluate((el) => {
      const scope = window as unknown as {
        __sameDispatchListenerFired?: boolean
        __sameDispatchHostFocusObserved?: boolean
      }
      scope.__sameDispatchListenerFired = false
      scope.__sameDispatchHostFocusObserved = false
      const host = document.querySelector('.yun-comment-host') as HTMLElement
      window.addEventListener('yun:activate-comment', () => {
        scope.__sameDispatchListenerFired = true
        scope.__sameDispatchHostFocusObserved = document.activeElement === host
        host.blur()
        host.focus()
      }, { once: true })
      const button = el as HTMLButtonElement
      button.click()
    })

    await walineRequested
    const dispatchCheck = await page.evaluate(() => {
      const scope = window as unknown as {
        __sameDispatchListenerFired?: boolean
        __sameDispatchHostFocusObserved?: boolean
      }
      return {
        fired: scope.__sameDispatchListenerFired ?? false,
        hadHostFocus: scope.__sameDispatchHostFocusObserved ?? false,
      }
    })
    expect(dispatchCheck).toEqual({ fired: true, hadHostFocus: true })
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'true')
    await expect(commentHost).toBeFocused()

    releaseWaline()
    const editor = page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()
    await expect(editor).toBeVisible({ timeout: 12000 })
    await expect(editor).not.toBeFocused()
    await expect(commentHost).toBeFocused()
  })

  async function activateLazyWidgetOnce(host: ReturnType<Page['locator']>) {
    const loadBtn = host.locator('.lazy-viewport-load-btn')
    await expect(loadBtn).toBeAttached()
    await loadBtn.scrollIntoViewIfNeeded()
    await host.evaluate((el) => {
      if (el.getAttribute('data-lazy-state') === 'idle')
        el.querySelector<HTMLButtonElement>('.lazy-viewport-load-btn')?.click()
    })
  }

  test('delayed lazy load preserves focus on equivalent checklist link when widget mounts', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    let releaseEnvChunk!: () => void
    const envChunkGate = new Promise<void>((resolve) => {
      releaseEnvChunk = resolve
    })
    let markEnvChunkRequested!: () => void
    const envChunkRequested = new Promise<void>((resolve) => {
      markEnvChunkRequested = resolve
    })

    await page.route(/\/assets\/ValaxyGuideEnvChecklist[^/]*\.js(?:\?|$)/, async (route) => {
      markEnvChunkRequested()
      await envChunkGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const envHost = page.locator('[data-lazy-component="ValaxyGuideEnvChecklist"]')
    await activateLazyWidgetOnce(envHost)

    await envChunkRequested
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loading')

    const fallbackNodeLink = envHost.locator('.lazy-viewport-static a[href="https://nodejs.org/"]')
    await fallbackNodeLink.focus()
    await expect(fallbackNodeLink).toBeFocused()

    releaseEnvChunk()
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })

    const mountedNodeLink = envHost.locator('.vg-env a[href="https://nodejs.org/"]')
    await expect(mountedNodeLink).toBeVisible()
    await expect(mountedNodeLink).toBeFocused()
  })

  test('focus change during pending clipboard write cancels only editor focus while still opening comments', async ({ page }) => {
    test.skip(
      isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
      'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
    )

    await page.addInitScript(() => {
      const OriginalIO = window.IntersectionObserver
      window.IntersectionObserver = class extends OriginalIO {
        observe(target: Element) {
          if (target instanceof HTMLElement && target.classList.contains('yun-comment-host'))
            return
          super.observe(target)
        }
      }

      const scope = window as unknown as {
        __releaseClipboard?: () => void
        __clipboardStarted?: boolean
        __commentScrollCount?: number
      }
      scope.__clipboardStarted = false
      scope.__commentScrollCount = 0

      const origScrollIntoView = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
        if (this instanceof HTMLElement && this.classList.contains('yun-comment'))
          scope.__commentScrollCount = (scope.__commentScrollCount ?? 0) + 1
        return origScrollIntoView.call(this, arg)
      }

      const writeText = () => {
        scope.__clipboardStarted = true
        return new Promise<void>((resolve) => {
          scope.__releaseClipboard = resolve
        })
      }
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      })
    })

    let releaseWaline!: () => void
    const walineGate = new Promise<void>((resolve) => {
      releaseWaline = resolve
    })
    let markWalineRequested!: () => void
    const walineRequested = new Promise<void>((resolve) => {
      markWalineRequested = resolve
    })

    await page.route(/\/assets\/(?:YunWaline|YunleCommentThread)[^/]*\.js/, async (route) => {
      markWalineRequested()
      await walineGate
      await route.continue()
    })

    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    await scrollToLazyComponent(page, 'ValaxyGuideFirstPost')
    await page.locator('.vg-firstpost .vg-firstpost-trigger').click()

    const commentHost = page.locator('.yun-comment-host')
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'false')
    expect(
      await page.evaluate(() => (window as unknown as { __commentScrollCount?: number }).__commentScrollCount ?? 0),
    ).toBe(0)

    const flagBtn = page.locator('.vg-firstpost').getByRole('button', { name: '去评论区立个 Flag' })
    await flagBtn.click()

    // Move focus away while clipboard writeText is still pending.
    await page.waitForFunction(() => Boolean((window as unknown as { __clipboardStarted?: boolean }).__clipboardStarted))
    const anotherControl = page.locator('.vg-firstpost button, .vg-firstpost input').first()
    await anotherControl.focus()
    await expect(anotherControl).toBeFocused()

    // Comment activation, scrolling, and Waline fetch still start immediately before clipboard resolves.
    await walineRequested
    await expect(commentHost).toHaveAttribute('data-comment-activated', 'true')
    expect(
      await page.evaluate(() => (window as unknown as { __commentScrollCount?: number }).__commentScrollCount ?? 0),
    ).toBeGreaterThanOrEqual(1)

    // Release both clipboard and Waline: feedback updates, editor mounts, and focus stays on reader's chosen control.
    await page.evaluate(() => {
      (window as unknown as { __releaseClipboard?: () => void }).__releaseClipboard?.()
    })
    releaseWaline()

    const editor = page.locator('.yun-comment textarea.wl-editor, .yun-comment textarea').first()
    await expect(editor).toBeVisible({ timeout: 12000 })
    await expect(editor).not.toBeFocused()
    await expect(anotherControl).toBeFocused()
  })
})

test('printing before lazy chunks finish collapses interactive-only placeholders while keeping printable fallback content', async ({ page }) => {
  test.skip(
    isTutorialDraft && process.env.PLAYWRIGHT_INCLUDE_DRAFTS !== '1',
    'Skip production SSG check while build-your-site-with-valaxy.md is marked draft: true',
  )

  let releaseChunks!: () => void
  const chunksGate = new Promise<void>((resolve) => {
    releaseChunks = resolve
  })
  let markStackRequested!: () => void
  const stackRequested = new Promise<void>((resolve) => {
    markStackRequested = resolve
  })
  let markRoadmapRequested!: () => void
  const roadmapRequested = new Promise<void>((resolve) => {
    markRoadmapRequested = resolve
  })
  let markChecklistRequested!: () => void
  const checklistRequested = new Promise<void>((resolve) => {
    markChecklistRequested = resolve
  })

  await page.route(/\/assets\/ValaxyGuideTechStack[^/]*\.js(?:\?|$)/, async (route) => {
    markStackRequested()
    await chunksGate
    await route.continue()
  })

  await page.route(/\/assets\/ValaxyGuideRoadmap[^/]*\.js(?:\?|$)/, async (route) => {
    markRoadmapRequested()
    await chunksGate
    await route.continue()
  })

  await page.route(/\/assets\/ValaxyGuideEnvChecklist[^/]*\.js(?:\?|$)/, async (route) => {
    markChecklistRequested()
    await chunksGate
    await route.continue()
  })

  await page.route(/\/assets\/ValaxyGuideBlessing[^/]*\.js(?:\?|$)/, async (route) => {
    await chunksGate
    await route.continue()
  })

  try {
    await page.goto('/posts/build-your-site-with-valaxy', { waitUntil: 'domcontentloaded' })
    await waitForHydration(page)

    const commentHost = page.locator('.yun-comment-host')
    const commentPlaceholder = page.locator('.yun-comment-placeholder')
    await expect(commentHost).toHaveCount(1)
    await expect(commentPlaceholder).toHaveCount(1)

    await page.emulateMedia({ media: 'print' })
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')))
    await Promise.all([stackRequested, roadmapRequested, checklistRequested])

    const stackHost = page.locator('[data-lazy-component="ValaxyGuideTechStack"]')
    await expect(stackHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(stackHost).toBeVisible()
    await expect(stackHost.locator('.lazy-viewport-head')).toBeHidden()
    await expect(stackHost.locator('.lazy-viewport-static')).toBeVisible()
    await expect(stackHost.locator('.lazy-viewport-static')).toContainText('Valaxy')
    await expect(stackHost.locator('.lazy-viewport-static')).toContainText('MCP')

    const roadmapHost = page.locator('[data-lazy-component="ValaxyGuideRoadmap"]')
    await expect(roadmapHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(roadmapHost).toBeHidden()
    expect(await roadmapHost.boundingBox()).toBeNull()

    const envHost = page.locator('[data-lazy-component="ValaxyGuideEnvChecklist"]')
    await expect(envHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(envHost).toBeVisible()
    await expect(envHost.locator('.lazy-viewport-head')).toBeHidden()
    await expect(envHost.locator('.lazy-viewport-static a[href="https://nodejs.org/"]')).toBeVisible()

    const blessingHost = page.locator('[data-lazy-component="ValaxyGuideBlessing"]')
    const blessingBtn = blessingHost.locator('.lazy-viewport-inline-trigger')
    await expect(blessingHost).toHaveAttribute('data-lazy-state', 'loading')
    await expect(blessingBtn).toBeVisible()
    await expect(blessingBtn).toHaveText('永远相信美好的事情即将发生')

    await expect(commentPlaceholder).toBeHidden()
    await expect(commentPlaceholder).toHaveCSS('display', 'none')
    await expect(commentHost).toHaveCSS('min-height', '0px')

    releaseChunks()
    await expect(roadmapHost).toHaveAttribute('data-lazy-state', 'loaded', { timeout: 12000 })
    await expect(roadmapHost).toBeVisible()
  }
  finally {
    releaseChunks()
    await page.emulateMedia({ media: 'screen' }).catch(() => {})
  }
})
