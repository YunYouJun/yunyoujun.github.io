import process from 'node:process'
import { expect, test } from '@playwright/test'

const isYunleMode = process.env.VITE_COMMENTS_PROVIDER === 'yunle'

test.describe('云言 (Yunle Comments) end-to-end integration', () => {
  test.skip(!isYunleMode, 'Runs when built with VITE_COMMENTS_PROVIDER=yunle')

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
    await section.locator('input[placeholder*="昵称"]').fill('E2E测试')
    await section.locator('textarea.yc-textarea').fill(`Hello **云言** ${marker}`)
    await section.getByRole('button', { name: '发表评论' }).click()
    await expect(section.locator('.yc-notice--ok')).toContainText('评论发布成功')

    const createdItem = section.locator('.yc-item', { hasText: marker }).first()
    await expect(createdItem).toBeVisible({ timeout: 10000 })

    // Like the comment
    const likeBtn = createdItem.locator('.yc-action-btn').first()
    await likeBtn.click()
    await expect(likeBtn).toContainText('1')

    // Reply to the comment
    await createdItem.getByRole('button', { name: '回复' }).click()
    await expect(section.locator('.yc-reply-banner')).toContainText('E2E测试')
    await section.locator('textarea.yc-textarea').fill(`REPLY-${marker}`)
    await section.getByRole('button', { name: '发送回复' }).click()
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
