export type CommentsProviderKind = 'waline' | 'yunle'

const isBrowserBeianMode = import.meta.env.VITE_BEIAN_MODE === 'true'
const rawProvider = import.meta.env.VITE_COMMENTS_PROVIDER
export const commentsProvider: CommentsProviderKind = rawProvider === 'waline'
  ? 'waline'
  : 'yunle'
export const isYunleCommentsEnabled = !isBrowserBeianMode && commentsProvider === 'yunle'
export const commentsApiBase = (import.meta.env.VITE_COMMENTS_API_BASE || 'https://api.yunle.fun').replace(/\/+$/, '')
export const commentsSpaceKey = import.meta.env.VITE_COMMENTS_SPACE_KEY || 'blog:yunyoujun'
export const commentsLandingUrl = 'https://www.yunle.fun/apps/yunyan'
